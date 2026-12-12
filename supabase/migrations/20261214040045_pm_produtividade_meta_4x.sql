-- req 06426fda (tela 134) · decisão CEO 25/11: a meta de produtividade da agência
-- passa de +50% para 4–5× por pessoa. Esta fatia troca o multiplicador da meta de
-- 1,5 (⇒ +50%) para 4 (limite inferior do alvo 4–5×) em fn_pm_produtividade_ponderada,
-- e atualiza a ajuda do campo. Cálculo, colunas e guardas preservados da definição viva
-- (pg_get_functiondef em 12/12); só mudam o multiplicador da meta e os textos de mensagem.
-- Aditiva: CREATE OR REPLACE da função existente + UPDATE idempotente da ajuda. Sem DDL de estrutura.

CREATE OR REPLACE FUNCTION public.fn_pm_produtividade_ponderada(p_company_id uuid, p_desde date DEFAULT NULL::date, p_ate date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ate  date := COALESCE(p_ate, current_date);
  v_de   date := COALESCE(p_desde, COALESCE(p_ate, current_date) - 27);  -- padrão: últimas 4 semanas
  v_dias int;
  v_de_base  date;
  v_ate_base date;
  v_eu   uuid := auth.uid();

  v_pond_atual numeric; v_pond_base  numeric;
  v_ent_atual  int;     v_ent_base   int;
  v_horas_atual numeric; v_horas_base numeric;
  v_h_admin numeric; v_h_retrab numeric; v_espera int;

  v_prod_atual numeric; v_prod_base numeric; v_meta numeric; v_atingido numeric;
  v_com_base boolean; v_mensagem text;

  -- Meta da agência (CEO 25/11, req 06426fda): 4× a base (limite inferior do alvo 4–5× por pessoa).
  v_meta_mult constant numeric := 4;

  fmt3 constant text := 'FM999990.000';
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'Informe a empresa (company_id).' USING ERRCODE = '22023';
  END IF;

  -- Guarda de empresa (fail-closed): usuário logado só vê a própria empresa.
  IF v_eu IS NOT NULL AND NOT public.is_admin()
     AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  IF v_de > v_ate THEN
    RAISE EXCEPTION 'A data inicial não pode ser depois da data final.' USING ERRCODE = '22023';
  END IF;

  v_dias     := (v_ate - v_de) + 1;
  v_ate_base := v_de - 1;
  v_de_base  := v_de - v_dias;           -- janela anterior do MESMO tamanho (base de 4 semanas no padrão)

  WITH cal AS (                           -- calibração: horas reais por job ENTREGUE até a data final
    SELECT COALESCE(j.tipo, '(sem tipo)') AS tipo,
           COALESCE((SELECT sum(t.horas) FROM public.agency_timesheet t
                       WHERE t.job_id = j.id AND t.excluido_em IS NULL
                         AND t.origem IN ('manual','confirmada')), 0) AS horas
      FROM public.agency_jobs j
     WHERE j.company_id = p_company_id AND j.excluido_em IS NULL
       AND j.status IN ('concluida','publicado')
       AND j.data_entrega IS NOT NULL AND j.data_entrega <= v_ate
  ),
  avg_geral AS (SELECT avg(horas) AS a FROM cal WHERE horas > 0),
  peso AS (                               -- peso(tipo) = média de horas do tipo ÷ média geral (default 1)
    SELECT c.tipo,
           COALESCE((avg(c.horas) FILTER (WHERE c.horas > 0))
                    / NULLIF((SELECT a FROM avg_geral), 0), 1) AS peso
      FROM cal c GROUP BY c.tipo
  ),
  ent AS (                                -- entregas por tipo nas duas janelas (atual e base)
    SELECT COALESCE(j.tipo, '(sem tipo)') AS tipo,
           count(*) FILTER (WHERE j.data_entrega BETWEEN v_de AND v_ate)           AS n_atual,
           count(*) FILTER (WHERE j.data_entrega BETWEEN v_de_base AND v_ate_base) AS n_base
      FROM public.agency_jobs j
     WHERE j.company_id = p_company_id AND j.excluido_em IS NULL
       AND j.status IN ('concluida','publicado')
       AND j.data_entrega BETWEEN v_de_base AND v_ate
     GROUP BY 1
  ),
  pondq AS (
    SELECT COALESCE(sum(ent.n_atual * peso.peso), 0) AS pa,
           COALESCE(sum(ent.n_base  * peso.peso), 0) AS pb,
           COALESCE(sum(ent.n_atual), 0)             AS na,
           COALESCE(sum(ent.n_base),  0)             AS nb
      FROM ent LEFT JOIN peso ON peso.tipo = ent.tipo
  ),
  hrq AS (                                -- horas reais e alavancas por hora, nas duas janelas
    SELECT COALESCE(sum(t.horas) FILTER (WHERE t.data BETWEEN v_de AND v_ate), 0)           AS ha,
           COALESCE(sum(t.horas) FILTER (WHERE t.data BETWEEN v_de_base AND v_ate_base), 0) AS hb,
           COALESCE(sum(t.horas) FILTER (
             WHERE t.data BETWEEN v_de AND v_ate
               AND j.cliente_id IS NULL AND j.contrato_id IS NULL AND j.proposta_id IS NULL), 0) AS h_admin,
           COALESCE(sum(t.horas) FILTER (
             WHERE t.data BETWEEN v_de AND v_ate
               AND COALESCE(j.rodada_ajuste, 0) >= 2), 0) AS h_retrab
      FROM public.agency_timesheet t
      JOIN public.agency_jobs j ON j.id = t.job_id
     WHERE t.company_id = p_company_id AND t.excluido_em IS NULL
       AND t.origem IN ('manual','confirmada')
       AND t.data BETWEEN v_de_base AND v_ate
  ),
  esq AS (                                -- espera do cliente: jobs ativos aguardando o cliente agora
    SELECT count(*) AS n FROM public.agency_jobs j
     WHERE j.company_id = p_company_id AND j.excluido_em IS NULL
       AND j.aguardando_de = 'cliente'
       AND j.status NOT IN ('concluida','publicado','cancelada')
  )
  SELECT pondq.pa, pondq.pb, pondq.na, pondq.nb,
         hrq.ha, hrq.hb, hrq.h_admin, hrq.h_retrab, esq.n
    INTO v_pond_atual, v_pond_base, v_ent_atual, v_ent_base,
         v_horas_atual, v_horas_base, v_h_admin, v_h_retrab, v_espera
    FROM pondq, hrq, esq;

  v_prod_atual := round(v_pond_atual / NULLIF(v_horas_atual, 0), 3);
  v_prod_base  := round(v_pond_base  / NULLIF(v_horas_base,  0), 3);
  v_com_base   := (v_horas_base > 0 AND v_pond_base > 0);
  v_meta       := CASE WHEN v_com_base THEN round(v_prod_base * v_meta_mult, 3) END;
  v_atingido   := CASE WHEN v_com_base AND v_prod_atual IS NOT NULL
                       THEN round(v_prod_atual / NULLIF(v_prod_base, 0) * 100) END;

  v_mensagem := CASE
    WHEN v_prod_atual IS NULL THEN
      'Ainda sem horas lançadas no período: lance as horas da equipe para medir a produtividade.'
    WHEN NOT v_com_base THEN
      'Produtividade de ' || replace(trim(to_char(v_prod_atual, fmt3)), '.', ',') ||
      ' (entregas ponderadas por hora). Ainda sem base de 4 semanas para comparar com a meta.'
    WHEN v_prod_atual >= v_meta THEN
      'Produtividade de ' || replace(trim(to_char(v_prod_atual, fmt3)), '.', ',') ||
      ', ' || v_atingido || '% da base — na meta de 4× (' ||
      replace(trim(to_char(v_meta, fmt3)), '.', ',') || ').'
    ELSE
      'Produtividade de ' || replace(trim(to_char(v_prod_atual, fmt3)), '.', ',') ||
      ', ' || v_atingido || '% da base. A meta de 4× (alvo 4–5×) é ' ||
      replace(trim(to_char(v_meta, fmt3)), '.', ',') || ' por hora.'
  END;

  RETURN jsonb_build_object(
    'ok', true,
    'company_id', p_company_id,
    'periodo', jsonb_build_object('de', v_de, 'ate', v_ate, 'dias', v_dias),
    'base', jsonb_build_object('de', v_de_base, 'ate', v_ate_base),
    'horas', round(v_horas_atual, 1),
    'entregas', v_ent_atual,
    'entregas_ponderadas', round(v_pond_atual, 2),
    'produtividade', v_prod_atual,
    'base_horas', round(v_horas_base, 1),
    'base_entregas', v_ent_base,
    'base_entregas_ponderadas', round(v_pond_base, 2),
    'base_produtividade', v_prod_base,
    'com_base', v_com_base,
    'meta', v_meta,
    'meta_mult', v_meta_mult,
    'atingido_pct', v_atingido,
    'alavancas', jsonb_build_object(
      'retrabalho_pct',    round(100 * v_h_retrab / NULLIF(v_horas_atual, 0), 1),
      'administrativo_pct', round(100 * v_h_admin  / NULLIF(v_horas_atual, 0), 1),
      'espera_cliente_jobs', v_espera
    ),
    'mensagem', v_mensagem
  );
END $function$;

-- Guarda de função (REVOKE anon): SECURITY DEFINER fechada a quem não está logado; EXECUTE só para o usuário
-- autenticado (mesma concessão da definição viva em 12/12: authenticated + service_role). CREATE OR REPLACE preserva
-- os grants; estas linhas reafirmam o estado esperado e satisfazem a guarda de funções do banco.
REVOKE ALL ON FUNCTION public.fn_pm_produtividade_ponderada(uuid, date, date) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_produtividade_ponderada(uuid, date, date) TO authenticated;

-- Ajuda do campo (RD-95): reflete a nova meta de 4× (alvo 4–5× do CEO, 25/11). Idempotente.
UPDATE public.erp_ajuda_campo
   SET rotulo          = 'Meta 4×',
       o_que_preencher = 'Não se preenche: é a base multiplicada por 4 (meta de 4–5× por pessoa do CEO, 25/11).',
       para_que_serve  = 'É o alvo de produtividade por hora que o período precisa alcançar (4× a base; o alvo do ano é 4 a 5×).',
       exemplo         = '0,120 por hora (base 0,030)'
 WHERE chave = 'pm.produtividade.pond_meta';
