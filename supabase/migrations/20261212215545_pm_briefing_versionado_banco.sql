-- P&M · Briefing (tela 101) · req 5fdaec92 (blueprint_tela_requisito 5fdaec92)
-- "Um briefing por demanda, herdado e versionado: mostrar a versão (v1, v2…) e o histórico, e fazer o
--  Planejamento e o Job lerem o briefing VIGENTE em vez de copiar o texto."
--
-- Fatia BANCO (a tela e a leitura pelo Planejamento/Job vêm em PRs separadas): dá ao briefing um número de
-- VERSÃO e um HISTÓRICO de snapshots, mais as funções para (a) cortar uma versão nova guardando o conteúdo
-- anterior, (b) ler o conteúdo VIGENTE por id (o que Planejamento/Job vão consumir) e (c) listar o histórico
-- para a tela mostrar v1, v2… Nada copia texto: quem precisa do briefing lê o vigente pela função.
--
-- SEGURANÇA / RD-94.1: ADITIVA — uma COLUNA nova (agency_briefings.versao), uma TABELA nova de histórico e
-- três funções novas. RLS por company_id, sem policy permissiva, REVOKE anon e PUBLIC, GRANT SELECT só a
-- authenticated. A escrita no histórico só acontece pela função SECURITY DEFINER, que valida a empresa
-- (get_user_company_ids/is_admin) e o usuário (auth.uid). Nenhum dado de cliente é alterado; nenhuma regra
-- de dinheiro muda. Idempotente: a versão vigente só é "cortada" uma vez (UNIQUE briefing_id+versao).
-- RD-52: arquivo em supabase/migrations + PR (faixa desenvolvedor_5_g :45-:54, acima da main).

BEGIN;

-- 1) Número da versão vigente no próprio briefing (começa em 1 para tudo que já existe).
ALTER TABLE public.agency_briefings
  ADD COLUMN IF NOT EXISTS versao integer NOT NULL DEFAULT 1;

COMMENT ON COLUMN public.agency_briefings.versao IS
  'P&M briefing (tela 101): número da versão VIGENTE do briefing (v1, v2…). Avança a cada corte de versão; o conteúdo anterior fica em agency_briefing_versoes.';

-- 2) Histórico de versões: um snapshot do conteúdo por versão já superada.
CREATE TABLE IF NOT EXISTS public.agency_briefing_versoes (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   uuid        NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  briefing_id  uuid        NOT NULL REFERENCES public.agency_briefings(id) ON DELETE CASCADE,
  versao       integer     NOT NULL,
  conteudo     jsonb       NOT NULL,
  criado_em    timestamptz NOT NULL DEFAULT now(),
  criado_por   uuid,
  CONSTRAINT uq_agency_briefing_versoes UNIQUE (briefing_id, versao)
);

COMMENT ON TABLE public.agency_briefing_versoes IS
  'P&M briefing (tela 101): histórico de versões. Uma linha por (briefing, versão) com o snapshot do conteúdo daquela versão. Escrita só via fn_pm_briefing_versao_registrar.';

CREATE INDEX IF NOT EXISTS ix_agency_briefing_versoes_briefing
  ON public.agency_briefing_versoes (briefing_id, versao DESC);

ALTER TABLE public.agency_briefing_versoes ENABLE ROW LEVEL SECURITY;

-- Leitura só da própria empresa; nenhuma policy de escrita (escrita é pela função SECURITY DEFINER).
DROP POLICY IF EXISTS agency_briefing_versoes_sel ON public.agency_briefing_versoes;
CREATE POLICY agency_briefing_versoes_sel
  ON public.agency_briefing_versoes
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()));

REVOKE ALL ON public.agency_briefing_versoes FROM anon, PUBLIC;
GRANT SELECT ON public.agency_briefing_versoes TO authenticated;

-- 3) Cortar uma versão: CONGELA o conteúdo vigente no histórico (como a versão atual) e abre a próxima.
--    Idempotente por CONTEÚDO: se o conteúdo vigente é idêntico ao da última versão já congelada, não corta
--    de novo nem avança o número (evita versões duplicadas quando a função é chamada sem edição no meio).
CREATE OR REPLACE FUNCTION public.fn_pm_briefing_versao_registrar(p_briefing_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  b     public.agency_briefings%ROWTYPE;
  v_conteudo jsonb;
  v_ultimo   jsonb;
  v_nova integer;
BEGIN
  SELECT * INTO b FROM public.agency_briefings WHERE id = p_briefing_id AND excluido_em IS NULL;
  IF b.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'briefing_nao_encontrado');
  END IF;
  IF NOT (b.company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;

  v_conteudo := jsonb_strip_nulls(jsonb_build_object(
            'titulo', b.titulo, 'descricao', b.descricao, 'objetivo', b.objetivo,
            'publico_alvo', b.publico_alvo, 'referencias', b.referencias,
            'prazo_desejado', b.prazo_desejado, 'orcamento_estimado', b.orcamento_estimado,
            'tipo_servico', b.tipo_servico, 'prioridade', b.prioridade, 'status', b.status,
            'solicitante', b.solicitante, 'contato', b.contato,
            'responsavel_id', b.responsavel_id, 'cliente_id', b.cliente_id, 'fee_id', b.fee_id));

  -- Última versão já congelada (se houver).
  SELECT conteudo INTO v_ultimo
    FROM public.agency_briefing_versoes
   WHERE briefing_id = b.id
   ORDER BY versao DESC
   LIMIT 1;

  -- Nada mudou desde a última versão: no-op idempotente.
  IF v_ultimo IS NOT NULL AND v_ultimo = v_conteudo THEN
    RETURN jsonb_build_object('ok', true, 'versao_vigente', b.versao, 'cortou', false);
  END IF;

  -- Congela a versão vigente e avança o número.
  INSERT INTO public.agency_briefing_versoes (company_id, briefing_id, versao, conteudo, criado_por)
  VALUES (b.company_id, b.id, b.versao, v_conteudo, v_uid);

  v_nova := b.versao + 1;
  UPDATE public.agency_briefings SET versao = v_nova, updated_at = now() WHERE id = b.id;

  IF v_uid IS NOT NULL THEN
    INSERT INTO public.audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
    VALUES (b.company_id, v_uid, COALESCE((SELECT email FROM public.users WHERE id = v_uid), ''),
            'agency_briefings', b.id::text, 'briefing_versao_registrar',
            jsonb_build_object('versao', b.versao), jsonb_build_object('versao', v_nova));
  END IF;

  RETURN jsonb_build_object('ok', true, 'versao_vigente', v_nova, 'cortou', true);
END $function$;

REVOKE ALL ON FUNCTION public.fn_pm_briefing_versao_registrar(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_briefing_versao_registrar(uuid) TO authenticated, service_role;

-- 4) Ler o briefing VIGENTE por id (o que Planejamento e Job vão consumir, sem copiar texto).
CREATE OR REPLACE FUNCTION public.fn_pm_briefing_vigente(p_briefing_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  b public.agency_briefings%ROWTYPE;
BEGIN
  SELECT * INTO b FROM public.agency_briefings WHERE id = p_briefing_id AND excluido_em IS NULL;
  IF b.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'briefing_nao_encontrado');
  END IF;
  IF NOT (b.company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'id', b.id,
    'versao', b.versao,
    'titulo', b.titulo,
    'descricao', b.descricao,
    'objetivo', b.objetivo,
    'publico_alvo', b.publico_alvo,
    'referencias', b.referencias,
    'prazo_desejado', b.prazo_desejado,
    'orcamento_estimado', b.orcamento_estimado,
    'tipo_servico', b.tipo_servico,
    'prioridade', b.prioridade,
    'status', b.status,
    'solicitante', b.solicitante,
    'contato', b.contato,
    'responsavel_id', b.responsavel_id,
    'cliente_id', b.cliente_id,
    'fee_id', b.fee_id,
    'atualizado_em', b.updated_at);
END $function$;

REVOKE ALL ON FUNCTION public.fn_pm_briefing_vigente(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_briefing_vigente(uuid) TO authenticated, service_role;

-- 5) Histórico para a tela mostrar v1, v2… (versão vigente + versões anteriores).
CREATE OR REPLACE FUNCTION public.fn_pm_briefing_historico(p_briefing_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  b public.agency_briefings%ROWTYPE;
  v_hist jsonb;
BEGIN
  SELECT * INTO b FROM public.agency_briefings WHERE id = p_briefing_id AND excluido_em IS NULL;
  IF b.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'briefing_nao_encontrado');
  END IF;
  IF NOT (b.company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'versao', v.versao,
           'conteudo', v.conteudo,
           'criado_em', v.criado_em,
           'criado_por', v.criado_por,
           'criado_por_nome', (SELECT NULLIF(btrim(u.full_name), '')
                                 FROM public.fn_usuarios_da_empresa(b.company_id) u WHERE u.id = v.criado_por)
         ) ORDER BY v.versao DESC), '[]'::jsonb)
    INTO v_hist
    FROM public.agency_briefing_versoes v
   WHERE v.briefing_id = p_briefing_id;

  RETURN jsonb_build_object(
    'ok', true,
    'briefing_id', b.id,
    'versao_vigente', b.versao,
    'historico', v_hist);
END $function$;

REVOKE ALL ON FUNCTION public.fn_pm_briefing_historico(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_briefing_historico(uuid) TO authenticated, service_role;

-- 6) Ajuda "?" (RD-95) dos conceitos novos na tela de Briefings.
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'pm', 'publicado'
FROM (VALUES
 ('pm.briefing.versao', 'Briefing',
  'Versão do briefing',
  'Não precisa preencher: o número (v1, v2…) avança sozinho sempre que você corta uma versão nova do briefing.',
  'Mostra qual é a versão vigente do briefing. O Planejamento e o Job sempre leem a versão vigente — assim ninguém trabalha em cima de um texto velho copiado à mão.',
  'O briefing nasce como v1; depois de um ajuste importante você corta a v2, e o Planejamento passa a ler a v2 automaticamente.',
  'Achar que mudar o texto já cria uma versão nova: a versão só avança quando você corta uma versão (o conteúdo anterior fica guardado no histórico).',
  95, '/dashboard/pm/briefings'),
 ('pm.briefing.historico', 'Briefing',
  'Histórico de versões',
  'Não preenche: é a lista das versões anteriores do briefing, da mais nova para a mais antiga, com quem cortou e quando.',
  'Deixa ver o que mudou entre as versões do briefing sem perder nada — cada versão cortada guarda o conteúdo daquele momento.',
  'Abrir o histórico e comparar a v1 (briefing inicial) com a v2 (depois do alinhamento com o cliente) para entender o que foi ajustado.',
  'Procurar a versão atual no histórico: a vigente fica no próprio briefing; o histórico só traz as versões já superadas.',
  96, '/dashboard/pm/briefings')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;

COMMIT;
