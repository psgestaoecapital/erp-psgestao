-- Indústria · Montar produto · CUSTEIO POR ABSORÇÃO, fatia 1 (CEO 10/12 11:14, "ok" ao modelo de custeio do Eng. Chefe).
-- Genérico para qualquer indústria (nada de bovino/frigorífico no código).
--
-- O que entrega:
--   1) o custo do POSTO de cada passo (manutenção, depreciação e outros custos indiretos de produção), informado por mês com as
--      HORAS NORMAIS de operação do mês. A taxa por hora = custo do mês ÷ horas normais (capacidade normal, não horas reais);
--   2) o custo do posto por peça e por kg em cada passo: taxa/h × segundos por peça ÷ 3600. O posto custa pelo tempo em que fica
--      ocupado com a peça, por isso NÃO multiplica por pessoas, e o passo de passagem (esteira, túnel) também paga o posto;
--   3) nos passos comuns entra o mesmo fator de divisão da origem que a mão de obra usa (fator_comum de fn__prod_custo_produto),
--      então qualquer correção dessa divisão vale para os dois custos.
--
-- Base legal (parâmetro, A CONFIRMAR COM O CONTADOR — RD-107): CPC 16 (R1)/NBC TG 16, itens 10 a 13: custos indiretos de produção
-- (manutenção e depreciação dos bens da produção) entram no custo do estoque, os fixos alocados pela capacidade NORMAL; a ociosidade
-- vai para o resultado. Decreto 9.580/2018 (RIR), art. 302: componentes do custo de produção. Despesa administrativa e comercial
-- NÃO entra aqui (é a visão gerencial, fatia posterior).
-- Utilidades (energia, água, frio, vapor, ar, gás) ficam FORA desta fatia de propósito: vêm por medição na tela Utilidades
-- (#8086) para não contar duas vezes. A tela de Custos do posto continua sendo o cadastro completo do posto.
--
-- Segurança: SECURITY DEFINER, search_path fixo, guarda de planta (fn_prod_assert_planta) em toda RPC, REVOKE anon/PUBLIC.
-- A gravação reaproveita prod_posto_custo (sem tabela nova): fecha a vigência anterior, substitui a do mesmo mês e COPIA no
-- servidor os demais campos da vigência que valia (mão de obra, encargos e utilidades) — a tela nunca lê nem reenvia mão de
-- obra do posto (regra LGPD de 28/10 da fn_prod_posto_custo_hora_interno intacta). Nada é apagado: a vigência substituída fica
-- com deleted_at/deleted_by (trilha).
-- ADITIVA: 2 funções novas + chaves de "?" (RD-95). Não altera função existente.

-- 1) Leitura: custo do posto de cada passo do produto, por peça e por kg
CREATE OR REPLACE FUNCTION public.fn_prod_montar_custo_posto(p_company_id uuid, p_plant_id uuid, p_produto_id uuid, p_competencia date DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE
  v_comp date := date_trunc('month', COALESCE(p_competencia, current_date))::date;
  v_ref date;
  v_mo jsonb; v_kg numeric; o jsonb; v_fator numeric; v_out jsonb := '[]'::jsonb; v_origens jsonb := '[]'::jsonb;
  v_passos jsonb; v_tot numeric; v_n_sem_horas int; v_n_sem_custo int;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  IF NOT EXISTS (SELECT 1 FROM prod_produto p WHERE p.id = p_produto_id AND p.company_id = p_company_id AND p.plant_id = p_plant_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Produto não encontrado nesta planta.');
  END IF;
  -- vale a vigência do fim do mês escolhido (ou de hoje, se o mês é o atual)
  v_ref := LEAST(current_date, (v_comp + interval '1 month - 1 day')::date);
  v_mo := public.fn__prod_custo_produto(p_company_id, p_plant_id, p_produto_id, v_comp);   -- uma chamada por produto (nunca por linha)
  v_kg := (v_mo->>'kg_peca')::numeric;

  FOR o IN SELECT * FROM jsonb_array_elements(COALESCE(v_mo->'origens', '[]'::jsonb)) LOOP
    v_fator := (o->>'fator_comum')::numeric;
    WITH ps AS (
      SELECT (p->>'id')::uuid AS passo_id, COALESCE((p->>'comum')::boolean, false) AS comum, (p->>'seg_por_peca')::numeric AS seg
        FROM jsonb_array_elements(COALESCE(o->'passos', '[]'::jsonb)) p),
    base AS (
      SELECT ps.*, fe.posto_id, c.vigencia_inicio, c.manutencao_mes, c.depreciacao_mes, c.outros_mes, c.horas_operacao_mes AS horas
        FROM ps
        JOIN prod_passo pa ON pa.id = ps.passo_id AND pa.company_id = p_company_id AND pa.plant_id = p_plant_id
        JOIN prod_fluxo_etapa fe ON fe.id = pa.etapa_id
        LEFT JOIN LATERAL (
          SELECT cc.vigencia_inicio, cc.manutencao_mes, cc.depreciacao_mes, cc.outros_mes, cc.horas_operacao_mes
            FROM prod_posto_custo cc
           WHERE cc.posto_id = fe.posto_id AND cc.company_id = p_company_id AND cc.deleted_at IS NULL
             AND cc.vigencia_inicio <= v_ref AND (cc.vigencia_fim IS NULL OR cc.vigencia_fim >= v_ref)
           ORDER BY cc.vigencia_inicio DESC, cc.created_at DESC LIMIT 1) c ON true),
    calc AS (
      SELECT b.*,
             (COALESCE(b.manutencao_mes, 0) + COALESCE(b.depreciacao_mes, 0) + COALESCE(b.outros_mes, 0)) AS total_mes,
             CASE WHEN b.comum THEN v_fator ELSE 1 END AS fator
        FROM base b),
    taxa AS (
      SELECT c.*,
             CASE WHEN c.horas > 0 THEN c.total_mes / c.horas END AS taxa_h,
             -- R$ por peça DESTE produto: taxa/h × s/peça ÷ 3600 × fator (comum dividido como a mão de obra)
             CASE WHEN c.total_mes = 0 THEN 0
                  WHEN c.horas > 0 AND c.seg IS NOT NULL AND c.fator IS NOT NULL THEN c.seg / 3600.0 * c.fator END AS h_peca
        FROM calc c)
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'passo_id', t.passo_id, 'posto_id', t.posto_id, 'comum', t.comum, 'vigencia_inicio', t.vigencia_inicio,
             'manutencao_mes', t.manutencao_mes, 'depreciacao_mes', t.depreciacao_mes, 'outros_mes', t.outros_mes,
             'horas_mes', t.horas, 'total_mes', round(t.total_mes, 2), 'taxa_h', round(t.taxa_h, 4),
             'manutencao_peca', CASE WHEN t.h_peca IS NOT NULL AND t.horas > 0 THEN round(COALESCE(t.manutencao_mes, 0) / t.horas * t.h_peca, 6) END,
             'depreciacao_peca', CASE WHEN t.h_peca IS NOT NULL AND t.horas > 0 THEN round(COALESCE(t.depreciacao_mes, 0) / t.horas * t.h_peca, 6) END,
             'outros_peca', CASE WHEN t.h_peca IS NOT NULL AND t.horas > 0 THEN round(COALESCE(t.outros_mes, 0) / t.horas * t.h_peca, 6) END,
             'custo_peca', CASE WHEN t.total_mes = 0 THEN 0 WHEN t.h_peca IS NOT NULL THEN round(t.taxa_h * t.h_peca, 6) END,
             'rs_kg', CASE WHEN t.total_mes = 0 THEN 0 WHEN t.h_peca IS NOT NULL AND v_kg > 0 THEN round(t.taxa_h * t.h_peca / v_kg, 6) END,
             'situacao', CASE WHEN t.vigencia_inicio IS NULL OR t.total_mes = 0 THEN 'sem_custo'
                              WHEN NOT (t.horas > 0) THEN 'sem_horas'
                              WHEN t.seg IS NULL THEN 'a_medir'
                              WHEN t.fator IS NULL THEN 'sem_divisao' ELSE 'ok' END)), '[]'::jsonb),
           COALESCE(sum(CASE WHEN t.total_mes = 0 THEN 0 WHEN t.h_peca IS NOT NULL THEN t.taxa_h * t.h_peca END), 0),
           count(*) FILTER (WHERE t.total_mes > 0 AND NOT (t.horas > 0)),
           count(*) FILTER (WHERE t.vigencia_inicio IS NULL OR t.total_mes = 0)
      INTO v_passos, v_tot, v_n_sem_horas, v_n_sem_custo
      FROM taxa t;
    v_out := v_out || v_passos;
    v_origens := v_origens || jsonb_build_object('origem_produto_id', o->>'origem_produto_id', 'codigo', o->>'codigo',
      'custo_peca', round(v_tot, 4), 'rs_kg', CASE WHEN v_kg > 0 THEN round(v_tot / v_kg, 4) END,
      'mo_peca', (o->>'custo_mo_peca')::numeric, 'mo_rs_kg', (o->>'mo_rs_kg')::numeric,
      'conversao_peca', CASE WHEN (o->>'custo_mo_peca') IS NOT NULL THEN round((o->>'custo_mo_peca')::numeric + v_tot, 4) END,
      'conversao_rs_kg', CASE WHEN (o->>'custo_mo_peca') IS NOT NULL AND v_kg > 0 THEN round(((o->>'custo_mo_peca')::numeric + v_tot) / v_kg, 4) END,
      'passos_sem_horas', v_n_sem_horas, 'passos_sem_custo', v_n_sem_custo);
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'competencia', v_comp, 'referencia', v_ref, 'kg_peca', v_kg,
    'base_legal', 'CPC 16 (R1) itens 10-13 · Decreto 9.580/2018 art. 302 — critério a confirmar com o contador',
    'passos', v_out, 'origens', v_origens);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_montar_custo_posto(uuid, uuid, uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_montar_custo_posto(uuid, uuid, uuid, date) TO authenticated;

-- 2) Gravação: custo do posto de UM passo, por mês (vigência a partir do 1º dia do mês atual)
CREATE OR REPLACE FUNCTION public.fn_prod_montar_custo_posto_salvar(p_company_id uuid, p_plant_id uuid, p_passo_id uuid,
  p_manutencao_mes numeric, p_depreciacao_mes numeric, p_outros_mes numeric, p_horas_mes numeric)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE
  v_posto uuid; v_ini date := date_trunc('month', current_date)::date; v_ant prod_posto_custo%ROWTYPE; v_id uuid;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  SELECT fe.posto_id INTO v_posto
    FROM prod_passo pa JOIN prod_fluxo_etapa fe ON fe.id = pa.etapa_id
   WHERE pa.id = p_passo_id AND pa.company_id = p_company_id AND pa.plant_id = p_plant_id AND pa.excluido_em IS NULL;
  IF v_posto IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Passo não encontrado nesta planta. Recarregue a tela e tente de novo.'); END IF;
  IF COALESCE(p_manutencao_mes, 0) < 0 OR COALESCE(p_depreciacao_mes, 0) < 0 OR COALESCE(p_outros_mes, 0) < 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Os valores do mês não podem ser negativos: informe zero se o posto não tem esse custo.');
  END IF;
  IF p_horas_mes IS NOT NULL AND p_horas_mes <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'As horas normais do mês precisam ser maiores que zero: sem elas não dá para saber quanto o posto custa por hora.');
  END IF;
  IF p_horas_mes IS NOT NULL AND p_horas_mes > 744 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Um mês tem no máximo 744 horas (31 dias × 24 h). Confira as horas normais de operação do posto.');
  END IF;
  IF (COALESCE(p_manutencao_mes, 0) + COALESCE(p_depreciacao_mes, 0) + COALESCE(p_outros_mes, 0)) > 0 AND p_horas_mes IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Informe as horas normais de operação do posto no mês: o custo do mês é dividido por elas.');
  END IF;

  -- a vigência que vale hoje (para COPIAR os outros campos: mão de obra, encargos e utilidades ficam como estão)
  SELECT * INTO v_ant FROM prod_posto_custo
   WHERE posto_id = v_posto AND company_id = p_company_id AND deleted_at IS NULL
     AND vigencia_inicio <= current_date AND (vigencia_fim IS NULL OR vigencia_fim >= current_date)
   ORDER BY vigencia_inicio DESC, created_at DESC LIMIT 1;

  -- fecha a vigência anterior ao mês e substitui (soft) as que começam neste mês — trilha preservada
  UPDATE prod_posto_custo SET vigencia_fim = v_ini - 1
   WHERE posto_id = v_posto AND company_id = p_company_id AND deleted_at IS NULL AND vigencia_inicio < v_ini
     AND (vigencia_fim IS NULL OR vigencia_fim >= v_ini);
  UPDATE prod_posto_custo SET deleted_at = now(), deleted_by = auth.uid()
   WHERE posto_id = v_posto AND company_id = p_company_id AND deleted_at IS NULL AND vigencia_inicio >= v_ini;

  INSERT INTO prod_posto_custo (company_id, plant_id, posto_id, vigencia_inicio, mao_obra_mes, encargos_pct,
      energia_mes, energia_kwh_mes, energia_tarifa_kwh, agua_mes, vapor_mes, frio_mes, ar_comprimido_mes, gas_mes,
      manutencao_mes, depreciacao_mes, outros_mes, horas_operacao_mes, criado_por)
  VALUES (p_company_id, p_plant_id, v_posto, v_ini, v_ant.mao_obra_mes, COALESCE(v_ant.encargos_pct, 0),
      v_ant.energia_mes, v_ant.energia_kwh_mes, v_ant.energia_tarifa_kwh, v_ant.agua_mes, v_ant.vapor_mes, v_ant.frio_mes,
      v_ant.ar_comprimido_mes, v_ant.gas_mes,
      p_manutencao_mes, p_depreciacao_mes, p_outros_mes, p_horas_mes, auth.uid())
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'vigencia_inicio', v_ini);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_montar_custo_posto_salvar(uuid, uuid, uuid, numeric, numeric, numeric, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_montar_custo_posto_salvar(uuid, uuid, uuid, numeric, numeric, numeric, numeric) TO authenticated;

-- 3) RD-95: "?" das colunas, campos e indicadores novos (texto no banco; aditivo e idempotente)
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
SELECT * FROM (VALUES
  ('producao.montar.mo_rs_kg', '/dashboard/produtividade/montar', 'Montar produto', 'Mão de obra R$/kg do passo',
   'Nada: é calculado. É o custo de mão de obra do passo por peça dividido pelo kg da peça do produto.',
   'Compara passos de produtos com pesos diferentes e mostra quanto cada passo pesa no custo por quilo.',
   'R$ 0,49 por peça ÷ 7,87 kg = R$ 0,0624/kg', 'Aparece "—" quando falta o kg por peça do produto ou o tempo do passo.', 'industria', 300, 'publicado'),
  ('producao.montar.posto_rs_kg', '/dashboard/produtividade/montar', 'Montar produto', 'Posto R$/kg do passo',
   'Nada: é calculado a partir do custo do posto (toque na chave inglesa para informar).',
   'Mostra quanto a manutenção, a depreciação e os outros custos indiretos do posto pesam no quilo do produto, pela hora normal do posto × o tempo do passo.',
   'R$ 800/mês ÷ 176 h = R$ 4,55/h × 12 s ÷ 3600 = R$ 0,0152 por peça', 'Aparece "informar" quando o posto ainda não tem custo nem horas normais.', 'industria', 301, 'publicado'),
  ('producao.montar.posto_custos', '/dashboard/produtividade/montar', 'Montar produto', 'Custos do posto do passo',
   'Abra para informar, por mês, a manutenção, a depreciação, os outros custos indiretos e as horas normais de operação do posto deste passo.',
   'É o que leva o custo do posto (não só a mão de obra) para dentro do custo do produto, como pede o custeio por absorção.',
   'Serra fita: manutenção R$ 600, depreciação R$ 450, 176 horas', 'Lançar aqui energia, água ou frio: esses entram pela tela Utilidades, por medição.', 'industria', 302, 'publicado'),
  ('producao.montar.posto_manutencao', '/dashboard/produtividade/montar', 'Montar produto', 'Manutenção do mês (R$)',
   'Quanto a manutenção do equipamento deste posto custa por mês: peças, serviços, afiação, lubrificação. Use a média dos últimos meses.',
   'Entra no custo do produto como custo indireto de produção (CPC 16), dividido pelas horas normais do posto.',
   'R$ 600,00', 'Colocar a manutenção da fábrica inteira num posto só: reparta entre os postos que a usam.', 'industria', 303, 'publicado'),
  ('producao.montar.posto_depreciacao', '/dashboard/produtividade/montar', 'Montar produto', 'Depreciação do mês (R$)',
   'A depreciação mensal dos equipamentos e instalações deste posto, como está no controle do imobilizado da contabilidade.',
   'Leva o desgaste do equipamento para o custo do produto (Decreto 9.580/2018, art. 302 — confirme o critério com o contador).',
   'Máquina de R$ 54.000 em 10 anos = R$ 450,00 por mês', 'Usar o valor de compra inteiro: informe só a parcela do mês.', 'industria', 304, 'publicado'),
  ('producao.montar.posto_outros', '/dashboard/produtividade/montar', 'Montar produto', 'Outros custos indiretos do mês (R$)',
   'Outros custos da produção ligados a este posto: materiais de consumo (luvas, facas, lâminas), higienização, aluguel do equipamento.',
   'Completa o custo do posto. Despesa administrativa ou comercial NÃO entra aqui (fica na visão gerencial).',
   'R$ 150,00 de luvas e lâminas', 'Lançar aqui salário ou energia: salário vem do cargo e energia vem de Utilidades.', 'industria', 305, 'publicado'),
  ('producao.montar.posto_horas', '/dashboard/produtividade/montar', 'Montar produto', 'Horas normais de operação no mês',
   'Quantas horas o posto trabalha num mês normal (capacidade normal), não as horas de um mês fraco.',
   'Divide o custo do mês para achar o custo por hora do posto. Pela norma (CPC 16), a parada acima do normal não vai para o produto.',
   '22 dias × 8 h = 176 horas', 'Usar as horas de um mês parado: o custo por peça sobe e esconde a ociosidade.', 'industria', 306, 'publicado'),
  ('producao.montar.r_posto', '/dashboard/produtividade/montar', 'Montar produto', 'Custos do posto (indiretos)',
   'Nada: é a soma do custo do posto de todos os passos deste produto, por kg e por peça.',
   'Mostra o quanto manutenção, depreciação e outros custos indiretos somam ao custo do produto.',
   'R$ 0,0210/kg', 'Valor zero quando nenhum posto tem custo informado.', 'industria', 307, 'publicado'),
  ('producao.montar.r_conversao', '/dashboard/produtividade/montar', 'Montar produto', 'Custo de transformação',
   'Nada: é calculado. Mão de obra mais custos do posto, por kg e por peça.',
   'É o custo de transformar a origem neste produto, sem a matéria-prima. A matéria-prima e as utilidades completam o custo na tela Custo do produto.',
   'R$ 0,0624 + R$ 0,0210 = R$ 0,0834/kg', 'Comparar com o preço de venda sem somar a matéria-prima.', 'industria', 308, 'publicado'),
  ('producao.montar.posto_salvar', '/dashboard/produtividade/montar', 'Montar produto', 'Salvar custos do posto',
   'Grava os valores a partir do 1º dia deste mês. O mês anterior continua com o valor que tinha.',
   'Mantém o histórico mês a mês, para o fechamento de custos e para a contabilidade.',
   'Salvo em dezembro: vale de 01/12 em diante', 'Esperar o fim do mês para lançar: lance a média e ajuste quando fechar.', 'industria', 309, 'publicado')
) AS v(chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave);

-- 4) Blueprint vivo da Indústria: requisitos do CUSTEIO POR ABSORÇÃO (modelo aprovado pelo CEO 10/12), genéricos para qualquer
--    ramo industrial. Base legal citada e marcada "a confirmar com o contador" (RD-107). A tela 77 já sai atendida nesta PR no que
--    é desta fatia; o resto (tela 79) fica "ausente" até as próximas fatias. Idempotente pela chave única (vertical, tela_num, requisito).
INSERT INTO public.blueprint_tela_requisito (vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline, evidencia_baseline)
SELECT * FROM (VALUES
  ('industria', 77, 'Produção · Montar produto', '/dashboard/produtividade/montar',
   'Cada passo mostra o custo por peça E por kg da mão de obra e do posto; o custo do posto (manutenção, depreciação, outros indiretos) entra pela taxa/hora do posto (custo do mês ÷ horas normais) × tempo do passo, e nos passos comuns com o mesmo fator de divisão da origem',
   'kpi', 'essencial', 'atendido', 'fn_prod_montar_custo_posto + colunas Mão de obra R$/kg e Posto R$/kg; custeio por absorção fatia 1 (CEO 10/12)'),
  ('industria', 77, 'Produção · Montar produto', '/dashboard/produtividade/montar',
   'Os custos do posto do passo são informados por mês com vigência (histórico mês a mês, nada apagado) e a tela nunca expõe a mão de obra do posto',
   'funcao', 'essencial', 'atendido', 'fn_prod_montar_custo_posto_salvar: vigência a partir do 1º dia do mês, substituição soft com trilha, copia no servidor os demais campos'),
  ('industria', 79, 'Produção · Custo do produto', '/dashboard/produtividade/custo-produto',
   'Centros de custo de três tipos (produtivo, apoio à produção, administrativo/comercial); o custo do apoio (manutenção, caldeira, frio, qualidade, supervisão, almoxarifado) é rateado em degraus para os produtivos por direcionador (horas de OS, consumo, horas de mão de obra)',
   'funcao', 'essencial', 'ausente', 'Modelo aprovado pelo CEO 10/12 · CPC 16 (R1) itens 10-13 · a confirmar com o contador'),
  ('industria', 79, 'Produção · Custo do produto', '/dashboard/produtividade/custo-produto',
   'Três visões do mesmo custo: contábil por absorção (só custos de produção, capacidade normal — entregue à contabilidade), gerencial pleno (soma o rateio do administrativo e do comercial) e variável (margem de contribuição)',
   'kpi', 'essencial', 'ausente', 'Modelo aprovado pelo CEO 10/12 · CPC 16 (R1) item 16 (despesas administrativas e de venda fora do estoque)'),
  ('industria', 79, 'Produção · Custo do produto', '/dashboard/produtividade/custo-produto',
   'Coprodutos: o custo conjunto (matéria-prima e passos comuns) é dividido pelo peso ou pelo valor de venda relativo, à escolha da empresa; subproduto entra pelo valor realizável líquido',
   'funcao', 'essencial', 'ausente', 'Modelo aprovado pelo CEO 10/12 · CPC 16 (R1) item 14 · a confirmar com o contador'),
  ('industria', 79, 'Produção · Custo do produto', '/dashboard/produtividade/custo-produto',
   'Ociosidade separada: horas normais × horas usadas por posto; o custo fixo não absorvido vai para o resultado do mês e aparece à parte, ligado ao BI de gargalos e ociosidade',
   'kpi', 'essencial', 'ausente', 'Modelo aprovado pelo CEO 10/12 · CPC 16 (R1) item 13'),
  ('industria', 79, 'Produção · Custo do produto', '/dashboard/produtividade/custo-produto',
   'Fechamento mensal de custos travado, com critérios versionados e relatório para a contabilidade (custo por centro, bases de rateio, custo unitário por kg e por peça, estoque valorizado, ociosidade), exportável e com trilha',
   'funcao', 'essencial', 'ausente', 'Modelo aprovado pelo CEO 10/12 · Decreto 9.580/2018 art. 302 · RD-107 trilha'),
  ('industria', 79, 'Produção · Custo do produto', '/dashboard/produtividade/custo-produto',
   'Critérios de custeio são parâmetros com a base legal citada (CPC 16 R1, Decreto 9.580/2018 art. 302) e aparecem marcados "a confirmar com o contador" até a validação; nenhum número legal cravado no código',
   'funcao', 'essencial', 'ausente', 'RD-107 · modelo aprovado pelo CEO 10/12')
) AS v(vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline, evidencia_baseline)
WHERE NOT EXISTS (SELECT 1 FROM public.blueprint_tela_requisito r WHERE r.vertical = v.vertical AND r.tela_num = v.tela_num AND r.requisito = v.requisito);
