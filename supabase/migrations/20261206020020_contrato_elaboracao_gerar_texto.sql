-- Contratos recorrentes: gerar/imprimir o contrato também para contratos ATIVOS, e (opção por empresa)
-- impedir a ATIVAÇÃO DIRETA que pula a elaboração.
-- Origem: Jordana. Caso: Pdois (CTR-2026-0013). NÚCLEO COMPARTILHADO: fn_contrato_mudar_status gera
-- contas a receber e vale para TODAS as empresas. A trava nova NASCE DESLIGADA por empresa
-- (exigir_elaboracao_antes_ativar = false) — com ela desligada, nada muda para ninguém.
--
-- Causa-raiz (RD-38): fn_contrato_mudar_status aceita solicitado → ativo sem passar pela elaboração;
-- não existe modelo de contrato cadastrado (erp_contrato_modelo vazio), então não há texto para gerar/imprimir.
-- A identidade do usuário JÁ é capturada (a tela chama fn_contrato_mudar_status via supabase.rpc com o
-- JWT do usuário; os eventos gravam usuario_id). O que faltava era a regra de elaboração e a geração de
-- texto para contratos já ativos.
--
-- Conteúdo (aditivo, idempotente):
--  (1) erp_contratos_config.exigir_elaboracao_antes_ativar (opção por empresa, default false).
--  (2) fn_contrato_mudar_status: quando a opção está LIGADA, só aceita 'ativo' vindo da elaboração com
--      texto_legal; reativação (suspenso/encerrado) segue; exceção "assinado fora do sistema" (anexo
--      contrato_assinado + justificativa + financeiro/master; o solicitante nunca ativa o próprio pedido).
--  (3) fn_contrato_gerar_texto: gera o texto de um contrato (inclusive ativo/suspenso/encerrado) a partir
--      de um modelo, grava texto_legal, registra o evento contrato_gerado (preservando o texto anterior) e
--      NÃO muda status, parcelas, fee nem contas a receber.
-- Guardas: UPDATE em erp_contratos vive só em corpo de função (fora do alcance do check-migration-segura).

BEGIN;

-- (1) opção por empresa (nasce desligada)
ALTER TABLE public.erp_contratos_config
  ADD COLUMN IF NOT EXISTS exigir_elaboracao_antes_ativar boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.erp_contratos_config.exigir_elaboracao_antes_ativar IS
  'Quando true, a ativação do contrato exige passar pela elaboração com texto gerado (ou a exceção de contrato assinado fora do sistema). Default false — nada muda.';

-- (2) mudar_status com a trava de elaboração (recriação fiel + bloco novo; o UPDATE em erp_contratos
--     continua no corpo da função).
CREATE OR REPLACE FUNCTION public.fn_contrato_mudar_status(p_contrato_id uuid, p_status text, p_mensagem text DEFAULT NULL::text, p_gerar_receber boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_c record; v_interno boolean := coalesce(current_setting('request.jwt.claims', true),'') = '';
  v_uid uuid := auth.uid(); v_n_arq int; v_soma numeric; v_ger jsonb;
  v_exige_anexo boolean; v_nome text;
  v_exige_elab boolean; v_ativado_direto boolean := false;
  v_validos text[] := ARRAY['solicitado','em_elaboracao','aguardando_info','em_revisao','aguardando_aprovacao','ativo','cancelado','suspenso','encerrado'];
BEGIN
  SELECT * INTO v_c FROM erp_contratos WHERE id = p_contrato_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'erro','contrato_nao_encontrado'); END IF;
  IF NOT (v_interno OR auth.role()='service_role' OR v_c.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok',false,'erro','sem_acesso'); END IF;
  IF NOT (p_status = ANY(v_validos)) THEN RETURN jsonb_build_object('ok',false,'erro','status_invalido'); END IF;
  IF p_status = 'aguardando_info' AND COALESCE(btrim(p_mensagem),'') = '' THEN
    RETURN jsonb_build_object('ok',false,'erro','mensagem_obrigatoria'); END IF;

  -- SEGREGAÇÃO DE FUNÇÃO (CEO 27/11): só quando a empresa LIGA ativacao_pelo_financeiro. O pedido só vira
  -- em_elaboração/ativo pelas mãos do FINANCEIRO/master (ou PS); o próprio solicitante NUNCA ativa o seu pedido.
  IF p_status IN ('em_elaboracao','ativo')
     AND NOT (v_interno OR auth.role()='service_role' OR is_admin())
     AND COALESCE((SELECT ativacao_pelo_financeiro FROM erp_contratos_config WHERE company_id = v_c.company_id), false) THEN
    IF v_c.solicitante_id IS NOT NULL AND v_c.solicitante_id = v_uid THEN
      RAISE EXCEPTION 'Pedido enviado ao financeiro — ele elabora e ativa o contrato.' USING ERRCODE='42501';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM user_companies uc
                   WHERE uc.user_id = v_uid AND uc.company_id = v_c.company_id AND uc.role IN ('financeiro','master')) THEN
      RAISE EXCEPTION 'Pedido enviado ao financeiro — ele elabora e ativa o contrato.' USING ERRCODE='42501';
    END IF;
  END IF;

  IF p_status = 'ativo' THEN
    -- TRAVA DE ELABORAÇÃO (SPEC gerar-elaboracao · opção por empresa; default off). Interno/service/PS seguem.
    v_exige_elab := COALESCE((SELECT exigir_elaboracao_antes_ativar FROM erp_contratos_config WHERE company_id = v_c.company_id), false);
    IF v_exige_elab AND NOT (v_interno OR auth.role()='service_role' OR is_admin()) THEN
      IF v_c.status IN ('em_elaboracao','em_revisao','aguardando_aprovacao') THEN
        IF COALESCE(btrim(v_c.texto_legal),'') = '' THEN
          RETURN jsonb_build_object('ok',false,'erro','elaboracao_obrigatoria',
            'msg','Gere o texto do contrato na elaboração antes de ativar.');
        END IF;
      ELSIF v_c.status IN ('suspenso','encerrado') THEN
        NULL;  -- reativação de contrato que já teve vida — não é ativação direta de um pedido novo
      ELSE
        -- solicitado / aguardando_info: só com o contrato ASSINADO fora do sistema + justificativa + financeiro/master
        IF v_c.status = 'solicitado'
           AND EXISTS (SELECT 1 FROM erp_contratos_arquivos WHERE contrato_id = p_contrato_id AND tipo = 'contrato_assinado')
           AND COALESCE(btrim(p_mensagem),'') <> ''
           AND (v_c.solicitante_id IS NULL OR v_c.solicitante_id <> v_uid)
           AND EXISTS (SELECT 1 FROM user_companies uc WHERE uc.user_id = v_uid AND uc.company_id = v_c.company_id AND uc.role IN ('financeiro','master'))
        THEN
          v_ativado_direto := true;
        ELSE
          RETURN jsonb_build_object('ok',false,'erro','elaboracao_obrigatoria',
            'msg','Este contrato não passou pela elaboração. Gere o contrato (modelo) e envie para aprovação, ou — se já foi assinado fora do sistema — anexe o assinado e ative com justificativa (financeiro/master).');
        END IF;
      END IF;
    END IF;

    -- #2a3909d9 + SPEC gerar-agora: exigência do anexo é configurável por empresa; DEFAULT false.
    v_exige_anexo := COALESCE((SELECT exigir_contrato_anexado FROM erp_contratos_config WHERE company_id = v_c.company_id), false);
    IF v_exige_anexo THEN
      SELECT count(*) INTO v_n_arq FROM erp_contratos_arquivos WHERE contrato_id = p_contrato_id AND tipo IN ('contrato','contrato_assinado');
      IF v_n_arq < 1 THEN RETURN jsonb_build_object('ok',false,'erro','anexo_contrato_obrigatorio'); END IF;
    END IF;
    IF p_gerar_receber THEN
      SELECT COALESCE(SUM(valor),0) INTO v_soma FROM erp_contrato_parcelas WHERE contrato_id = p_contrato_id;
      IF v_soma <= 0 THEN RETURN jsonb_build_object('ok',false,'erro','plano_sem_valor'); END IF;
    END IF;
  END IF;

  SELECT COALESCE(NULLIF(btrim(u.full_name),''), u.email) INTO v_nome FROM public.users u WHERE u.id = v_uid;

  UPDATE erp_contratos
     SET status = p_status, updated_at = now(),
         sem_contas_receber = CASE
           WHEN EXISTS (SELECT 1 FROM erp_receber WHERE contrato_id = p_contrato_id AND ref_externa_sistema = 'contrato_parcela' AND deleted_at IS NULL) THEN false
           WHEN p_status = 'ativo' THEN NOT p_gerar_receber
           ELSE sem_contas_receber END
   WHERE id = p_contrato_id;

  INSERT INTO erp_contratos_eventos (contrato_id, company_id, evento, detalhe, metadata, usuario_id, usuario_nome, created_at)
  VALUES (p_contrato_id, v_c.company_id, 'status_'||p_status,
    COALESCE(NULLIF(btrim(p_mensagem),''), format('Status alterado de %s para %s', v_c.status, p_status)),
    jsonb_build_object('de', v_c.status, 'para', p_status), v_uid, v_nome, now());

  IF v_ativado_direto THEN
    INSERT INTO erp_contratos_eventos (contrato_id, company_id, evento, detalhe, metadata, usuario_id, usuario_nome, created_at)
    VALUES (p_contrato_id, v_c.company_id, 'ativado_direto_assinado',
      COALESCE(NULLIF(btrim(p_mensagem),''), 'Ativado direto com contrato assinado fora do sistema.'),
      jsonb_build_object('de', v_c.status, 'justificativa', p_mensagem), v_uid, v_nome, now());
  END IF;

  IF p_status = 'ativo' THEN
    IF p_gerar_receber THEN
      v_ger := fn_contrato_gerar_parcelas(p_contrato_id);
    ELSE
      INSERT INTO erp_contratos_eventos (contrato_id, company_id, evento, detalhe, metadata, usuario_id, usuario_nome, created_at)
      VALUES (p_contrato_id, v_c.company_id, 'ativado_sem_contas_receber',
        'Contrato ativado sem gerar contas a receber (cobrança externa, permuta ou lançamento manual).',
        jsonb_build_object('por', v_uid), v_uid, v_nome, now());
      v_ger := jsonb_build_object('gerados', 0, 'total', 0, 'sem_contas_receber', true);
    END IF;
  END IF;

  RETURN jsonb_build_object('ok', true, 'status', p_status, 'gerador', v_ger,
    'sem_contas_receber', CASE WHEN p_status = 'ativo' THEN NOT p_gerar_receber ELSE NULL END);
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_contrato_mudar_status(uuid,text,text,boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_contrato_mudar_status(uuid,text,text,boolean) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_contrato_mudar_status(uuid,text,text,boolean) TO authenticated, service_role;

-- (3) gerar o texto do contrato (inclusive ativo/suspenso/encerrado): wrapper de fn_contrato_modelo_gerar
--     que registra o evento e preserva o texto anterior. NÃO muda status/parcelas/fee/contas a receber.
CREATE OR REPLACE FUNCTION public.fn_contrato_gerar_texto(p_company_id uuid, p_contrato_id uuid, p_modelo_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $fn$
DECLARE v_c record; v_old text; v_uid uuid := auth.uid(); v_nome text; v_res jsonb; v_tinha boolean;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  SELECT * INTO v_c FROM public.erp_contratos WHERE id = p_contrato_id AND company_id = p_company_id AND excluido_em IS NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'contrato_nao_encontrado'); END IF;
  v_old := v_c.texto_legal;
  v_tinha := COALESCE(btrim(v_old),'') <> '';

  -- gera e grava texto_legal (a função já faz o UPDATE + audit_log_global). NÃO toca status/parcelas/receber.
  v_res := public.fn_contrato_modelo_gerar(p_company_id, p_modelo_id, p_contrato_id, true);

  SELECT COALESCE(NULLIF(btrim(u.full_name),''), u.email) INTO v_nome FROM public.users u WHERE u.id = v_uid;
  INSERT INTO public.erp_contratos_eventos (contrato_id, company_id, evento, detalhe, metadata, usuario_id, usuario_nome, created_at)
  VALUES (p_contrato_id, p_company_id, 'contrato_gerado',
    CASE WHEN v_tinha THEN 'Texto do contrato regerado pelo modelo (substituiu o anterior).' ELSE 'Texto do contrato gerado pelo modelo.' END,
    jsonb_build_object('modelo_id', p_modelo_id, 'tinha_texto', v_tinha, 'texto_anterior', v_old, 'status', v_c.status),
    v_uid, v_nome, now());

  RETURN v_res || jsonb_build_object('regerado', v_tinha);
END;
$fn$;
REVOKE ALL ON FUNCTION public.fn_contrato_gerar_texto(uuid,uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_contrato_gerar_texto(uuid,uuid,uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_contrato_gerar_texto(uuid,uuid,uuid) TO authenticated, service_role;

-- (4) ajuda RD-95 dos controles novos da Gestão de contratos
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, status)
VALUES
 ('ge.contrato.gerar_texto','/dashboard/contratos','Contratos','gestao_empresarial','Gerar contrato (modelo)',
  'Escolha um modelo ativo da sua empresa para montar o texto do contrato com os dados deste cliente.',
  'Gera e grava o texto; vale para contratos ativos, suspensos e encerrados. Não muda o status nem gera cobrança. Se já havia texto, pede confirmação e guarda o anterior.',
  'CTR-2026-0013 ativo → Gerar contrato → texto com cliente, valor e datas.',
  'Não há modelo cadastrado: cadastre um na aba Modelos e volte aqui.',1,'publicado'),
 ('ge.contrato.imprimir','/dashboard/contratos','Contratos','gestao_empresarial','Imprimir / PDF',
  'Abre o contrato gerado para imprimir ou salvar em PDF.','Usa o texto já gerado do contrato.','—',
  'Sem texto gerado ainda: gere o contrato pelo modelo primeiro.',2,'publicado'),
 ('ge.contrato.exigir_elaboracao','/dashboard/contratos','Contratos','gestao_empresarial','Exigir elaboração antes de ativar',
  'Ligue para impedir ativar um contrato direto, sem passar pela elaboração com texto gerado.',
  'Com a opção ligada, só ativa quem veio da elaboração (com texto) ou — se foi assinado fora do sistema — anexando o assinado e ativando com justificativa (financeiro/master).',
  'Ligada: um pedido novo sem elaboração não ativa.',
  'Ligar sem ter modelo cadastrado: cadastre o modelo na aba Modelos antes.',3,'publicado')
ON CONFLICT (chave) DO NOTHING;

COMMIT;
