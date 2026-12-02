-- Produtividade · Ficha de tempos do produto (Frioeste C, CEO 02/12). O cronômetro existia, mas escondido, sem origem
-- (bola com/sem alcatra dão tempos diferentes) e o tempo medido nunca virava padrão (Mapa/Indicadores ficavam "a medir").
-- Esta migration (ADITIVA):
--   1) prod_tarefa_tempo.origem_produto_id + prod_tempo_padrao.origem_produto_id (de qual origem veio a medição/padrão);
--   2) prod_cargo.funcao_mao_obra_id → liga o cargo de produção à ficha do RH (custo/hora), sem 3º cadastro de função;
--   3) cronômetro e "tempo padrão do medido" passam a agrupar por posto × produto × ORIGEM (sem origem = atual);
--   4) fn_prod_tempo_padrao_aprovar: aprova o padrão cronometrado (gestor/MASTER), com rastro em audit_log_global;
--   5) fn_prod_ficha_tempos / fn_prod_produto_buscar: dados da nova tela (rota de postos, amostras, padrão, custo/kg).
-- Núcleo de produção → revisão do Eng. Chefe.

-- 1) origem da medição e do padrão
ALTER TABLE public.prod_tarefa_tempo ADD COLUMN IF NOT EXISTS origem_produto_id uuid REFERENCES public.prod_produto(id);
ALTER TABLE public.prod_tempo_padrao ADD COLUMN IF NOT EXISTS origem_produto_id uuid REFERENCES public.prod_produto(id);
-- 2) cargo de produção ↔ função do RH (custo/hora vem da ficha do RH; nunca um terceiro cadastro de função)
ALTER TABLE public.prod_cargo ADD COLUMN IF NOT EXISTS funcao_mao_obra_id uuid REFERENCES public.erp_funcao_mao_obra(id);

-- 3a) cronômetro aceita a origem (recria a assinatura — DROP+CREATE do mesmo nome é aditivo pela RD-97)
DROP FUNCTION IF EXISTS public.fn_prod_tarefa_cronometro_salvar(uuid, uuid, uuid, numeric, numeric, text, numeric);
CREATE OR REPLACE FUNCTION public.fn_prod_tarefa_cronometro_salvar(
  p_company_id uuid, p_plant_id uuid, p_tarefa_id uuid, p_tempo_seg numeric,
  p_qtd_pecas numeric DEFAULT 1, p_observacao text DEFAULT NULL::text, p_peso_kg numeric DEFAULT NULL::numeric,
  p_origem_produto_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_cap numeric; v_n integer; v_media numeric; v_media_kg numeric; v_n_kg integer;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  IF NOT EXISTS (SELECT 1 FROM public.prod_tarefa t WHERE t.id = p_tarefa_id AND t.company_id = p_company_id AND t.plant_id = p_plant_id) THEN
    RAISE EXCEPTION 'tarefa_nao_encontrada';
  END IF;
  IF p_tempo_seg IS NULL OR p_tempo_seg <= 0 THEN RAISE EXCEPTION 'tempo_invalido'; END IF;
  IF coalesce(p_qtd_pecas, 1) <= 0 THEN RAISE EXCEPTION 'pecas_invalido'; END IF;
  IF p_peso_kg IS NOT NULL AND p_peso_kg <= 0 THEN RAISE EXCEPTION 'peso_invalido'; END IF;
  IF p_origem_produto_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.prod_produto p WHERE p.id = p_origem_produto_id AND p.company_id = p_company_id AND p.plant_id = p_plant_id) THEN
    RAISE EXCEPTION 'origem_invalida';
  END IF;

  INSERT INTO public.prod_tarefa_tempo (company_id, plant_id, tarefa_id, tempo_seg, qtd_pecas, observacao, peso_kg, origem_produto_id)
  VALUES (p_company_id, p_plant_id, p_tarefa_id, p_tempo_seg, coalesce(p_qtd_pecas, 1), nullif(btrim(p_observacao), ''), p_peso_kg, p_origem_produto_id);

  SELECT count(*), avg(seg_por_peca) INTO v_n, v_media FROM public.prod_tarefa_tempo WHERE tarefa_id = p_tarefa_id;
  SELECT count(*) FILTER (WHERE seg_por_kg IS NOT NULL), avg(seg_por_kg) INTO v_n_kg, v_media_kg FROM public.prod_tarefa_tempo WHERE tarefa_id = p_tarefa_id;
  v_cap := round(3600.0 / v_media, 1);

  UPDATE public.prod_tarefa SET
    cap_hora = v_cap, unidade_cap = coalesce(nullif(unidade_cap, ''), 'peças/h'),
    estado = CASE WHEN v_n >= 3 THEN 'valida' ELSE estado END, updated_at = now()
  WHERE id = p_tarefa_id AND company_id = p_company_id AND plant_id = p_plant_id;

  RETURN jsonb_build_object('ok', true, 'cap_hora', v_cap, 'n_medicoes', v_n,
    'seg_por_peca_medio', round(v_media, 1),
    'seg_por_kg_medio', CASE WHEN v_media_kg IS NULL THEN NULL ELSE round(v_media_kg, 2) END,
    'n_medicoes_kg', coalesce(v_n_kg, 0));
END $function$;
REVOKE ALL ON FUNCTION public.fn_prod_tarefa_cronometro_salvar(uuid, uuid, uuid, numeric, numeric, text, numeric, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_tarefa_cronometro_salvar(uuid, uuid, uuid, numeric, numeric, text, numeric, uuid) TO authenticated, service_role;

-- 3b) tempo padrão do medido: agrupa por posto × produto × ORIGEM
DROP FUNCTION IF EXISTS public.fn_prod_tempo_padrao_do_medido(uuid, uuid, uuid, uuid);
CREATE OR REPLACE FUNCTION public.fn_prod_tempo_padrao_do_medido(
  p_company_id uuid, p_plant_id uuid, p_posto_id uuid DEFAULT NULL::uuid, p_produto_id uuid DEFAULT NULL::uuid,
  p_origem_produto_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_grupos integer := 0; v_inseridos integer := 0; v_atualizados integer := 0; r record;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  FOR r IN
    SELECT fe.posto_id, f.produto_id, tt.origem_produto_id,
           round(avg(tt.seg_por_kg) / 60.0, 4) AS media_min_kg, count(*) AS n
      FROM public.prod_tarefa_tempo tt
      JOIN public.prod_tarefa       t  ON t.id  = tt.tarefa_id
      JOIN public.prod_fluxo_etapa  fe ON fe.id = t.etapa_id
      JOIN public.prod_fluxo        f  ON f.id  = fe.fluxo_id
     WHERE tt.company_id = p_company_id AND tt.plant_id = p_plant_id AND tt.seg_por_kg IS NOT NULL
       AND (p_posto_id   IS NULL OR fe.posto_id = p_posto_id)
       AND (p_produto_id IS NULL OR f.produto_id = p_produto_id)
       AND (p_origem_produto_id IS NULL OR tt.origem_produto_id = p_origem_produto_id)
     GROUP BY fe.posto_id, f.produto_id, tt.origem_produto_id
    HAVING round(avg(tt.seg_por_kg) / 60.0, 4) > 0
  LOOP
    v_grupos := v_grupos + 1;
    UPDATE public.prod_tempo_padrao
       SET tempo = r.media_min_kg, updated_at = now()
     WHERE company_id = p_company_id AND plant_id = p_plant_id AND posto_id = r.posto_id
       AND produto_id IS NOT DISTINCT FROM r.produto_id
       AND origem_produto_id IS NOT DISTINCT FROM r.origem_produto_id
       AND origem = 'cronometrado' AND unidade_tempo = 'min_por_kg' AND vigencia_fim IS NULL;
    IF FOUND THEN v_atualizados := v_atualizados + 1;
    ELSE
      INSERT INTO public.prod_tempo_padrao (company_id, plant_id, posto_id, produto_id, origem_produto_id, tempo, unidade_tempo, origem, vigencia_inicio)
      VALUES (p_company_id, p_plant_id, r.posto_id, r.produto_id, r.origem_produto_id, r.media_min_kg, 'min_por_kg', 'cronometrado', current_date);
      v_inseridos := v_inseridos + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'grupos', v_grupos, 'inseridos', v_inseridos, 'atualizados', v_atualizados);
END $function$;
REVOKE ALL ON FUNCTION public.fn_prod_tempo_padrao_do_medido(uuid, uuid, uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_tempo_padrao_do_medido(uuid, uuid, uuid, uuid, uuid) TO authenticated, service_role;

-- 4) Aprovar como tempo padrão (posto × produto × origem) — só gestor/MASTER; rastro em audit_log_global.
CREATE OR REPLACE FUNCTION public.fn_prod_tempo_padrao_aprovar(
  p_company_id uuid, p_plant_id uuid, p_posto_id uuid, p_produto_id uuid DEFAULT NULL::uuid, p_origem_produto_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_n integer; v_res jsonb;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  -- gestor/MASTER da empresa (serviço = auth.uid() nulo)
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() AND NOT EXISTS (
      SELECT 1 FROM public.user_companies uc WHERE uc.user_id = auth.uid() AND uc.company_id = p_company_id
        AND uc.role IN ('owner','socio','diretor','gerente','admin','adm','acesso_total','gestor_producao','producao','supervisor')) THEN
    RAISE EXCEPTION 'Só gestor de produção, supervisor ou MASTER aprova o tempo padrão.' USING ERRCODE = '42501';
  END IF;
  SELECT count(*) INTO v_n
    FROM public.prod_tarefa_tempo tt
    JOIN public.prod_tarefa t ON t.id = tt.tarefa_id
    JOIN public.prod_fluxo_etapa fe ON fe.id = t.etapa_id
    JOIN public.prod_fluxo f ON f.id = fe.fluxo_id
   WHERE tt.company_id = p_company_id AND tt.plant_id = p_plant_id AND tt.seg_por_kg IS NOT NULL
     AND fe.posto_id = p_posto_id
     AND (p_produto_id IS NULL OR f.produto_id = p_produto_id)
     AND (p_origem_produto_id IS NULL OR tt.origem_produto_id = p_origem_produto_id);
  IF coalesce(v_n, 0) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Sem medições com peso para este posto/produto/origem — meça pelo menos uma amostra com peso (kg).');
  END IF;
  v_res := public.fn_prod_tempo_padrao_do_medido(p_company_id, p_plant_id, p_posto_id, p_produto_id, p_origem_produto_id);
  INSERT INTO public.audit_log_global (company_id, user_id, tabela, registro_id, acao, valor_novo)
  VALUES (p_company_id, auth.uid(), 'prod_tempo_padrao', p_posto_id::text, 'aprovar_padrao_cronometrado',
          jsonb_build_object('posto_id', p_posto_id, 'produto_id', p_produto_id, 'origem_produto_id', p_origem_produto_id, 'n_amostras', v_n, 'resultado', v_res));
  RETURN jsonb_build_object('ok', true, 'n_amostras', v_n) || v_res;
END $function$;
REVOKE ALL ON FUNCTION public.fn_prod_tempo_padrao_aprovar(uuid, uuid, uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_tempo_padrao_aprovar(uuid, uuid, uuid, uuid, uuid) TO authenticated, service_role;

-- 5a) Busca de produto (picker da tela) — acabado/intermediário, por código ou nome.
CREATE OR REPLACE FUNCTION public.fn_prod_produto_buscar(p_company_id uuid, p_plant_id uuid, p_termo text DEFAULT NULL::text)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_termo text := nullif(btrim(coalesce(p_termo, '')), '');
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  RETURN (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', p.id, 'codigo', p.codigo, 'nome', p.nome, 'papel', p.papel) ORDER BY p.codigo), '[]'::jsonb)
          FROM (SELECT p.id, p.codigo, p.nome, p.papel FROM public.prod_produto p
                 WHERE p.company_id = p_company_id AND p.plant_id = p_plant_id AND p.ativo
                   AND p.papel IN ('acabado', 'intermediario')
                   AND (v_termo IS NULL OR p.nome ILIKE '%' || v_termo || '%' OR p.codigo ILIKE '%' || v_termo || '%')
                 ORDER BY p.codigo LIMIT 30) p);
END $function$;
REVOKE ALL ON FUNCTION public.fn_prod_produto_buscar(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_produto_buscar(uuid, uuid, text) TO authenticated, service_role;

-- 5b) Dados da ficha de tempos de um produto (+origem): rota de postos, amostras, padrão vigente e custo/kg.
CREATE OR REPLACE FUNCTION public.fn_prod_ficha_tempos(p_company_id uuid, p_plant_id uuid, p_produto_id uuid, p_origem_produto_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_prod jsonb; v_origens jsonb; v_fluxo record; v_postos jsonb;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  SELECT jsonb_build_object('id', p.id, 'codigo', p.codigo, 'nome', p.nome, 'papel', p.papel) INTO v_prod
    FROM public.prod_produto p WHERE p.id = p_produto_id AND p.company_id = p_company_id AND p.plant_id = p_plant_id;
  IF v_prod IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Produto não encontrado nesta planta.'); END IF;

  -- origens possíveis (da estrutura): de qual origem este produto é feito, com o rendimento padrão
  SELECT COALESCE(jsonb_agg(DISTINCT jsonb_build_object('origem_produto_id', e.origem_produto_id, 'codigo', o.codigo, 'nome', o.nome,
            'rendimento_pct', e.rendimento_padrao_pct, 'estrutura_id', e.id)), '[]'::jsonb) INTO v_origens
    FROM public.prod_estrutura e JOIN public.prod_produto o ON o.id = e.origem_produto_id
   WHERE e.company_id = p_company_id AND e.plant_id = p_plant_id AND e.produto_id = p_produto_id AND e.ativo;

  -- fluxo que faz este produto (não arquivado). Pode não existir (a tela oferece ligar um fluxo).
  SELECT f.id, f.nome INTO v_fluxo FROM public.prod_fluxo f
   WHERE f.company_id = p_company_id AND f.plant_id = p_plant_id AND f.produto_id = p_produto_id AND f.deleted_at IS NULL AND f.ativo
   ORDER BY f.ordem LIMIT 1;

  IF v_fluxo.id IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'produto', v_prod, 'origens', v_origens, 'fluxo', NULL, 'postos', '[]'::jsonb);
  END IF;

  SELECT COALESCE(jsonb_agg(x ORDER BY (x->>'ordem')::int), '[]'::jsonb) INTO v_postos FROM (
    SELECT jsonb_build_object(
      'etapa_id', fe.id, 'ordem', fe.ordem, 'posto_id', po.id, 'posto_numero', po.numero, 'posto_nome', COALESCE(NULLIF(btrim(po.atividade), ''), po.numero),
      'tarefa_id', (SELECT t.id FROM public.prod_tarefa t WHERE t.etapa_id = fe.id AND t.ativo ORDER BY t.ordem LIMIT 1),
      'cargo_id', po.cargo_id, 'cargo_nome', (SELECT cg.nome FROM public.prod_cargo cg WHERE cg.id = po.cargo_id),
      'amostras', ag.n, 'media_seg_peca', ag.media_seg_peca, 'media_seg_kg', ag.media_seg_kg,
      'kg_h_homem', CASE WHEN ag.media_seg_kg > 0 THEN round(3600.0 / ag.media_seg_kg, 1) END,
      'desvio_seg_kg', ag.desvio_seg_kg, 'outliers', ag.outliers,
      'padrao', (SELECT jsonb_build_object('tempo', tp.tempo, 'unidade', tp.unidade_tempo, 'origem', tp.origem, 'vigencia_inicio', tp.vigencia_inicio)
                   FROM public.prod_tempo_padrao tp WHERE tp.company_id = p_company_id AND tp.plant_id = p_plant_id
                     AND tp.posto_id = po.id AND tp.produto_id IS NOT DISTINCT FROM p_produto_id
                     AND tp.origem_produto_id IS NOT DISTINCT FROM p_origem_produto_id AND tp.vigencia_fim IS NULL
                   ORDER BY tp.vigencia_inicio DESC LIMIT 1),
      'custo_hora', cst.custo_hora, 'custo_hora_motivo', cst.motivo,
      'custo_kg', CASE WHEN ag.media_seg_kg > 0 AND cst.custo_hora IS NOT NULL THEN round((ag.media_seg_kg / 3600.0) * cst.custo_hora, 4) END
    ) x
    FROM public.prod_fluxo_etapa fe
    JOIN public.prod_posto po ON po.id = fe.posto_id
    LEFT JOIN LATERAL (
      SELECT count(*) AS n, round(avg(tt.seg_por_peca), 1) AS media_seg_peca,
             round(avg(tt.seg_por_kg) FILTER (WHERE tt.seg_por_kg IS NOT NULL), 2) AS media_seg_kg,
             round(stddev_samp(tt.seg_por_kg) FILTER (WHERE tt.seg_por_kg IS NOT NULL), 2) AS desvio_seg_kg,
             (SELECT count(*) FROM public.prod_tarefa_tempo z JOIN public.prod_tarefa zt ON zt.id = z.tarefa_id
               WHERE zt.etapa_id = fe.id AND z.seg_por_kg IS NOT NULL
                 AND (p_origem_produto_id IS NULL OR z.origem_produto_id = p_origem_produto_id)
                 AND abs(z.seg_por_kg - (SELECT avg(z2.seg_por_kg) FROM public.prod_tarefa_tempo z2 JOIN public.prod_tarefa zt2 ON zt2.id = z2.tarefa_id WHERE zt2.etapa_id = fe.id AND z2.seg_por_kg IS NOT NULL AND (p_origem_produto_id IS NULL OR z2.origem_produto_id = p_origem_produto_id)))
                     > 2 * COALESCE((SELECT stddev_samp(z3.seg_por_kg) FROM public.prod_tarefa_tempo z3 JOIN public.prod_tarefa zt3 ON zt3.id = z3.tarefa_id WHERE zt3.etapa_id = fe.id AND z3.seg_por_kg IS NOT NULL AND (p_origem_produto_id IS NULL OR z3.origem_produto_id = p_origem_produto_id)), 0)) AS outliers
        FROM public.prod_tarefa_tempo tt JOIN public.prod_tarefa t ON t.id = tt.tarefa_id
       WHERE t.etapa_id = fe.id AND (p_origem_produto_id IS NULL OR tt.origem_produto_id = p_origem_produto_id)
    ) ag ON true
    LEFT JOIN LATERAL (
      SELECT CASE WHEN cg.funcao_mao_obra_id IS NULL THEN NULL ELSE (public.fn_funcao_custo_hora(cg.funcao_mao_obra_id)->>'custo_hora')::numeric END AS custo_hora,
             CASE WHEN po.cargo_id IS NULL THEN 'Posto sem cargo definido: defina o cargo do posto para calcular o R$/kg.'
                  WHEN cg.funcao_mao_obra_id IS NULL THEN 'Sem custo/hora: o cargo "' || COALESCE(cg.nome, '—') || '" não está ligado a uma função do RH.'
                  WHEN (public.fn_funcao_custo_hora(cg.funcao_mao_obra_id)->>'custo_hora') IS NULL THEN 'Sem custo/hora: a função do RH ligada ao cargo "' || COALESCE(cg.nome, '—') || '" não tem ficha conferida.'
                  ELSE NULL END AS motivo
        FROM (SELECT 1) _ LEFT JOIN public.prod_cargo cg ON cg.id = po.cargo_id
    ) cst ON true
    WHERE fe.fluxo_id = v_fluxo.id AND fe.deleted_at IS NULL
  ) q;

  RETURN jsonb_build_object('ok', true, 'produto', v_prod, 'origens', v_origens,
    'fluxo', jsonb_build_object('id', v_fluxo.id, 'nome', v_fluxo.nome), 'postos', v_postos);
END $function$;
REVOKE ALL ON FUNCTION public.fn_prod_ficha_tempos(uuid, uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_ficha_tempos(uuid, uuid, uuid, uuid) TO authenticated, service_role;

-- 6) Menu + system_screens + ajuda da nova tela /dashboard/produtividade/ficha-tempos
INSERT INTO public.module_catalog (id, nome, rota, grupo, subgrupo, icone, ordem, ativo, is_shared, ramos_aplicaveis, surface_in_groups) VALUES
  ('produtividade_ficha_tempos', 'Ficha de tempos', '/dashboard/produtividade/ficha-tempos', 'industrial', 'produtividade', 'Timer', 209, true, true, ARRAY['bovinos']::text[], ARRAY[]::text[])
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.system_screens
  (id, rota, area, titulo, descricao_funcional, modulo, estado_real, prioridade_monitoramento, rpcs_chamadas, auditavel_robo, motivo_nao_auditavel)
VALUES
  ('prod_ficha_tempos', '/dashboard/produtividade/ficha-tempos', 'industria',
   'Ficha de tempos do produto', 'Entra pelo produto final → origem → rota de postos; cronômetro (com origem) por posto, aprovar como tempo padrão (posto × produto × origem), rendimento e R$/kg de mão de obra (seg/kg × custo/hora do cargo, vindo da ficha do RH).', 'produtividade',
   'pronto', 'alta', ARRAY['fn_prod_produto_buscar','fn_prod_ficha_tempos','fn_prod_tarefa_cronometro_salvar','fn_prod_tempo_padrao_aprovar','fn_prod_tarefa_salvar','fn_prod_fluxo_salvar','fn_prod_estrutura_salvar']::text[], false, 'Medição por planta do cliente; depende de empresa/planta e de dados reais de produção.')
ON CONFLICT (id) DO UPDATE SET
  rota = EXCLUDED.rota, titulo = EXCLUDED.titulo, descricao_funcional = EXCLUDED.descricao_funcional,
  modulo = EXCLUDED.modulo, estado_real = EXCLUDED.estado_real, prioridade_monitoramento = EXCLUDED.prioridade_monitoramento,
  rpcs_chamadas = EXCLUDED.rpcs_chamadas, auditavel_robo = EXCLUDED.auditavel_robo, motivo_nao_auditavel = EXCLUDED.motivo_nao_auditavel,
  atualizado_em = now();

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, 'Ficha de tempos', v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/produtividade/ficha-tempos', 'industria', 'publicado'
FROM (VALUES
  ('produtividade.ficha_tempos.produto', 'Produto', 'Escolha o produto final que você vai medir (ex.: coxão mole).', 'A medição e o tempo padrão são por produto; tudo parte daqui.', 'COXÃO MOLE RESF CXG', 'Medir no produto errado.', 10),
  ('produtividade.ficha_tempos.origem', 'Origem', 'De qual origem este produto veio (ex.: bola sem alcatra × com alcatra). Origens diferentes têm tempos diferentes.', 'Separa o tempo padrão por origem — o coxão mole da bola sem alcatra não demora o mesmo que o da com alcatra.', 'Bola sem alcatra', 'Somar origens diferentes num tempo só.', 20),
  ('produtividade.ficha_tempos.rendimento', 'Rendimento padrão %', 'Quanto deste produto sai de 100 kg da origem.', 'Base do rendimento origem → corte usado nos cálculos.', '18', 'Informar o peso em vez do percentual.', 30),
  ('produtividade.ficha_tempos.medir', 'Medir', 'Abre o cronômetro para registrar uma amostra de tempo no posto.', 'Cada amostra alimenta a média que vira o tempo padrão.', 'Medir 5 ciclos no Posto 66', 'Medir um ciclo só e aprovar o padrão.', 40),
  ('produtividade.ficha_tempos.cronometro', 'Tempo (segundos)', 'Cronometre com Iniciar/Parar ou digite os segundos do ciclo.', 'É o tempo de um ciclo de trabalho no posto.', '42', 'Somar vários ciclos num tempo só.', 50),
  ('produtividade.ficha_tempos.pecas', 'Peças', 'Quantas peças foram feitas nesse tempo.', 'Calcula o segundos por peça.', '1', 'Deixar zero.', 60),
  ('produtividade.ficha_tempos.peso', 'Peso (kg)', 'O peso do que foi produzido no ciclo. Sem peso, não há seg/kg.', 'O seg/kg é a base do tempo padrão e do R$/kg.', '12,5', 'Esquecer o peso e não conseguir aprovar o padrão.', 70),
  ('produtividade.ficha_tempos.aprovar_padrao', 'Aprovar como tempo padrão', 'Transforma a média medida no tempo padrão vigente (posto × produto × origem).', 'Depois disso o Mapa e os Indicadores leem este tempo (deixa de ser "a medir"). Só gestor/MASTER.', 'Aprovar com 8 amostras', 'Aprovar com poucas amostras ou outliers não revisados.', 80),
  ('produtividade.ficha_tempos.custo_kg', 'R$/kg (mão de obra)', 'Custo de mão de obra por kg no posto: seg/kg × custo/hora do cargo.', 'Mostra o custo real do corte; o custo/hora vem da ficha do RH do cargo.', 'R$ 0,38/kg', 'Esperar o R$/kg sem o cargo ter ficha no RH.', 90),
  ('produtividade.ficha_tempos.ligar_fluxo', 'Ligar rota', 'Escolhe o fluxo onde este produto é feito, ligando a rota de postos ao produto.', 'Sem rota ligada não há postos para medir.', 'Desossa traseiro', 'Ligar o fluxo errado ao produto.', 100)
) AS v(chave, rotulo, o_que, para_que, exemplo, erro, ordem)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
