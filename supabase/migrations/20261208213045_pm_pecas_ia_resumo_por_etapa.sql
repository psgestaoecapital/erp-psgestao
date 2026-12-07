-- P&M · tela 134 (req 06426fda) · Produtividade 5× — ganho de IA POR ETAPA
--
-- Falta (auditoria rodadas 37/38): fn_pm_pecas_ia_resumo só soma as peças com IA × sem IA × não marcada
-- por empresa/período. O requisito 06426fda pede medir o ganho real POR ETAPA (peças ponderadas por hora).
--
-- Entrega desta fatia (aditiva): a MESMA função passa a devolver também "por_etapa" — para cada etapa do
-- fluxo do job, quantas peças com IA, sem IA e não marcadas, e as HORAS/PEÇA de cada lado (com IA × sem IA).
--
-- COMO a peça ganha uma etapa (RD-38 — medido no dado, nada suposto):
--   • A peça final pertence a um job; o job tem etapas cronometradas em agency_job_etapa
--     (iniciada_em / concluida_em, medir_tempo). A peça é creditada à etapa do MESMO job cuja janela de tempo
--     [iniciada_em, concluida_em] contém o created_at da peça (a etapa em que o job estava quando a peça saiu).
--     Havendo mais de uma, vale a de início mais recente; sem janela que contenha a peça → "Sem etapa".
--   • HORAS da etapa = concluida_em − iniciada_em (só quando medir_tempo e as duas datas existem; senão NULL).
--     A duração de cada instância de etapa é dividida IGUALMENTE entre as peças creditadas a ela (duração ÷ k),
--     de modo que cada peça recebe uma fatia honesta de horas. Somadas por etapa e por lado, dão as horas/peça
--     de cada lado. Onde não há cronometragem, a peça entra só na CONTAGEM (horas NULL), nunca com número inventado.
--   • O "ganho" (h/peça sem IA vs h/peça com IA) é calculado na tela SÓ quando os dois lados têm base de horas;
--     sem base, a tela mostra estado honesto ("sem base"), nunca induz a número (RD-107 §2).
--
-- ADITIVA (RD-52): CREATE OR REPLACE da mesma função (mesma assinatura, SECURITY DEFINER, guarda
-- fn_agency_assert); acrescenta a chave por_etapa ao JSON sem remover com_ia/sem_ia/nao_marcada/marcadas/total.
-- Sem DDL de estrutura, sem RLS/grant novos (CREATE OR REPLACE preserva privilégios; REVOKE/GRANT reafirmados).
-- Code: desenvolvedor_5_g

CREATE OR REPLACE FUNCTION public.fn_pm_pecas_ia_resumo(
  p_company_id uuid,
  p_desde date,
  p_ate date
)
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
      count(*) FILTER (WHERE feita_com_ia IS FALSE AND horas_peca IS NOT NULL) AS n_sem_h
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
    'horas_peca_sem', CASE WHEN n_sem_h > 0 THEN round((horas_sem / n_sem_h)::numeric, 2) ELSE NULL END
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
    'por_etapa', v_por_etapa  -- ganho de IA por etapa do fluxo do job (contagem + horas/peça por lado)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_pecas_ia_resumo(uuid, date, date) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_pm_pecas_ia_resumo(uuid, date, date) TO authenticated;

-- Ajuda ("?") das colunas novas do bloco "Ganho de IA por etapa" (idempotente por chave).
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('pm.prod5x.etapa_ia_com',
  '/dashboard/pm/produtividade-5x', 'Produtividade 5×', 'Peças com IA (por etapa)',
  'Indicador de leitura (não se preenche aqui): nesta etapa do fluxo do job, quantas peças finais foram marcadas "feita com IA". A marca por peça é feita no bloco "Peças finais" do job, na Pauta.',
  'Mostra em quais etapas a IA já está sendo usada, para comparar o esforço com e sem IA e agir onde o ganho ainda não apareceu.',
  'Criação: 8 peças com IA; Revisão: 3 com IA.',
  'Comparar etapas com poucas peças marcadas: marque as peças na Pauta para a leitura ficar fiel.',
  'pm', 36, 1, 'publicado'),
 ('pm.prod5x.etapa_ia_sem',
  '/dashboard/pm/produtividade-5x', 'Produtividade 5×', 'Peças sem IA (por etapa)',
  'Indicador de leitura (não se preenche aqui): nesta etapa, quantas peças finais foram marcadas "sem IA" (feitas sem apoio de IA). A peça ainda SEM marca não entra aqui — ela aparece à parte.',
  'É o lado de comparação do ganho: o esforço por peça sem IA, para medir quanto a IA reduz o tempo em cada etapa.',
  'Criação: 2 peças sem IA.',
  'Achar que a peça sem marca é "sem IA": só não foi marcada ainda.',
  'pm', 37, 1, 'publicado'),
 ('pm.prod5x.etapa_ia_hpeca',
  '/dashboard/pm/produtividade-5x', 'Produtividade 5×', 'Horas por peça (por etapa)',
  'Indicador de leitura (não se preenche aqui): as horas médias por peça nesta etapa, calculadas a partir do tempo cronometrado da etapa (início → conclusão) dividido pelas peças feitas nela, separando com IA de sem IA.',
  'Compara o esforço por peça com e sem IA na mesma etapa — é a base do ganho de produtividade 4–5× por etapa.',
  'Criação: 0,8 h/peça com IA vs 2,5 h/peça sem IA.',
  'Ler o número onde a etapa não é cronometrada (medir tempo desligado): sem tempo não há horas por peça, só a contagem.',
  'pm', 38, 1, 'publicado'),
 ('pm.prod5x.etapa_ia_ganho',
  '/dashboard/pm/produtividade-5x', 'Produtividade 5×', 'Ganho na etapa',
  'Indicador de leitura (não se preenche aqui): quantas vezes a IA reduz as horas por peça nesta etapa — horas/peça sem IA dividido por horas/peça com IA. Só aparece quando os DOIS lados têm base de horas.',
  'Mostra onde a IA já multiplica a produtividade (meta 4–5×) e onde ainda falta ganho, etapa a etapa.',
  'Revisão: 3,1× (de 2,5 h/peça para 0,8 h/peça).',
  'Esperar o ganho onde um dos lados não tem peça cronometrada: sem os dois lados, a leitura fica "sem base".',
  'pm', 39, 1, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota            = EXCLUDED.rota,
  grupo           = EXCLUDED.grupo,
  rotulo          = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve  = EXCLUDED.para_que_serve,
  exemplo         = EXCLUDED.exemplo,
  erro_comum      = EXCLUDED.erro_comum,
  vertical        = EXCLUDED.vertical,
  versao          = EXCLUDED.versao,
  status          = EXCLUDED.status,
  atualizado_em   = now();
