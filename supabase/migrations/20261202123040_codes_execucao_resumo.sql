-- Aba "Codes" (CEO/Eng. Chefe 30/11): os cartões "Saúde dos Codes" mostravam "sem atividade 24 h" e
-- "parado (sem sessão registrada)" para Codes que rodaram a noite toda, porque a tela lia SÓ
-- erp_agente_sessao_lease — esse lease só existe durante a sessão e some ao encerrar. Entre sessões o Code
-- parecia morto. A fonte real de atividade entre sessões é erp_code_execucao_log (uma linha por execução,
-- gravada no FIM de cada sessão por fn_code_log_execucao).
--
-- Esta função é SÓ LEITURA e aditiva. authenticated não tem SELECT em erp_code_execucao_log, então a tela
-- não consegue ler a tabela direto; esta RPC entrega só o resumo por Code (última execução + nº em 24 h),
-- protegida pela MESMA regra do painel (fn_dev_painel_pode_ver → equipe PS ativa). Sem acesso, retorna vazio.
CREATE OR REPLACE FUNCTION public.fn_codes_execucao_resumo()
RETURNS TABLE(agente text, ultima_execucao timestamptz, sessoes_24h integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT l.agente,
         max(l.criado_em) AS ultima_execucao,
         count(*) FILTER (WHERE l.criado_em > now() - interval '24 hours')::int AS sessoes_24h
  FROM public.erp_code_execucao_log l
  WHERE public.fn_dev_painel_pode_ver()
    AND l.criado_em > now() - interval '30 days'
  GROUP BY l.agente;
$$;

REVOKE ALL ON FUNCTION public.fn_codes_execucao_resumo() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_codes_execucao_resumo() FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_codes_execucao_resumo() TO authenticated;

COMMENT ON FUNCTION public.fn_codes_execucao_resumo() IS
  'Aba Codes: resumo de atividade por Code (última execução e nº de sessões em 24 h) a partir de erp_code_execucao_log. Só leitura, gated por fn_dev_painel_pode_ver.';
