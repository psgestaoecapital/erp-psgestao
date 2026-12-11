-- #11480 (complemento) · O AUTOR pode CONFIRMAR a resolução de um chamado que está em "Aguardando usuário"
-- mesmo quando ele foi alçado por PR publicada (sem a aprovação de resposta do operador).
--
-- Causa-raiz provada no dado (RD-38): chamados fechados por PR (fn_chamados_fechar_por_pr_publicada) entram em
-- status='aguardando_confirmacao' com aguardando_usuario=true e resposta_aprovada=FALSE, sem rascunho de resposta.
-- O kanban (src/lib/melhorias/kanban.ts) já os coloca na coluna "Aguardando usuário" por aguardando_usuario, MAS o
-- fn_sugestao_confirmar exigia resposta_aprovada=true e recusava com 'sem_resposta_aprovada' — o autor não tinha como
-- confirmar e o chamado ficava preso (25 chamados do Rodrigo, ex.: #11480 pr=6203, #6874 pr=5009).
--
-- São etapas DISTINTAS (decisão #7050, documentada no kanban): aguardando_usuario = o chamado espera o usuário;
-- resposta_aprovada = o rascunho do operador foi liberado ao autor. A confirmação do AUTOR vale para QUALQUER um dos
-- dois sinais. Esta migration só RELAXA a guarda (passa a aceitar aguardando_usuario) e limpa aguardando_usuario ao
-- concluir/reabrir — nada enfraquece a guarda de autor (auth.uid() = user_id do chamado).
--
-- Núcleo (Central de Melhorias). Aditiva/idempotente (CREATE OR REPLACE, preserva os GRANTs). Sem dado de empresa.
--
-- ci-sem-guarda: fn_sugestao_confirmar — a guarda é por AUTOR (auth.uid() <> sugestoes.user_id → recusa), mais
-- restritiva que a de empresa: só quem ABRIU o chamado confirma/reabre o próprio chamado. Não há p_user confiável
-- (a autoria usa v_autor = sugestoes.user_id, não o parâmetro do cliente). Guarda vigente desde a função original.

-- Overload 4 args (legado) ------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_sugestao_confirmar(p_id uuid, p_user uuid, p_funcionou boolean, p_motivo text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_autor uuid; v_aprovada boolean; v_aguardando boolean; v_numero int;
BEGIN
  SELECT user_id, resposta_aprovada, aguardando_usuario, numero
    INTO v_autor, v_aprovada, v_aguardando, v_numero FROM sugestoes WHERE id = p_id;
  IF v_autor IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_encontrada'); END IF;
  IF auth.uid() <> v_autor THEN RETURN jsonb_build_object('ok', false, 'erro', 'so_o_autor_confirma'); END IF;
  -- #11480: aceita confirmar quando a resposta foi aprovada OU quando o chamado já aguarda o usuário (alçado por PR).
  IF NOT COALESCE(v_aprovada, false) AND NOT COALESCE(v_aguardando, false) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nada_a_confirmar'); END IF;

  -- #7050: ao confirmar (funcionou OU não), cancela o e-mail "Respondemos seu chamado" ainda na fila
  UPDATE sugestao_notificacao
     SET email_status = 'cancelado'
   WHERE sugestao_id = p_id AND tipo = 'resposta'
     AND email_enviado_em IS NULL AND email_status = 'pendente';

  IF p_funcionou THEN
    UPDATE sugestoes SET confirmado_pelo_autor = true, confirmado_em = now(),
      status = 'concluida', concluido_em = now(), aguardando_usuario = false, updated_at = now() WHERE id = p_id;
    RETURN jsonb_build_object('ok', true, 'status', 'concluida');
  ELSE
    IF COALESCE(btrim(p_motivo),'') = '' THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'motivo_obrigatorio'); END IF;
    UPDATE sugestoes SET confirmado_pelo_autor = false, status = 'em_desenvolvimento',
      resposta_aprovada = false, aguardando_usuario = false,
      updated_at = now() WHERE id = p_id;
    -- #2 · a devolutiva ENTRA na thread (não some mais). papel='autor'.
    INSERT INTO sugestao_mensagem (sugestao_id, autor_id, papel, texto, criado_em)
    VALUES (p_id, v_autor, 'autor', btrim(p_motivo), now());
    -- (mantém a notificação aos PS admins)
    INSERT INTO sugestao_notificacao (sugestao_id, destinatario_id, tipo, titulo, mensagem)
    SELECT p_id, u.id, 'reaberto', '#' || v_numero || ' · Chamado reaberto pelo autor', p_motivo
    FROM users u WHERE u.system_role IN ('PS_ADMIN','PS_SUPPORT','PS_ADMIN_CVM');
    RETURN jsonb_build_object('ok', true, 'status', 'em_desenvolvimento', 'reaberto', true);
  END IF;
END $function$;

-- Overload 5 args (com anexos — o que a tela usa) -------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_sugestao_confirmar(p_id uuid, p_user uuid, p_funcionou boolean, p_motivo text DEFAULT NULL::text, p_anexos jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_autor uuid; v_aprovada boolean; v_aguardando boolean; v_numero int; v_company uuid; v_msg_id uuid;
BEGIN
  SELECT user_id, resposta_aprovada, aguardando_usuario, numero, company_id
    INTO v_autor, v_aprovada, v_aguardando, v_numero, v_company FROM sugestoes WHERE id = p_id;
  IF v_autor IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_encontrada'); END IF;
  IF auth.uid() <> v_autor THEN RETURN jsonb_build_object('ok', false, 'erro', 'so_o_autor_confirma'); END IF;
  -- #11480: aceita confirmar quando a resposta foi aprovada OU quando o chamado já aguarda o usuário (alçado por PR).
  IF NOT COALESCE(v_aprovada, false) AND NOT COALESCE(v_aguardando, false) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nada_a_confirmar'); END IF;

  -- #7050: ao confirmar (funcionou OU não), cancela o e-mail "Respondemos seu chamado" ainda na fila
  UPDATE sugestao_notificacao
     SET email_status = 'cancelado'
   WHERE sugestao_id = p_id AND tipo = 'resposta'
     AND email_enviado_em IS NULL AND email_status = 'pendente';

  IF p_funcionou THEN
    UPDATE sugestoes SET confirmado_pelo_autor = true, confirmado_em = now(),
      status = 'concluida', concluido_em = now(), aguardando_usuario = false, updated_at = now() WHERE id = p_id;
    RETURN jsonb_build_object('ok', true, 'status', 'concluida');
  ELSE
    IF COALESCE(btrim(p_motivo),'') = '' THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'motivo_obrigatorio'); END IF;
    UPDATE sugestoes SET confirmado_pelo_autor = false, status = 'em_desenvolvimento',
      resposta_aprovada = false, aguardando_usuario = false, updated_at = now() WHERE id = p_id;
    -- devolutiva na thread (papel='autor')
    INSERT INTO sugestao_mensagem (sugestao_id, autor_id, papel, texto, criado_em)
    VALUES (p_id, v_autor, 'autor', btrim(p_motivo), now())
    RETURNING id INTO v_msg_id;
    -- #2 fast-follow · anexa as fotos à mensagem da devolutiva (se houver)
    IF jsonb_typeof(COALESCE(p_anexos,'[]'::jsonb)) = 'array' AND jsonb_array_length(COALESCE(p_anexos,'[]'::jsonb)) > 0 THEN
      INSERT INTO sugestao_anexo (sugestao_id, mensagem_id, company_id, storage_path, marcacoes, ordem, created_by, tipo)
      SELECT p_id, v_msg_id, v_company, a->>'storage_path',
             COALESCE(a->'marcacoes','[]'::jsonb), (ord-1)::int, v_autor, 'imagem'
      FROM jsonb_array_elements(p_anexos) WITH ORDINALITY AS t(a, ord)
      WHERE COALESCE(a->>'storage_path','') <> '';
    END IF;
    -- notificação aos PS admins (inalterada)
    INSERT INTO sugestao_notificacao (sugestao_id, destinatario_id, tipo, titulo, mensagem)
    SELECT p_id, u.id, 'reaberto', '#' || v_numero || ' · Chamado reaberto pelo autor', p_motivo
    FROM users u WHERE u.system_role IN ('PS_ADMIN','PS_SUPPORT','PS_ADMIN_CVM');
    RETURN jsonb_build_object('ok', true, 'status', 'em_desenvolvimento', 'reaberto', true, 'mensagem_id', v_msg_id);
  END IF;
END $function$;

-- Preserva o contrato de privilégios (o mesmo das versões vivas): só o usuário logado (autor) executa.
REVOKE ALL ON FUNCTION public.fn_sugestao_confirmar(uuid,uuid,boolean,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_sugestao_confirmar(uuid,uuid,boolean,text,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_sugestao_confirmar(uuid,uuid,boolean,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_sugestao_confirmar(uuid,uuid,boolean,text,jsonb) TO authenticated;

-- RD-95 · "?" da ação do autor "Confirmar resolução" na Central de Melhorias (idempotente).
INSERT INTO erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES (
  'chamado.confirmar_resolucao', '/dashboard/melhorias', 'Chamados', 'Confirmar resolução',
  'Nada a preencher: quando o chamado está em "Aguardando usuário" (a equipe entregou e espera você conferir), clique em "Confirmar resolução" se ficou resolvido — o chamado vai para Concluída. Se ainda não resolveu, use "Ainda não resolveu" e diga o que falta para a equipe voltar a trabalhar nele.',
  'Fecha o chamado com o seu aval: quem diz que resolveu é quem abriu, não o merge. Fica registrado que você confirmou e quando. Você pode reabrir em até 30 dias se precisar.',
  'Pedi um ajuste, a equipe publicou a correção e o chamado caiu em "Aguardando usuário": testei, funcionou, clico em "Confirmar resolução" e ele conclui.',
  'Confirmar sem testar: ao confirmar, o chamado conclui. Se tiver dúvida, use "conversar" no chamado antes de confirmar.',
  'gestao_empresarial', 1, 1, 'publicado'
)
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum,
  vertical = EXCLUDED.vertical, status = EXCLUDED.status, atualizado_em = now();
