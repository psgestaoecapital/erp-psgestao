-- RH · Folha do Domínio (Recibo + Encargos) — gravar o Recibo com custo, aplicar ao cadastro e às
-- fichas, e carga do ano pelo RH (vários meses). ADITIVA: só colunas novas, funções novas e ajuda nova.
-- Depende da fundação (#7545, 20261206013000: colunas do recibo em folha_competencia/folha_verba,
-- compliance_funcionarios.cbo) e do núcleo do leitor (#7548).
--
-- O que muda (spec Eng. Chefe 04/12, #7672):
--  1) CUSTO: a linha NOVA do Recibo nasce com remuneracao = total de vencimentos e
--     total_geral = vencimentos × (1 + (encargos_pct − 8)/100) + FGTS real do mês (o encargos_pct de
--     rh_parametro_custo já inclui 8% de FGTS; sem parâmetro → 36,8% provisório), marcada custo_estimado = true. Linha que JÁ tem Encargos
--     (custo real) NÃO tem remuneracao/total_geral tocados. O Encargos depois sobrescreve e desmarca.
--     Tudo em fn_rh_folha_recibo_gravar (INSERT … ON CONFLICT DO UPDATE de colunas explícitas).
--  2) ORIGEM: fn_rh_folha_aplicar não filtra mais por origem (o último upload troca a origem da
--     linha): lê quem tem salario_base ou total_vencimentos.
--  3) MASCARADO: salario_base = COALESCE(novo, atual); sem salário base não cria ficha → 'mascarados'.
--  4) FICHA POR PESSOA: cada fn_mao_obra_ficha_salvar num BEGIN…EXCEPTION; erro vai para 'falhas'.
--  7) Cadastro/ficha só pelo mês MAIS RECENTE: compliance_funcionarios.folha_aplicada_em; aplica só
--     se competência ≥ folha_aplicada_em (subir janeiro depois de novembro não volta o salário).
--  9) Seções (Folha Mensal, 13º Salário, Adiantamento 13º) com as mesmas matrículas SOMAM no mês:
--     totais por seção em folha_competencia.recibo_secoes; reenviar a mesma seção substitui só ela.
-- Segurança/LGPD: funções SECURITY DEFINER com fn__guarda_empresa + fn__mao_obra_exige_gestor
-- (só gestor/RH/diretoria); EXECUTE só a authenticated; nunca anon/PUBLIC. Banco/agência/conta
-- nunca chegam aqui. Nunca inativa ninguém.

-- 0. Colunas novas (aditivas, idempotentes) ------------------------------------------------------
ALTER TABLE public.folha_competencia ADD COLUMN IF NOT EXISTS custo_estimado boolean NOT NULL DEFAULT false;
ALTER TABLE public.folha_competencia ADD COLUMN IF NOT EXISTS recibo_secoes jsonb;
ALTER TABLE public.folha_verba       ADD COLUMN IF NOT EXISTS secao text;
ALTER TABLE public.compliance_funcionarios ADD COLUMN IF NOT EXISTS folha_aplicada_em date;

COMMENT ON COLUMN public.folha_competencia.custo_estimado IS
  'true = custo (total_geral) estimado pelo Recibo (vencimentos + FGTS + INSS patronal estimado); o Encargos da Empresa grava o real e desmarca.';
COMMENT ON COLUMN public.folha_competencia.recibo_secoes IS
  'Totais do Recibo por seção do cálculo ({"Folha Mensal": {...}, "13º Salário": {...}}); as colunas de total são a soma das seções.';
COMMENT ON COLUMN public.folha_verba.secao IS 'Seção do cálculo da verba (Folha Mensal, 13º Salário, Adiantamento 13º). NULL = Folha Mensal.';
COMMENT ON COLUMN public.compliance_funcionarios.folha_aplicada_em IS
  'Competência da folha que atualizou o cadastro por último; folha mais antiga não sobrescreve o cadastro.';

-- 1. Ajuda (RD-95) dos elementos da tela de folha (Recibo e carga do ano) -------------------------
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('industrial.folha.recibo.preview', '/dashboard/industrial/folha', 'Folha de Pagamento',
   'Prévia do recibo lido',
   'Confira a competência, o nº de funcionários e os totais antes de confirmar.',
   'Mostra o que será gravado do Recibo de Pagamento: competência, nº de recibos (já sem a 2ª via), total de vencimentos, descontos e líquido, além de divergências de conferência e quem não casou com o cadastro.',
   'Novembro/2026 · 163 funcionários · vencimentos R$ 519.782,98.',
   'Totais mascarados ("*********") no arquivo aparecem como "sem valor" — reexporte o recibo sem máscara para conferir.',
   'industrial', 20, 'publicado'),
  ('industrial.folha.recibo.aplicar', '/dashboard/industrial/folha', 'Folha de Pagamento',
   'Confirmar e aplicar ao cadastro',
   'Clique para gravar a folha e atualizar o cadastro e as fichas de custo.',
   'Grava o recibo na competência e, com a folha do mês mais recente, atualiza o cadastro de cada funcionário (salário base, cargo, CBO) e cria a ficha de custo de quem ainda não tem. Pró-labore (sócios) e quem já tem ficha são preservados; ninguém é inativado.',
   'Confirmar → 156 cadastros atualizados · fichas de custo criadas para quem tem função.',
   'Sem acesso de gestor/RH o sistema recusa — fale com o RH ou a diretoria.',
   'industrial', 21, 'publicado'),
  ('industrial.folha.custo.remuneracao', '/dashboard/industrial/folha', 'Folha de Pagamento',
   'Salário base × remuneração',
   'Apenas leitura: compara o salário base com a remuneração total do mês.',
   'O salário base é o piso do cargo; a remuneração é tudo que o funcionário recebeu no mês (base + adicionais + extras). O custo da empresa parte da remuneração, não do salário base.',
   'Salário base R$ 2.000,00 · remuneração do mês R$ 2.730,00.',
   'Confundir salário base com custo total — o custo inclui encargos (FGTS, INSS patronal).',
   'industrial', 22, 'publicado'),
  ('industrial.folha.recibo.nao_casados', '/dashboard/industrial/folha', 'Folha de Pagamento',
   'Recibos sem cadastro',
   'Apenas leitura: quem está no recibo e não foi achado no cadastro de funcionários.',
   'A matrícula é comparada pelo número (01191 = 1191) e, sem matrícula, pelo nome. Sócios com pró-labore costumam não ter ficha CLT — eles não ganham ficha de custo.',
   '7 do recibo não casaram: sócios/administradores (pró-labore).',
   'Cadastrar o sócio como funcionário CLT só para casar o recibo.',
   'industrial', 23, 'publicado'),
  ('industrial.folha.recibo.ativos_sem_folha', '/dashboard/industrial/folha', 'Folha de Pagamento',
   'Ativos sem recibo no mês',
   'Apenas leitura: funcionários ativos no cadastro que não aparecem no recibo deste mês.',
   'Ajuda a achar desligados que continuam ativos ou afastados. O sistema só lista — nunca inativa ninguém sozinho.',
   '73 ativos sem recibo em 11/2026.',
   'Achar que o sistema vai desligar essas pessoas: a decisão é do RH.',
   'industrial', 24, 'publicado'),
  ('industrial.folha.custo_estimado', '/dashboard/industrial/folha', 'Folha de Pagamento',
   'Custo estimado',
   'Apenas leitura: o mês tem custo estimado pelo Recibo, ainda sem o Encargos da Empresa.',
   'Sem o Encargos, o custo do mês é vencimentos + FGTS real do recibo + os demais encargos estimados pelo percentual da empresa, sem contar o FGTS duas vezes (36,8% provisório quando não há parâmetro). Ao subir o Encargos do mesmo mês, o custo real substitui o estimado.',
   '11/2026 · R$ 900.000,00 · estimado.',
   'Usar o custo estimado como definitivo — suba o Encargos do mês para fechar.',
   'industrial', 25, 'publicado'),
  ('industrial.folha.lote.arquivos', '/dashboard/industrial/folha', 'Folha de Pagamento',
   'Vários arquivos de uma vez',
   'Escolha um ou vários arquivos (Recibo e/ou Encargos, de meses diferentes).',
   'O mês de cada arquivo é lido do próprio arquivo. Os arquivos sobem um por vez, com barra de progresso. Arquivo repetido (mesmo tipo e mês) é avisado e só um é usado.',
   'Recibo jan…nov + Encargos mar…out de 2026, todos juntos.',
   'Renomear o arquivo achando que isso muda o mês — vale o mês escrito dentro dele.',
   'industrial', 26, 'publicado'),
  ('industrial.folha.lote.previa', '/dashboard/industrial/folha', 'Folha de Pagamento',
   'Prévia por mês',
   'Confira cada mês antes de confirmar: tipo, nº de funcionários, totais e situação.',
   'Mostra, por mês: Recibo (vencimentos e líquido), Encargos (total geral), se o mês é novo, substitui o que já existe ou mescla com o outro tipo, e a conferência entre o total de vencimentos do Recibo e a remuneração do Encargos.',
   '11/2026 · Recibo · 163 func · venc R$ 519.782,98 · mescla.',
   'Ignorar o alerta de mês faltando — o custo do ano fica com buraco.',
   'industrial', 27, 'publicado'),
  ('industrial.folha.lote.conferencia', '/dashboard/industrial/folha', 'Folha de Pagamento',
   'Conferência Recibo × Encargos',
   'Apenas leitura: diferença % entre Σ vencimentos do Recibo e Σ remuneração do Encargos do mesmo mês.',
   'Os dois relatórios saem da mesma folha; diferença grande indica arquivo de outro mês, seção faltando (13º) ou filtro diferente na exportação. Não bloqueia a gravação.',
   'Recibo R$ 519.782,98 × Encargos R$ 520.100,00 → 0,1%.',
   'Comparar com o total geral do Encargos (que já inclui encargos) em vez da remuneração.',
   'industrial', 28, 'publicado'),
  ('industrial.folha.lote.confirmar', '/dashboard/industrial/folha', 'Folha de Pagamento',
   'Confirmar tudo / confirmar o mês',
   'Confirme todos os meses de uma vez ou só um mês.',
   'Grava do mês mais antigo para o mais novo e, no fim, atualiza o cadastro e as fichas UMA vez, com o mês mais recente. Meses antigos ficam só no histórico de custo.',
   'Confirmar tudo → 11 meses gravados · cadastro pela folha de 11/2026.',
   'Fechar a tela antes da barra chegar ao fim — os meses que faltarem não são gravados.',
   'industrial', 29, 'publicado')
ON CONFLICT (chave) DO NOTHING;

-- 2. fn_rh_folha_recibo_gravar: grava o Recibo do mês com custo (estimado só onde não há Encargos) -
-- p_linhas: [{matricula, nome, cbo, cargo, departamento_cod, filial_cod, admissao, tipo, salario_base,
--             secoes: {"Folha Mensal": {total_vencimentos, total_descontos, liquido, base_inss, base_fgts,
--                                      base_irrf, fgts_mes, salario_base}, …},
--             verbas: [{codigo, descricao, valor, tipo, referencia, referencia_horas, secao}]}]
CREATE OR REPLACE FUNCTION public.fn_rh_folha_recibo_gravar(p_company_id uuid, p_competencia date, p_linhas jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  l            jsonb;
  ex           public.folha_competencia%rowtype;
  v_mat        int;
  v_pct        numeric;
  v_secoes     jsonb;
  v_venc       numeric; v_desc numeric; v_liq numeric; v_fgts numeric;
  v_binss      numeric; v_bfgts numeric; v_birrf numeric;
  v_base       numeric;
  v_tem_real   boolean;
  v_remun      numeric; v_total numeric;
  v_id         uuid;
  v_vid        uuid;
  vb           record;
  n_novos      int := 0; n_estimados int := 0; n_preservados int := 0; n_verbas int := 0; n_linhas int := 0;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  PERFORM public.fn__mao_obra_exige_gestor(p_company_id);
  IF p_competencia IS NULL OR jsonb_typeof(p_linhas) <> 'array' THEN
    RAISE EXCEPTION 'Informe a competência e as linhas do recibo.';
  END IF;
  p_competencia := date_trunc('month', p_competencia)::date;

  -- percentual de encargos da empresa (INSS patronal estimado); sem parâmetro → 36,8% provisório.
  SELECT pc.encargos_pct INTO v_pct FROM public.rh_parametro_custo pc WHERE pc.company_id = p_company_id;
  v_pct := COALESCE(v_pct, 36.8);

  FOR l IN SELECT value FROM jsonb_array_elements(p_linhas) LOOP
    v_mat := NULLIF(regexp_replace(COALESCE(l->>'matricula', ''), '\D', '', 'g'), '')::int;
    IF v_mat IS NULL OR v_mat <= 0 THEN CONTINUE; END IF;
    n_linhas := n_linhas + 1;

    ex := NULL;
    SELECT * INTO ex FROM public.folha_competencia
     WHERE company_id = p_company_id AND matricula = v_mat AND competencia = p_competencia
     FOR UPDATE;

    -- seções: a seção reenviada substitui só a si mesma; as outras ficam e SOMAM (item 9).
    v_secoes := COALESCE(ex.recibo_secoes, '{}'::jsonb) || COALESCE(l->'secoes', '{}'::jsonb);
    SELECT sum(NULLIF(s.value->>'total_vencimentos', '')::numeric), sum(NULLIF(s.value->>'total_descontos', '')::numeric),
           sum(NULLIF(s.value->>'liquido', '')::numeric),           sum(NULLIF(s.value->>'fgts_mes', '')::numeric),
           sum(NULLIF(s.value->>'base_inss', '')::numeric),         sum(NULLIF(s.value->>'base_fgts', '')::numeric),
           sum(NULLIF(s.value->>'base_irrf', '')::numeric)
      INTO v_venc, v_desc, v_liq, v_fgts, v_binss, v_bfgts, v_birrf
      FROM jsonb_each(v_secoes) s;
    -- mascarado: salário base = COALESCE(novo, atual) (item 3).
    v_base := COALESCE(NULLIF(l->>'salario_base', '')::numeric, ex.salario_base);

    -- linha que JÁ tem custo real (Encargos) não tem remuneração/total tocados (item 1).
    v_tem_real := ex.id IS NOT NULL AND NOT ex.custo_estimado AND (ex.total_geral <> 0 OR ex.remuneracao <> 0);
    IF v_tem_real THEN
      n_preservados := n_preservados + 1;
      v_remun := ex.remuneracao; v_total := ex.total_geral;
    ELSE
      v_remun := round(COALESCE(v_venc, 0), 2);
      -- encargos_pct JÁ inclui 8% de FGTS (20+3+5,8+8): tira os 8 do % e soma o FGTS real do recibo (sem dobrar).
      v_total := round(COALESCE(v_venc, 0) * (1 + GREATEST(v_pct - 8, 0) / 100.0) + COALESCE(v_fgts, 0), 2);
      n_estimados := n_estimados + 1;
    END IF;
    IF ex.id IS NULL THEN n_novos := n_novos + 1; END IF;

    INSERT INTO public.folha_competencia AS fc (
      company_id, matricula, competencia, nome, cbo, cargo, departamento_cod, filial_cod, admissao, tipo,
      salario_base, total_vencimentos, total_descontos, liquido, base_inss, base_fgts, fgts_mes, base_irrf,
      recibo_secoes, remuneracao, total_geral, custo_estimado, origem, criado_por)
    VALUES (
      p_company_id, v_mat, p_competencia, NULLIF(btrim(l->>'nome'), ''), NULLIF(btrim(l->>'cbo'), ''),
      NULLIF(btrim(l->>'cargo'), ''), NULLIF(btrim(l->>'departamento_cod'), ''), NULLIF(btrim(l->>'filial_cod'), ''),
      NULLIF(l->>'admissao', '')::date, NULLIF(l->>'tipo', ''),
      v_base, v_venc, v_desc, v_liq, v_binss, v_bfgts, v_fgts, v_birrf,
      v_secoes, v_remun, v_total, NOT v_tem_real, 'pdf_leitor', auth.uid())
    ON CONFLICT (company_id, matricula, competencia) DO UPDATE SET
      nome              = COALESCE(EXCLUDED.nome, fc.nome),
      cbo               = COALESCE(EXCLUDED.cbo, fc.cbo),
      cargo             = COALESCE(EXCLUDED.cargo, fc.cargo),
      departamento_cod  = COALESCE(EXCLUDED.departamento_cod, fc.departamento_cod),
      filial_cod        = COALESCE(EXCLUDED.filial_cod, fc.filial_cod),
      admissao          = COALESCE(EXCLUDED.admissao, fc.admissao),
      tipo              = COALESCE(EXCLUDED.tipo, fc.tipo),
      salario_base      = EXCLUDED.salario_base,
      total_vencimentos = EXCLUDED.total_vencimentos,
      total_descontos   = EXCLUDED.total_descontos,
      liquido           = EXCLUDED.liquido,
      base_inss         = EXCLUDED.base_inss,
      base_fgts         = EXCLUDED.base_fgts,
      fgts_mes          = EXCLUDED.fgts_mes,
      base_irrf         = EXCLUDED.base_irrf,
      recibo_secoes     = EXCLUDED.recibo_secoes,
      remuneracao       = CASE WHEN v_tem_real THEN fc.remuneracao ELSE EXCLUDED.remuneracao END,
      total_geral       = CASE WHEN v_tem_real THEN fc.total_geral ELSE EXCLUDED.total_geral END,
      custo_estimado    = CASE WHEN v_tem_real THEN false ELSE true END,
      origem            = CASE WHEN v_tem_real THEN fc.origem ELSE 'pdf_leitor' END
    RETURNING fc.id INTO v_id;

    -- verbas do recibo das seções reenviadas desta matrícula (as do Encargos ficam). Sem DELETE (RD-30:
    -- folha não se apaga): zera as antigas da seção e atualiza/insere as novas por código+seção.
    UPDATE public.folha_verba fv SET valor = 0
     WHERE fv.company_id = p_company_id AND fv.competencia = p_competencia AND fv.matricula = v_mat
       AND fv.origem = 'pdf_leitor' AND fv.valor <> 0
       AND COALESCE(fv.secao, 'Folha Mensal') IN (SELECT jsonb_object_keys(COALESCE(l->'secoes', '{}'::jsonb)));
    FOR vb IN
      SELECT v->>'codigo' AS codigo, COALESCE(NULLIF(v->>'secao', ''), 'Folha Mensal') AS secao,
             sum(COALESCE(NULLIF(v->>'valor', '')::numeric, 0)) AS valor, max(NULLIF(v->>'descricao', '')) AS descricao,
             max(NULLIF(v->>'tipo', '')) AS tipo, max(NULLIF(v->>'referencia', '')) AS referencia,
             max(NULLIF(v->>'referencia_horas', '')::numeric) AS referencia_horas
        FROM jsonb_array_elements(COALESCE(l->'verbas', '[]'::jsonb)) v
       WHERE COALESCE(v->>'codigo', '') <> ''
       GROUP BY 1, 2
    LOOP
      v_vid := NULL;
      SELECT fv.id INTO v_vid FROM public.folha_verba fv
       WHERE fv.company_id = p_company_id AND fv.competencia = p_competencia AND fv.matricula = v_mat
         AND fv.origem = 'pdf_leitor' AND fv.codigo_verba = vb.codigo AND COALESCE(fv.secao, 'Folha Mensal') = vb.secao
       ORDER BY fv.criado_em LIMIT 1;
      IF v_vid IS NULL THEN
        INSERT INTO public.folha_verba (folha_competencia_id, company_id, matricula, competencia, codigo_verba, descricao,
                                        valor, tipo, referencia, referencia_horas, origem, secao)
        VALUES (v_id, p_company_id, v_mat, p_competencia, vb.codigo, vb.descricao, vb.valor, vb.tipo, vb.referencia,
                vb.referencia_horas, 'pdf_leitor', vb.secao);
      ELSE
        UPDATE public.folha_verba SET folha_competencia_id = v_id, descricao = vb.descricao, valor = vb.valor, tipo = vb.tipo,
               referencia = vb.referencia, referencia_horas = vb.referencia_horas, secao = vb.secao
         WHERE id = v_vid;
      END IF;
    END LOOP;
  END LOOP;

  SELECT count(*) INTO n_verbas FROM public.folha_verba
   WHERE company_id = p_company_id AND competencia = p_competencia AND origem = 'pdf_leitor';

  RETURN jsonb_build_object('ok', true, 'competencia', to_char(p_competencia, 'YYYY-MM-DD'),
    'linhas', n_linhas, 'novas', n_novos, 'custo_estimado', n_estimados, 'custo_real_preservado', n_preservados,
    'verbas_recibo_no_mes', n_verbas, 'encargos_pct_usado', v_pct);
END
$function$;

REVOKE ALL ON FUNCTION public.fn_rh_folha_recibo_gravar(uuid, date, jsonb) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_rh_folha_recibo_gravar(uuid, date, jsonb) TO authenticated;

-- 3. fn_rh_folha_aplicar: casa o recibo com o cadastro, atualiza e cria fichas ---------------------
CREATE OR REPLACE FUNCTION public.fn_rh_folha_aplicar(p_company_id uuid, p_competencia date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  fc            record;
  v_cf          public.compliance_funcionarios%rowtype;
  v_match       text;
  v_cbo         text;
  v_prolabore   boolean;
  v_funcao      uuid;
  v_insalub     numeric;
  v_noturno     numeric;
  v_comps       jsonb;
  n_linhas      int := 0;
  n_casados     int := 0;
  n_atualizados int := 0;
  n_fichas      int := 0;
  n_prolabore   int := 0;
  n_ja_ficha    int := 0;
  n_mes_antigo  int := 0;
  arr_sem_funcao  jsonb := '[]'::jsonb;
  arr_nao_casados jsonb := '[]'::jsonb;
  arr_mascarados  jsonb := '[]'::jsonb;
  arr_falhas      jsonb := '[]'::jsonb;
  arr_mudancas    jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  PERFORM public.fn__mao_obra_exige_gestor(p_company_id);  -- só gestor/RH/diretoria (auth.uid())
  p_competencia := date_trunc('month', p_competencia)::date;

  -- item 2: não depende da origem (o último upload troca a origem da linha) — lê quem tem dado do Recibo
  -- (recibo_secoes cobre o recibo todo mascarado, que entra em 'mascarados').
  FOR fc IN
    SELECT * FROM public.folha_competencia
     WHERE company_id = p_company_id AND competencia = p_competencia
       AND (salario_base IS NOT NULL OR total_vencimentos IS NOT NULL OR recibo_secoes IS NOT NULL)
     ORDER BY matricula
  LOOP
    n_linhas := n_linhas + 1;
    v_cbo := regexp_replace(COALESCE(fc.cbo, ''), '\D', '', 'g');
    IF fc.salario_base IS NULL OR fc.total_vencimentos IS NULL THEN
      arr_mascarados := arr_mascarados || jsonb_build_object('matricula', fc.matricula, 'nome', fc.nome);
    END IF;

    -- 1) localizar o funcionário: matrícula numérica ("01191" = 1191); sem achar, por nome.
    v_cf := NULL; v_match := 'matricula';
    SELECT * INTO v_cf FROM public.compliance_funcionarios
      WHERE company_id = p_company_id
        AND NULLIF(regexp_replace(COALESCE(matricula, ''), '\D', '', 'g'), '')::bigint = fc.matricula
      ORDER BY COALESCE(ativo, true) DESC, updated_at DESC NULLS LAST
      LIMIT 1;
    IF v_cf.id IS NULL AND COALESCE(btrim(fc.nome), '') <> '' THEN
      SELECT * INTO v_cf FROM public.compliance_funcionarios
        WHERE company_id = p_company_id AND upper(btrim(nome_completo)) = upper(btrim(fc.nome))
        ORDER BY COALESCE(ativo, true) DESC LIMIT 1;
      v_match := 'nome';
    END IF;
    v_cbo := COALESCE(NULLIF(v_cbo, ''), regexp_replace(COALESCE(v_cf.cbo, ''), '\D', '', 'g'));
    v_prolabore := v_cbo = '252105';
    IF v_cf.id IS NULL THEN
      -- sócio/administrador com pró-labore não tem ficha CLT: não é "não casado", é pulado.
      IF v_prolabore THEN n_prolabore := n_prolabore + 1;
      ELSE arr_nao_casados := arr_nao_casados || jsonb_build_object('matricula', fc.matricula, 'nome', fc.nome);
      END IF;
      CONTINUE;
    END IF;
    n_casados := n_casados + 1;

    -- item 7: cadastro e ficha só pelo mês MAIS RECENTE já aplicado.
    IF v_cf.folha_aplicada_em IS NOT NULL AND p_competencia < v_cf.folha_aplicada_em THEN
      n_mes_antigo := n_mes_antigo + 1; CONTINUE;
    END IF;

    -- 2) atualizar o cadastro (log antes/depois). Admissão só se vazia; matrícula só quando vazia
    --    e o casamento foi por nome. Salário: COALESCE(novo, atual) — mascarado não apaga (item 3).
    arr_mudancas := arr_mudancas || jsonb_build_object(
      'matricula', fc.matricula, 'casou_por', v_match,
      'antes', jsonb_build_object('salario_base', v_cf.salario_base, 'cargo', v_cf.cargo, 'cbo', v_cf.cbo,
                                  'data_admissao', v_cf.data_admissao, 'folha_aplicada_em', v_cf.folha_aplicada_em),
      'depois', jsonb_build_object('salario_base', COALESCE(fc.salario_base, v_cf.salario_base),
                                  'cargo', COALESCE(NULLIF(fc.cargo, ''), v_cf.cargo),
                                  'cbo', COALESCE(NULLIF(fc.cbo, ''), v_cf.cbo),
                                  'data_admissao', COALESCE(v_cf.data_admissao, fc.admissao),
                                  'folha_aplicada_em', p_competencia));
    UPDATE public.compliance_funcionarios SET
      salario_base      = COALESCE(fc.salario_base, salario_base),
      cargo             = COALESCE(NULLIF(fc.cargo, ''), cargo),
      cbo               = COALESCE(NULLIF(fc.cbo, ''), cbo),
      data_admissao     = COALESCE(data_admissao, fc.admissao),
      matricula         = CASE WHEN (matricula IS NULL OR btrim(matricula) = '') AND v_match = 'nome'
                               THEN fc.matricula::text ELSE matricula END,
      folha_aplicada_em = p_competencia,
      updated_at        = now()
    WHERE id = v_cf.id;
    n_atualizados := n_atualizados + 1;

    -- 3) ficha de custo: pró-labore, sem salário base (mascarado) e quem já tem ficha aberta ficam de fora.
    IF v_prolabore THEN n_prolabore := n_prolabore + 1; CONTINUE; END IF;
    IF fc.salario_base IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM public.erp_mao_obra_custo WHERE funcionario_id = v_cf.id AND vigencia_fim IS NULL) THEN
      n_ja_ficha := n_ja_ficha + 1; CONTINUE;
    END IF;
    -- função pelo NOME DO CARGO (as funções não têm CBO): cargo do recibo, senão o do cadastro.
    v_funcao := NULL;
    SELECT id INTO v_funcao FROM public.erp_funcao_mao_obra
      WHERE company_id = p_company_id AND ativo
        AND btrim(COALESCE(NULLIF(fc.cargo, ''), v_cf.cargo, '')) <> ''
        AND upper(btrim(nome)) = upper(btrim(COALESCE(NULLIF(fc.cargo, ''), v_cf.cargo, '')))
      ORDER BY created_at LIMIT 1;
    IF v_funcao IS NULL AND NULLIF(btrim(v_cf.cargo), '') IS NOT NULL THEN
      SELECT id INTO v_funcao FROM public.erp_funcao_mao_obra
        WHERE company_id = p_company_id AND ativo AND upper(btrim(nome)) = upper(btrim(v_cf.cargo))
        ORDER BY created_at LIMIT 1;
    END IF;
    IF v_funcao IS NULL THEN
      arr_sem_funcao := arr_sem_funcao || jsonb_build_object('matricula', fc.matricula, 'nome', fc.nome, 'cbo', v_cbo,
                                                             'cargo', COALESCE(NULLIF(fc.cargo, ''), v_cf.cargo));
      CONTINUE;
    END IF;
    -- insalubridade (verbas 16/17) e adicional noturno (verba 26) da Folha Mensal desta competência.
    SELECT COALESCE(sum(valor) FILTER (WHERE codigo_verba IN ('16', '17')), 0),
           COALESCE(sum(valor) FILTER (WHERE codigo_verba = '26'), 0)
      INTO v_insalub, v_noturno
      FROM public.folha_verba
     WHERE company_id = p_company_id AND competencia = p_competencia AND matricula = fc.matricula
       AND COALESCE(secao, 'Folha Mensal') = 'Folha Mensal' AND codigo_verba IN ('16', '17', '26');
    v_comps := jsonb_build_array(
      jsonb_build_object('tipo', 'fixo', 'subtipo', 'mensal', 'descricao', 'Salário base', 'valor', fc.salario_base));
    IF v_insalub > 0 THEN
      v_comps := v_comps || jsonb_build_object('tipo', 'adicional', 'subtipo', 'insalubridade',
        'descricao', 'Insalubridade (folha ' || to_char(p_competencia, 'MM/YYYY') || ')', 'valor', v_insalub);
    END IF;
    IF v_noturno > 0 THEN
      v_comps := v_comps || jsonb_build_object('tipo', 'adicional', 'subtipo', 'noturno',
        'descricao', 'Adicional noturno (folha ' || to_char(p_competencia, 'MM/YYYY') || ')', 'valor', v_noturno);
    END IF;

    -- item 4: uma ficha com erro não derruba o lote.
    BEGIN
      PERFORM public.fn_mao_obra_ficha_salvar(
        p_company_id,
        jsonb_build_object(
          'tipo', 'pessoa', 'funcionario_id', v_cf.id, 'funcao_id', v_funcao,
          'vinculo', 'clt', 'forma_pagamento', 'mensal', 'componentes', v_comps,
          'vigencia_inicio', to_char(p_competencia, 'YYYY-MM-DD'),
          'observacao', 'Ficha criada da folha ' || to_char(p_competencia, 'MM/YYYY') || ' (recibo de pagamento).'),
        NULL);
      n_fichas := n_fichas + 1;
    EXCEPTION WHEN OTHERS THEN
      arr_falhas := arr_falhas || jsonb_build_object('matricula', fc.matricula, 'nome', fc.nome, 'erro', SQLERRM);
    END;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true, 'competencia', to_char(p_competencia, 'YYYY-MM-DD'), 'linhas', n_linhas,
    'casados', n_casados, 'cadastro_atualizados', n_atualizados, 'fichas_criadas', n_fichas,
    'pulados_prolabore', n_prolabore, 'ja_tinham_ficha', n_ja_ficha, 'pulados_mes_antigo', n_mes_antigo,
    'sem_funcao', arr_sem_funcao, 'nao_casados', arr_nao_casados, 'mascarados', arr_mascarados, 'falhas', arr_falhas,
    'mudancas', (SELECT jsonb_agg(x) FROM (SELECT x FROM jsonb_array_elements(arr_mudancas) x LIMIT 300) s));
END
$function$;

REVOKE ALL ON FUNCTION public.fn_rh_folha_aplicar(uuid, date) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_rh_folha_aplicar(uuid, date) TO authenticated;
