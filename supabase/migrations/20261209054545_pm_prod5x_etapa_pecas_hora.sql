-- P&M · Painel 5× (Produtividade, /dashboard/pm/produtividade-5x) · req 06426fda fatia 2b
-- "Peças/hora por etapa" (SEM ponderação) + "× base" (janela anterior de 28 dias), na leitura por etapa do fluxo.
--
-- Decisão do Eng. Chefe (rodada 42, 07/12): na leitura por etapa, mostrar peças/hora por etapa SEM ponderação,
-- com × base vindo DESTA MESMA RPC (fn_pm_pecas_ia_resumo) na janela de 28 dias imediatamente anterior ao período;
-- "sem base" onde faltar hora cronometrada. A ponderação por tipo de job vale para a pessoa/empresa (métrica
-- ponderada da empresa) e NÃO se reparte por etapa — por isso aqui a conta é peça contada ÷ hora cronometrada, sem peso.
--
-- O QUE MUDA NA RPC (aditivo e compatível): cada item de `por_etapa` ganha três campos novos — `pecas_com_hora`
-- (peças da etapa que têm hora cronometrada, de qualquer marcação de IA), `horas_etapa` (horas cronometradas somadas
-- da etapa) e `pecas_hora` (pecas_com_hora ÷ horas_etapa, NULL quando não há hora = "sem base"). Os campos antigos
-- (com_ia, sem_ia, horas_peca_com/sem, etc.) ficam IGUAIS — a seção "Ganho de IA por etapa" segue funcionando.
-- peças/hora inclui a peça não marcada que tenha hora (RD-38: é a produtividade bruta da etapa, independe da IA).
--
-- SEGURANÇA: SECURITY DEFINER com fn_agency_assert (guarda de empresa, como já era); CREATE OR REPLACE preserva a
-- lógica; REVOKE anon/PUBLIC e GRANT só a authenticated/service_role (estado atual: sem anon). Sem dado de cliente.
-- RD-52: arquivo em supabase/migrations + PR; versão acima da main e no máximo agora + 2 dias (faixa de segundos :45).

CREATE OR REPLACE FUNCTION public.fn_pm_pecas_ia_resumo(p_company_id uuid, p_desde date, p_ate date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_com integer;
  v_sem integer;
  v_nm  integer;
  v_por_etapa jsonb;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);

  SELECT
    count(*) FILTER (WHERE feita_com_ia IS TRUE),
    count(*) FILTER (WHERE feita_com_ia IS FALSE),
    count(*) FILTER (WHERE feita_com_ia IS NULL)
  INTO v_com, v_sem, v_nm
  FROM public.agency_job_peca_final
  WHERE company_id = p_company_id
    AND created_at::date >= p_desde
    AND created_at::date <= p_ate;

  v_com := COALESCE(v_com, 0);
  v_sem := COALESCE(v_sem, 0);
  v_nm  := COALESCE(v_nm, 0);

  -- Ganho por etapa: credita cada peça à etapa do seu job cuja janela de tempo contém o created_at da peça,
  -- e divide a duração cronometrada da etapa igualmente entre as peças creditadas a ela (RD-38).
  WITH pecas AS (
    SELECT p.id, p.job_id, p.created_at, p.feita_com_ia
    FROM public.agency_job_peca_final p
    WHERE p.company_id = p_company_id
      AND p.created_at::date >= p_desde
      AND p.created_at::date <= p_ate
  ),
  atrib AS (
    SELECT
      pe.id,
      pe.feita_com_ia,
      e.id AS etapa_id,
      COALESCE(NULLIF(btrim(e.nome), ''), 'Sem etapa') AS etapa_nome,
      CASE
        WHEN e.medir_tempo IS TRUE AND e.iniciada_em IS NOT NULL AND e.concluida_em IS NOT NULL
        THEN EXTRACT(EPOCH FROM (e.concluida_em - e.iniciada_em)) / 3600.0
        ELSE NULL
      END AS etapa_horas
    FROM pecas pe
    LEFT JOIN LATERAL (
      SELECT ee.id, ee.nome, ee.medir_tempo, ee.iniciada_em, ee.concluida_em
      FROM public.agency_job_etapa ee
      WHERE ee.company_id = p_company_id
        AND ee.job_id = pe.job_id
        AND ee.iniciada_em IS NOT NULL
        AND ee.iniciada_em <= pe.created_at
        AND (ee.concluida_em IS NULL OR ee.concluida_em >= pe.created_at)
      ORDER BY ee.iniciada_em DESC
      LIMIT 1
    ) e ON TRUE
  ),
  inst AS ( -- quantas peças foram creditadas a cada instância de etapa (para dividir a duração)
    SELECT etapa_id, count(*) AS k
    FROM atrib WHERE etapa_id IS NOT NULL GROUP BY etapa_id
  ),
  peca_horas AS (
    SELECT
      a.feita_com_ia,
      a.etapa_nome,
      CASE WHEN a.etapa_horas IS NOT NULL AND i.k > 0 THEN a.etapa_horas / i.k ELSE NULL END AS horas_peca
    FROM atrib a
    LEFT JOIN inst i ON i.etapa_id = a.etapa_id
  ),
  agg AS (
    SELECT
      etapa_nome,
      count(*) FILTER (WHERE feita_com_ia IS TRUE)  AS com_ia,
      count(*) FILTER (WHERE feita_com_ia IS FALSE) AS sem_ia,
      count(*) FILTER (WHERE feita_com_ia IS NULL)  AS nao_marcada,
      sum(horas_peca) FILTER (WHERE feita_com_ia IS TRUE)  AS horas_com,
      sum(horas_peca) FILTER (WHERE feita_com_ia IS FALSE) AS horas_sem,
      count(*) FILTER (WHERE feita_com_ia IS TRUE  AND horas_peca IS NOT NULL) AS n_com_h,
      count(*) FILTER (WHERE feita_com_ia IS FALSE AND horas_peca IS NOT NULL) AS n_sem_h,
      -- req 06426fda fatia 2b: peças/hora da etapa SEM ponderação — TODA peça com hora cronometrada (inclusive a
      -- não marcada) sobre as horas cronometradas da etapa. Independe da marcação de IA (é produtividade bruta).
      count(*) FILTER (WHERE horas_peca IS NOT NULL) AS n_hora,
      sum(horas_peca)                                AS horas_tot
    FROM peca_horas
    GROUP BY etapa_nome
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'etapa',          etapa_nome,
    'com_ia',         com_ia,
    'sem_ia',         sem_ia,
    'nao_marcada',    nao_marcada,
    'marcadas',       com_ia + sem_ia,
    'horas_com',      round(COALESCE(horas_com, 0)::numeric, 2),
    'horas_sem',      round(COALESCE(horas_sem, 0)::numeric, 2),
    'horas_peca_com', CASE WHEN n_com_h > 0 THEN round((horas_com / n_com_h)::numeric, 2) ELSE NULL END,
    'horas_peca_sem', CASE WHEN n_sem_h > 0 THEN round((horas_sem / n_sem_h)::numeric, 2) ELSE NULL END,
    -- fatia 2b: produtividade da etapa (peças/hora, sem ponderação) e sua base de horas
    'pecas_com_hora', n_hora,
    'horas_etapa',    round(COALESCE(horas_tot, 0)::numeric, 2),
    'pecas_hora',     CASE WHEN COALESCE(horas_tot, 0) > 0 AND n_hora > 0
                           THEN round((n_hora::numeric) / horas_tot, 3) ELSE NULL END
  ) ORDER BY (com_ia + sem_ia) DESC, etapa_nome), '[]'::jsonb)
  INTO v_por_etapa
  FROM agg;

  RETURN jsonb_build_object(
    'ok', true,
    'com_ia', v_com,
    'sem_ia', v_sem,          -- SÓ feita_com_ia IS FALSE (não inclui a não marcada)
    'nao_marcada', v_nm,      -- feita_com_ia IS NULL — peça ainda sem marca
    'marcadas', v_com + v_sem,-- base para o % de ganho (exclui a não marcada)
    'total', v_com + v_sem + v_nm,
    'por_etapa', v_por_etapa  -- ganho de IA por etapa + peças/hora e horas cronometradas da etapa (fatia 2b)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_pecas_ia_resumo(uuid, date, date) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_pecas_ia_resumo(uuid, date, date) TO authenticated, service_role;

-- RD-95: "?" das colunas novas (peças/hora por etapa e × base). Texto em linguagem do usuário, deixando claro que a
-- ponderação por tipo de job é da pessoa/empresa e NÃO se reparte por etapa (aqui é peça contada ÷ hora, sem peso).
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'pm', 'publicado'
FROM (VALUES
 ('pm.prod5x.etapa_pecas_hora', 'Produtividade 5x', 'Peças/hora (por etapa)',
  'Você não preenche: é a quantidade de peças concluídas na etapa dividida pelas horas cronometradas dessa etapa, SEM ponderação. Conta toda peça que tem hora cronometrada, com ou sem IA.',
  'Mostra a produtividade bruta de cada etapa do fluxo (quantas peças saem por hora). A ponderação por tipo de job (que pesa cada entrega pelo esforço) vale para a pessoa e para a empresa e NÃO se reparte por etapa — por isso aqui a conta é peça contada por hora, sem peso.',
  '6 peças com 3 horas cronometradas na etapa → 2,0 peças/hora.',
  'Esperar um número quando a etapa não tem tempo cronometrado: sem horas na etapa, a coluna mostra "sem base".',
  10, '/dashboard/pm/produtividade-5x'),
 ('pm.prod5x.etapa_pecas_base', 'Produtividade 5x', '× base (por etapa)',
  'Você não preenche: é a produtividade da etapa no período (peças/hora) dividida pela mesma produtividade dela nas 4 semanas (28 dias) imediatamente anteriores. Mostra quantas vezes a etapa está acima da própria linha de base.',
  'Leva a meta de 5× para o nível de cada etapa do fluxo: dá para ver qual etapa já multiplicou a produtividade (por exemplo, com os recursos de IA) e qual ainda está na base.',
  'Base 1,0 peça/hora e período atual 3,0 peças/hora → 3,0× (três vezes o que a etapa fazia antes).',
  'Esperar um número quando não há peças com hora cronometrada na janela anterior: sem base para comparar, a coluna mostra "sem base".',
  11, '/dashboard/pm/produtividade-5x'),
 -- fatia 2b parte 2: métrica PONDERADA da empresa (base, meta, % atingido) — já calculada por fn_pm_produtividade_ponderada.
 ('pm.prod5x.pond_atual', 'Produtividade 5x', 'Produtividade ponderada (empresa)',
  'Você não preenche: é calculado. São as entregas da empresa no período PONDERADAS pelo esforço (peso por tipo de job, calibrado pelas horas reais) divididas pelas horas trabalhadas.',
  'Mede a produtividade da empresa pesando cada entrega pelo tipo de job — diferente da contagem simples de peças por etapa. É a base da meta de +50% (e, no acumulado, do caminho para 5×).',
  '15 entregas ponderadas em 280,4 horas → 0,054 entregas ponderadas por hora.',
  'Comparar direto com peças/hora por etapa: aquela é por etapa e sem peso; esta é da empresa inteira e com peso por tipo de job.',
  12, '/dashboard/pm/produtividade-5x'),
 ('pm.prod5x.pond_base', 'Produtividade 5x', 'Base ponderada (4 semanas)',
  'Você não preenche: é a produtividade ponderada da empresa nas 4 semanas imediatamente anteriores ao período, no mesmo cálculo com peso por tipo de job.',
  'É a linha de base da meta: o patamar que a empresa fazia antes, com o qual o período atual é comparado.',
  '0,036 entregas ponderadas por hora nas 4 semanas anteriores.',
  'Esperar um número quando não há horas lançadas nas 4 semanas anteriores: sem base, a métrica mostra "sem base".',
  13, '/dashboard/pm/produtividade-5x'),
 ('pm.prod5x.pond_meta', 'Produtividade 5x', 'Meta (+50% da base)',
  'Você não preenche: é a base ponderada multiplicada por 1,5 (meta de +50% sobre a linha de base das 4 semanas anteriores).',
  'É o alvo imediato da produtividade ponderada da empresa no caminho da meta maior de 5×.',
  'Base 0,036 → meta 0,054 entregas ponderadas por hora.',
  'Confundir com a meta de 5×: esta meta é o próximo passo (+50% sobre a base); a de 5× é o alvo de longo prazo.',
  14, '/dashboard/pm/produtividade-5x'),
 ('pm.prod5x.pond_atingido', 'Produtividade 5x', '% atingido da base',
  'Você não preenche: é a produtividade ponderada do período dividida pela base das 4 semanas anteriores, em porcentagem.',
  'Mostra, em uma linha, o quanto a empresa já cresceu sobre a própria base (100% = igual à base; 150% = na meta de +50%).',
  'Período 0,054 e base 0,036 → 150% da base (na meta).',
  'Esperar um número sem base de 4 semanas para comparar: sem base, a métrica mostra "sem base".',
  15, '/dashboard/pm/produtividade-5x')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
