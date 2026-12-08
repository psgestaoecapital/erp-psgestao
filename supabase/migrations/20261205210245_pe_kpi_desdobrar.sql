-- Planejamento estratégico · Fase 1 · etapa 4 (Metas e KPIs)
-- fn_pe_kpi_desdobrar: desdobra a meta ANUAL de um KPI do objetivo em 12 metas MENSAIS.
--   - sazonalidade 'historica': forma dos meses pelos valores mensais mais recentes do
--     próprio indicador (recorte empresa, ano anterior ao ciclo). Sem histórico -> linear.
--   - sazonalidade 'linear': pesos iguais.
--   - sazonalidade 'manual': não distribui (a equipe digita mês a mês).
--   A regra de agregação do indicador decide a conta:
--     'soma'  -> ADITIVO: a soma dos 12 meses é a meta anual.
--     demais  -> NÍVEL : a média dos 12 meses é a meta anual (taxa/percentual/média).
--   Devolve a PRÉVIA (p_confirmar=false). Só grava em ind_indicador_meta ao confirmar
--   (p_confirmar=true); se já existir meta para algum mês, pede OK (p_sobrescrever).
-- Set-based, lê só a tabela agregada ind_indicador_meta (nada de função por linha). RD-38/RD-26.

CREATE OR REPLACE FUNCTION public.fn_pe_kpi_desdobrar(
  p_objetivo_kpi_id uuid,
  p_confirmar       boolean DEFAULT false,
  p_sobrescrever    boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_company      uuid;
  v_ciclo        uuid;
  v_ind          uuid;
  v_meta_ano     numeric;
  v_saz          text;
  v_status       text;
  v_ano          int;
  v_regra        text;
  v_aditivo      boolean;
  v_hist_ano     int;
  v_fonte        text;
  v_meses        jsonb;
  v_sem_valor    boolean;
  v_existentes   int := 0;
  v_gravadas     int := 0;
BEGIN
  SET LOCAL statement_timeout = '15s';

  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nao_autenticado');
  END IF;

  SELECT k.company_id, k.ciclo_id, k.indicador_id, k.meta_ano,
         COALESCE(NULLIF(k.sazonalidade, ''), 'historica')
    INTO v_company, v_ciclo, v_ind, v_meta_ano, v_saz
    FROM pe_objetivo_kpi k
   WHERE k.id = p_objetivo_kpi_id;

  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'kpi_inexistente');
  END IF;

  IF NOT public.fn__pe_pode(v_company, 'editar') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao');
  END IF;

  SELECT ano_base, status INTO v_ano, v_status FROM pe_ciclo WHERE id = v_ciclo;
  IF v_ano IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'ciclo_inexistente');
  END IF;

  IF v_ind IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_indicador',
      'detalhe', 'escolha o indicador do catálogo antes de desdobrar a meta');
  END IF;

  IF v_meta_ano IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_meta_anual',
      'detalhe', 'informe a meta anual antes de desdobrar');
  END IF;

  -- regra de agregação: 'soma' é aditivo (meta anual = soma dos meses);
  -- média/taxa/média ponderada/sem regra = nível (meta anual = média dos meses).
  SELECT regra_agregacao INTO v_regra FROM ind_indicador_catalogo WHERE id = v_ind;
  v_aditivo := (v_regra = 'soma');

  -- MANUAL: não distribui; devolve 12 meses em branco para a equipe preencher.
  IF v_saz = 'manual' THEN
    SELECT jsonb_agg(jsonb_build_object('mes', g, 'valor', NULL) ORDER BY g)
      INTO v_meses FROM generate_series(1, 12) g;
    RETURN jsonb_build_object('ok', true, 'modo', 'manual', 'confirmado', false,
      'aditivo', v_aditivo, 'meta_ano', v_meta_ano, 'ano', v_ano,
      'fonte', 'manual (a equipe preenche cada mês)', 'meses', v_meses);
  END IF;

  -- HISTÓRICA: procura o ano anterior mais recente com >=6 meses e soma positiva.
  v_fonte := 'linear (sem histórico)';
  IF v_saz = 'historica' THEN
    SELECT periodo_ano INTO v_hist_ano
      FROM ind_indicador_meta
     WHERE indicador_id = v_ind AND company_id = v_company
       AND recorte_tipo = 'empresa' AND recorte_ref IS NULL
       AND periodo_mes IS NOT NULL AND periodo_ano < v_ano
       AND meta_valor IS NOT NULL AND ativo = true
     GROUP BY periodo_ano
    HAVING count(DISTINCT periodo_mes) >= 6 AND sum(meta_valor) > 0
     ORDER BY periodo_ano DESC
     LIMIT 1;
    IF v_hist_ano IS NOT NULL THEN
      v_fonte := 'histórica ' || v_hist_ano;
    END IF;
  ELSIF v_saz = 'linear' THEN
    v_fonte := 'linear';
  END IF;

  -- monta os 12 meses.
  WITH pesos AS (
    SELECT g.mes,
           CASE
             WHEN v_hist_ano IS NULL THEN 1::numeric       -- linear
             ELSE COALESCE((
                    SELECT m.meta_valor FROM ind_indicador_meta m
                     WHERE m.indicador_id = v_ind AND m.company_id = v_company
                       AND m.recorte_tipo = 'empresa' AND m.recorte_ref IS NULL
                       AND m.periodo_ano = v_hist_ano AND m.periodo_mes = g.mes
                       AND m.meta_valor IS NOT NULL AND m.ativo = true
                     ORDER BY m.atualizado_em DESC NULLS LAST
                     LIMIT 1), 0)
           END AS peso
      FROM generate_series(1, 12) g(mes)
  ),
  tot AS (SELECT sum(peso) AS s, count(*) AS n FROM pesos),
  calc AS (
    SELECT p.mes,
           CASE
             WHEN t.s IS NULL OR t.s = 0 THEN NULL
             WHEN v_aditivo THEN round(v_meta_ano * p.peso / t.s, 4)
             ELSE round(v_meta_ano * p.peso * t.n / t.s, 4)
           END AS valor
      FROM pesos p CROSS JOIN tot t
  ),
  adj AS (
    -- no aditivo, o mês 12 absorve o arredondamento para a soma bater a meta anual.
    SELECT c.mes,
           CASE
             WHEN v_aditivo AND c.mes = 12 AND c.valor IS NOT NULL
               THEN v_meta_ano - COALESCE((SELECT sum(c2.valor) FROM calc c2 WHERE c2.mes < 12), 0)
             ELSE c.valor
           END AS valor
      FROM calc c
  )
  SELECT jsonb_agg(jsonb_build_object('mes', a.mes, 'valor', a.valor) ORDER BY a.mes),
         bool_or(a.valor IS NULL)
    INTO v_meses, v_sem_valor
    FROM adj a;

  -- quantos meses já têm meta gravada (recorte empresa) para o ano do ciclo.
  SELECT count(*) INTO v_existentes
    FROM ind_indicador_meta
   WHERE indicador_id = v_ind AND company_id = v_company
     AND recorte_tipo = 'empresa' AND recorte_ref IS NULL
     AND periodo_ano = v_ano AND periodo_mes BETWEEN 1 AND 12 AND ativo = true;

  -- PRÉVIA (não confirmado): devolve os meses e avisa se já existe meta.
  IF NOT p_confirmar THEN
    RETURN jsonb_build_object('ok', true, 'confirmado', false, 'modo', v_saz,
      'aditivo', v_aditivo, 'meta_ano', v_meta_ano, 'ano', v_ano, 'fonte', v_fonte,
      'meses_existentes', v_existentes, 'meses', v_meses);
  END IF;

  -- CONFIRMAR: ciclo aprovado/encerrado é baseline, não grava.
  IF v_status IN ('aprovado', 'encerrado') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'ciclo_fechado',
      'detalhe', 'ciclo aprovado vira baseline; crie uma nova versão para alterar');
  END IF;

  IF v_sem_valor THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_valores',
      'detalhe', 'não foi possível distribuir (sem pesos); use sazonalidade linear ou manual',
      'meses', v_meses);
  END IF;

  -- pergunta antes de sobrescrever (RD: a equipe decide).
  IF v_existentes > 0 AND NOT p_sobrescrever THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'metas_existentes',
      'detalhe', 'já existe meta para ' || v_existentes || ' mês(es) deste ano; confirme a sobrescrita',
      'meses_existentes', v_existentes, 'fonte', v_fonte, 'meses', v_meses);
  END IF;

  -- grava: atualiza o que existe, insere o que falta (não há constraint única; sem ON CONFLICT).
  UPDATE ind_indicador_meta t SET
         meta_valor   = e.valor,
         definido_por = auth.uid(),
         definido_em  = now(),
         atualizado_em = now(),
         ativo        = true
    FROM (SELECT (x->>'mes')::int AS mes, (x->>'valor')::numeric AS valor
            FROM jsonb_array_elements(v_meses) x) e
   WHERE t.indicador_id = v_ind AND t.company_id = v_company
     AND t.recorte_tipo = 'empresa' AND t.recorte_ref IS NULL
     AND t.periodo_ano = v_ano AND t.periodo_mes = e.mes
     AND e.valor IS NOT NULL;

  INSERT INTO ind_indicador_meta (company_id, indicador_id, periodo_ano, periodo_mes,
                                  meta_valor, recorte_tipo, recorte_ref, ativo,
                                  definido_por, definido_em, atualizado_em)
  SELECT v_company, v_ind, v_ano, e.mes, e.valor, 'empresa', NULL, true,
         auth.uid(), now(), now()
    FROM (SELECT (x->>'mes')::int AS mes, (x->>'valor')::numeric AS valor
            FROM jsonb_array_elements(v_meses) x) e
   WHERE e.valor IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM ind_indicador_meta t
        WHERE t.indicador_id = v_ind AND t.company_id = v_company
          AND t.recorte_tipo = 'empresa' AND t.recorte_ref IS NULL
          AND t.periodo_ano = v_ano AND t.periodo_mes = e.mes);

  SELECT count(*) INTO v_gravadas
    FROM ind_indicador_meta
   WHERE indicador_id = v_ind AND company_id = v_company
     AND recorte_tipo = 'empresa' AND recorte_ref IS NULL
     AND periodo_ano = v_ano AND periodo_mes BETWEEN 1 AND 12 AND ativo = true;

  RETURN jsonb_build_object('ok', true, 'confirmado', true, 'modo', v_saz,
    'aditivo', v_aditivo, 'meta_ano', v_meta_ano, 'ano', v_ano, 'fonte', v_fonte,
    'gravadas', v_gravadas, 'meses', v_meses);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pe_kpi_desdobrar(uuid, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pe_kpi_desdobrar(uuid, boolean, boolean) TO authenticated;

COMMENT ON FUNCTION public.fn_pe_kpi_desdobrar(uuid, boolean, boolean) IS
  'Planejamento estratégico F1 etapa 4: desdobra a meta anual do KPI em 12 metas mensais '
  '(histórica/linear/manual; aditivo pela regra de agregação). Prévia por padrão; grava em '
  'ind_indicador_meta só com p_confirmar, pedindo OK para sobrescrever meses já gravados.';
