-- P&M · Configurações (tela 17, rota /dashboard/pm/configuracoes) · req 01cb4f46 (blueprint_tela_requisito)
-- "ref. mercado: Campos adicionais, datas personalizadas e grupos/segmentação no cadastro de pessoa."
--
-- Fatia 2 — GRUPOS / SEGMENTAÇÃO: a tabela agency_grupos_clientes (id, company_id, nome, excluido_em)
-- já existe e é LIDA em Pauta e Painel de Jobs, mas não havia como a agência criar/renomear/remover os
-- grupos (não existe RPC de CRUD). Esta migration cria as 3 funções guardadas por empresa e semeia a
-- ajuda "?" (RD-95). A tela (nova aba "Grupos/segmentação") liga nelas.
-- Aditivo/idempotente. SECURITY DEFINER valida empresa (is_admin()/get_user_company_ids) e cada id.
-- RLS da tabela já é por company_id. REVOKE anon/PUBLIC + GRANT authenticated.
-- RD-52: arquivo em supabase/migrations + PR (faixa desenvolvedor_5_g :45-:54, acima da main).

-- Listar os grupos da empresa (com a contagem de clientes de cada grupo).
CREATE OR REPLACE FUNCTION public.fn_agency_cliente_grupo_listar(p_company_id uuid, p_incluir_excluidos boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_itens jsonb;
BEGIN
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'company_id é obrigatório');
  END IF;
  IF NOT is_admin() AND p_company_id NOT IN (SELECT get_user_company_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem acesso');
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', g.id, 'nome', g.nome, 'excluido', g.excluido_em IS NOT NULL,
           'qtd_clientes', (SELECT count(*) FROM public.agency_clientes c
                            WHERE c.company_id = g.company_id AND c.grupo_id = g.id AND c.excluido_em IS NULL)
         ) ORDER BY g.nome), '[]'::jsonb) INTO v_itens
  FROM public.agency_grupos_clientes g
  WHERE g.company_id = p_company_id AND (p_incluir_excluidos OR g.excluido_em IS NULL);
  RETURN jsonb_build_object('ok', true, 'itens', v_itens);
END;
$function$;

-- Criar (p_id NULL) ou renomear um grupo. Nome único por empresa entre os grupos ativos.
CREATE OR REPLACE FUNCTION public.fn_agency_cliente_grupo_salvar(p_company_id uuid, p_id uuid, p_nome text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_nome text := NULLIF(btrim(p_nome), '');
  v_id uuid;
BEGIN
  IF p_company_id IS NULL OR v_nome IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'empresa e nome são obrigatórios');
  END IF;
  IF NOT is_admin() AND p_company_id NOT IN (SELECT get_user_company_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem acesso');
  END IF;
  IF EXISTS (SELECT 1 FROM public.agency_grupos_clientes
             WHERE company_id = p_company_id AND excluido_em IS NULL
               AND lower(nome) = lower(v_nome) AND (p_id IS NULL OR id <> p_id)) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'já existe um grupo com este nome nesta empresa');
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.agency_grupos_clientes (company_id, nome)
    VALUES (p_company_id, v_nome)
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.agency_grupos_clientes
       SET nome = v_nome
     WHERE id = p_id AND company_id = p_company_id AND excluido_em IS NULL
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'grupo não encontrado nesta empresa');
    END IF;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$function$;

-- Remover (soft delete) um grupo. Não apaga clientes — só esconde o grupo da lista.
CREATE OR REPLACE FUNCTION public.fn_agency_cliente_grupo_excluir(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_company uuid;
BEGIN
  SELECT company_id INTO v_company FROM public.agency_grupos_clientes WHERE id = p_id;
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'grupo não encontrado');
  END IF;
  IF NOT is_admin() AND v_company NOT IN (SELECT get_user_company_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem acesso');
  END IF;
  UPDATE public.agency_grupos_clientes SET excluido_em = now() WHERE id = p_id AND excluido_em IS NULL;
  RETURN jsonb_build_object('ok', true);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_agency_cliente_grupo_listar(uuid, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_agency_cliente_grupo_salvar(uuid, uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_agency_cliente_grupo_excluir(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_agency_cliente_grupo_listar(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_agency_cliente_grupo_salvar(uuid, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_agency_cliente_grupo_excluir(uuid) TO authenticated;

-- Ajuda "?" (RD-95) da nova aba — aditivo/idempotente.
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'pm', 'publicado'
FROM (VALUES
 ('pm.config.grupo_nome', 'Configurações · Grupos do cliente',
  'Nome do grupo',
  'O nome do grupo/segmento de clientes (ex.: VIP, Varejo, Indústria, Contrato anual). Depois você classifica cada cliente num grupo na ficha dele.',
  'Agrupa os clientes por segmento para filtrar e analisar a carteira (ex.: ver jobs e resultado só do grupo VIP). Os grupos são usados nos filtros da Pauta e do Painel de Jobs.',
  'VIP, Varejo, Indústria.',
  'Repetir um nome de grupo que já existe na agência — o sistema recusa para não duplicar.',
  1, '/dashboard/pm/configuracoes'),
 ('pm.config.grupo_novo', 'Configurações · Grupos do cliente',
  'Novo grupo de clientes',
  'Digite o nome do novo grupo e confirme. Ele passa a aparecer para classificar os clientes e nos filtros por grupo.',
  'Cria um grupo/segmento de clientes sem precisar de ajuda técnica, para organizar a carteira do seu jeito.',
  'Contrato anual, Projetos avulsos.',
  'Deixar o nome em branco — informe um nome para o grupo.',
  2, '/dashboard/pm/configuracoes')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
