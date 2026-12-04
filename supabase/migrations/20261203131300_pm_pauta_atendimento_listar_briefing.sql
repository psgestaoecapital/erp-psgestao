-- P&M · Pauta — Atendimento no job (parte 2/banco do chamado #12648). ADITIVA, CREATE OR REPLACE a partir dos corpos
-- VIVOS, acrescentando SÓ o que o atendimento precisa:
--  (1) fn_pauta_listar devolve atendimento_id + o nome do atendimento (cartão e cabeçalho mostram);
--  (2) fn_agency_briefing_lancar grava agency_briefings.atendimento_id (fluxo do briefing pendente vindo do fee);
--  (3) fn_pm_equipe_atendimento: lista a equipe da empresa com quem é atendimento primeiro (papel pm_atendimento /
--      pm_gestor_contas), para os seletores de Atendimento (job, briefing, filtro da Pauta);
--  (4) ajuda "?" dos campos novos.
-- Nenhum dado de cliente é tocado.

-- (1) fn_pauta_listar: emite atendimento_id + nome (mesmo padrão do responsável: agency_equipe → usuários da empresa).
CREATE OR REPLACE FUNCTION public.fn_pauta_listar(p_company_id uuid, p_filtros jsonb DEFAULT '{}'::jsonb, p_situacao text DEFAULT NULL::text, p_agrupar text DEFAULT 'prazo'::text, p_pagina integer DEFAULT 1, p_por_pagina integer DEFAULT 50)
 RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path TO 'public'
AS $function$
DECLARE v_margem boolean; v_por int := LEAST(GREATEST(COALESCE(p_por_pagina, 50), 1), 500); v_pag int := GREATEST(COALESCE(p_pagina, 1), 1);
        v_total bigint; v_itens jsonb;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  v_margem := public.fn_pm_pode_ver_margem(p_company_id);
  SELECT count(*) INTO v_total FROM public.fn__pauta_filtrar(p_company_id, p_filtros) j WHERE p_situacao IS NULL OR j.status = p_situacao;
  WITH h AS (SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date hoje),
  base AS (
    SELECT j.*, c.nome_fantasia AS cli_fantasia, c.nome AS cli_nome, c.status AS cli_status, s.nome AS servico_nome,
           COALESCE(
             (SELECT e.nome FROM public.agency_equipe e WHERE e.company_id = j.company_id AND e.user_id = j.responsavel_id LIMIT 1),
             (SELECT NULLIF(btrim(u.full_name), '') FROM public.fn_usuarios_da_empresa(p_company_id) u WHERE u.id = j.responsavel_id)) AS equipe_nome,
           -- #12648: nome do atendimento (mesmo padrão do responsável)
           COALESCE(
             (SELECT e.nome FROM public.agency_equipe e WHERE e.company_id = j.company_id AND e.user_id = j.atendimento_id LIMIT 1),
             (SELECT NULLIF(btrim(u.full_name), '') FROM public.fn_usuarios_da_empresa(p_company_id) u WHERE u.id = j.atendimento_id)) AS atendimento_nome,
           (SELECT i.ajustes_limite FROM public.agency_contrato_itens i
             WHERE i.contrato_id = j.contrato_id AND i.servico_id = j.servico_id AND i.ajustes_limite IS NOT NULL LIMIT 1) AS limite,
           (j.data_prazo::date < h.hoje AND j.status NOT IN ('concluida', 'publicado')) AS atrasado,
           (h.hoje - j.data_prazo::date) AS dias_atraso
      FROM public.fn__pauta_filtrar(p_company_id, p_filtros) j
      LEFT JOIN public.agency_clientes c ON c.id = j.cliente_id
      LEFT JOIN public.agency_servico s ON s.id = j.servico_id
      CROSS JOIN h
     WHERE p_situacao IS NULL OR j.status = p_situacao),
  pagina AS (
    SELECT * FROM base
     ORDER BY
       CASE WHEN p_agrupar IN ('prazo', 'sem') THEN NOT atrasado END,
       CASE WHEN p_agrupar = 'cliente' THEN COALESCE(cli_fantasia, cli_nome) END,
       CASE WHEN p_agrupar = 'responsavel' THEN COALESCE(equipe_nome, responsavel_nome) END,
       data_prazo NULLS LAST, numero
     OFFSET (v_pag - 1) * v_por LIMIT v_por)
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', p.id, 'numero', p.numero,
           'codigo', p.numero || CASE WHEN p.rodada_ajuste BETWEEN 1 AND 26 THEN chr(64 + p.rodada_ajuste) WHEN p.rodada_ajuste > 26 THEN 'Z' ELSE '' END,
           'rodada', p.rodada_ajuste, 'titulo', p.titulo, 'status', p.status, 'prioridade', p.prioridade, 'nota', p.nota,
           'data_prazo', p.data_prazo, 'atrasado', COALESCE(p.atrasado, false), 'dias_atraso', CASE WHEN p.atrasado THEN p.dias_atraso END,
           'cliente_id', p.cliente_id, 'cliente', COALESCE(p.cli_fantasia, p.cli_nome), 'cliente_status', p.cli_status,
           'responsavel_id', p.responsavel_id, 'responsavel', COALESCE(p.equipe_nome, p.responsavel_nome),
           'atendimento_id', p.atendimento_id, 'atendimento', p.atendimento_nome,
           'servico', p.servico_nome, 'tipo', p.tipo,
           'tem_anexo', (jsonb_typeof(p.arquivos) = 'array' AND jsonb_array_length(p.arquivos) > 0),
           'tem_link', (COALESCE(p.arquivos::text, '') ~* 'https?://'),
           'comentarios_novos', (SELECT count(*) FROM public.agency_job_comentarios k
                                  WHERE k.job_id = p.id AND k.excluido_em IS NULL AND k.autor_id IS DISTINCT FROM auth.uid()
                                    AND k.criado_em > COALESCE((SELECT v.visto_em FROM public.agency_job_visto v
                                                                 WHERE v.job_id = p.id AND v.user_id = auth.uid()), '-infinity'::timestamptz)),
           'aguardando_de', p.aguardando_de, 'aguardando_motivo', p.aguardando_motivo,
           'aguardando_dias', CASE WHEN p.status = 'aguardando' AND p.aguardando_desde IS NOT NULL
                                   THEN ((now() AT TIME ZONE 'America/Sao_Paulo')::date - p.aguardando_desde::date) END,
           'ajustes_limite', p.limite,
           'escopo_estourou', (p.limite IS NOT NULL AND p.rodada_ajuste > p.limite),
           'excluido_em', p.excluido_em,
           'valor_job', CASE WHEN v_margem THEN p.valor_job END,
           'custo', CASE WHEN v_margem THEN COALESCE(p.custo_real, p.custo_estimado) END,
           'margem', CASE WHEN v_margem AND COALESCE(p.valor_job, 0) > 0
                          THEN p.valor_job - COALESCE(p.custo_real, p.custo_estimado, 0) END)), '[]'::jsonb)
    INTO v_itens
    FROM pagina p;
  RETURN jsonb_build_object('total', v_total, 'pagina', v_pag, 'por_pagina', v_por, 'pode_ver_margem', v_margem, 'itens', v_itens);
END $function$;

-- (2) fn_agency_briefing_lancar: grava atendimento_id (whitelist). SD com guarda get_user_company_ids/is_admin (já existe).
CREATE OR REPLACE FUNCTION public.fn_agency_briefing_lancar(p_id uuid, p_dados jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  b agency_briefings%ROWTYPE;
  v_titulo text := btrim(COALESCE(p_dados->>'titulo', ''));
BEGIN
  SELECT * INTO b FROM agency_briefings WHERE id = p_id AND excluido_em IS NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'briefing_nao_encontrado'); END IF;
  IF NOT (b.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;
  IF b.status IS DISTINCT FROM 'novo' THEN RETURN jsonb_build_object('ok', false, 'erro', 'briefing_nao_novo'); END IF;
  IF v_titulo = '' THEN RETURN jsonb_build_object('ok', false, 'erro', 'titulo_obrigatorio'); END IF;

  UPDATE agency_briefings
     SET titulo = v_titulo,
         objetivo = NULLIF(btrim(p_dados->>'objetivo'), ''),
         descricao = NULLIF(btrim(p_dados->>'descricao'), ''),
         publico_alvo = NULLIF(btrim(p_dados->>'publico_alvo'), ''),
         referencias = NULLIF(btrim(p_dados->>'referencias'), ''),
         tipo_servico = NULLIF(btrim(p_dados->>'tipo_servico'), ''),
         prazo_desejado = NULLIF(p_dados->>'prazo_desejado', '')::date,
         atendimento_id = NULLIF(p_dados->>'atendimento_id', '')::uuid,   -- #12648
         status = 'em_analise',
         updated_at = now()
   WHERE id = p_id;
  RETURN jsonb_build_object('ok', true, 'id', p_id, 'status', 'em_analise');
END $function$;
REVOKE ALL ON FUNCTION public.fn_agency_briefing_lancar(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_agency_briefing_lancar(uuid, jsonb) TO authenticated, service_role;

-- (3) Equipe da empresa com ATENDIMENTO primeiro (papel pm_atendimento / pm_gestor_contas). Leitura, para os seletores.
-- O papel do usuário NA EMPRESA é user_scope.papel_slug (mesma fonte de verdade do RBAC — fn_pode_acessar_rota),
-- não tenant_user_roles (que é CLIENT_*/OFICINA_*). papel_slug casa com rbac_papel.slug.
CREATE OR REPLACE FUNCTION public.fn_pm_equipe_atendimento(p_company_id uuid)
 RETURNS TABLE(id uuid, nome text, atendimento boolean)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  RETURN QUERY
  SELECT u.id,
         COALESCE(NULLIF(btrim(u.full_name), ''), u.email)::text AS nome,
         EXISTS (SELECT 1 FROM public.user_scope us
                  WHERE us.company_id = p_company_id AND us.user_id = u.id
                    AND us.ativo AND us.papel_slug IN ('pm_atendimento','pm_gestor_contas')) AS atendimento
  FROM public.fn_usuarios_da_empresa(p_company_id) u
  WHERE u.is_active
  ORDER BY (EXISTS (SELECT 1 FROM public.user_scope us
                     WHERE us.company_id = p_company_id AND us.user_id = u.id
                       AND us.ativo AND us.papel_slug IN ('pm_atendimento','pm_gestor_contas'))) DESC,
           COALESCE(NULLIF(btrim(u.full_name), ''), u.email);
END $function$;
REVOKE ALL ON FUNCTION public.fn_pm_equipe_atendimento(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_equipe_atendimento(uuid) TO authenticated, service_role;

-- (4) Ajuda "?" dos campos novos (RD-95): Atendimento no job e no briefing.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status) VALUES
 ('pm.job.atendimento', '/dashboard/producao', 'Job', 'Atendimento',
  'A pessoa que cuida da conta do cliente deste job (atendimento), separada de quem executa (responsável).',
  'Deixa claro quem fala com o cliente e organiza a Pauta por atendimento.',
  'Ana (atendimento) · Bruno (responsável pela arte).',
  'Deixar vazio: o job fica sem atendimento e só aparece em "Sem atendimento" no filtro.', 'pm', 40, 'publicado'),
 ('pm.briefing.atendimento', '/dashboard/pm/briefings', 'Briefing', 'Atendimento',
  'Quem cuida da conta do cliente deste briefing. Ao virar job, o atendimento já vem sugerido daqui.',
  'Alimenta o atendimento do job criado a partir do briefing.',
  'Ana.', 'Deixar vazio: o job criado nasce sem atendimento sugerido.', 'pm', 50, 'publicado')
ON CONFLICT (chave) DO NOTHING;
