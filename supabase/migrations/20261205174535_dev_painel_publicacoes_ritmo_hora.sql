-- Aba "Codes" (CEO 03/12, URGENTE — /dashboard/dev cego desde 02/12 21:22): o painel enxerga as publicações e o ritmo de
-- hora em hora. Migration ADITIVA (coluna, tabela e função NOVAS; nenhum objeto existente é reescrito):
--  (1) erp_agente_rotina.pausado_ate — pausa com data: status "Pausado até <dia hh:mm>", nunca "Travado".
--      Dev 1 (desenvolvedor_4_g) e Dev 2 (auditor_pdca_1) pausados até 04/12 16:00 (Brasília), pedido do CEO.
--  (2) erp_esteira_fila_ordem — a fila-merge.sh grava a ORDEM REAL da rodada (FILA_FRENTE primeiro) e o último merge.
--      "Próximas publicações" segue essa ordem; o banner acusa "registro de publicações parado" quando a main recebeu merge
--      depois do último registro em erp_dev_entrega. Uma linha só (id = 1). Grava só service_role; lê só a equipe PS.
--  (3) fn_codes_execucao_agora() — última execução por Code (erp_code_execucao_log: iniciada/encerrada/criado) e
--      execução ABERTA agora. O log é gravado no FIM da rodada (fn_code_log_execucao), então "aberta" = linha do log ainda
--      sem encerrada_em OU sessão ativa no lease (renovada há < 12 min) que ainda não tem a linha de fim no log.
--      Mesma guarda do painel (fn_dev_painel_pode_ver); sem acesso, vazio.

-- (1) pausa com data ---------------------------------------------------------------------------------------------------
ALTER TABLE public.erp_agente_rotina ADD COLUMN IF NOT EXISTS pausado_ate timestamptz;
COMMENT ON COLUMN public.erp_agente_rotina.pausado_ate IS
  'Aba Codes (CEO 03/12): Code pausado de propósito até esta hora — o painel mostra "Pausado até <dia hh:mm>" e nunca "Travado". NULL ou passado = sem pausa.';
UPDATE public.erp_agente_rotina
   SET pausado_ate = '2026-12-04 16:00-03'::timestamptz
 WHERE agente IN ('desenvolvedor_4_g', 'auditor_pdca_1');

-- (2) ordem real da fila + último merge ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.erp_esteira_fila_ordem (
  id              smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  ordem           integer[] NOT NULL DEFAULT '{}',
  frente          integer[] NOT NULL DEFAULT '{}',
  run_url         text,
  atualizado_em   timestamptz NOT NULL DEFAULT now(),
  ultimo_merge_em timestamptz,
  ultimo_merge_pr integer
);
COMMENT ON TABLE public.erp_esteira_fila_ordem IS
  'Aba Codes (CEO 03/12): ordem real da fila de merge na última rodada (FILA_FRENTE, hub, prioridade, entrada) e o último merge feito pela fila. Gravada só pela fila-merge.sh (service_role). Leitura só equipe PS.';

ALTER TABLE public.erp_esteira_fila_ordem ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.erp_esteira_fila_ordem FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.erp_esteira_fila_ordem TO authenticated;
GRANT ALL ON TABLE public.erp_esteira_fila_ordem TO service_role;
DROP POLICY IF EXISTS erp_esteira_fila_ordem_sel_equipe_ps ON public.erp_esteira_fila_ordem;
CREATE POLICY erp_esteira_fila_ordem_sel_equipe_ps ON public.erp_esteira_fila_ordem
  FOR SELECT TO authenticated USING (public.fn_dev_painel_pode_ver());

-- (3) execução por Code: última e aberta agora ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_codes_execucao_agora()
RETURNS TABLE(agente text, ultima_execucao timestamptz, aberta_desde timestamptz, sessoes_24h integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  WITH ex AS (
    SELECT l.agente,
           max(greatest(l.iniciada_em, l.encerrada_em, l.criado_em)) AS ultima,
           max(l.iniciada_em) FILTER (WHERE l.encerrada_em IS NULL AND l.iniciada_em > now() - interval '2 hours') AS aberta_log,
           count(*) FILTER (WHERE l.criado_em > now() - interval '24 hours')::int AS n24
    FROM public.erp_code_execucao_log l
    WHERE l.criado_em > now() - interval '30 days'
    GROUP BY l.agente
  ), ls AS (
    SELECT s.agente, max(s.iniciada_em) AS iniciada_em
    FROM public.erp_agente_sessao_lease s
    WHERE s.renovada_em >= s.iniciada_em
      AND s.renovada_em > now() - interval '12 minutes'
      AND NOT EXISTS (SELECT 1 FROM public.erp_code_execucao_log l
                      WHERE l.agente = s.agente AND l.encerrada_em IS NOT NULL AND l.iniciada_em >= s.iniciada_em)
    GROUP BY s.agente
  )
  SELECT coalesce(ex.agente, ls.agente),
         greatest(ex.ultima, ls.iniciada_em),
         greatest(ex.aberta_log, ls.iniciada_em),
         coalesce(ex.n24, 0)
  FROM ex FULL JOIN ls ON ls.agente = ex.agente
  WHERE public.fn_dev_painel_pode_ver();
$$;

REVOKE ALL ON FUNCTION public.fn_codes_execucao_agora() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_codes_execucao_agora() FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_codes_execucao_agora() TO authenticated;

COMMENT ON FUNCTION public.fn_codes_execucao_agora() IS
  'Aba Codes (CEO 03/12): por Code, a última execução (erp_code_execucao_log) e a execução aberta agora (log sem encerrada_em ou lease ativo ainda sem a linha de fim). Só leitura, gated por fn_dev_painel_pode_ver.';
