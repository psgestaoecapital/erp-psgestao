-- P&M · Biblioteca de ativos (tela 133 · req 34215aaf · fatia busca-por-marcação)
-- Reconstrução da #7909 a partir da main (o ramo anterior ficou com história desconexa da main — merge-base vazio).
--
-- A coluna agency_job_peca_final.tags (text[]) já existe em produção, mas a leitura transversal
-- fn_agency_biblioteca_pecas_listar(p_company_id, p_cliente_id) NÃO devolvia as marcações, então a página
-- não as mostrava nem conseguia buscar por elas. Esta fatia só ACRESCENTA o campo `tags` ao JSON das peças
-- (sem mudar guarda, escopo por empresa ou qualquer outra coluna — o corpo é idêntico à versão viva conferida
-- com pg_get_functiondef), cadastra o "?" (RD-95) da nova coluna "Marcações" e marca as peças da DEMO P&M
-- (só is_demo) para a busca por marcação ter prova na jornada.
-- A sugestão de marcações por IA segue como fatia própria (usa o teto de custo de IA e revisão).
--
-- Aditiva e idempotente. SECURITY DEFINER, guarda de empresa intacta, REVOKE anon/PUBLIC + GRANT authenticated.
-- A tabela agency_job_peca_final NÃO tem gatilho (conferido no banco), então o UPDATE SÓ-DEMO não dispara guarda
-- por linha no deploy (lição #8246/#8406). Faixa Dev 5 (segundos :45), acima da última migration da main.

-- ── leitura transversal: acrescenta `tags` ao JSON das peças (resto idêntico à versão viva) ──────────────────────
CREATE OR REPLACE FUNCTION public.fn_agency_biblioteca_pecas_listar(p_company_id uuid, p_cliente_id uuid DEFAULT NULL::uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_pecas    jsonb;
  v_clientes jsonb;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'Selecione uma empresa para ver a biblioteca de peças.' USING ERRCODE = '22023';
  END IF;
  PERFORM public.fn__guarda_empresa(p_company_id);

  -- peças finais dos jobs DESTA empresa (histórico vivo: todas as versões), opcionalmente de um cliente
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', pf.id,
           'job_id', pf.job_id,
           'job_titulo', COALESCE(NULLIF(btrim(j.titulo), ''), j.numero, 'Job'),
           'cliente_id', j.cliente_id,
           'cliente_nome', COALESCE(NULLIF(btrim(c.nome), ''), NULLIF(btrim(c.nome_fantasia), ''), 'Sem cliente'),
           'versao', pf.versao,
           'titulo', pf.titulo,
           'descricao', COALESCE(pf.descricao, ''),
           'link_nuvem', pf.link_nuvem,
           'arquivo_nome', COALESCE(pf.arquivo_nome, ''),
           'tags', to_jsonb(COALESCE(pf.tags, ARRAY[]::text[])),
           'aprovado_por', COALESCE(pf.aprovado_por, ''),
           'aprovado_em', pf.aprovado_em
         ) ORDER BY c.nome NULLS LAST, j.titulo NULLS LAST, pf.versao DESC), '[]'::jsonb)
    INTO v_pecas
    FROM public.agency_job_peca_final pf
    JOIN public.agency_jobs j   ON j.id = pf.job_id AND j.excluido_em IS NULL
    LEFT JOIN public.agency_clientes c ON c.id = j.cliente_id AND c.excluido_em IS NULL
   WHERE pf.company_id = p_company_id
     AND (p_cliente_id IS NULL OR j.cliente_id = p_cliente_id);

  -- clientes que têm pelo menos uma peça final (monta o filtro sem outra chamada)
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', t.cliente_id, 'nome', t.nome) ORDER BY t.nome), '[]'::jsonb)
    INTO v_clientes
    FROM (
      SELECT DISTINCT j.cliente_id,
             COALESCE(NULLIF(btrim(c.nome), ''), NULLIF(btrim(c.nome_fantasia), ''), 'Sem cliente') AS nome
        FROM public.agency_job_peca_final pf
        JOIN public.agency_jobs j   ON j.id = pf.job_id AND j.excluido_em IS NULL
        LEFT JOIN public.agency_clientes c ON c.id = j.cliente_id AND c.excluido_em IS NULL
       WHERE pf.company_id = p_company_id
         AND j.cliente_id IS NOT NULL
    ) t;

  RETURN jsonb_build_object('ok', true, 'pecas', v_pecas, 'clientes', v_clientes);
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_agency_biblioteca_pecas_listar(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_agency_biblioteca_pecas_listar(uuid, uuid) TO authenticated, service_role;

-- ── ajuda "?" (RD-95) da nova coluna "Marcações" ─────────────────────────────────────────────────────────────────
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical)
VALUES
  ('pm.biblioteca.col_tags', '/dashboard/pm/biblioteca', 'Biblioteca',
   'Marcações',
   'Mostra as marcações (tags) da peça. São palavras curtas que descrevem o conteúdo e ajudam a achar a arte depois.',
   'Permitem encontrar peças pelo assunto (ex.: "promoção", "feriado", "café") além de título, cliente e job — a busca olha as marcações também.',
   'post · feed · café — e buscar por "café" traz todas as peças com essa marcação.',
   'Esperar marcação onde ninguém marcou: peça sem marcação ainda é encontrada pelo título, cliente, job e descrição.',
   'pm')
ON CONFLICT (chave) DO NOTHING;

-- ── prova na jornada (SÓ-DEMO): marca as peças da DEMO P&M para a busca por marcação ter resultado ───────────────
-- Guarda tripla: company_id da DEMO P&M, is_demo = true e marcação ainda vazia (idempotente; nunca toca dado real).
UPDATE public.agency_job_peca_final pf
   SET tags = ARRAY['post','feed','café','bebida']::text[]
 WHERE pf.company_id = 'b0700000-0000-4000-a000-000000000002'
   AND EXISTS (SELECT 1 FROM public.companies co WHERE co.id = pf.company_id AND co.is_demo = true)
   AND pf.titulo ILIKE 'Post — Bom dia com café coado%'
   AND pf.versao = 1
   AND (pf.tags IS NULL OR cardinality(pf.tags) = 0);

UPDATE public.agency_job_peca_final pf
   SET tags = ARRAY['post','feed','legenda','café']::text[]
 WHERE pf.company_id = 'b0700000-0000-4000-a000-000000000002'
   AND EXISTS (SELECT 1 FROM public.companies co WHERE co.id = pf.company_id AND co.is_demo = true)
   AND pf.titulo ILIKE 'Post — Bom dia com café coado%'
   AND pf.versao = 2
   AND (pf.tags IS NULL OR cardinality(pf.tags) = 0);
