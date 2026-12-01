-- Bandeja dos sócios — OK de qualquer sócio publica, sem depender do CEO nem do revisor (P0 · CEO 30/11 18:06).
-- fn_pr_aprovacao_valida: a fila de merge pergunta ao BANCO se uma PR tem OK de sócio para um patch-id.
--   - Só o canal de serviço chama (a fila, com a service_role).
--   - Vale a decisão MAIS RECENTE da PR: se depois da aprovação veio uma recusa, NÃO vale.
--   - Fonte da verdade = decisão de usuário logado em erp_pr_aprovacao (nunca só o texto do comentário do GitHub).
-- Aditiva: só função nova + ajuste do texto de ajuda do botão (catálogo). Não mexe em fn_pr_bandeja_aprovar
-- (que já exige login, sócio ativo, justificativa >= 10, versão presa e já permite aprovar a própria PR).

CREATE OR REPLACE FUNCTION public.fn_pr_aprovacao_valida(p_pr integer)
RETURNS TABLE (patch_id text, aprovado_nome text, aprovado_em timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp' AS $$
  SELECT a.patch_id, a.aprovado_nome, a.aprovado_em
  FROM public.erp_pr_aprovacao a
  WHERE a.pr_numero = p_pr
    AND a.decisao = 'aprovada'
    AND a.patch_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.erp_pr_aprovacao r
                    WHERE r.pr_numero = p_pr AND r.decisao = 'recusada' AND r.aprovado_em > a.aprovado_em)
  ORDER BY a.aprovado_em DESC
$$;
REVOKE ALL ON FUNCTION public.fn_pr_aprovacao_valida(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pr_aprovacao_valida(integer) TO service_role;

-- Texto de ajuda do botão: a fila publica sozinha quando os testes passam — não "o revisor publica" (CEO 30/11, item 4).
UPDATE public.erp_ajuda_campo
   SET para_que_serve = 'Aprovar: publica sozinho quando os testes passarem (até ~15 min), sem depender do revisor nem do CEO. Recusar: a PR fica parada e o Code recebe o motivo.',
       exemplo        = 'Aprovar a #6169 → a fila publica na próxima rodada, sem MERGE AUTORIZADO do revisor.'
 WHERE chave = 'dev.aprovar.botao';
