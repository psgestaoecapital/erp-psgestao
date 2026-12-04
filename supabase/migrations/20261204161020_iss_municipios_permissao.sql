-- ISS por município: permissão própria dentro de "Notas fiscais"
-- Origem: sócia Jordana. Caso: FC Pisos e Revestimentos Industriais.
-- NÚCLEO COMPARTILHADO (RBAC / catálogo de módulos) — afeta todas as empresas
-- com papel que tenha o subgrupo "notas_fiscais".
--
-- O QUE ESTA MIGRATION FAZ (aditiva, idempotente):
--   1. Módulo novo "fiscal_iss_municipios" em module_catalog (grupo gestao_empresarial,
--      subgrupo notas_fiscais, rota .../configuracoes/fiscal/iss-municipios).
--   2. Alinha system_screens dessa rota ao módulo novo (hoje aponta p/ 'fiscal').
--   3. Libera o módulo nos planos que já têm os módulos de "notas_fiscais"
--      (espelha fiscal_gov_nfse → v15_agro, v15_gestao_empresarial_pro).
--   4. fn_fiscal_iss_cadastrar / fn_fiscal_iss_alterar: SOMA à guarda de tenant atual
--      a guarda de NÍVEL por subgrupo notas_fiscais:
--        - incluir / editar  → exige nível 'editar'+ (quem tem papel);
--        - encerrar/reabrir vigência (vigencia_fim) → exige 'aprovar'+ (ou admin);
--        - cadastrar passa a gravar audit_log_global (como alterar já fazia).
--
-- O QUE ESTA MIGRATION **NÃO** FAZ (decisão explícita da sócia):
--   - NÃO concede 'administracao' a nenhum papel (a tela Certificado A1 em
--     /dashboard/configuracoes/fiscal continua restrita, como hoje).
--   - NÃO adiciona o subgrupo 'notas_fiscais' a nenhum papel novo.
--   - NÃO altera a guarda de rota (fn_pode_acessar_rota): ela já resolve a rota
--     pelo prefixo MAIS ESPECÍFICO (ORDER BY length(rbase) DESC), então a rota
--     do ISS passa a resolver para o módulo novo automaticamente, enquanto
--     /dashboard/configuracoes/fiscal continua resolvendo para administracao.

BEGIN;

-- 1) Módulo novo (ordem logo após fiscal_gov_nfse = 6). ON CONFLICT → idempotente.
INSERT INTO public.module_catalog
  (id, nome, grupo, subgrupo, icone, rota, ordem, ativo, descricao,
   is_shared, legacy, surface_in_groups, rbac_isento, so_ps, so_demo)
VALUES
  ('fiscal_iss_municipios', 'ISS por município', 'gestao_empresarial', 'notas_fiscais',
   'Percent', '/dashboard/configuracoes/fiscal/iss-municipios', 7, true,
   'Alíquotas de ISS por município, retenção na fonte e vigência, por empresa.',
   true, false,
   ARRAY['gestao_empresarial','pm','custeio_a','bpo','services','commerce'],
   false, false, false)
ON CONFLICT (id) DO UPDATE SET
  nome              = EXCLUDED.nome,
  grupo             = EXCLUDED.grupo,
  subgrupo          = EXCLUDED.subgrupo,
  icone             = EXCLUDED.icone,
  rota              = EXCLUDED.rota,
  ordem             = EXCLUDED.ordem,
  ativo             = EXCLUDED.ativo,
  descricao         = EXCLUDED.descricao,
  is_shared         = EXCLUDED.is_shared,
  legacy            = EXCLUDED.legacy,
  surface_in_groups = EXCLUDED.surface_in_groups,
  rbac_isento       = EXCLUDED.rbac_isento,
  so_ps             = EXCLUDED.so_ps,
  so_demo           = EXCLUDED.so_demo;

-- 2) system_screens da rota do ISS → módulo novo (hoje aponta p/ 'fiscal').
UPDATE public.system_screens
   SET modulo = 'fiscal_iss_municipios'
 WHERE rota = '/dashboard/configuracoes/fiscal/iss-municipios';

-- 3) Planos: espelha exatamente os planos onde os módulos de notas_fiscais já estão
--    (fiscal_gov_nfse → v15_agro, v15_gestao_empresarial_pro). Sem o vínculo de plano,
--    fn_modulos_sidebar_por_area não lista o módulo e a rota voltaria a dar "Acesso restrito".
INSERT INTO public.plan_modules (plan_id, module_id, is_default_active, minimum_sla, legacy)
SELECT pm.plan_id, 'fiscal_iss_municipios', pm.is_default_active, pm.minimum_sla, false
  FROM public.plan_modules pm
 WHERE pm.module_id = 'fiscal_gov_nfse'
ON CONFLICT (plan_id, module_id) DO NOTHING;

-- 3b) Ajuda RD-95 do controle NOVO "Vigência até (encerrar)" — ação reservada a Aprovar+.
--     Idempotente por NOT EXISTS (não depende de constraint única em chave).
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
SELECT
  'fiscal.iss.vigencia_fim',
  '/dashboard/configuracoes/fiscal/iss-municipios',
  'Configuração Fiscal',
  'Vigência até (encerrar)',
  'A data em que esta alíquota deixa de valer. Deixe em branco para mantê-la vigente.',
  'Encerrar a vigência tira a alíquota do uso a partir da data informada. É uma ação de controle: exige nível Aprovar (ou administrador).',
  '31/12/2026',
  'Pôr uma data anterior ao início da vigência — o sistema recusa.',
  'fiscal', 6
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo WHERE chave = 'fiscal.iss.vigencia_fim');

-- 4a) Cadastro: + guarda de nível (editar+) + auditoria.
CREATE OR REPLACE FUNCTION public.fn_fiscal_iss_cadastrar(
  p_company_id uuid, p_codigo_ibge text, p_codigo_lc116 text, p_aliquota numeric,
  p_fonte text DEFAULT 'contador'::text, p_retido_na_fonte boolean DEFAULT NULL::boolean,
  p_informado_por text DEFAULT NULL::text, p_vigencia_inicio date DEFAULT CURRENT_DATE,
  p_observacao text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_lc    text := btrim(COALESCE(p_codigo_lc116, ''));
  v_ibge  text := btrim(COALESCE(p_codigo_ibge, ''));
  v_ini   date := COALESCE(p_vigencia_inicio, CURRENT_DATE);
  v_id    uuid;
  v_ef    jsonb;
  v_nivel text;
  v_novo  jsonb;
BEGIN
  -- guarda de tenant (inalterada): só a própria empresa, ou admin.
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;

  -- guarda de NÍVEL (RBAC por subgrupo notas_fiscais) — soma-se à de tenant.
  -- Quem tem papel precisa de nível 'editar'+. Admin e quem não tem papel
  -- (inclui chamada de serviço, com auth.uid() nulo) seguem como antes.
  IF NOT is_admin() THEN
    v_ef := fn_acesso_efetivo(auth.uid(), p_company_id);
    IF COALESCE((v_ef->'decidido'->>'tem_papel')::boolean, false) THEN
      v_nivel := v_ef->'acessos'->>'notas_fiscais';
      IF COALESCE(array_position(ARRAY['ver','filtrar','editar','aprovar'], v_nivel), 0)
         < array_position(ARRAY['ver','filtrar','editar','aprovar'], 'editar') THEN
        RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao',
          'msg', 'Seu nível em Notas fiscais permite apenas consultar o ISS. Para incluir ou editar, peça nível Editar.');
      END IF;
    END IF;
  END IF;

  IF v_ibge = '' OR v_lc = '' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'municipio e codigo da LC 116 sao obrigatorios');
  END IF;
  IF p_aliquota IS NULL OR p_aliquota < 0 OR p_aliquota > 10 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'aliquota fora da faixa (0 a 10%)');
  END IF;
  IF p_fonte NOT IN ('api_nacional','cadastro_empresa','acordo_coletivo','contador') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'fonte invalida');
  END IF;

  -- fecha a vigencia aberta anterior da EMPRESA (nao toca no catalogo global)
  UPDATE fiscal_iss_municipio
     SET vigencia_fim = v_ini - 1
   WHERE company_id = p_company_id AND codigo_ibge = v_ibge AND codigo_lc116 = v_lc
     AND vigencia_fim IS NULL AND vigencia_inicio < v_ini;

  INSERT INTO fiscal_iss_municipio (
    company_id, codigo_ibge, codigo_lc116, aliquota, retido_na_fonte,
    vigencia_inicio, fonte, informado_por, observacao, criado_por)
  VALUES (p_company_id, v_ibge, v_lc, round(p_aliquota, 4), p_retido_na_fonte,
    v_ini, p_fonte, p_informado_por, p_observacao, auth.uid())
  RETURNING id INTO v_id;

  -- auditoria (NOVO: cadastrar agora audita, como alterar já faz)
  v_novo := jsonb_build_object(
    'aliquota',        round(p_aliquota, 4),
    'retido_na_fonte', p_retido_na_fonte,
    'vigencia_inicio', v_ini,
    'fonte',           p_fonte,
    'codigo_ibge',     v_ibge,
    'codigo_lc116',    v_lc,
    'informado_por',   p_informado_por,
    'observacao',      p_observacao
  );
  INSERT INTO audit_log_global (company_id, user_id, tabela, registro_id, acao, valor_anterior, valor_novo)
  VALUES (p_company_id, auth.uid(), 'fiscal_iss_municipio', v_id::text, 'fiscal_iss_cadastrar', NULL, v_novo);

  RETURN jsonb_build_object('ok', true, 'id', v_id,
    'aliquota', round(p_aliquota, 4), 'fonte', p_fonte, 'vigencia_inicio', v_ini);
END $function$;

REVOKE ALL ON FUNCTION public.fn_fiscal_iss_cadastrar(uuid,text,text,numeric,text,boolean,text,date,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_fiscal_iss_cadastrar(uuid,text,text,numeric,text,boolean,text,date,text) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_iss_cadastrar(uuid,text,text,numeric,text,boolean,text,date,text) TO authenticated, service_role;

-- 4b) Alteração: + guarda de nível (editar+ p/ editar; aprovar+ p/ mexer em vigencia_fim).
CREATE OR REPLACE FUNCTION public.fn_fiscal_iss_alterar(
  p_id uuid, p_aliquota numeric, p_retido_na_fonte boolean DEFAULT NULL::boolean,
  p_vigencia_inicio date DEFAULT NULL::date, p_vigencia_fim date DEFAULT NULL::date,
  p_fonte text DEFAULT NULL::text, p_informado_por text DEFAULT NULL::text,
  p_observacao text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r          fiscal_iss_municipio%ROWTYPE;
  v_fonte    text := btrim(COALESCE(p_fonte, ''));
  v_ini      date;
  v_ant      jsonb;
  v_ef       jsonb;
  v_nivel    text;
  v_tem_papel boolean := false;
BEGIN
  SELECT * INTO r FROM fiscal_iss_municipio WHERE id = p_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'cadastro nao encontrado');
  END IF;

  -- guard de tenant (inalterado): só a própria empresa (ou admin). Catálogo
  -- global (company_id NULL) não é editável por aqui.
  IF NOT (r.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;

  -- guarda de NÍVEL por subgrupo notas_fiscais (soma-se à de tenant).
  IF NOT is_admin() THEN
    v_ef := fn_acesso_efetivo(auth.uid(), r.company_id);
    v_tem_papel := COALESCE((v_ef->'decidido'->>'tem_papel')::boolean, false);
    IF v_tem_papel THEN
      v_nivel := v_ef->'acessos'->>'notas_fiscais';
      -- editar exige 'editar'+
      IF COALESCE(array_position(ARRAY['ver','filtrar','editar','aprovar'], v_nivel), 0)
         < array_position(ARRAY['ver','filtrar','editar','aprovar'], 'editar') THEN
        RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao',
          'msg', 'Seu nível em Notas fiscais permite apenas consultar o ISS. Para editar, peça nível Editar.');
      END IF;
      -- encerrar/reabrir vigência (mexer em vigencia_fim) exige 'aprovar'+
      IF p_vigencia_fim IS DISTINCT FROM r.vigencia_fim
         AND COALESCE(array_position(ARRAY['ver','filtrar','editar','aprovar'], v_nivel), 0)
             < array_position(ARRAY['ver','filtrar','editar','aprovar'], 'aprovar') THEN
        RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao',
          'msg', 'Encerrar ou reabrir a vigência de um ISS exige nível Aprovar (ou administrador).');
      END IF;
    END IF;
  END IF;

  IF p_aliquota IS NULL OR p_aliquota < 0 OR p_aliquota > 10 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'aliquota fora da faixa (0 a 10%)');
  END IF;

  v_fonte := COALESCE(NULLIF(v_fonte, ''), r.fonte);
  IF v_fonte NOT IN ('api_nacional','cadastro_empresa','acordo_coletivo','contador') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'fonte invalida');
  END IF;

  v_ini := COALESCE(p_vigencia_inicio, r.vigencia_inicio);
  IF p_vigencia_fim IS NOT NULL AND p_vigencia_fim < v_ini THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'vigencia_fim anterior ao inicio');
  END IF;

  -- snapshot do valor anterior (histórico)
  v_ant := jsonb_build_object(
    'aliquota',        r.aliquota,
    'retido_na_fonte', r.retido_na_fonte,
    'vigencia_inicio', r.vigencia_inicio,
    'vigencia_fim',    r.vigencia_fim,
    'fonte',           r.fonte,
    'informado_por',   r.informado_por,
    'observacao',      r.observacao
  );

  UPDATE fiscal_iss_municipio SET
    aliquota        = round(p_aliquota, 4),
    retido_na_fonte = p_retido_na_fonte,
    vigencia_inicio = v_ini,
    vigencia_fim    = p_vigencia_fim,
    fonte           = v_fonte,
    informado_por   = NULLIF(btrim(COALESCE(p_informado_por, '')), ''),
    observacao      = NULLIF(btrim(COALESCE(p_observacao, '')), ''),
    editado_em      = now(),
    editado_por     = auth.uid(),
    valor_anterior  = v_ant
  WHERE id = p_id;

  INSERT INTO audit_log_global (company_id, user_id, tabela, registro_id, acao, valor_anterior, valor_novo)
  VALUES (
    r.company_id, auth.uid(), 'fiscal_iss_municipio', p_id::text, 'fiscal_iss_alterar', v_ant,
    jsonb_build_object(
      'aliquota',        round(p_aliquota, 4),
      'retido_na_fonte', p_retido_na_fonte,
      'vigencia_inicio', v_ini,
      'vigencia_fim',    p_vigencia_fim,
      'fonte',           v_fonte,
      'informado_por',   NULLIF(btrim(COALESCE(p_informado_por, '')), ''),
      'observacao',      NULLIF(btrim(COALESCE(p_observacao, '')), '')
    )
  );

  RETURN jsonb_build_object('ok', true, 'id', p_id,
    'aliquota', round(p_aliquota, 4), 'fonte', v_fonte,
    'vigencia_inicio', v_ini, 'vigencia_fim', p_vigencia_fim);
END $function$;

REVOKE ALL ON FUNCTION public.fn_fiscal_iss_alterar(uuid,numeric,boolean,date,date,text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_fiscal_iss_alterar(uuid,numeric,boolean,date,date,text,text,text) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_iss_alterar(uuid,numeric,boolean,date,date,text,text,text) TO authenticated, service_role;

COMMIT;
