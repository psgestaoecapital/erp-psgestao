-- Planejamento Estratégico · Fase 1 · motor dos encontros
-- fn_pe_encontro_criar: cria um encontro do ciclo REUSANDO o motor do plano de ação
-- (erp_plano_acao_reuniao, via fn_plano_acao_reuniao_salvar), com a pauta pré-montada
-- pelas etapas escolhidas, e registra o vínculo em pe_encontro (sem caminho paralelo).
-- Aditiva: só cria a função. Tabelas pe_encontro / erp_plano_acao_reuniao já existem.

CREATE OR REPLACE FUNCTION public.fn_pe_encontro_criar(
  p_ciclo_id       uuid,
  p_etapas         integer[]   DEFAULT '{}'::integer[],
  p_titulo         text        DEFAULT NULL,
  p_data_hora      timestamptz DEFAULT NULL,
  p_local          text        DEFAULT NULL,
  p_participantes  text        DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_company  uuid;
  v_nome     text;
  v_etapas   integer[];
  v_titulo   text;
  v_pauta    text;
  v_res      jsonb;
  v_reuniao  uuid;
  v_encontro uuid;
  -- rótulos das 13 etapas (0..12) da jornada; índice do array = etapa + 1
  v_labels   text[] := ARRAY[
    'Preparar o ciclo: ano, horizonte, equipe e papéis, calendário dos encontros',
    'Diagnóstico: onde estamos + FOFA sugerida + ambiente externo',
    'Identidade: missão, visão, valores, proposta de valor',
    'Mapa estratégico (BSC): objetivos nas 4 perspectivas, com causa e efeito',
    'Metas e KPIs: indicador, linha de base e meta anual mês a mês',
    'Premissas e cenários (pessimista, base, otimista)',
    'Plano de volumes (S&OP): vendas, produção e compras',
    'Capacidade versus necessidade (gargalos)',
    'Pessoas: quadro, admissões, folha projetada, treinamentos',
    'Investimentos (CAPEX): payback, VPL, TIR e depreciação',
    'Orçamento: DRE projetado, fluxo de caixa, capital de giro, ponto de equilíbrio',
    'Plano de ação: objetivo, iniciativas e ações 5W2H',
    'Aprovar a baseline e acompanhar: orçado versus realizado e forecast'
  ];
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nao_autenticado');
  END IF;
  IF p_ciclo_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'parametros');
  END IF;

  -- resolve a empresa do ciclo (a empresa NUNCA vem do cliente; sai do próprio ciclo)
  SELECT c.company_id, c.nome INTO v_company, v_nome
  FROM pe_ciclo c
  WHERE c.id = p_ciclo_id;
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'ciclo_nao_encontrado');
  END IF;

  IF NOT public.fn__pe_pode(v_company, 'editar') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao');
  END IF;

  -- normaliza as etapas: só 0..12, sem repetição, em ordem
  SELECT COALESCE(array_agg(e ORDER BY e), '{}'::integer[])
    INTO v_etapas
  FROM (
    SELECT DISTINCT e
    FROM unnest(COALESCE(p_etapas, '{}'::integer[])) AS e
    WHERE e BETWEEN 0 AND 12
  ) q;

  -- título do encontro
  v_titulo := NULLIF(btrim(p_titulo), '');
  IF v_titulo IS NULL THEN
    v_titulo := 'Encontro de planejamento — ' || COALESCE(v_nome, 'ciclo');
  END IF;

  -- pauta pré-montada pelas etapas escolhidas (reunião nasce com a pauta pronta)
  IF array_length(v_etapas, 1) IS NULL THEN
    v_pauta := NULL;
  ELSE
    SELECT string_agg('• Etapa ' || e::text || ' — ' || v_labels[e + 1], E'\n' ORDER BY e)
      INTO v_pauta
    FROM unnest(v_etapas) AS e;
  END IF;

  -- REUSA o motor do plano de ação para criar a reunião (código, sequência, histórico)
  v_res := public.fn_plano_acao_reuniao_salvar(
    v_company,
    jsonb_build_object(
      'titulo',        v_titulo,
      'data_hora',     p_data_hora,
      'local',         NULLIF(btrim(p_local), ''),
      'participantes', NULLIF(btrim(p_participantes), ''),
      'pauta',         v_pauta,
      'status',        'agendada'
    ),
    NULL
  );

  IF COALESCE((v_res->>'ok')::boolean, false) IS DISTINCT FROM true THEN
    RETURN v_res;  -- propaga o erro do motor (titulo_obrigatorio, sem_acesso, etc.)
  END IF;

  v_reuniao := (v_res->>'id')::uuid;

  INSERT INTO pe_encontro (company_id, ciclo_id, reuniao_id, etapas)
  VALUES (v_company, p_ciclo_id, v_reuniao, v_etapas)
  RETURNING id INTO v_encontro;

  RETURN jsonb_build_object(
    'ok',             true,
    'encontro_id',    v_encontro,
    'reuniao_id',     v_reuniao,
    'reuniao_codigo', v_res->>'codigo',
    'etapas',         to_jsonb(v_etapas)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pe_encontro_criar(uuid, integer[], text, timestamptz, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pe_encontro_criar(uuid, integer[], text, timestamptz, text, text) TO authenticated;

COMMENT ON FUNCTION public.fn_pe_encontro_criar(uuid, integer[], text, timestamptz, text, text) IS
  'Planejamento Estratégico Fase 1: cria um encontro do ciclo reusando o motor do plano de ação (erp_plano_acao_reuniao), com pauta pré-montada pelas etapas, e grava o vínculo em pe_encontro. Guarda por fn__pe_pode(company, editar).';
