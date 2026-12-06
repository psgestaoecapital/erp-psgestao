-- P&M · tela 114 (Rentabilidade) · Z2 (CEO 28/11 · FOCO P&M · rentabilidade REAL) — CUSTO POR SERVIÇO.
-- É o lado "custo" que faltava para a MARGEM POR SERVIÇO (Z2 pede margem = receita − custo). A receita já vem de
-- fn_pm_receita_por_entrega (20261205045945). Aqui o custo REAL = horas medidas por serviço × custo/hora, somado
-- direto do apontamento de horas (agency_timesheet.custo_total), agrupado pelo SERVIÇO do job apontado.
--
-- RD-38 (prova no dado, DEMO P&M b0700000-0000-4000-a000-000000000002, mês 12/2026):
--   Carrossel      6,00 h  R$   720,00  (120,00/h)
--   Landing page   9,00 h  R$   405,00  ( 45,00/h)
--   Reels          3,00 h  R$   360,00  (120,00/h)
--   Banner p/ site 4,50 h  R$   202,50  ( 45,00/h)
--   Post feed      3,39 h  R$   152,55  ( 45,00/h)
--   custo_total = R$ 1.840,05 · horas_total = 25,89 h · 363 apontamentos
--   (confere com a soma do custo medido do mês na mesma régua da Rentabilidade).
--
-- Régua de "custo medido" IDÊNTICA à de fn_pm_rentabilidade_cliente / fn_pm_rentab_horas_sem_cliente:
--   agency_timesheet.excluido_em IS NULL e confianca <> 'baixa' (hora de baixa confiança não entra no custo).
-- Serviço = agency_servico.nome do job (agency_jobs.servico_id); sem serviço cadastrado cai em agency_jobs.tipo;
--   apontamento sem job vira a linha "(sem serviço)" — honesto, nunca suposição silenciosa.
-- Origem da hora (CEO item 6, "cada número mostra a origem"): origem='sistema' → 'medida'; 'manual' → 'manual'.
--   Quando o serviço mistura origens, origem_hora = 'mista'. Serviço sem hora no mês → situacao 'sem_hora'.
--
-- Somente leitura, STABLE, SECURITY DEFINER, mesma guarda sensível da tela (fn_pm_pode_ver_margem, fail-closed):
--   custo deriva de folha/salário (LGPD) → REVOKE anon/PUBLIC, GRANT só authenticated/service_role.
-- ADITIVA e IDEMPOTENTE: cria função nova + chaves de ajuda RD-95 + registra a RPC na tela. NÃO altera dado de
-- cliente, financeiro, permissão nem fn_demo_reset. Code: code-desenvolvedor-3.

CREATE OR REPLACE FUNCTION public.fn_pm_custo_por_servico(
  p_company_id uuid,
  p_periodo_ref date DEFAULT date_trunc('month', CURRENT_DATE)::date
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_mes_ini date := date_trunc('month', p_periodo_ref)::date;
  v_mes_fim date := (date_trunc('month', p_periodo_ref) + INTERVAL '1 month')::date;
  v_linhas  jsonb;
  v_custo   numeric := 0;
  v_horas   numeric := 0;
  v_serv    integer := 0;
BEGIN
  -- Margem/custo é sensível (folha). Fail-closed, igual à Rentabilidade.
  IF NOT public.fn_pm_pode_ver_margem(p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;

  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'company_obrigatoria');
  END IF;

  WITH base AS (
    SELECT
      COALESCE(sv.id::text, 'tipo:' || COALESCE(lower(btrim(j.tipo)), 'sem')) AS servico_chave,
      sv.id AS servico_id,
      COALESCE(sv.nome, NULLIF(btrim(j.tipo), ''), '(sem serviço)') AS servico,
      t.horas,
      t.custo_total,
      t.origem
    FROM public.agency_timesheet t
    LEFT JOIN public.agency_jobs    j  ON j.id = t.job_id
    LEFT JOIN public.agency_servico sv ON sv.id = j.servico_id
    WHERE t.company_id = p_company_id
      AND t.excluido_em IS NULL
      AND t.confianca <> 'baixa'               -- mesma régua de custo medido da Rentabilidade
      AND t.data >= v_mes_ini AND t.data < v_mes_fim
  ),
  agg AS (
    SELECT servico_chave, servico_id, servico,
      round(sum(horas), 2)       AS horas,
      round(sum(custo_total), 2) AS custo,
      round(sum(custo_total) / NULLIF(sum(horas), 0), 2) AS custo_hora_medio,
      count(*)::int AS apontamentos,
      -- origem predominante do serviço (medida / manual / mista)
      CASE
        WHEN count(DISTINCT origem) > 1 THEN 'mista'
        WHEN max(origem) = 'manual'     THEN 'manual'
        WHEN max(origem) IS NULL        THEN 'indefinida'
        ELSE 'medida'
      END AS origem_hora
    FROM base
    GROUP BY servico_chave, servico_id, servico
  )
  SELECT
    jsonb_agg(jsonb_build_object(
      'servico_id',       servico_id,
      'servico',          servico,
      'horas',            COALESCE(horas, 0),
      'custo',            COALESCE(custo, 0),
      'custo_hora_medio', custo_hora_medio,
      'apontamentos',     apontamentos,
      'origem_hora',      origem_hora,
      'situacao',         CASE WHEN COALESCE(horas, 0) > 0 THEN 'ok' ELSE 'sem_hora' END
    ) ORDER BY custo DESC NULLS LAST),
    COALESCE(sum(custo), 0),
    COALESCE(sum(horas), 0),
    count(*)::int
  INTO v_linhas, v_custo, v_horas, v_serv
  FROM agg;

  RETURN jsonb_build_object(
    'ok',          true,
    'company_id',  p_company_id,
    'periodo_ref', v_mes_ini,
    'periodo_ini', v_mes_ini,
    'periodo_fim', (v_mes_fim - 1),
    'custo_total', round(v_custo, 2),
    'horas_total', round(v_horas, 2),
    'n_servicos',  v_serv,
    'linhas',      COALESCE(v_linhas, '[]'::jsonb)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_custo_por_servico(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_custo_por_servico(uuid, date) TO authenticated, service_role;

-- RD-95: chaves de ajuda ("?" nos KPIs e colunas da seção "Custo por serviço" da Rentabilidade).
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
VALUES
('pm.custo_servico.mes','Custo por serviço','Mês de referência',
 'Escolha o mês que você quer analisar; o custo é a soma das horas apontadas naquele mês.',
 'Define de qual mês vêm as horas e o custo que serão agrupados por serviço.',
 'Dezembro/2026 para ver o custo por serviço do mês corrente.',
 'Escolher um mês sem horas apontadas: as linhas ficam vazias.',
 1,'/dashboard/pm/rentabilidade','pm','publicado'),
('pm.custo_servico.custo_total','Custo por serviço','Custo total do mês',
 'Valor automático. Soma do custo de todas as horas medidas no mês (horas × custo/hora de cada apontamento).',
 'É o custo total que a margem por serviço subtrai da receita — o outro lado da conta da rentabilidade.',
 'R$ 1.840,05 somando todos os serviços do mês.',
 'Comparar com um custo de folha total: aqui só entram as horas apontadas, não a folha inteira.',
 2,'/dashboard/pm/rentabilidade','pm','publicado'),
('pm.custo_servico.horas_total','Custo por serviço','Horas medidas no mês',
 'Valor automático. Total de horas apontadas no mês, somando todos os serviços (só horas de confiança normal).',
 'Mostra quanto tempo a equipe gastou; divide o custo total e dá o custo/hora médio.',
 '25,89 h apontadas no mês.',
 'Esperar incluir horas de baixa confiança: elas ficam de fora do custo medido, igual à Rentabilidade.',
 3,'/dashboard/pm/rentabilidade','pm','publicado'),
('pm.custo_servico.servico','Custo por serviço','Serviço',
 'Não se preenche. Cada linha é um serviço (do job apontado); sem serviço cadastrado aparece "(sem serviço)".',
 'Agrupa o custo pelo tipo de peça produzida, para casar com a receita por serviço e fechar a margem.',
 'Carrossel, Reels, Landing page…',
 'Horas apontadas sem job ou sem serviço caem em "(sem serviço)" — reveja o apontamento para o custo cair no serviço certo.',
 4,'/dashboard/pm/rentabilidade','pm','publicado'),
('pm.custo_servico.custo_hora_medio','Custo por serviço','Custo/hora médio',
 'Valor automático. Custo do serviço dividido pelas horas do serviço no mês.',
 'Mostra quanto custa, na média, cada hora gasta naquele serviço — base do preço mínimo e da margem.',
 'R$ 120,00/h em Carrossel, R$ 45,00/h em Post feed.',
 'Comparar custo/hora entre meses com volumes muito diferentes: poucos apontamentos distorcem a média.',
 5,'/dashboard/pm/rentabilidade','pm','publicado'),
('pm.custo_servico.origem_hora','Custo por serviço','Origem da hora',
 'Não se preenche. Diz de onde veio a hora: "medida" (registrada pelo sistema), "manual" (digitada) ou "mista".',
 'Dá a confiança do custo: hora medida é mais confiável que digitada (CEO: cada número mostra a origem).',
 'Carrossel com origem "manual"; um serviço com apontamentos dos dois tipos aparece como "mista".',
 'Tratar hora manual como medida: a origem indica o quanto confiar no custo daquele serviço.',
 6,'/dashboard/pm/rentabilidade','pm','publicado')
ON CONFLICT (chave) DO NOTHING;

-- RD-98 p3: registrar a nova RPC consumida pela tela (sem duplicar; preserva as já registradas).
UPDATE public.system_screens
   SET rpcs_chamadas = (
     SELECT ARRAY(SELECT DISTINCT unnest(COALESCE(rpcs_chamadas, ARRAY[]::text[]) || ARRAY['fn_pm_custo_por_servico']::text[]))
   )
 WHERE rota = '/dashboard/pm/rentabilidade'
   AND NOT ('fn_pm_custo_por_servico' = ANY(COALESCE(rpcs_chamadas, ARRAY[]::text[])));
