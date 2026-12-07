-- Conector do sistema de manutenção (FRIOESTE, piloto) — PR-2 · BANCO (SPEC Eng. Chefe 30/11/2026).
-- Modo Conectado: os dados de manutenção entram sozinhos no PS a cada 30 min (leitura, nunca escreve de volta).
-- As tabelas manut_* são o MODELO CANÔNICO que o módulo próprio (Modo Completo) usará depois — por isso os nomes
-- NÃO citam o fornecedor. O slug técnico do provedor fica só no VALOR `origem = 'produttivo'` (igual ao provider
-- 'brasilsat' do rastreamento de frota), nunca em nome de tabela/coluna nem em texto de tela (RD-100).
--
-- ADITIVA (RD-94.1): só tabelas/funções/cron NOVOS. NÃO toca erp_credencial (só LÊ pelo Cofre, service_role),
-- nenhum dado de cliente, nenhuma regra de cálculo. LGPD: manut_membro/manut_chamado não guardam e-mail nem telefone.
--
-- Credencial (gravada PELA TELA de Conectores → Vault, PR-1 #6805): provider técnico `produttivo`, escopo `empresa`,
-- 3 chaves: `login`, `device_token`, `auth_token`. Esta migration NÃO grava segredo.
--
-- Portas:
--   fn_manut_conector_empresas_devidas()  → service_role: empresas com as 3 chaves e cadência vencida (edge/cron).
--   fn_manut_conector_dispatch()          → service_role: aciona a edge `manut-conector-sync` quando há empresa devida.
--   fn_manut_conector_status(company)     → authenticated (guarda de empresa): status p/ o card de Conectores.
-- Agenda: cron em 7,37 * * * * (nunca :00/:30) chama o dispatcher.

-- ============================================================================================================
-- (1) Tabelas
-- ============================================================================================================

-- Config do conector por empresa (1 linha). PK = company_id (não tem id_externo).
CREATE TABLE IF NOT EXISTS public.manut_conector_config (
  company_id         uuid PRIMARY KEY REFERENCES public.companies(id) ON DELETE CASCADE,
  provider           text        NOT NULL DEFAULT 'produttivo',
  ativo              boolean     NOT NULL DEFAULT true,
  cadencia_min       integer     NOT NULL DEFAULT 30 CHECK (cadencia_min BETWEEN 5 AND 1440),
  ultima_sync_em     timestamptz,
  ultima_sync_ok_em  timestamptz,
  ultimo_status      text        CHECK (ultimo_status IN ('ok','sem_credencial','erro_auth','limite','erro')),
  ultimo_erro        text,
  cursor             jsonb       NOT NULL DEFAULT '{}'::jsonb,   -- updated_after por recurso
  contagens          jsonb       NOT NULL DEFAULT '{}'::jsonb,   -- total por tabela na última rodada
  amostra_campos     jsonb,                                      -- só NOMES de campos por recurso (nunca valores)
  criado_em          timestamptz NOT NULL DEFAULT now(),
  atualizado_em      timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.manut_conector_config IS
  'Config do conector do sistema de manutenção por empresa: cadência (default 30 min), cursor incremental, '
  'contagens e último status. Escrita só pela conexão de serviço (edge/cron).';
COMMENT ON COLUMN public.manut_conector_config.amostra_campos IS
  'Somente os NOMES dos campos devolvidos por cada recurso da API (para o Eng. Chefe conferir o mapeamento). Nunca valores.';

-- Locais / equipamentos (árvore).
CREATE TABLE IF NOT EXISTS public.manut_ativo (
  id                    bigserial PRIMARY KEY,
  company_id            uuid        NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  origem                text        NOT NULL DEFAULT 'produttivo',
  id_externo            text        NOT NULL,
  pai_id_externo        text,
  nome                  text,
  caminho               text,                     -- ex.: "FRIOESTE > AREA INTERNA > DESOSSA"
  endereco              text,
  ativo                 boolean,
  criticidade           text,                     -- campos do PS p/ preencher depois
  area_produtiva        text,
  posto_id              uuid,
  importado_em          timestamptz NOT NULL DEFAULT now(),
  atualizado_externo_em timestamptz,
  CONSTRAINT ux_manut_ativo UNIQUE (company_id, origem, id_externo)
);
CREATE INDEX IF NOT EXISTS idx_manut_ativo_pai ON public.manut_ativo (company_id, pai_id_externo);

-- Formulários (checklists / modelos).
CREATE TABLE IF NOT EXISTS public.manut_formulario (
  id                    bigserial PRIMARY KEY,
  company_id            uuid        NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  origem                text        NOT NULL DEFAULT 'produttivo',
  id_externo            text        NOT NULL,
  nome                  text,
  tipo                  text        CHECK (tipo IN ('corretiva','preventiva','outro')),  -- derivado do nome
  importado_em          timestamptz NOT NULL DEFAULT now(),
  atualizado_externo_em timestamptz,
  CONSTRAINT ux_manut_formulario UNIQUE (company_id, origem, id_externo)
);

-- Ordens de serviço / atividades.
CREATE TABLE IF NOT EXISTS public.manut_ordem (
  id                       bigserial PRIMARY KEY,
  company_id               uuid        NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  origem                   text        NOT NULL DEFAULT 'produttivo',
  id_externo               text        NOT NULL,
  numero                   integer,
  titulo                   text,
  formulario_id_externo    text,
  tipo                     text        CHECK (tipo IN ('corretiva','preventiva','outro')),  -- pelo formulário
  status_origem            text,
  status                   text        CHECK (status IN ('aberta','em_andamento','finalizada','revisada','cancelada')),
  ativo_id_externo         text,       -- resource_place_id
  responsaveis_id_externo  text[],
  planejado_inicio         timestamptz,
  planejado_fim            timestamptz,
  iniciada_em              timestamptz,
  finalizada_em            timestamptz,
  revisada_em              timestamptz,
  cancelada_em             timestamptz,
  criada_externo_em        timestamptz,
  recorrente               boolean,
  detalhes                 text,
  importado_em             timestamptz NOT NULL DEFAULT now(),
  atualizado_externo_em    timestamptz,
  CONSTRAINT ux_manut_ordem UNIQUE (company_id, origem, id_externo)
);
CREATE INDEX IF NOT EXISTS idx_manut_ordem_status    ON public.manut_ordem (company_id, status);
CREATE INDEX IF NOT EXISTS idx_manut_ordem_atualizado ON public.manut_ordem (company_id, atualizado_externo_em);
CREATE INDEX IF NOT EXISTS idx_manut_ordem_ativo     ON public.manut_ordem (company_id, ativo_id_externo);

-- Preenchimentos (checklists respondidos). Regra B7: `respostas` nunca é lido por tela nem por BI.
CREATE TABLE IF NOT EXISTS public.manut_execucao (
  id                    bigserial PRIMARY KEY,
  company_id            uuid        NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  origem                text        NOT NULL DEFAULT 'produttivo',
  id_externo            text        NOT NULL,
  ordem_id_externo      text,
  formulario_id_externo text,
  numero                integer,
  titulo                text,
  pontuacao             numeric,
  membro_id_externo     text,
  preenchido_em         timestamptz,
  respostas             jsonb,       -- B7: só armazenado; resumo para tela só em colunas
  importado_em          timestamptz NOT NULL DEFAULT now(),
  atualizado_externo_em timestamptz,
  CONSTRAINT ux_manut_execucao UNIQUE (company_id, origem, id_externo)
);
CREATE INDEX IF NOT EXISTS idx_manut_execucao_preenchido ON public.manut_execucao (company_id, preenchido_em);
CREATE INDEX IF NOT EXISTS idx_manut_execucao_ordem      ON public.manut_execucao (company_id, ordem_id_externo);

-- Técnicos / membros. LGPD: sem e-mail e sem telefone.
CREATE TABLE IF NOT EXISTS public.manut_membro (
  id                    bigserial PRIMARY KEY,
  company_id            uuid        NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  origem                text        NOT NULL DEFAULT 'produttivo',
  id_externo            text        NOT NULL,
  nome                  text,
  tipo                  text        CHECK (tipo IN ('administrador','membro')),
  ativo                 boolean,
  importado_em          timestamptz NOT NULL DEFAULT now(),
  atualizado_externo_em timestamptz,
  CONSTRAINT ux_manut_membro UNIQUE (company_id, origem, id_externo)
);

-- Serviços.
CREATE TABLE IF NOT EXISTS public.manut_servico (
  id                    bigserial PRIMARY KEY,
  company_id            uuid        NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  origem                text        NOT NULL DEFAULT 'produttivo',
  id_externo            text        NOT NULL,
  codigo                text,
  nome                  text,
  preco                 numeric,
  importado_em          timestamptz NOT NULL DEFAULT now(),
  atualizado_externo_em timestamptz,
  CONSTRAINT ux_manut_servico UNIQUE (company_id, origem, id_externo)
);

-- Peças.
CREATE TABLE IF NOT EXISTS public.manut_peca (
  id                    bigserial PRIMARY KEY,
  company_id            uuid        NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  origem                text        NOT NULL DEFAULT 'produttivo',
  id_externo            text        NOT NULL,
  codigo                text,
  nome                  text,
  preco                 numeric,
  importado_em          timestamptz NOT NULL DEFAULT now(),
  atualizado_externo_em timestamptz,
  CONSTRAINT ux_manut_peca UNIQUE (company_id, origem, id_externo)
);

-- Anexos (só metadados; não baixa arquivo nesta fase).
CREATE TABLE IF NOT EXISTS public.manut_anexo (
  id                    bigserial PRIMARY KEY,
  company_id            uuid        NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  origem                text        NOT NULL DEFAULT 'produttivo',
  id_externo            text        NOT NULL,
  ordem_id_externo      text,
  execucao_id_externo   text,
  nome                  text,
  tipo                  text,
  url                   text,
  importado_em          timestamptz NOT NULL DEFAULT now(),
  atualizado_externo_em timestamptz,
  CONSTRAINT ux_manut_anexo UNIQUE (company_id, origem, id_externo)
);

-- Chamados (só se a API tiver /tickets — ver PR-3). Sem telefone.
CREATE TABLE IF NOT EXISTS public.manut_chamado (
  id                    bigserial PRIMARY KEY,
  company_id            uuid        NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  origem                text        NOT NULL DEFAULT 'produttivo',
  id_externo            text        NOT NULL,
  numero                integer,
  titulo                text,
  descricao             text,
  prioridade            text,
  categoria             text,
  status                text,
  ativo_id_externo      text,
  solicitante_nome      text,
  aberto_em             timestamptz,
  importado_em          timestamptz NOT NULL DEFAULT now(),
  atualizado_externo_em timestamptz,
  CONSTRAINT ux_manut_chamado UNIQUE (company_id, origem, id_externo)
);

-- ============================================================================================================
-- (2) RLS + grants (mesmo padrão de frota_rastreio_brasilsat): leitura por empresa, escrita só service_role.
-- ============================================================================================================
DO $rls$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'manut_conector_config','manut_ativo','manut_formulario','manut_ordem','manut_execucao',
    'manut_membro','manut_servico','manut_peca','manut_anexo','manut_chamado'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I;', t||'_ler', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated '
      'USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());', t||'_ler', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, PUBLIC;', t);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.%I FROM authenticated;', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated;', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role;', t);
  END LOOP;
END $rls$;

-- Sequências das tabelas com bigserial: fechadas a anon/authenticated, uso só pela conexão de serviço.
DO $seq$
DECLARE s text;
BEGIN
  FOREACH s IN ARRAY ARRAY[
    'manut_ativo_id_seq','manut_formulario_id_seq','manut_ordem_id_seq','manut_execucao_id_seq',
    'manut_membro_id_seq','manut_servico_id_seq','manut_peca_id_seq','manut_anexo_id_seq','manut_chamado_id_seq'
  ] LOOP
    EXECUTE format('REVOKE ALL ON SEQUENCE public.%I FROM anon, PUBLIC, authenticated;', s);
    EXECUTE format('GRANT USAGE ON SEQUENCE public.%I TO service_role;', s);
  END LOOP;
END $seq$;

-- ============================================================================================================
-- (3) Portas
-- ============================================================================================================

-- Tem as 3 chaves ativas no Cofre? (só metadado, nunca o valor).
CREATE OR REPLACE FUNCTION public.fn_manut_conector_tem_credencial(p_company_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT count(DISTINCT c.chave) = 3
    FROM public.erp_credencial c
   WHERE c.provider = 'produttivo' AND c.escopo = 'empresa' AND c.company_id = p_company_id
     AND c.ativo AND c.chave IN ('login','device_token','auth_token');
$$;
REVOKE ALL ON FUNCTION public.fn_manut_conector_tem_credencial(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_manut_conector_tem_credencial(uuid) TO service_role;

-- Empresas devidas: credencial completa (3 chaves) + cadência vencida. Só a conexão de serviço (edge/cron).
CREATE OR REPLACE FUNCTION public.fn_manut_conector_empresas_devidas()
RETURNS TABLE (company_id uuid, cadencia_min integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT c.company_id, coalesce(f.cadencia_min, 30)
    FROM (SELECT e.company_id FROM public.erp_credencial e
           WHERE e.provider = 'produttivo' AND e.escopo = 'empresa' AND e.ativo
             AND e.chave IN ('login','device_token','auth_token') AND e.company_id IS NOT NULL
           GROUP BY e.company_id HAVING count(DISTINCT e.chave) = 3) c
    LEFT JOIN public.manut_conector_config f ON f.company_id = c.company_id
   WHERE coalesce(f.ativo, true)
     -- 30 s de folga: o cron é em 7,37 e a última rodada pode ter terminado alguns segundos depois do passo
     AND (f.ultima_sync_em IS NULL
          OR f.ultima_sync_em < now() - make_interval(mins => coalesce(f.cadencia_min, 30)) + interval '30 seconds');
$$;
REVOKE ALL ON FUNCTION public.fn_manut_conector_empresas_devidas() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_manut_conector_empresas_devidas() TO service_role;

-- Status para o card do painel de Conectores (PR-4): leitura pura com guarda de empresa.
CREATE OR REPLACE FUNCTION public.fn_manut_conector_status(p_company_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE v_cfg public.manut_conector_config; v_cred boolean;
BEGIN
  IF NOT (public.is_admin() OR p_company_id IN (SELECT public.get_user_company_ids())) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;
  v_cred := public.fn_manut_conector_tem_credencial(p_company_id);
  SELECT * INTO v_cfg FROM public.manut_conector_config WHERE company_id = p_company_id;
  RETURN jsonb_build_object(
    'tem_credencial', v_cred,
    'ativo', coalesce(v_cfg.ativo, true),
    'cadencia_min', coalesce(v_cfg.cadencia_min, 30),
    'ultimo_status', v_cfg.ultimo_status,
    'ultimo_erro', v_cfg.ultimo_erro,
    'ultima_sync_em', v_cfg.ultima_sync_em,
    'ultima_sync_ok_em', v_cfg.ultima_sync_ok_em,
    'contagens', coalesce(v_cfg.contagens, '{}'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.fn_manut_conector_status(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_manut_conector_status(uuid) TO authenticated, service_role;

-- ============================================================================================================
-- (4) Agenda: dispatcher + cron (padrão fn_frota_rastreio_dispatch)
-- ============================================================================================================
CREATE OR REPLACE FUNCTION public.fn_manut_conector_dispatch()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions'
AS $$
DECLARE
  v_service_role text;
  v_url_base     text := 'https://horsymhsinqcimflrtjo.supabase.co';
  v_devidas      int;
  v_request_id   bigint;
BEGIN
  SELECT count(*) INTO v_devidas FROM public.fn_manut_conector_empresas_devidas();
  IF v_devidas = 0 THEN
    RETURN jsonb_build_object('ok', true, 'devidas', 0, 'pulado', true);
  END IF;

  SELECT decrypted_secret INTO v_service_role FROM vault.decrypted_secrets
   WHERE name = 'SUPABASE_SERVICE_ROLE_KEY_FOR_WORKER';
  IF v_service_role IS NULL THEN
    RAISE WARNING 'fn_manut_conector_dispatch: vault secret SUPABASE_SERVICE_ROLE_KEY_FOR_WORKER ausente';
    RETURN jsonb_build_object('ok', false, 'erro', 'service_role ausente no vault');
  END IF;

  SELECT net.http_post(
    url     := v_url_base || '/functions/v1/manut-conector-sync',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_service_role),
    body    := jsonb_build_object('origem', 'cron'),
    timeout_milliseconds := 120000
  ) INTO v_request_id;

  RETURN jsonb_build_object('ok', true, 'devidas', v_devidas, 'request_id', v_request_id, 'ts', now());
END $$;
REVOKE ALL ON FUNCTION public.fn_manut_conector_dispatch() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_manut_conector_dispatch() TO service_role;

DO $cronblk$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'manut-conector-sync') THEN
    PERFORM cron.unschedule('manut-conector-sync');
  END IF;
END $cronblk$;
-- 7 e 37 de cada hora (nunca :00/:30). A cadência real por empresa é manut_conector_config.cadencia_min.
SELECT cron.schedule('manut-conector-sync', '7,37 * * * *', $cron$ SELECT public.fn_manut_conector_dispatch(); $cron$);
