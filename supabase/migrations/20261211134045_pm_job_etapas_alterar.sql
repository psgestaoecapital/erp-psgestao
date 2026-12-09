-- P&M · fluxo do job (chamados #14616 + #14618 + #14615 da agência piloto).
-- #14616 — etapas do JOB com nomes próprios (Não iniciado · Em produção · Em aprovação · Concluído · Publicado):
--   fn_pm_etapa_job_rotulo espelha etapaJobPm() de src/lib/pmStatus.ts (mesmo rótulo no banco e na tela).
-- #14618 — botões diretos por etapa: fn_pm_job_etapa_mudar move o job (reusa fn_pm_job_mover_status: auditoria,
--   histórico e comissão continuam iguais), fecha a aprovação aberta quando o job é aprovado/publicado, grava quem/quando
--   no histórico de etapas e no feed do job e EXIGE MOTIVO para voltar etapa (motivo guardado no histórico).
-- #14615 — botão Alterar: fn_pm_job_alterar muda título, prazo, data de publicação, texto da imagem, legenda e
--   responsável, com histórico antes → depois (agency_job_alteracao) e aviso ao novo responsável
--   (erp_notificacao_usuario, o mesmo aviso interno já usado pela P&M). Job publicado não se altera.
-- Aditiva e idempotente (colunas/tabela novas, funções novas). Nenhum dado de cliente é alterado pela migration.
-- RD-100: sem nome de sistema de terceiros em texto visível.

-- 1) Histórico de etapas guarda o motivo de voltar etapa
ALTER TABLE public.agency_job_status_hist ADD COLUMN IF NOT EXISTS motivo text;

-- 2) Campos de lançamento do job (quando o job NÃO nasceu de um post do planejamento; com post, a fonte é o post)
ALTER TABLE public.agency_jobs ADD COLUMN IF NOT EXISTS data_publicacao date;
ALTER TABLE public.agency_jobs ADD COLUMN IF NOT EXISTS texto_arte text;
ALTER TABLE public.agency_jobs ADD COLUMN IF NOT EXISTS legenda text;
COMMENT ON COLUMN public.agency_jobs.data_publicacao IS 'P&M #14615: dia de publicar (job sem post ligado; com post, vale agency_posts.publicar_em).';
COMMENT ON COLUMN public.agency_jobs.texto_arte IS 'P&M #14615: texto da imagem/arte (job sem post ligado; com post, vale agency_posts.texto_arte).';
COMMENT ON COLUMN public.agency_jobs.legenda IS 'P&M #14615: legenda (job sem post ligado; com post, vale agency_posts.legenda).';

-- 3) Histórico de alterações do job (antes → depois). Só leitura para quem é da empresa; escrita só pela função.
CREATE TABLE IF NOT EXISTS public.agency_job_alteracao (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  job_id       uuid NOT NULL REFERENCES public.agency_jobs(id) ON DELETE CASCADE,
  campo        text NOT NULL,
  antes        text,
  depois       text,
  alterado_por uuid,
  alterado_em  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_agency_job_alteracao_job ON public.agency_job_alteracao (job_id, alterado_em DESC);
ALTER TABLE public.agency_job_alteracao ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.agency_job_alteracao FROM anon, PUBLIC;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.agency_job_alteracao FROM authenticated, anon;
GRANT SELECT ON TABLE public.agency_job_alteracao TO authenticated;
DROP POLICY IF EXISTS agency_job_alteracao_sel ON public.agency_job_alteracao;
CREATE POLICY agency_job_alteracao_sel ON public.agency_job_alteracao FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
-- (sem policy de escrita: só fn_pm_job_alterar grava)

-- 3b) Aprovação: quem decidiu de dentro da agência fica MARCADO (não parece aprovação do cliente) e a aprovação aberta
--     de um job que VOLTA de "Em aprovação" é cancelada com o motivo. Aditivo: 2 colunas + 'cancelada' no CHECK.
ALTER TABLE public.agency_aprovacoes ADD COLUMN IF NOT EXISTS decisao_origem text;
ALTER TABLE public.agency_aprovacoes ADD COLUMN IF NOT EXISTS decisao_motivo text;
COMMENT ON COLUMN public.agency_aprovacoes.decisao_origem IS 'P&M #14618: quem decidiu — cliente (link) | interna (usuário da agência pela Pauta).';
COMMENT ON COLUMN public.agency_aprovacoes.decisao_motivo IS 'P&M #14618: motivo da decisão interna (ex.: aprovação cancelada porque o job voltou para produção).';
ALTER TABLE public.agency_aprovacoes DROP CONSTRAINT IF EXISTS agency_aprovacoes_decisao_check;
ALTER TABLE public.agency_aprovacoes ADD CONSTRAINT agency_aprovacoes_decisao_check
  CHECK (decisao IN ('aprovado', 'ajustar', 'vencido', 'cancelada'));

-- 4) Rótulo da etapa do JOB (espelho de etapaJobPm em src/lib/pmStatus.ts — mantenha os dois em sincronia)
CREATE OR REPLACE FUNCTION public.fn_pm_etapa_job_rotulo(p_status text)
RETURNS text
LANGUAGE sql
IMMUTABLE PARALLEL SAFE
SET search_path TO 'public'
AS $$
  SELECT CASE lower(btrim(COALESCE(p_status, '')))
    WHEN 'nao_iniciada' THEN 'Não iniciado' WHEN 'nao_iniciado' THEN 'Não iniciado' WHEN 'novo' THEN 'Não iniciado'
    WHEN 'em_producao' THEN 'Em produção' WHEN 'em_andamento' THEN 'Em produção'
    WHEN 'em_aprovacao' THEN 'Em aprovação' WHEN 'aguardando_aprovacao' THEN 'Em aprovação' WHEN 'enviada' THEN 'Em aprovação'
    WHEN 'concluida' THEN 'Concluído' WHEN 'concluido' THEN 'Concluído' WHEN 'aprovado' THEN 'Concluído'
    WHEN 'publicado' THEN 'Publicado' WHEN 'publicada' THEN 'Publicado'
    WHEN 'aguardando' THEN 'Aguardando'
    WHEN 'cancelado' THEN 'Cancelado' WHEN 'cancelada' THEN 'Cancelado'
    ELSE 'Sem etapa'
  END;
$$;
REVOKE ALL ON FUNCTION public.fn_pm_etapa_job_rotulo(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_etapa_job_rotulo(text) TO authenticated, service_role;

-- 5) Mudar a etapa do job por botão (avançar direto; voltar só com motivo)
CREATE OR REPLACE FUNCTION public.fn_pm_job_etapa_mudar(p_job_id uuid, p_status text, p_motivo text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  j record; v_r jsonb; v_de int; v_para int; v_motivo text := NULLIF(btrim(COALESCE(p_motivo, '')), ''); v_hist bigint;
BEGIN
  IF p_status NOT IN ('nao_iniciada', 'em_producao', 'em_aprovacao', 'concluida', 'publicado') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'etapa_invalida', 'mensagem', 'Etapa inválida. Use Não iniciado, Em produção, Em aprovação, Concluído ou Publicado.');
  END IF;
  SELECT id, company_id, status, titulo INTO j FROM agency_jobs WHERE id = p_job_id AND excluido_em IS NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'job_nao_encontrado', 'mensagem', 'Este job não existe mais ou foi para a lixeira.'); END IF;
  PERFORM public.fn__guarda_empresa(j.company_id);
  IF j.status = p_status THEN RETURN jsonb_build_object('ok', true, 'status', p_status, 'sem_mudanca', true); END IF;

  v_de := CASE j.status WHEN 'nao_iniciada' THEN 1 WHEN 'em_producao' THEN 2 WHEN 'aguardando' THEN 2 WHEN 'em_aprovacao' THEN 3
                        WHEN 'concluida' THEN 4 WHEN 'publicado' THEN 5 ELSE 0 END;
  v_para := CASE p_status WHEN 'nao_iniciada' THEN 1 WHEN 'em_producao' THEN 2 WHEN 'em_aprovacao' THEN 3 WHEN 'concluida' THEN 4 ELSE 5 END;
  IF v_para < v_de AND (v_motivo IS NULL OR length(v_motivo) < 3) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'motivo_obrigatorio',
      'mensagem', 'Para voltar o job de ' || public.fn_pm_etapa_job_rotulo(j.status) || ' para ' || public.fn_pm_etapa_job_rotulo(p_status) || ', escreva o motivo — ele fica no histórico.');
  END IF;

  v_r := public.fn_pm_job_mover_status(p_job_id, p_status);
  IF NOT COALESCE((v_r->>'ok')::boolean, false) THEN
    RETURN v_r || jsonb_build_object('mensagem', COALESCE(v_r->>'mensagem', 'Não foi possível mudar a etapa: ' || COALESCE(v_r->>'erro', 'motivo desconhecido') || '.'));
  END IF;

  -- aprovado/publicado a partir de "Em aprovação" por usuário da agência: fecha a aprovação aberta MARCADA como interna
  -- (decidido_por = quem clicou; decisao_origem = 'interna'; o job fica com aprovacao_origem = 'interno') — não se
  -- confunde com a aprovação do cliente pelo link (aprovacao_origem = 'cliente').
  IF j.status = 'em_aprovacao' AND p_status IN ('concluida', 'publicado') THEN
    UPDATE agency_aprovacoes
       SET decisao = 'aprovado', decidido_em = now(), decidido_por = auth.uid(), decisao_origem = 'interna',
           decisao_motivo = COALESCE(v_motivo, 'Aprovado pela agência na Pauta (' || public.fn_pm_etapa_job_rotulo(p_status) || ')')
     WHERE job_id = p_job_id AND decisao IS NULL;
    UPDATE agency_jobs SET aprovacao_origem = 'interno' WHERE id = p_job_id;
  END IF;
  -- voltou de "Em aprovação" para trás: a aprovação aberta é CANCELADA com o motivo (o cliente não aprova versão retirada)
  IF j.status = 'em_aprovacao' AND v_para < 3 THEN
    UPDATE agency_aprovacoes
       SET decisao = 'cancelada', decidido_em = now(), decidido_por = auth.uid(), decisao_origem = 'interna', decisao_motivo = left(v_motivo, 1000)
     WHERE job_id = p_job_id AND decisao IS NULL;
  END IF;
  IF p_status IN ('concluida', 'publicado') THEN
    UPDATE agency_jobs SET data_entrega = COALESCE(data_entrega, (now() AT TIME ZONE 'America/Sao_Paulo')::date) WHERE id = p_job_id;
  END IF;

  -- motivo no histórico de etapas (linha que o gatilho acabou de gravar)
  IF v_motivo IS NOT NULL THEN
    SELECT max(id) INTO v_hist FROM agency_job_status_hist WHERE job_id = p_job_id AND para_status = p_status;
    IF v_hist IS NOT NULL THEN UPDATE agency_job_status_hist SET motivo = left(v_motivo, 1000) WHERE id = v_hist; END IF;
  END IF;

  PERFORM public.fn__pm_job_registrar(j.company_id, p_job_id,
    'Etapa: ' || public.fn_pm_etapa_job_rotulo(j.status) || ' → ' || public.fn_pm_etapa_job_rotulo(p_status)
    || CASE WHEN v_motivo IS NOT NULL THEN ' · motivo: ' || left(v_motivo, 500) ELSE '' END);

  RETURN jsonb_build_object('ok', true, 'status', p_status, 'de', j.status, 'voltou', v_para < v_de, 'comissao', v_r->'comissao');
END $$;
REVOKE ALL ON FUNCTION public.fn_pm_job_etapa_mudar(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_job_etapa_mudar(uuid, text, text) TO authenticated, service_role;

-- 6) Alterar o job (título, prazo, data de publicação, texto da imagem, legenda, responsável) com histórico antes → depois
CREATE OR REPLACE FUNCTION public.fn_pm_job_alterar(p_job_id uuid, p_campos jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  j record; p record; v_uid uuid := auth.uid(); v_tem_post boolean := false;
  v_titulo text; v_prazo date; v_pub date; v_txt text; v_leg text; v_resp uuid;
  v_pub_antes date; v_txt_antes text; v_leg_antes text;
  v_mud jsonb := '[]'::jsonb; v_resumo text[] := ARRAY[]::text[]; v_notificou boolean := false;
  nome_de text; nome_para text;
  fmt CONSTANT text := 'DD/MM/YYYY';
BEGIN
  IF p_campos IS NULL OR jsonb_typeof(p_campos) <> 'object' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'campos_invalidos', 'mensagem', 'Nada para alterar.');
  END IF;
  SELECT * INTO j FROM agency_jobs WHERE id = p_job_id AND excluido_em IS NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'job_nao_encontrado', 'mensagem', 'Este job não existe mais ou foi para a lixeira.'); END IF;
  PERFORM public.fn__guarda_empresa(j.company_id);
  IF v_uid IS NOT NULL AND public.fn_pm_so_produtor(j.company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao', 'mensagem', 'Quem só produz não altera o lançamento do job. Peça ao atendimento ou ao gestor da pauta.');
  END IF;
  IF j.status = 'publicado' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'job_publicado', 'mensagem', 'Job publicado não é alterado. Se precisar, volte a etapa (com motivo) antes de alterar.');
  END IF;

  SELECT * INTO p FROM agency_posts WHERE job_id = p_job_id AND excluido_em IS NULL ORDER BY publicar_em NULLS LAST LIMIT 1;
  v_tem_post := FOUND;
  v_pub_antes := CASE WHEN v_tem_post THEN (p.publicar_em AT TIME ZONE 'America/Sao_Paulo')::date ELSE j.data_publicacao END;
  v_txt_antes := CASE WHEN v_tem_post THEN p.texto_arte ELSE j.texto_arte END;
  v_leg_antes := CASE WHEN v_tem_post THEN p.legenda ELSE j.legenda END;

  -- valores novos (só os campos enviados; o resto fica como está)
  v_titulo := CASE WHEN p_campos ? 'titulo' THEN left(btrim(COALESCE(p_campos->>'titulo', '')), 300) ELSE j.titulo END;
  IF v_titulo IS NULL OR v_titulo = '' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'titulo_vazio', 'mensagem', 'O título não pode ficar vazio.');
  END IF;
  BEGIN
    v_prazo := CASE WHEN p_campos ? 'data_prazo' THEN NULLIF(btrim(COALESCE(p_campos->>'data_prazo', '')), '')::date ELSE j.data_prazo END;
    v_pub   := CASE WHEN p_campos ? 'data_publicacao' THEN NULLIF(btrim(COALESCE(p_campos->>'data_publicacao', '')), '')::date ELSE v_pub_antes END;
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'data_invalida', 'mensagem', 'Data inválida. Use o calendário para escolher o dia.');
  END;
  v_txt := CASE WHEN p_campos ? 'texto_arte' THEN NULLIF(left(btrim(COALESCE(p_campos->>'texto_arte', '')), 5000), '') ELSE v_txt_antes END;
  v_leg := CASE WHEN p_campos ? 'legenda' THEN NULLIF(left(btrim(COALESCE(p_campos->>'legenda', '')), 5000), '') ELSE v_leg_antes END;
  IF p_campos ? 'responsavel_id' THEN
    IF NULLIF(p_campos->>'responsavel_id', '') IS NULL THEN v_resp := NULL;
    ELSIF (p_campos->>'responsavel_id') ~* '^[0-9a-f-]{36}$'
      AND EXISTS (SELECT 1 FROM user_companies uc WHERE uc.company_id = j.company_id AND uc.user_id = (p_campos->>'responsavel_id')::uuid) THEN
      v_resp := (p_campos->>'responsavel_id')::uuid;
    ELSE
      RETURN jsonb_build_object('ok', false, 'erro', 'responsavel_invalido', 'mensagem', 'Este responsável não é da equipe desta empresa. Escolha alguém da lista.');
    END IF;
  ELSE
    v_resp := j.responsavel_id;
  END IF;
  -- com post ligado e sem prazo no pedido, o prazo é recalculado pelo gatilho do post a partir da publicação: não confere aqui
  IF v_prazo IS NOT NULL AND v_pub IS NOT NULL AND v_prazo > v_pub AND (NOT v_tem_post OR p_campos ? 'data_prazo') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'prazo_depois_publicacao',
      'mensagem', 'O prazo (' || to_char(v_prazo, fmt) || ') não pode ser depois do dia de publicar (' || to_char(v_pub, fmt) || '). Ajuste uma das duas datas.');
  END IF;

  -- o que mudou (antes → depois, em texto legível)
  IF v_titulo IS DISTINCT FROM j.titulo THEN
    v_mud := v_mud || jsonb_build_object('campo', 'titulo', 'antes', j.titulo, 'depois', v_titulo); v_resumo := v_resumo || ('título: ' || COALESCE(j.titulo, '—') || ' → ' || v_titulo);
  END IF;
  IF v_prazo IS DISTINCT FROM j.data_prazo THEN
    v_mud := v_mud || jsonb_build_object('campo', 'data_prazo', 'antes', to_char(j.data_prazo, fmt), 'depois', to_char(v_prazo, fmt));
    v_resumo := v_resumo || ('prazo: ' || COALESCE(to_char(j.data_prazo, fmt), '—') || ' → ' || COALESCE(to_char(v_prazo, fmt), '—'));
  END IF;
  IF v_pub IS DISTINCT FROM v_pub_antes THEN
    v_mud := v_mud || jsonb_build_object('campo', 'data_publicacao', 'antes', to_char(v_pub_antes, fmt), 'depois', to_char(v_pub, fmt));
    v_resumo := v_resumo || ('publicação: ' || COALESCE(to_char(v_pub_antes, fmt), '—') || ' → ' || COALESCE(to_char(v_pub, fmt), '—'));
  END IF;
  IF v_txt IS DISTINCT FROM v_txt_antes THEN
    v_mud := v_mud || jsonb_build_object('campo', 'texto_arte', 'antes', v_txt_antes, 'depois', v_txt); v_resumo := v_resumo || 'texto da imagem'::text;
  END IF;
  IF v_leg IS DISTINCT FROM v_leg_antes THEN
    v_mud := v_mud || jsonb_build_object('campo', 'legenda', 'antes', v_leg_antes, 'depois', v_leg); v_resumo := v_resumo || 'legenda'::text;
  END IF;
  IF v_resp IS DISTINCT FROM j.responsavel_id THEN
    SELECT COALESCE(full_name, email) INTO nome_de FROM users WHERE id = j.responsavel_id;
    SELECT COALESCE(full_name, email) INTO nome_para FROM users WHERE id = v_resp;
    nome_de := COALESCE(nome_de, j.responsavel_nome, '—'); nome_para := COALESCE(nome_para, '—');
    v_mud := v_mud || jsonb_build_object('campo', 'responsavel', 'antes', nome_de, 'depois', nome_para);
    v_resumo := v_resumo || ('responsável: ' || nome_de || ' → ' || nome_para);
  END IF;

  IF jsonb_array_length(v_mud) = 0 THEN
    RETURN jsonb_build_object('ok', true, 'alterados', 0, 'mensagem', 'Nada mudou.');
  END IF;

  -- grava: com post ligado, a fonte de publicação/texto/legenda é o post (o gatilho do post atualiza o briefing do job)
  IF v_tem_post AND (v_pub IS DISTINCT FROM v_pub_antes OR v_txt IS DISTINCT FROM v_txt_antes OR v_leg IS DISTINCT FROM v_leg_antes) THEN
    UPDATE agency_posts
       SET publicar_em = CASE WHEN p_campos ? 'data_publicacao' AND v_pub IS DISTINCT FROM v_pub_antes
                              THEN CASE WHEN v_pub IS NULL THEN NULL
                                        ELSE (v_pub + COALESCE((p.publicar_em AT TIME ZONE 'America/Sao_Paulo')::time, time '12:00')) AT TIME ZONE 'America/Sao_Paulo' END
                              ELSE publicar_em END,
           texto_arte = CASE WHEN p_campos ? 'texto_arte' THEN v_txt ELSE texto_arte END,
           legenda    = CASE WHEN p_campos ? 'legenda' THEN v_leg ELSE legenda END,
           updated_at = now()
     WHERE id = p.id;
  END IF;
  -- revisor (#8284): só grava o que veio em p_campos. O gatilho do post (trg_agency_post_sincronizar_job) pode ter acabado
  -- de recalcular o prazo a partir da publicação — reescrever o prazo antigo deixaria o feed dizendo o contrário do dado.
  UPDATE agency_jobs
     SET titulo           = CASE WHEN p_campos ? 'titulo' THEN v_titulo ELSE titulo END,
         data_prazo       = CASE WHEN p_campos ? 'data_prazo' THEN v_prazo ELSE data_prazo END,
         responsavel_id   = CASE WHEN p_campos ? 'responsavel_id' THEN v_resp ELSE responsavel_id END,
         responsavel_nome = CASE WHEN p_campos ? 'responsavel_id' AND v_resp IS DISTINCT FROM j.responsavel_id THEN NULL ELSE responsavel_nome END,
         data_publicacao  = CASE WHEN NOT v_tem_post AND p_campos ? 'data_publicacao' THEN v_pub ELSE data_publicacao END,
         texto_arte       = CASE WHEN NOT v_tem_post AND p_campos ? 'texto_arte' THEN v_txt ELSE texto_arte END,
         legenda          = CASE WHEN NOT v_tem_post AND p_campos ? 'legenda' THEN v_leg ELSE legenda END,
         updated_at       = now()
   WHERE id = j.id;

  INSERT INTO public.agency_job_alteracao (company_id, job_id, campo, antes, depois, alterado_por)
  SELECT j.company_id, j.id, m->>'campo', m->>'antes', m->>'depois', v_uid FROM jsonb_array_elements(v_mud) m;

  PERFORM public.fn__pm_job_registrar(j.company_id, j.id, 'Alterou o job — ' || array_to_string(v_resumo, '; '));

  -- avisa o novo responsável (aviso interno da P&M); não avisa a si mesmo
  IF v_resp IS DISTINCT FROM j.responsavel_id AND v_resp IS NOT NULL AND v_resp IS DISTINCT FROM v_uid THEN
    INSERT INTO public.erp_notificacao_usuario (company_id, destinatario_id, tipo, titulo, mensagem, link, origem_tipo, origem_id, autor_id)
    VALUES (j.company_id, v_resp, 'pm_job_responsavel', 'Job passou para você: ' || COALESCE(v_titulo, 'job'),
            'Você é o novo responsável pelo job ' || COALESCE(j.numero, '') || CASE WHEN v_prazo IS NOT NULL THEN ' · prazo ' || to_char(v_prazo, fmt) ELSE '' END || '.',
            '/dashboard/pm/pauta?job=' || j.id::text, 'agency_job', j.id, v_uid);
    v_notificou := true;
  END IF;

  RETURN jsonb_build_object('ok', true, 'alterados', jsonb_array_length(v_mud), 'mudancas', v_mud, 'notificou_responsavel', v_notificou);
END $$;
REVOKE ALL ON FUNCTION public.fn_pm_job_alterar(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_job_alterar(uuid, jsonb) TO authenticated, service_role;

-- 7) Dados do formulário Alterar + histórico do job (etapas com motivo e alterações antes → depois), numa chamada
CREATE OR REPLACE FUNCTION public.fn_pm_job_lancamento(p_job_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE j record; p record; v_tem_post boolean; v_hist jsonb;
BEGIN
  SELECT * INTO j FROM agency_jobs WHERE id = p_job_id AND excluido_em IS NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'job_nao_encontrado', 'mensagem', 'Este job não existe mais ou foi para a lixeira.'); END IF;
  PERFORM public.fn__guarda_empresa(j.company_id);
  SELECT * INTO p FROM agency_posts WHERE job_id = p_job_id AND excluido_em IS NULL ORDER BY publicar_em NULLS LAST LIMIT 1;
  v_tem_post := FOUND;
  SELECT COALESCE(jsonb_agg(h ORDER BY h.em DESC), '[]'::jsonb) INTO v_hist FROM (
    SELECT * FROM (
      SELECT 'etapa' AS tipo, s.mudou_em AS em, COALESCE(u.full_name, u.email) AS quem,
             public.fn_pm_etapa_job_rotulo(s.de_status) AS antes, public.fn_pm_etapa_job_rotulo(s.para_status) AS depois,
             NULL::text AS campo, s.motivo
        FROM agency_job_status_hist s LEFT JOIN users u ON u.id = s.mudou_por
       WHERE s.job_id = p_job_id
      UNION ALL
      SELECT 'alteracao', a.alterado_em, COALESCE(u.full_name, u.email), a.antes, a.depois, a.campo, NULL
        FROM agency_job_alteracao a LEFT JOIN users u ON u.id = a.alterado_por
       WHERE a.job_id = p_job_id
    ) t ORDER BY em DESC LIMIT 60) h;
  RETURN jsonb_build_object('ok', true,
    'job', jsonb_build_object('id', j.id, 'status', j.status, 'etapa', public.fn_pm_etapa_job_rotulo(j.status),
      'titulo', j.titulo, 'data_prazo', j.data_prazo, 'responsavel_id', j.responsavel_id, 'responsavel_nome', j.responsavel_nome,
      'data_publicacao', CASE WHEN v_tem_post THEN (p.publicar_em AT TIME ZONE 'America/Sao_Paulo')::date ELSE j.data_publicacao END,
      'texto_arte', CASE WHEN v_tem_post THEN p.texto_arte ELSE j.texto_arte END,
      'legenda', CASE WHEN v_tem_post THEN p.legenda ELSE j.legenda END,
      'do_post', v_tem_post),
    'historico', v_hist);
END $$;
REVOKE ALL ON FUNCTION public.fn_pm_job_lancamento(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_job_lancamento(uuid) TO authenticated, service_role;

-- 8) Ajuda "?" (RD-95) dos campos e ações novas
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'pm', 'publicado'
FROM (VALUES
 ('pm.job.etapa.acoes', 'Pauta', 'Mudar a etapa do job',
  'Toque no botão da próxima etapa: Iniciar produção, Enviar para aprovação, Aprovado · Concluir ou Marcar como publicado.',
  'Leva o job pelas etapas Não iniciado → Em produção → Em aprovação → Concluído → Publicado. Cada clique fica no histórico com quem e quando.',
  'O cliente aprovou a arte: toque em "Aprovado · Concluir"; quando for ao ar, "Marcar como publicado".',
  'Usar "Pedir ajuste" para mudar data ou legenda antes de produzir: para isso é o botão Alterar.', 50, '/dashboard/pm/pauta'),
 ('pm.job.etapa.voltar', 'Pauta', 'Voltar etapa',
  'Escolha para qual etapa o job volta e escreva o motivo.',
  'Às vezes o job precisa voltar (ex.: publicado por engano). Voltar exige motivo, que fica no histórico do job.',
  'Marcado como publicado por engano: volte para "Concluído" com o motivo "ainda não foi ao ar".',
  'Voltar sem motivo: o sistema não deixa — o motivo é o que explica a volta para a equipe.', 51, '/dashboard/pm/pauta'),
 ('pm.job.etapa.voltar_motivo', 'Pauta', 'Motivo da volta',
  'Escreva em poucas palavras por que o job volta de etapa.',
  'Fica no histórico do job, junto com quem voltou e quando.',
  'Cliente pediu para segurar a publicação até segunda.',
  'Motivo genérico ("ajuste"): diga o que aconteceu para quem ler depois.', 52, '/dashboard/pm/pauta'),
 ('pm.job.alterar', 'Pauta', 'Alterar o job',
  'Abre o lançamento do job para mudar título, prazo, dia de publicar, texto da imagem, legenda e responsável.',
  'Corrige o lançamento antes ou durante a produção, sem abrir rodada de ajuste. Cada mudança fica no histórico (antes → depois).',
  'O cliente mudou o dia do post de 10/12 para 12/12: Alterar → Data de publicação → Salvar.',
  'Usar "Pedir ajuste" para isso: ajuste é para corrigir a peça depois de produzida.', 53, '/dashboard/pm/pauta'),
 ('pm.job.alterar.titulo', 'Pauta', 'Título', 'O nome do trabalho, sem data.', 'É como o job aparece na pauta e nas buscas.',
  'Carrossel 5 — Conheça nossa história', 'Colocar a data no título: use os campos de prazo e publicação.', 54, '/dashboard/pm/pauta'),
 ('pm.job.alterar.prazo', 'Pauta', 'Prazo', 'Até quando a peça precisa estar pronta.', 'Ordena a pauta e dispara os avisos de atraso.',
  '10/12/2026', 'Prazo depois do dia de publicar: o sistema avisa e não salva.', 55, '/dashboard/pm/pauta'),
 ('pm.job.alterar.data_publicacao', 'Pauta', 'Data de publicação', 'O dia em que o material vai ao ar.',
  'Guia o prazo de produção. Se o job veio do planejamento, muda também o post do planejamento.',
  '12/12/2026', 'Deixar em branco quando já se sabe o dia: a equipe perde a referência.', 56, '/dashboard/pm/pauta'),
 ('pm.job.alterar.texto_arte', 'Pauta', 'Texto da imagem', 'O texto que vai escrito na arte.',
  'O designer copia daqui para a peça — sem redigitar.', 'Black Friday: até 50% off em toda a loja', 'Colocar a legenda aqui: a legenda tem campo próprio.', 57, '/dashboard/pm/pauta'),
 ('pm.job.alterar.legenda', 'Pauta', 'Legenda', 'O texto que acompanha o post na rede social.',
  'Quem publica copia daqui.', 'Conheça a nossa história em 5 cards. Link na bio!', 'Esquecer as hashtags combinadas com o cliente.', 58, '/dashboard/pm/pauta'),
 ('pm.job.alterar.responsavel', 'Pauta', 'Responsável', 'Quem vai produzir o job.',
  'O novo responsável recebe um aviso no sistema com o link do job.', 'Trocar de Pessoa A → Pessoa B porque a Pessoa A está de folga.',
  'Trocar o responsável sem avisar o anterior: combine com a equipe.', 59, '/dashboard/pm/pauta'),
 ('pm.job.historico', 'Pauta', 'Histórico do job', 'Nada a preencher.',
  'Mostra cada mudança de etapa (com o motivo, quando voltou) e cada alteração do lançamento (antes → depois), com quem e quando.',
  '09/12 14:02 · Pessoa A · prazo 10/12 → 12/12', 'Procurar a mudança nos comentários: o histórico já junta tudo aqui.', 60, '/dashboard/pm/pauta')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO UPDATE SET grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo, o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve = EXCLUDED.para_que_serve, exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum, rota = EXCLUDED.rota;
