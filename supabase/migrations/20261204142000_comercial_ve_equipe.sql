-- Comercial "Vê a equipe toda" sem texto mágico (Frioeste, CEO 02/12). Hoje só vira 'lider' por papel/cargo ou por um
-- texto escrito na observação da pessoa (ninguém sabe disso). Agora há uma CHAVE explícita, aditiva:
--   ve_equipe = true em com_vendedor_acesso → modo 'lider' (vê todos os vendedores e clientes). Os critérios atuais
--   (papel CLIENT_OWNER/MANAGER, cargo Gerente/Diretor, observação) continuam valendo por compatibilidade.

ALTER TABLE public.com_vendedor_acesso ADD COLUMN IF NOT EXISTS ve_equipe boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.com_vendedor_acesso.ve_equipe IS
  'Vê a equipe toda (assistente/gerente comercial): true → modo lider no fn_bi_comercial_scope. Só dono/gerente/admin liga.';

-- scope: idêntico ao vigente; só acrescenta ve_equipe como mais um caminho para 'lider'.
CREATE OR REPLACE FUNCTION public.fn_bi_comercial_scope(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid   uuid := auth.uid();
  v_cod   text;
  v_cargo text;
  v_lider boolean;
  v_cods  text[];
BEGIN
  IF NOT (p_company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin()) THEN
    RETURN jsonb_build_object('modo', 'sem_acesso');
  END IF;

  -- Líder por PAPEL de acesso: admin, dono/gerente da conta, diretor/assistente de vendas → empresa toda.
  v_lider := public.is_admin() OR EXISTS (
    SELECT 1 FROM tenant_user_roles r
     WHERE r.user_id = v_uid AND r.company_id = p_company_id AND COALESCE(r.is_active, true)
       AND (r.role IN ('CLIENT_OWNER','CLIENT_MANAGER')
            OR r.observacao ILIKE '%diretor_vendas%' OR r.observacao ILIKE '%assistente_vendas%'));

  -- Chave explícita "Vê a equipe toda" (assistente/gerente comercial) ligada na Administração.
  v_lider := v_lider OR EXISTS (
    SELECT 1 FROM public.com_vendedor_acesso a
     WHERE a.user_id = v_uid AND a.company_id = p_company_id AND COALESCE(a.ativo, true) AND a.ve_equipe);

  -- Fonte ÚNICA do vínculo (a tela Administração › Vendedores grava aqui).
  SELECT a.codigo INTO v_cod
    FROM public.com_vendedor_acesso a
   WHERE a.user_id = v_uid AND a.company_id = p_company_id AND COALESCE(a.ativo, true)
   ORDER BY a.atualizado_em DESC NULLS LAST, a.criado_em DESC
   LIMIT 1;

  IF v_cod IS NOT NULL THEN
    SELECT e.cargo INTO v_cargo FROM public.fn_com_equipe(p_company_id) e WHERE e.codigo = v_cod LIMIT 1;
  END IF;

  IF v_lider OR (v_cargo IS NOT NULL AND (v_cargo ILIKE 'gerente%' OR v_cargo ILIKE 'diretor%')) THEN
    RETURN jsonb_build_object('modo', 'lider');
  END IF;

  IF v_cod IS NOT NULL THEN
    WITH RECURSIVE eq AS (SELECT codigo, superior FROM public.fn_com_equipe(p_company_id)),
    team AS (
      SELECT v_cod AS codigo
      UNION
      SELECT e.codigo FROM eq e JOIN team t ON e.superior = t.codigo
    )
    SELECT array_agg(DISTINCT codigo) INTO v_cods FROM team;
    IF v_cods IS NULL OR array_length(v_cods,1) IS NULL THEN v_cods := ARRAY[v_cod]; END IF;
    RETURN jsonb_build_object('modo', 'vendedor', 'cod', v_cod, 'cods', to_jsonb(v_cods));
  END IF;

  RETURN jsonb_build_object('modo', 'sem_acesso');
END $function$;
REVOKE ALL ON FUNCTION public.fn_bi_comercial_scope(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_bi_comercial_scope(uuid) TO authenticated, service_role;

-- Ligar/desligar a chave: só dono/gerente/admin (fn_com_vendedor_acesso_pode). Exige a pessoa já ter vínculo de
-- vendedor na empresa (a chave mora na mesma linha). Registra de→para no log de acesso.
CREATE OR REPLACE FUNCTION public.fn_com_vendedor_ve_equipe_salvar(p_company_id uuid, p_user_id uuid, p_ve_equipe boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid(); v_id uuid; v_old boolean;
BEGIN
  IF NOT public.fn_com_vendedor_acesso_pode(p_company_id) THEN
    RAISE EXCEPTION 'Só quem administra a empresa pode mudar o acesso' USING ERRCODE = '42501';
  END IF;
  SELECT id, ve_equipe INTO v_id, v_old FROM public.com_vendedor_acesso
   WHERE company_id = p_company_id AND user_id = p_user_id AND COALESCE(ativo, true);
  IF v_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_vinculo');
  END IF;
  UPDATE public.com_vendedor_acesso
     SET ve_equipe = COALESCE(p_ve_equipe, false), atualizado_em = now(), atualizado_por = v_uid
   WHERE id = v_id;
  BEGIN
    INSERT INTO public.audit_log_global (company_id, user_id, tabela, registro_id, acao, valor_anterior, valor_novo)
    VALUES (p_company_id, v_uid, 'com_vendedor_acesso', v_id, 've_equipe', to_jsonb(COALESCE(v_old,false)), to_jsonb(COALESCE(p_ve_equipe,false)));
  EXCEPTION WHEN others THEN NULL; -- log é complementar: nunca derruba a ação (atualizado_por/em já registram)
  END;
  RETURN jsonb_build_object('ok', true, 've_equipe', COALESCE(p_ve_equipe, false));
END $function$;
REVOKE ALL ON FUNCTION public.fn_com_vendedor_ve_equipe_salvar(uuid,uuid,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_com_vendedor_ve_equipe_salvar(uuid,uuid,boolean) TO authenticated, service_role;

-- listar: idêntico ao vigente; só acrescenta ve_equipe a cada membro da equipe (para a tela mostrar a chave).
CREATE OR REPLACE FUNCTION public.fn_com_vendedor_acesso_listar(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.fn_com_vendedor_acesso_pode(p_company_id) THEN RAISE EXCEPTION 'So quem administra a empresa' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'equipe', (SELECT coalesce(jsonb_agg(jsonb_build_object('codigo', e.codigo, 'nome', e.nome, 'cargo', e.cargo, 'superior', e.superior,
                 'user_id', a.user_id, 'ativo', a.ativo, 've_equipe', COALESCE(a.ve_equipe, false), 'usuario', coalesce(u.full_name, u.email), 'email', u.email) ORDER BY e.ordem), '[]'::jsonb)
               FROM public.fn_com_equipe(p_company_id) e
               LEFT JOIN public.com_vendedor_acesso a ON a.company_id = p_company_id AND a.codigo = e.codigo AND a.ativo
               LEFT JOIN public.users u ON u.id = a.user_id),
    'usuarios', (SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', u.id, 'nome', coalesce(u.full_name, u.email), 'email', u.email, 'papel', uc.role)
                 ORDER BY coalesce(u.full_name, u.email)), '[]'::jsonb)
               FROM public.user_companies uc JOIN public.users u ON u.id = uc.user_id WHERE uc.company_id = p_company_id),
    'sem_usuario_com_venda', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                 'codigo', s.cod, 'nome', COALESCE(s.nome, s.cod), 'notas', s.notas, 'clientes', s.clientes, 'faturamento', round(s.fat, 2)) ORDER BY s.fat DESC), '[]'::jsonb)
               FROM (
                 SELECT m.vendedor AS cod,
                        (array_agg(m.vendedor_nome ORDER BY m.dia DESC) FILTER (WHERE NULLIF(btrim(m.vendedor_nome), '') IS NOT NULL))[1] AS nome,
                        count(DISTINCT m.nota) AS notas, count(DISTINCT m.cliente_cod) AS clientes, sum(m.valor) AS fat
                 FROM public.bi_comercial_venda_item_mv m
                 WHERE m.company_id = p_company_id AND m.dia >= current_date - 90 AND m.vendedor <> 's/v'
                   AND NOT EXISTS (SELECT 1 FROM public.com_vendedor_acesso a WHERE a.company_id = p_company_id AND a.codigo = m.vendedor AND a.ativo)
                 GROUP BY m.vendedor
                 HAVING sum(m.valor) <> 0
               ) s));
END $function$;
REVOKE ALL ON FUNCTION public.fn_com_vendedor_acesso_listar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_com_vendedor_acesso_listar(uuid) TO authenticated, service_role;

-- Ajuda "?" (RD-95) da chave.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('comercial.acesso.ve_equipe', '/dashboard/admin/vendedores', 'Acesso', 'Vê a equipe toda (assistente/gerente comercial)',
   'Ligue para quem acompanha a equipe inteira (assistente ou gerente comercial).',
   'Mostra o faturamento e o desempenho de todos os vendedores e todos os clientes no Painel de vendas e no app. Desligada, a pessoa vê só o próprio código e a equipe abaixo dele.',
   'Assistente comercial que monta o placar da equipe.', 'Ligar para um vendedor comum: ele passaria a ver a empresa toda.', 'comercial', 50, 'publicado')
ON CONFLICT (chave) DO UPDATE SET rota = EXCLUDED.rota, rotulo = EXCLUDED.rotulo, o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve = EXCLUDED.para_que_serve, exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum, atualizado_em = now();
