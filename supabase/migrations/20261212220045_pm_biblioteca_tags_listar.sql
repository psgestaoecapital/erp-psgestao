-- P&M · tela 133 Biblioteca de ativos · req 34215aaf (fatia: marcação manual + busca por marcação).
-- A fundação já está na main: agency_job_peca_final.tags (text[]) + índice GIN + fn_agency_peca_tags_gravar
-- (grava até 5 marcações, valida a empresa da peça). FALTA, do requisito "marcação ... e busca por descrição,
-- para reaproveitar": a biblioteca EXIBIR as marcações e deixá-las ENTRAR na busca. A marcação AUTOMÁTICA por IA
-- segue dependendo da decisão do CEO sobre a chave de IA (req 1bd92da6) — esta fatia é só a marcação manual.
-- Aditiva: só acrescenta o campo "tags" ao retorno da listagem (nenhuma coluna, nenhum dado de cliente alterado).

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
           'aprovado_por', COALESCE(pf.aprovado_por, ''),
           'aprovado_em', pf.aprovado_em,
           'tags', to_jsonb(COALESCE(pf.tags, '{}'::text[]))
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

-- CREATE OR REPLACE reabre o padrão de privilégios do Supabase (anon/PUBLIC). Tranca de novo (RD-segurança):
-- a listagem é SECURITY DEFINER e guardada por empresa; só o usuário autenticado a chama.
REVOKE ALL ON FUNCTION public.fn_agency_biblioteca_pecas_listar(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_agency_biblioteca_pecas_listar(uuid, uuid) TO authenticated, service_role;

-- RD-95: ajuda dos campos novos da tela 133 (aditiva, idempotente).
INSERT INTO public.erp_ajuda_campo (rota, chave, grupo, vertical, ordem, rotulo, status, versao, o_que_preencher, para_que_serve, exemplo, erro_comum)
VALUES
  ('/dashboard/pm/biblioteca','pm.biblioteca.col_marcacoes','Biblioteca de ativos','pm',16,'Marcações','publicado',1,
    'As marcações (palavras-chave) da peça. Clique em "Marcar" para incluir ou trocar; separe por vírgula. Até 5 por peça.',
    'Dá para achar a peça pela marcação na busca e reaproveitar o que já foi feito, em vez de produzir de novo.',
    'natal, promoção, feed',
    'Usar frases longas — a marcação é uma palavra-chave curta; o texto corrido fica na descrição da peça.'),
  ('/dashboard/pm/biblioteca','pm.biblioteca.marcar','Biblioteca de ativos','pm',17,'Marcar','publicado',1,
    'As palavras-chave desta peça, separadas por vírgula. Até 5; cada uma é guardada em minúsculas.',
    'A marcação entra na busca da biblioteca: digite a marcação no campo Buscar para achar todas as peças com ela.',
    'natal, promoção',
    'Deixar em branco achando que some a peça — em branco só limpa as marcações; a peça continua no acervo.')
ON CONFLICT (chave) DO NOTHING;
