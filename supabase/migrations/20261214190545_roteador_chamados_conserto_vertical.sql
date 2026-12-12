-- Roteador de chamados parado desde 02/12/2026 (Eng. Chefe 12/12, pedido do CEO 12/12 09:58).
-- Causa (provada em cron.job_run_details, job 102 "SELECT fn_chamados_rotear(10)"): TODA rodada falha com
--   "violates foreign key constraint erp_agente_mensagem_para_fkey — Key (para)=(eng_chefe) is not present in
--   table erp_agente_rotina": o aviso "ROTEADOR: sem dev ativo" era enviado à caixa 'eng_chefe', que não existe
--   como rotina. A exceção desfaz a rodada inteira → 0 chamado roteado desde 02/12 (12 chamados reais sem tarefa).
-- Também: o pool de devs (fn_devs_pool) era uma lista fixa velha (Dev 3, Dev 1 PAUSADO, dev7, sócios inativos):
--   todos os chamados caíam no Dev 3.
-- Conserto (aditivo, só funções do roteador; nenhum dado de cliente):
--   1) fn_devs_pool = devs ATIVOS de verdade: erp_agente_papel (papel dev_hub, NÃO pausado) com rotina ativa.
--   2) fn_chamado_dev_por_vertical(rota, área) = dono da vertical (ordem do CEO 12/12): Hub → Dev 2, EHS e frota → Dev 4,
--      núcleo financeiro/fiscal/configurações/cadastros → Dev 3, demais telas da GE e P&M → Dev 5; só devolve dev do pool.
--   3) fn_chamados_rotear: usa o dono da vertical (senão, a menor fila entre os ativos); reconhece tarefa aberta também
--      pelo "#<número>" no assunto (tarefa enviada à mão pelo Eng. Chefe não é duplicada); aviso vira linha em
--      erp_contexto_projeto e nunca derruba a rodada.

-- 1) pool de devs ativos
CREATE OR REPLACE FUNCTION public.fn_devs_pool()
 RETURNS TABLE(agente text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  -- Devs que podem atender chamado: papel dev_hub, NÃO pausado, com rotina ativa (Eng. Chefe 12/12).
  SELECT p.agente
    FROM public.erp_agente_papel p
   WHERE p.papel = 'dev_hub'
     AND NOT p.pausado
     AND EXISTS (SELECT 1 FROM public.erp_agente_rotina r WHERE r.agente = p.agente AND r.ativo = true);
$function$;
REVOKE ALL ON FUNCTION public.fn_devs_pool() FROM anon, PUBLIC;

-- 2) dono do chamado pela vertical (rota primeiro; a área costuma vir 'gestao_empresarial' por padrão)
CREATE OR REPLACE FUNCTION public.fn_chamado_dev_por_vertical(p_rota text, p_area text)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT d.dev
    FROM (SELECT CASE
             WHEN coalesce(p_rota, '') ~ '^/dashboard/(projetos|orcamentos|hub)(/|$|\?)'
               OR coalesce(p_area, '') IN ('hub', 'hub_projetos', 'hub_construcao')        THEN 'auditor_pdca_1'
             WHEN coalesce(p_rota, '') ~ '^/dashboard/ehs(/|$|\?)' OR coalesce(p_area, '') = 'ehs' THEN 'auditor_pdca_2'
             WHEN coalesce(p_rota, '') ~ 'frota'                                            THEN 'auditor_pdca_2'
             WHEN coalesce(p_rota, '') ~ '^/dashboard/(fiscal|financeiro|configuracoes|contabil|cadastros|permissoes)(/|$|\?)'
                                                                                            THEN 'code-desenvolvedor-3'
             WHEN coalesce(p_rota, '') ~ '^/dashboard/(revenda|oficina|agro)(/|$|\?)'       THEN 'auditor_pdca_1'
             WHEN coalesce(p_rota, '') ~ '^/dashboard/industrial(/|$|\?)'                   THEN 'auditor_pdca_2'
             WHEN coalesce(p_rota, '') ~ '^/dashboard/' OR coalesce(p_area, '') IN ('gestao_empresarial', 'ge', 'pm')
                                                                                            THEN 'desenvolvedor_5_g'
             ELSE NULL END AS dev) d
   WHERE d.dev IN (SELECT q.agente FROM public.fn_devs_pool() q);
$function$;
REVOKE ALL ON FUNCTION public.fn_chamado_dev_por_vertical(text, text) FROM anon, PUBLIC;

-- 3) roteador
CREATE OR REPLACE FUNCTION public.fn_chamados_rotear(p_limite integer DEFAULT 10)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_janela_ativo constant integer := 2;  -- janela de atividade do dev em HORAS (CEO 14/11). Ajuste aqui.
  c record; m record; v_dev text; v_res jsonb; v_msg uuid;
  v_rot int := 0; v_sens int := 0; v_dev_n int := 0; v_sem int := 0; v_sync int := 0;
  v_dedup int := 0; v_rede int := 0; v_decisao int := 0;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'fn_chamados_rotear é só do cron/serviço' USING ERRCODE = '42501';
  END IF;

  -- (0) DE-DUP: 1 chamado ativo = 1 tarefa ativa. Mantém a MAIS ANTIGA, arquiva as extras.
  FOR m IN
    SELECT id FROM (
      SELECT x.id, row_number() OVER (PARTITION BY x.sugestao_id ORDER BY x.criado_em ASC, x.id) AS rn
        FROM public.erp_agente_mensagem x
       WHERE x.sugestao_id IS NOT NULL AND x.status IN ('nova','recebida','em_andamento')
         AND coalesce(x.arquivada,false) = false
    ) t WHERE t.rn > 1
  LOOP
    PERFORM public.fn_agente_mensagem_arquivar(m.id);
    v_dedup := v_dedup + 1;
  END LOOP;

  -- (0b) RECUSA por "decisão de produto/CEO" (Eng. Chefe 28/11): chamado já recusado 1× com esse
  --      motivo NÃO volta ao roteador — vira 1 linha na fila de decisão (sem copiar texto do cliente)
  --      e é pulado nos seletores abaixo. Uma linha por chamado (idempotente pelo refs->>chamado_id).
  FOR m IN
    SELECT DISTINCT s.id AS sugestao_id, s.numero
      FROM public.sugestoes s
     WHERE s.status IN ('nova', 'em_analise', 'em_desenvolvimento', 'aguardando_confirmacao')
       AND coalesce(s.interno, false) = false AND s.numero IS NOT NULL
       AND EXISTS (SELECT 1 FROM public.erp_agente_mensagem r
                    WHERE (r.sugestao_id = s.id OR r.chamado_numero = s.numero)
                      AND r.status = 'recusada'
                      AND (r.resposta ILIKE '%decis_o de produto%' OR r.resposta ILIKE '%decis_o do ceo%'))
       AND NOT EXISTS (SELECT 1 FROM public.erp_contexto_projeto cp
                        WHERE cp.categoria = 'proximo_passo'
                          AND 'chamado-decisao-ceo' = ANY (cp.tags)
                          AND cp.refs->>'chamado_id' = s.id::text)
  LOOP
    INSERT INTO public.erp_contexto_projeto (projeto, categoria, prioridade, titulo, tags, refs, criado_por)
    VALUES ('esteira-chamados', 'proximo_passo', 'media',
            'Chamado #' || m.numero || ' aguarda decisão de produto/CEO (recusado pelo dev; fora do roteador)',
            ARRAY['chamado-decisao-ceo', 'roteador'],
            jsonb_build_object('chamado_id', m.sugestao_id::text, 'chamado_numero', m.numero),
            'gilberto-esteira');
    v_decisao := v_decisao + 1;
  END LOOP;

  -- Sincronização A: chamado de sócio (escopo) com agente vazio recebe o dono do escopo (fn_chamado_agente_dono).
  WITH sync_a AS (
    UPDATE public.sugestoes s
       SET agente = d.dono, ultimo_movimento = now()
      FROM (
        SELECT x.id, public.fn_chamado_agente_dono(x.id) AS dono
          FROM public.sugestoes x
         WHERE (x.agente IS NULL OR x.agente = '')
           AND x.status IN ('nova', 'em_analise', 'em_desenvolvimento', 'aguardando_confirmacao')
      ) d
     WHERE s.id = d.id AND d.dono IS NOT NULL
    RETURNING 1
  )
  SELECT count(*) INTO v_sync FROM sync_a;

  -- Sincronização B: chamado aberto com tarefa de dev em caixa (por id OU por número) e agente vazio recebe o destinatário.
  WITH sync_b AS (
    UPDATE public.sugestoes s
       SET agente = t.para, em_atendimento_desde = coalesce(s.em_atendimento_desde, now()), ultimo_movimento = now()
      FROM (
        SELECT DISTINCT ON (s2.id) s2.id, x.para
          FROM public.sugestoes s2
          JOIN public.erp_agente_mensagem x
            ON (x.sugestao_id = s2.id OR x.chamado_numero = s2.numero)
         WHERE x.status IN ('nova', 'recebida', 'em_andamento')
           AND coalesce(x.arquivada, false) = false
           AND x.para IN (SELECT p.agente FROM public.erp_agente_papel p WHERE p.papel = 'dev_hub')
           AND (s2.agente IS NULL OR s2.agente = '')
           AND s2.status IN ('nova', 'em_analise', 'em_desenvolvimento', 'aguardando_confirmacao')
         ORDER BY s2.id, x.criado_em DESC
      ) t
     WHERE s.id = t.id
    RETURNING 1
  )
  SELECT v_sync + count(*) INTO v_sync FROM sync_b;

  -- Devolução (CEO 14/11): tarefa de chamado presa > 6 h num dev INATIVO (pausado/dormiu)
  -- volta ao grupo para ser re-roteada a um dev ativo. Chamado de sócio (com dono de escopo)
  -- NUNCA é devolvido à fila geral — continua do dono.
  FOR m IN
    SELECT x.id, x.sugestao_id
      FROM public.erp_agente_mensagem x
     WHERE x.sugestao_id IS NOT NULL
       AND x.status IN ('nova', 'recebida', 'em_andamento')
       AND coalesce(x.arquivada, false) = false
       AND x.criado_em < now() - interval '6 hours'
       AND greatest(x.recebida_em, x.iniciada_em, x.atualizado_em, x.criado_em) < now() - interval '6 hours'
       AND public.fn_chamado_agente_dono(x.sugestao_id) IS NULL
       AND NOT public.fn_dev_ativo(x.para, v_janela_ativo)
  LOOP
    PERFORM public.fn_agente_mensagem_arquivar(m.id);
    IF m.sugestao_id IS NOT NULL THEN
      UPDATE public.sugestoes SET agente = NULL, em_atendimento_desde = NULL WHERE id = m.sugestao_id;
    END IF;
    v_dev_n := v_dev_n + 1;
  END LOOP;

  -- Candidatos do roteador normal (sem dono de sócio): roteados por menor fila ENTRE OS ATIVOS, até p_limite.
  FOR c IN
    SELECT s.id, s.numero, s.titulo, s.descricao, s.area, s.categoria, s.rota, s.prioridade,
           EXISTS (SELECT 1 FROM public.erp_chamado_regra_sensivel r
                    WHERE r.ativo
                      AND (s.titulo ILIKE '%' || r.padrao || '%' OR s.descricao ILIKE '%' || r.padrao || '%'
                           OR s.area ILIKE '%' || r.padrao || '%' OR s.categoria ILIKE '%' || r.padrao || '%')) AS sensivel
      FROM public.sugestoes s
     WHERE s.status IN ('nova', 'em_analise', 'em_desenvolvimento', 'aguardando_confirmacao')
       AND coalesce(s.interno, false) = false
       AND s.numero IS NOT NULL
       AND public.fn_chamado_agente_dono(s.id) IS NULL
       AND NOT EXISTS (SELECT 1 FROM public.erp_agente_mensagem t
                        WHERE (t.sugestao_id = s.id OR t.chamado_numero = s.numero
                               OR t.assunto ~ ('#' || s.numero || '([^0-9]|$)'))
                          AND t.status IN ('nova', 'recebida', 'em_andamento')
                          AND coalesce(t.arquivada, false) = false)
       AND NOT EXISTS (SELECT 1 FROM public.erp_agente_mensagem t
                        WHERE (t.sugestao_id = s.id OR t.chamado_numero = s.numero)
                          AND t.requer_ok_ceo AND t.ok_ceo_em IS NOT NULL)
       -- (Eng. Chefe 28/11) chamado já recusado por "decisão de produto/CEO" não volta ao roteador
       AND NOT EXISTS (SELECT 1 FROM public.erp_agente_mensagem r
                        WHERE (r.sugestao_id = s.id OR r.chamado_numero = s.numero)
                          AND r.status = 'recusada'
                          AND (r.resposta ILIKE '%decis_o de produto%' OR r.resposta ILIKE '%decis_o do ceo%'))
       AND s.status <> 'aguardando_confirmacao'
       AND ( (s.agente IS NULL AND s.responsavel_id IS NULL)
          OR (s.agente IS NOT NULL
              AND s.agente NOT IN (SELECT p.agente FROM public.erp_agente_papel p WHERE p.papel = 'dev_hub' AND NOT p.pausado)
              AND s.agente NOT IN (SELECT d.agente FROM public.erp_agente_dono d WHERE d.ativo))
          OR s.responsavel_id IS NOT NULL )
       AND NOT (s.area = 'hub_projetos' AND EXISTS (
              SELECT 1 FROM public.hub_tela_dono h WHERE s.rota LIKE h.rota_prefixo || '%'))
     ORDER BY s.created_at
     LIMIT 200
  LOOP
    EXIT WHEN v_rot >= p_limite;
    v_dev := coalesce(public.fn_chamado_dev_por_vertical(c.rota, c.area), public.fn_dev_mais_vazio());
    IF v_dev IS NULL THEN EXIT; END IF;  -- nenhum dev ativo/elegível: cai para a rede de segurança (conta em espera)
    IF c.sensivel THEN v_sens := v_sens + 1; END IF;
    v_res := public.fn_agente_mensagem_enviar(
      v_dev, 'eng_chefe', 'tarefa',
      'CHAMADO #' || c.numero || ' · ' || coalesce(c.area, 'sem área'),
      'Chamado aberto que ninguém trabalha (roteador — fila única por menor carga, CEO 14/11).' || E'\n'
      || 'Chamado: #' || c.numero || ' (id ' || c.id || ')' || E'\n'
      || 'Rota: ' || coalesce(c.rota, '—') || E'\n'
      || 'Área: ' || coalesce(c.area, '—') || ' · Prioridade: ' || coalesce(c.prioridade::text, '—') || E'\n'
      || CASE WHEN c.sensivel
              THEN 'SENSÍVEL: qualquer PR deste chamado leva a label revisao-eng-chefe e NÃO publica sem aprovação do CEO/sócio.' || E'\n'
              ELSE '' END
      || '(LGPD: título e descrição do cliente NÃO são copiados para a fila; leia pelo id em sugestoes.)' || E'\n\n'
      || 'Regras: PR pequena, com "Code: ' || v_dev || '" no corpo. A resposta ao cliente só sai por '
      || 'fn_agente_chamado_responder, com OK do CEO. Não conclua esta tarefa antes de resolver o chamado.',
      c.sensivel, 'eng_chefe');
    v_msg := (v_res ->> 'id')::uuid;
    UPDATE public.erp_agente_mensagem SET sugestao_id = c.id, chamado_numero = c.numero, sensivel = c.sensivel WHERE id = v_msg;
    UPDATE public.sugestoes SET agente = v_dev, em_atendimento_desde = now(), ultimo_movimento = now() WHERE id = c.id;
    v_rot := v_rot + 1;
  END LOOP;

  -- (4) REDE DE SEGURANÇA: TODO chamado ativo sem tarefa ativa ganha uma. Respeita o DONO de
  --     escopo de sócio e o AGENTE já marcado SE estiver ATIVO; só então cai para a fila única
  --     (menor carga entre os ativos). Se NENHUM dev ativo, a tarefa fica em ESPERA GERAL (conta v_sem).
  FOR c IN
    SELECT s.id, s.numero, s.area, s.rota, s.prioridade, s.agente,
           EXISTS (SELECT 1 FROM public.erp_chamado_regra_sensivel r
                    WHERE r.ativo
                      AND (s.titulo ILIKE '%' || r.padrao || '%' OR s.descricao ILIKE '%' || r.padrao || '%'
                           OR s.area ILIKE '%' || r.padrao || '%' OR s.categoria ILIKE '%' || r.padrao || '%')) AS sensivel
      FROM public.sugestoes s
     WHERE s.status IN ('nova', 'em_analise', 'em_desenvolvimento')
       AND coalesce(s.interno, false) = false
       AND s.numero IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.erp_agente_mensagem t
                        WHERE (t.sugestao_id = s.id OR t.chamado_numero = s.numero
                               OR t.assunto ~ ('#' || s.numero || '([^0-9]|$)'))
                          AND t.status IN ('nova', 'recebida', 'em_andamento')
                          AND coalesce(t.arquivada, false) = false)
       -- (Eng. Chefe 28/11) chamado já recusado por "decisão de produto/CEO" não volta ao roteador
       AND NOT EXISTS (SELECT 1 FROM public.erp_agente_mensagem r
                        WHERE (r.sugestao_id = s.id OR r.chamado_numero = s.numero)
                          AND r.status = 'recusada'
                          AND (r.resposta ILIKE '%decis_o de produto%' OR r.resposta ILIKE '%decis_o do ceo%'))
     ORDER BY s.prioridade DESC NULLS LAST, s.created_at
  LOOP
    -- (1) dono de escopo de sócio tem prioridade (chamado do sócio vai para o Code do sócio)
    v_dev := public.fn_chamado_agente_dono(c.id);
    -- (2) senão, o agente já marcado SE estiver ATIVO e NÃO em pausa vigente (FOCO P&M, CEO 28/11)
    IF v_dev IS NULL AND c.agente IS NOT NULL AND c.agente <> '' AND public.fn_dev_ativo(c.agente, v_janela_ativo)
       AND NOT EXISTS (SELECT 1 FROM public.chamados_roteador_pausa z
                        WHERE z.code = c.agente AND (z.ate IS NULL OR z.ate > now())) THEN
      v_dev := c.agente;
    END IF;
    -- (3) senão, menor carga da fila única ENTRE OS ATIVOS (NULL se nenhum ativo/elegível)
    IF v_dev IS NULL THEN
      v_dev := coalesce(public.fn_chamado_dev_por_vertical(c.rota, c.area), public.fn_dev_mais_vazio());
    END IF;
    IF v_dev IS NULL THEN
      v_sem := v_sem + 1;  -- sem dev ativo: fica em espera geral, o primeiro que acordar puxa
      CONTINUE;
    END IF;
    v_res := public.fn_agente_mensagem_enviar(
      v_dev, 'eng_chefe', 'tarefa',
      'CHAMADO #' || c.numero || ' · ' || coalesce(c.area, 'sem área'),
      'Chamado ativo sem tarefa (rede de segurança do roteador — fila única por menor carga, só devs ativos, CEO 14/11).' || E'\n'
      || 'Chamado: #' || c.numero || ' (id ' || c.id || ')' || E'\n'
      || 'Rota: ' || coalesce(c.rota, '—') || ' · Área: ' || coalesce(c.area, '—')
      || ' · Prioridade: ' || coalesce(c.prioridade::text, '—') || E'\n'
      || CASE WHEN c.sensivel
              THEN 'SENSÍVEL: qualquer PR deste chamado leva a label revisao-eng-chefe e NÃO publica sem aprovação do CEO/sócio.' || E'\n'
              ELSE '' END
      || '(LGPD: leia título/descrição pelo id em sugestoes; não são copiados para a fila.)' || E'\n\n'
      || 'Regras: PR pequena, com "Code: ' || v_dev || '" no corpo. A resposta ao cliente só sai por '
      || 'fn_agente_chamado_responder, com OK do CEO/sócio. Não conclua antes de resolver o chamado.',
      c.sensivel, 'eng_chefe');
    v_msg := (v_res ->> 'id')::uuid;
    UPDATE public.erp_agente_mensagem SET sugestao_id = c.id, chamado_numero = c.numero, sensivel = c.sensivel WHERE id = v_msg;
    UPDATE public.sugestoes SET agente = v_dev, em_atendimento_desde = coalesce(em_atendimento_desde, now()), ultimo_movimento = now() WHERE id = c.id;
    v_rede := v_rede + 1;
  END LOOP;

  -- Aviso ao Eng. Chefe (Eng. Chefe 12/12): 'eng_chefe' NÃO é destinatário válido da caixa (FK em erp_agente_rotina) —
  -- o PERFORM antigo abortava a rodada INTEIRA desde 02/12 e nenhum chamado novo era roteado. Agora o aviso vira 1 linha
  -- em erp_contexto_projeto (no máximo 1 a cada 6 h) e qualquer erro aqui é engolido: o aviso nunca derruba o roteamento.
  IF v_sem > 0 THEN
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM public.erp_contexto_projeto cp
                      WHERE 'roteador-sem-dev' = ANY (cp.tags) AND cp.criado_em > now() - interval '6 hours') THEN
        INSERT INTO public.erp_contexto_projeto (projeto, categoria, prioridade, titulo, tags, refs, criado_por)
        VALUES ('esteira-chamados', 'proximo_passo', 'alta',
                'ROTEADOR: sem dev ativo — ' || v_sem || ' chamado(s) em espera geral',
                ARRAY['roteador-sem-dev', 'roteador'],
                jsonb_build_object('sem_dev_vivo', v_sem, 'em', now()),
                'gilberto-esteira');
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'fn_chamados_rotear: aviso sem dev não gravado (%)', SQLERRM;
    END;
  END IF;

  RETURN jsonb_build_object('ok', true, 'roteados', v_rot, 'sensiveis_roteados', v_sens, 'devolvidos', v_dev_n,
                            'sincronizados', v_sync, 'dedup', v_dedup, 'rede_seguranca', v_rede,
                            'decisao_produto', v_decisao, 'sem_dev_vivo', v_sem, 'em', now());
END;
$function$;
-- ci-sem-guarda: fn_chamados_rotear roteador GLOBAL do cron/serviço — opera cross-empresa (fila única de chamados),
--   não há company única a conferir; bloqueia qualquer chamada logada (RAISE se auth.uid() não for NULL).
-- SECURITY DEFINER só do serviço/roteador: fecha anon e PUBLIC (live já estava sem; CREATE OR REPLACE preserva ACL).
REVOKE ALL ON FUNCTION public.fn_chamados_rotear(integer) FROM anon, PUBLIC;
