-- Conserto mínimo do LOOP de chamados (CEO 28/11 — FOCO P&M; direção Eng. Chefe msg 5d47bfef).
--
-- Problema (provado no dado): o roteador de chamados re-enviava o MESMO chamado ao mesmo dev
-- em loop. Caminho do loop = rede de segurança, passo (2): quando o chamado já tem `agente`
-- marcado e o dev ainda está "ativo", a tarefa volta ao MESMO dev — mesmo que ele tenha acabado
-- de recusar. Em FOCO P&M os devs desenvolvedor_4_g / desenvolvedor_5_g / code-desenvolvedor-3
-- seguem ativos (em P&M), então continuavam recebendo chamado novo e recusando.
--
-- Conserto (aditivo, RD-26/RD-38, sem reescrever o fluxo):
--   1) Tabela de configuração `chamados_roteador_pausa` (code PK, motivo, ate, criado_por),
--      semeada com os 3 devs em FOCO P&M.
--   2) `fn_dev_mais_vazio()`: UMA condição a mais — não devolve dev em pausa vigente
--      (cobre o roteador normal e o passo (3) da rede de segurança). Esta função só é chamada
--      por `fn_chamados_rotear` (verificado).
--   3) `fn_chamados_rotear()`:
--      a) passo (2) da rede de segurança — não reusa o `agente` marcado se ele estiver em pausa
--         vigente (fecha o loop; o chamado cai para o menor-carga ativo não-pausado, ou fica
--         sem dono se não sobrar dev elegível — como já acontece quando não há dev ativo);
--      b) recusa por "decisão de produto/CEO" (resposta ILIKE '%decis%'): NÃO re-roteia; registra
--         UMA linha em `erp_contexto_projeto` (categoria proximo_passo, tag chamado-decisao-ceo,
--         só número + id do chamado, sem copiar texto do cliente) e para.
--   Dedup, sincronização A/B e devolução ficam EXATAMENTE como estão.

-- 1) Tabela de pausa do roteador -----------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.chamados_roteador_pausa (
  code        text PRIMARY KEY,
  motivo      text NOT NULL,
  ate         timestamptz,                               -- NULL = sem prazo (vigora até remover a linha)
  criado_por  text,
  criado_em   timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.chamados_roteador_pausa IS
  'Devs que o roteador de chamados (fn_chamados_rotear) NAO deve receber enquanto a pausa vigorar (ate IS NULL OR ate > now()). CEO 28/11: FOCO P&M.';

ALTER TABLE public.chamados_roteador_pausa ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chamados_roteador_pausa FROM anon;
GRANT SELECT ON public.chamados_roteador_pausa TO authenticated;      -- leitura p/ painel ops; escrita só conexão de serviço (service_role bypassa RLS)

DROP POLICY IF EXISTS chamados_roteador_pausa_sel ON public.chamados_roteador_pausa;
CREATE POLICY chamados_roteador_pausa_sel ON public.chamados_roteador_pausa
  FOR SELECT TO authenticated USING (true);

-- Semeadura FOCO P&M (CEO 28/11): não rotear chamado novo a estes devs enquanto vigorar o foco.
INSERT INTO public.chamados_roteador_pausa(code, motivo, ate, criado_por) VALUES
  ('desenvolvedor_4_g',    'FOCO P&M CEO 28/11', NULL, 'gilberto-esteira'),
  ('desenvolvedor_5_g',    'FOCO P&M CEO 28/11', NULL, 'gilberto-esteira'),
  ('code-desenvolvedor-3', 'FOCO P&M CEO 28/11', NULL, 'gilberto-esteira')
ON CONFLICT (code) DO NOTHING;

-- 2) fn_dev_mais_vazio: exclui dev em pausa vigente -----------------------------------------
CREATE OR REPLACE FUNCTION public.fn_dev_mais_vazio()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT q.agente
    FROM public.fn_devs_pool() q
   WHERE public.fn_dev_ativo(q.agente, 2)  -- janela de atividade: 2 h (CEO 14/11)
     AND q.agente NOT IN (SELECT p.code FROM public.chamados_roteador_pausa p
                           WHERE p.ate IS NULL OR p.ate > now())  -- FOCO P&M (CEO 28/11): não rotear a dev em pausa
   ORDER BY (SELECT count(*) FROM public.erp_agente_mensagem m
              WHERE m.para = q.agente
                AND m.status IN ('nova', 'recebida', 'em_andamento')
                AND coalesce(m.arquivada, false) = false) ASC,
            random()
   LIMIT 1;
$function$;

-- 3) fn_chamados_rotear: guarda do passo (2) + decisão-de-produto não re-roteia ------------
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

  -- (NOVO, CEO 28/11) DECISÃO DE PRODUTO/CEO: chamado já recusado 1x com motivo de decisão
  -- (resposta ILIKE '%decis%': decisão de produto / arquitetura / fiscal / "roteia p/ decisão")
  -- NÃO volta ao Code. Registra UMA linha de decisão pendente (só número + id, sem texto do
  -- cliente) e sai do roteador. O roteador abaixo já exclui estes chamados.
  FOR c IN
    SELECT s.id, s.numero
      FROM public.sugestoes s
     WHERE s.status IN ('nova','em_analise','em_desenvolvimento','aguardando_confirmacao')
       AND coalesce(s.interno,false) = false
       AND s.numero IS NOT NULL
       AND EXISTS (SELECT 1 FROM public.erp_agente_mensagem r
                    WHERE (r.sugestao_id = s.id OR r.chamado_numero = s.numero)
                      AND r.status = 'recusada'
                      AND coalesce(r.resposta,'') ILIKE '%decis%')
       AND NOT EXISTS (SELECT 1 FROM public.erp_contexto_projeto cp
                        WHERE cp.tags @> ARRAY['chamado-decisao-ceo']::text[]
                          AND cp.refs->>'chamado_id' = s.id::text)
  LOOP
    INSERT INTO public.erp_contexto_projeto(projeto, categoria, prioridade, status, titulo, descricao, refs, criado_por, tags)
    VALUES ('chamados_roteador', 'proximo_passo', 'media', 'ativo',
            'Chamado #' || c.numero || ' aguarda decisão de produto/CEO (fora do roteador)',
            'Chamado recusado por decisão de produto/CEO; não re-roteado ao Code. Decidir escopo/prioridade com o Eng. Chefe/CEO. (LGPD: sem texto do cliente — ler título/descrição pelo id em sugestoes.)',
            jsonb_build_object('chamado_numero', c.numero, 'chamado_id', c.id),
            'gilberto-esteira',
            ARRAY['chamado-decisao-ceo']::text[]);
    v_decisao := v_decisao + 1;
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
                        WHERE (t.sugestao_id = s.id OR t.chamado_numero = s.numero)
                          AND t.status IN ('nova', 'recebida', 'em_andamento')
                          AND coalesce(t.arquivada, false) = false)
       AND NOT EXISTS (SELECT 1 FROM public.erp_agente_mensagem t
                        WHERE (t.sugestao_id = s.id OR t.chamado_numero = s.numero)
                          AND t.requer_ok_ceo AND t.ok_ceo_em IS NOT NULL)
       -- (NOVO, CEO 28/11) chamado já recusado por decisão de produto/CEO não re-roteia (já virou decisão pendente)
       AND NOT EXISTS (SELECT 1 FROM public.erp_agente_mensagem r
                        WHERE (r.sugestao_id = s.id OR r.chamado_numero = s.numero)
                          AND r.status = 'recusada'
                          AND coalesce(r.resposta,'') ILIKE '%decis%')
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
    v_dev := public.fn_dev_mais_vazio();
    IF v_dev IS NULL THEN EXIT; END IF;  -- nenhum dev ativo: cai para a rede de segurança (conta em espera)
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
                        WHERE (t.sugestao_id = s.id OR t.chamado_numero = s.numero)
                          AND t.status IN ('nova', 'recebida', 'em_andamento')
                          AND coalesce(t.arquivada, false) = false)
       -- (NOVO, CEO 28/11) chamado já recusado por decisão de produto/CEO não re-roteia
       AND NOT EXISTS (SELECT 1 FROM public.erp_agente_mensagem r
                        WHERE (r.sugestao_id = s.id OR r.chamado_numero = s.numero)
                          AND r.status = 'recusada'
                          AND coalesce(r.resposta,'') ILIKE '%decis%')
     ORDER BY s.prioridade DESC NULLS LAST, s.created_at
  LOOP
    -- (1) dono de escopo de sócio tem prioridade (chamado do sócio vai para o Code do sócio)
    v_dev := public.fn_chamado_agente_dono(c.id);
    -- (2) senão, o agente já marcado SE estiver ATIVO e NÃO estiver em pausa vigente (CEO 28/11: fecha o loop)
    IF v_dev IS NULL AND c.agente IS NOT NULL AND c.agente <> ''
       AND public.fn_dev_ativo(c.agente, v_janela_ativo)
       AND NOT EXISTS (SELECT 1 FROM public.chamados_roteador_pausa p
                        WHERE p.code = c.agente AND (p.ate IS NULL OR p.ate > now())) THEN
      v_dev := c.agente;
    END IF;
    -- (3) senão, menor carga da fila única ENTRE OS ATIVOS (NULL se nenhum ativo; já exclui pausados)
    IF v_dev IS NULL THEN
      v_dev := public.fn_dev_mais_vazio();
    END IF;
    IF v_dev IS NULL THEN
      v_sem := v_sem + 1;  -- sem dev elegível: fica em espera geral, o primeiro que acordar puxa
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

  -- Aviso ao Eng. Chefe: nenhum dev ativo e N tarefas em espera (uma mensagem aberta por vez).
  IF v_sem > 0 AND NOT EXISTS (
       SELECT 1 FROM public.erp_agente_mensagem x
        WHERE x.para = 'eng_chefe' AND x.tipo = 'aviso'
          AND x.assunto LIKE 'ROTEADOR: sem dev ativo%'
          AND x.status IN ('nova', 'recebida', 'em_andamento')
          AND coalesce(x.arquivada, false) = false) THEN
    PERFORM public.fn_agente_mensagem_enviar(
      'eng_chefe', 'eng_chefe', 'aviso',
      'ROTEADOR: sem dev ativo — ' || v_sem || ' tarefa(s) em espera',
      'A fila única não encontrou nenhum dev ATIVO (execução/lease nas últimas 2 h) para '
      || v_sem || ' chamado(s) ativo(s). Eles ficam em ESPERA GERAL (não atribuídos) e o primeiro '
      || 'dev que voltar a ficar ativo puxa no próximo ciclo do roteador.' || E'\n'
      || 'Pool: dev7claudeps, code-desenvolvedor-3, desenvolvedor_4_g, desenvolvedor_6_g, rodrigo-code, jordana-code.',
      false, 'eng_chefe');
  END IF;

  RETURN jsonb_build_object('ok', true, 'roteados', v_rot, 'sensiveis_roteados', v_sens, 'devolvidos', v_dev_n,
                            'sincronizados', v_sync, 'dedup', v_dedup, 'rede_seguranca', v_rede,
                            'decisao_pendente', v_decisao, 'sem_dev_vivo', v_sem, 'em', now());
END;
$function$;

-- Guardas das funções SECURITY DEFINER recriadas acima (idênticas às da função viva,
-- migration 20261116170240 — só executam como service_role; nada muda no fluxo).
REVOKE ALL ON FUNCTION public.fn_dev_mais_vazio() FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_dev_mais_vazio() TO service_role;

REVOKE ALL ON FUNCTION public.fn_chamados_rotear(integer) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_chamados_rotear(integer) TO service_role;

-- ci-sem-guarda: fn_chamados_rotear — roteador de sistema (daemon), executado só como service_role
--   (REVOKE anon, authenticated acima). Distribui chamados de TODAS as empresas entre os devs pela
--   menor carga; não há empresa de sessão a conferir — a função opera no pool global, não a pedido
--   de um usuário de empresa. A guarda por company_id não se aplica a roteamento cross-empresa.
