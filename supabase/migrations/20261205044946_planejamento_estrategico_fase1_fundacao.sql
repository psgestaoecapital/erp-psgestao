-- Planejamento estratégico (cross-vertical) · FASE 1 · PR PE-1a (fundação do banco) · CEO 02/12
-- Jornada guiada do diagnóstico ao orçamento. Esta PR cria a FUNDAÇÃO: o schema (ciclo, participantes,
-- etapas, encontros, diagnóstico, FOFA, ambiente, identidade, mapa BSC e KPIs), a guarda de acesso, criar/ler
-- o ciclo, o menu da Indústria + a tela compartilhada e a ajuda "?" (RD-95). Os RPCs pesados (gerar diagnóstico,
-- sugerir FOFA por IA, salvar CRUD, desdobrar meta, criar iniciativa) vêm na PR seguinte (PE-1a parte 2) e a
-- tela guiada na PE-1b.
-- RD-26/RD-30: reaproveita ind_indicador_catalogo/meta (KPIs), erp_plano_acao_reuniao (encontros) e o motor do
-- plano de ação (iniciativas, na parte 2); nada é apagado. LGPD: nenhum bloco guarda salário ou nome individual.
-- Aditiva/idempotente (RD-52). RLS por empresa, REVOKE anon/PUBLIC, escrita só por RPC SECURITY DEFINER com guarda.

-- =====================================================================================================
-- 1) TABELAS (prefixo pe_, RLS por empresa; company_id denormalizado em toda filha para a policy por empresa)
-- =====================================================================================================

-- 1.1 Ciclo (um por ano/versão). Um ciclo 'aprovado' não muda: para alterar, cria nova versão (baseline preservada).
CREATE TABLE IF NOT EXISTS public.pe_ciclo (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  nome           text NOT NULL,
  ano_base       integer NOT NULL,
  horizonte_ini  integer,
  horizonte_fim  integer,
  plugin         text NOT NULL DEFAULT 'generico' CHECK (plugin IN ('frigorifico_bovinos','metalmecanica','generico')),
  status         text NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho','em_aprovacao','aprovado','encerrado')),
  versao         integer NOT NULL DEFAULT 1,
  aprovado_por   uuid,
  aprovado_em    timestamptz,
  criado_por     uuid DEFAULT auth.uid(),
  criado_em      timestamptz NOT NULL DEFAULT now(),
  atualizado_em  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pe_ciclo_company ON public.pe_ciclo (company_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_pe_ciclo_company_ano_versao ON public.pe_ciclo (company_id, ano_base, versao);

-- 1.2 Participantes e papéis
CREATE TABLE IF NOT EXISTS public.pe_participante (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ciclo_id    uuid NOT NULL REFERENCES public.pe_ciclo(id) ON DELETE CASCADE,
  company_id  uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL,
  papel       text NOT NULL CHECK (papel IN ('decide','preenche','facilita','consulta')),
  etapas      integer[] NOT NULL DEFAULT '{}',
  criado_em   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_pe_participante UNIQUE (ciclo_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_pe_participante_company ON public.pe_participante (company_id);
CREATE INDEX IF NOT EXISTS idx_pe_participante_user ON public.pe_participante (user_id);

-- 1.3 Etapas (0..12) do ciclo
CREATE TABLE IF NOT EXISTS public.pe_etapa (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ciclo_id            uuid NOT NULL REFERENCES public.pe_ciclo(id) ON DELETE CASCADE,
  company_id          uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  etapa               integer NOT NULL CHECK (etapa BETWEEN 0 AND 12),
  status              text NOT NULL DEFAULT 'nao_iniciada' CHECK (status IN ('nao_iniciada','em_andamento','concluida')),
  responsavel_user_id uuid,
  concluida_em        timestamptz,
  observacao          text,
  atualizado_em       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_pe_etapa UNIQUE (ciclo_id, etapa)
);
CREATE INDEX IF NOT EXISTS idx_pe_etapa_company ON public.pe_etapa (company_id);

-- 1.4 Encontros ligados à reunião do motor do plano de ação (pauta, ata, ata por IA, ações)
CREATE TABLE IF NOT EXISTS public.pe_encontro (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ciclo_id    uuid NOT NULL REFERENCES public.pe_ciclo(id) ON DELETE CASCADE,
  company_id  uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  reuniao_id  uuid REFERENCES public.erp_plano_acao_reuniao(id) ON DELETE SET NULL,
  etapas      integer[] NOT NULL DEFAULT '{}',
  criado_em   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pe_encontro_company ON public.pe_encontro (company_id);
CREATE INDEX IF NOT EXISTS idx_pe_encontro_ciclo ON public.pe_encontro (ciclo_id);

-- 1.5 Diagnóstico (snapshot: o diagnóstico usado no encontro fica guardado e não muda depois)
CREATE TABLE IF NOT EXISTS public.pe_diagnostico (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ciclo_id     uuid NOT NULL REFERENCES public.pe_ciclo(id) ON DELETE CASCADE,
  company_id   uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  gerado_em    timestamptz NOT NULL DEFAULT now(),
  periodo_de   date,
  periodo_ate  date,
  blocos       jsonb NOT NULL DEFAULT '[]'::jsonb,  -- [{chave,titulo,valores,dado_ate,fonte,status:ok|parcial|sem_dado}]
  criado_por   uuid DEFAULT auth.uid()
);
CREATE INDEX IF NOT EXISTS idx_pe_diagnostico_company ON public.pe_diagnostico (company_id);
CREATE INDEX IF NOT EXISTS idx_pe_diagnostico_ciclo ON public.pe_diagnostico (ciclo_id, gerado_em DESC);

-- 1.6 FOFA (SWOT) com evidência (o número que sustenta)
CREATE TABLE IF NOT EXISTS public.pe_swot (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ciclo_id    uuid NOT NULL REFERENCES public.pe_ciclo(id) ON DELETE CASCADE,
  company_id  uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  quadrante   text NOT NULL CHECK (quadrante IN ('forca','fraqueza','oportunidade','ameaca')),
  texto       text NOT NULL,
  evidencia   jsonb,
  origem      text NOT NULL DEFAULT 'equipe' CHECK (origem IN ('ia','equipe')),
  status      text NOT NULL DEFAULT 'sugerido' CHECK (status IN ('sugerido','aceito','descartado')),
  prioridade  integer,
  ordem       integer NOT NULL DEFAULT 0,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pe_swot_company ON public.pe_swot (company_id);
CREATE INDEX IF NOT EXISTS idx_pe_swot_ciclo ON public.pe_swot (ciclo_id);

-- 1.7 Ambiente externo (PESTEL + mercado/concorrência/fornecedores), matriz impacto × probabilidade
CREATE TABLE IF NOT EXISTS public.pe_ambiente (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ciclo_id      uuid NOT NULL REFERENCES public.pe_ciclo(id) ON DELETE CASCADE,
  company_id    uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  dimensao      text NOT NULL CHECK (dimensao IN ('politico','economico','social','tecnologico','ambiental','legal','mercado','concorrencia','fornecedores')),
  fator         text NOT NULL,
  impacto       integer CHECK (impacto BETWEEN -2 AND 2),
  probabilidade integer CHECK (probabilidade BETWEEN 1 AND 3),
  tendencia     text,
  observacao    text,
  criado_em     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pe_ambiente_company ON public.pe_ambiente (company_id);
CREATE INDEX IF NOT EXISTS idx_pe_ambiente_ciclo ON public.pe_ambiente (ciclo_id);

-- 1.8 Identidade (missão, visão, valores, proposta de valor) — uma por ciclo
CREATE TABLE IF NOT EXISTS public.pe_identidade (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ciclo_id       uuid NOT NULL REFERENCES public.pe_ciclo(id) ON DELETE CASCADE,
  company_id     uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  missao         text,
  visao          text,
  visao_prazo    text,
  valores        text[] NOT NULL DEFAULT '{}',
  proposta_valor jsonb,
  atualizado_em  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_pe_identidade_ciclo UNIQUE (ciclo_id)
);
CREATE INDEX IF NOT EXISTS idx_pe_identidade_company ON public.pe_identidade (company_id);

-- 1.9 Objetivos do mapa estratégico (BSC, 4 perspectivas)
CREATE TABLE IF NOT EXISTS public.pe_objetivo (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ciclo_id     uuid NOT NULL REFERENCES public.pe_ciclo(id) ON DELETE CASCADE,
  company_id   uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  perspectiva  text NOT NULL CHECK (perspectiva IN ('financeira','clientes','processos','pessoas')),
  codigo       text,
  titulo       text NOT NULL,
  descricao    text,
  dono_user_id uuid,
  ordem        integer NOT NULL DEFAULT 0,
  criado_em    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pe_objetivo_company ON public.pe_objetivo (company_id);
CREATE INDEX IF NOT EXISTS idx_pe_objetivo_ciclo ON public.pe_objetivo (ciclo_id);

-- 1.10 Relações de causa → efeito entre objetivos
CREATE TABLE IF NOT EXISTS public.pe_objetivo_relacao (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ciclo_id        uuid NOT NULL REFERENCES public.pe_ciclo(id) ON DELETE CASCADE,
  company_id      uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  de_objetivo_id  uuid NOT NULL REFERENCES public.pe_objetivo(id) ON DELETE CASCADE,
  para_objetivo_id uuid NOT NULL REFERENCES public.pe_objetivo(id) ON DELETE CASCADE,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_pe_objetivo_relacao UNIQUE (de_objetivo_id, para_objetivo_id),
  CONSTRAINT ck_pe_objetivo_relacao_distinta CHECK (de_objetivo_id <> para_objetivo_id)
);
CREATE INDEX IF NOT EXISTS idx_pe_objetivo_relacao_company ON public.pe_objetivo_relacao (company_id);
CREATE INDEX IF NOT EXISTS idx_pe_objetivo_relacao_ciclo ON public.pe_objetivo_relacao (ciclo_id);

-- 1.11 KPIs do objetivo (ligados ao catálogo de indicadores; metas mensais vão em ind_indicador_meta)
CREATE TABLE IF NOT EXISTS public.pe_objetivo_kpi (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ciclo_id         uuid NOT NULL REFERENCES public.pe_ciclo(id) ON DELETE CASCADE,
  company_id       uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  objetivo_id      uuid NOT NULL REFERENCES public.pe_objetivo(id) ON DELETE CASCADE,
  indicador_id     uuid REFERENCES public.ind_indicador_catalogo(id) ON DELETE SET NULL,
  linha_base       numeric,
  linha_base_fonte text,
  meta_ano         numeric,
  sentido          text CHECK (sentido IS NULL OR sentido IN ('maior','menor','neutro')),
  peso             numeric,
  sazonalidade     text NOT NULL DEFAULT 'historica' CHECK (sazonalidade IN ('historica','linear','manual')),
  criado_em        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pe_objetivo_kpi_company ON public.pe_objetivo_kpi (company_id);
CREATE INDEX IF NOT EXISTS idx_pe_objetivo_kpi_objetivo ON public.pe_objetivo_kpi (objetivo_id);

-- =====================================================================================================
-- 2) RLS por empresa + REVOKE anon/PUBLIC. Leitura por empresa; escrita só por RPC SECURITY DEFINER.
-- =====================================================================================================
DO $pe$
DECLARE
  t text;
  pe_tabelas text[] := ARRAY[
    'pe_ciclo','pe_participante','pe_etapa','pe_encontro','pe_diagnostico','pe_swot',
    'pe_ambiente','pe_identidade','pe_objetivo','pe_objetivo_relacao','pe_objetivo_kpi'
  ];
BEGIN
  FOREACH t IN ARRAY pe_tabelas LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_select', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin())',
      t || '_select', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, PUBLIC', t);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE ON public.%I FROM authenticated', t);  -- escrita só via RPC
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END
$pe$;

-- =====================================================================================================
-- 3) GUARDA DE ACESSO · fn__pe_pode(company, acao)
--    ver      = participante do ciclo da empresa, ou dono/gerente da conta, ou admin
--    editar   = papel decide|preenche|facilita, ou dono, ou admin (restrição por etapa fica no save da parte 2)
--    aprovar  = papel decide, ou dono, ou admin
--    financeiro (dado financeiro do diagnóstico) = papel decide, ou dono, ou gerente, ou admin
--    "dono"    = vínculo em user_companies com papel de direção; "gerente" = papel de gestão intermediária.
-- =====================================================================================================
CREATE OR REPLACE FUNCTION public.fn__pe_pode(p_company_id uuid, p_acao text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  WITH base AS (
    SELECT (p_company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin()) AS tem_empresa,
           public.is_admin() AS adm
  ),
  vinc AS (  -- papel do usuário na conta (dono/gerente), pelo vínculo explícito user_companies
    SELECT bool_or(uc.role IN ('owner','socio','acesso_total','adm','admin','diretor')) AS dono,
           bool_or(uc.role IN ('owner','socio','acesso_total','adm','admin','diretor','diretor_area','gerente','coordenador','supervisor')) AS gerente
    FROM user_companies uc
    WHERE uc.user_id = auth.uid() AND uc.company_id = p_company_id
  ),
  part AS (  -- papel do usuário em algum ciclo da empresa
    SELECT bool_or(true) AS participa,
           bool_or(pp.papel IN ('decide','preenche','facilita')) AS pode_editar,
           bool_or(pp.papel = 'decide') AS pode_decidir
    FROM pe_participante pp
    JOIN pe_ciclo pc ON pc.id = pp.ciclo_id
    WHERE pc.company_id = p_company_id AND pp.user_id = auth.uid()
  )
  SELECT CASE
    WHEN NOT (SELECT tem_empresa FROM base) THEN false
    WHEN p_acao = 'ver'        THEN COALESCE((SELECT participa FROM part),false) OR COALESCE((SELECT dono FROM vinc),false) OR (SELECT adm FROM base)
    WHEN p_acao = 'editar'     THEN COALESCE((SELECT pode_editar FROM part),false) OR COALESCE((SELECT dono FROM vinc),false) OR (SELECT adm FROM base)
    WHEN p_acao = 'aprovar'    THEN COALESCE((SELECT pode_decidir FROM part),false) OR COALESCE((SELECT dono FROM vinc),false) OR (SELECT adm FROM base)
    WHEN p_acao = 'financeiro' THEN COALESCE((SELECT pode_decidir FROM part),false) OR COALESCE((SELECT dono FROM vinc),false) OR COALESCE((SELECT gerente FROM vinc),false) OR (SELECT adm FROM base)
    ELSE false
  END;
$$;
REVOKE ALL ON FUNCTION public.fn__pe_pode(uuid, text) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn__pe_pode(uuid, text) TO authenticated, service_role;

-- =====================================================================================================
-- 4) fn_pe_ciclo_criar(company, ano) — cria o ciclo + as 13 etapas (0..12) e põe o criador como 'decide'
--    Plugin sugerido por companies.industria_subtipo (frigorífico/metal-mecânica/genérico).
-- =====================================================================================================
CREATE OR REPLACE FUNCTION public.fn_pe_ciclo_criar(p_company_id uuid, p_ano integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_ciclo    uuid;
  v_plugin   text;
  v_subtipo  text;
  v_versao   integer;
  i          integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nao_autenticado');
  END IF;
  IF p_company_id IS NULL OR p_ano IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'parametros');
  END IF;
  IF NOT public.fn__pe_pode(p_company_id, 'editar') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao');
  END IF;

  SELECT lower(btrim(c.industria_subtipo)) INTO v_subtipo FROM companies c WHERE c.id = p_company_id;
  v_plugin := CASE
    WHEN v_subtipo ~ 'frigor|bovino|abate|carne|desoss' THEN 'frigorifico_bovinos'
    WHEN v_subtipo ~ 'metal|mecan|reboque|implement|solda' THEN 'metalmecanica'
    ELSE 'generico'
  END;

  -- Próxima versão para a mesma empresa+ano (baseline preservada: novo ciclo = nova versão)
  SELECT COALESCE(max(versao), 0) + 1 INTO v_versao FROM pe_ciclo WHERE company_id = p_company_id AND ano_base = p_ano;

  INSERT INTO pe_ciclo (company_id, nome, ano_base, horizonte_ini, horizonte_fim, plugin, status, versao, criado_por)
  VALUES (p_company_id, 'Planejamento ' || p_ano::text, p_ano, p_ano, p_ano + 3, v_plugin, 'rascunho', v_versao, auth.uid())
  RETURNING id INTO v_ciclo;

  -- 13 etapas (0..12)
  FOR i IN 0..12 LOOP
    INSERT INTO pe_etapa (ciclo_id, company_id, etapa, status)
    VALUES (v_ciclo, p_company_id, i, 'nao_iniciada')
    ON CONFLICT (ciclo_id, etapa) DO NOTHING;
  END LOOP;

  -- Criador entra como quem decide
  INSERT INTO pe_participante (ciclo_id, company_id, user_id, papel)
  VALUES (v_ciclo, p_company_id, auth.uid(), 'decide')
  ON CONFLICT (ciclo_id, user_id) DO NOTHING;

  RETURN jsonb_build_object('ok', true, 'ciclo_id', v_ciclo, 'plugin', v_plugin, 'versao', v_versao);
END;
$$;
REVOKE ALL ON FUNCTION public.fn_pe_ciclo_criar(uuid, integer) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pe_ciclo_criar(uuid, integer) TO authenticated;

-- =====================================================================================================
-- 5) fn_pe_ciclo_ler(ciclo) — toda a jornada num JSON, para a tela abrir em 1 chamada
-- =====================================================================================================
CREATE OR REPLACE FUNCTION public.fn_pe_ciclo_ler(p_ciclo_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_company uuid;
  v_pode_fin boolean;
  v_out jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nao_autenticado');
  END IF;
  SELECT company_id INTO v_company FROM pe_ciclo WHERE id = p_ciclo_id;
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'ciclo_inexistente');
  END IF;
  IF NOT public.fn__pe_pode(v_company, 'ver') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao');
  END IF;
  v_pode_fin := public.fn__pe_pode(v_company, 'financeiro');

  SELECT jsonb_build_object(
    'ok', true,
    'pode_editar', public.fn__pe_pode(v_company, 'editar'),
    'pode_aprovar', public.fn__pe_pode(v_company, 'aprovar'),
    'pode_financeiro', v_pode_fin,
    'ciclo', (SELECT to_jsonb(c) FROM pe_ciclo c WHERE c.id = p_ciclo_id),
    'etapas', COALESCE((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.etapa) FROM pe_etapa e WHERE e.ciclo_id = p_ciclo_id), '[]'::jsonb),
    'participantes', COALESCE((SELECT jsonb_agg(jsonb_build_object('id',pp.id,'user_id',pp.user_id,'papel',pp.papel,'etapas',pp.etapas,
                                 'nome', u.full_name) ORDER BY pp.criado_em)
                              FROM pe_participante pp LEFT JOIN users u ON u.id = pp.user_id
                              WHERE pp.ciclo_id = p_ciclo_id), '[]'::jsonb),
    'identidade', (SELECT to_jsonb(i) FROM pe_identidade i WHERE i.ciclo_id = p_ciclo_id),
    'diagnostico', (SELECT to_jsonb(d) FROM pe_diagnostico d WHERE d.ciclo_id = p_ciclo_id
                    AND v_pode_fin  -- bloco financeiro do diagnóstico só para quem pode; sem permissão, não devolve o snapshot
                    ORDER BY d.gerado_em DESC LIMIT 1),
    'swot', COALESCE((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.quadrante, s.ordem) FROM pe_swot s WHERE s.ciclo_id = p_ciclo_id), '[]'::jsonb),
    'ambiente', COALESCE((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.dimensao) FROM pe_ambiente a WHERE a.ciclo_id = p_ciclo_id), '[]'::jsonb),
    'objetivos', COALESCE((SELECT jsonb_agg(to_jsonb(o) ORDER BY o.perspectiva, o.ordem) FROM pe_objetivo o WHERE o.ciclo_id = p_ciclo_id), '[]'::jsonb),
    'relacoes', COALESCE((SELECT jsonb_agg(jsonb_build_object('de',r.de_objetivo_id,'para',r.para_objetivo_id)) FROM pe_objetivo_relacao r WHERE r.ciclo_id = p_ciclo_id), '[]'::jsonb),
    'kpis', COALESCE((SELECT jsonb_agg(to_jsonb(k) ORDER BY k.criado_em) FROM pe_objetivo_kpi k WHERE k.ciclo_id = p_ciclo_id), '[]'::jsonb),
    'encontros', COALESCE((SELECT jsonb_agg(to_jsonb(en) ORDER BY en.criado_em) FROM pe_encontro en WHERE en.ciclo_id = p_ciclo_id), '[]'::jsonb)
  ) INTO v_out;

  RETURN v_out;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_pe_ciclo_ler(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pe_ciclo_ler(uuid) TO authenticated;

-- =====================================================================================================
-- 6) MENU (module_catalog) + auditoria (system_screens) — padrão da migration do plano de ação do Hub
--    Motor e tela compartilhados; a Indústria tem a entrada "Planejamento estratégico".
-- =====================================================================================================
INSERT INTO module_catalog (id, nome, rota, grupo, subgrupo, icone, layer, ordem, ativo, is_shared, legacy, so_ps, so_demo, diferencial, rbac_isento, descricao)
VALUES (
  'industrial_planejamento',
  'Planejamento estratégico',
  '/dashboard/industrial/planejamento',
  'industrial',
  'inicio',
  '🎯',
  '2_svc',
  2,
  false,  -- ativo=false: o menu só liga (ativo=true) na PR PE-1b, junto com a tela (evita 404 no menu antes da rota existir)
  true,
  false,
  false,
  false,
  true,
  false,
  'Jornada guiada do planejamento estratégico (Hoshin/BSC/S&OP/orçamento/PDCA): ciclo anual, diagnóstico com os números reais da empresa, FOFA com evidência, mapa estratégico nas 4 perspectivas, metas mês a mês e plano de ação. Motor e tela compartilhados entre as verticais.'
)
ON CONFLICT (id) DO UPDATE SET
  nome = EXCLUDED.nome,
  rota = EXCLUDED.rota,
  grupo = EXCLUDED.grupo,
  subgrupo = EXCLUDED.subgrupo,
  icone = EXCLUDED.icone,
  layer = EXCLUDED.layer,
  ordem = EXCLUDED.ordem,
  ativo = EXCLUDED.ativo,
  is_shared = EXCLUDED.is_shared,
  diferencial = EXCLUDED.diferencial,
  descricao = EXCLUDED.descricao;

-- system_screens da rota da Indústria e da rota compartilhada (a tela monta o mesmo componente)
INSERT INTO system_screens (id, rota, area, titulo, modulo, estado_real, auditavel_robo, auditada_ok, prioridade_monitoramento, descricao_funcional, componentes_principais, rpcs_chamadas)
VALUES
 ('industrial_planejamento',
  '/dashboard/industrial/planejamento',
  'industrial',
  'Planejamento estratégico',
  'industrial_planejamento',
  'placeholder',
  true,
  false,
  'alta',
  'Jornada guiada do planejamento estratégico (Fase 1): preparar o ciclo, diagnóstico automático com os números reais, FOFA com evidência, identidade, mapa estratégico (BSC) e metas/KPIs; e plano de ação pelo motor compartilhado. Mesmo componente da rota compartilhada.',
  ARRAY['PlanejamentoView']::text[],
  ARRAY['fn_pe_ciclo_criar','fn_pe_ciclo_ler','fn__pe_pode','fn_ajuda_campo_listar']::text[]),
 ('compartilhado_planejamento',
  '/dashboard/_compartilhado/planejamento',
  'compartilhado',
  'Planejamento estratégico',
  'industrial_planejamento',
  'placeholder',
  true,
  false,
  'alta',
  'Componente compartilhado da jornada de planejamento estratégico, montado pelas verticais (a Indústria em /dashboard/industrial/planejamento).',
  ARRAY['PlanejamentoView']::text[],
  ARRAY['fn_pe_ciclo_criar','fn_pe_ciclo_ler','fn__pe_pode','fn_ajuda_campo_listar']::text[])
ON CONFLICT (id) DO UPDATE SET
  rota = EXCLUDED.rota,
  area = EXCLUDED.area,
  titulo = EXCLUDED.titulo,
  modulo = EXCLUDED.modulo,
  estado_real = EXCLUDED.estado_real,
  auditavel_robo = EXCLUDED.auditavel_robo,
  descricao_funcional = EXCLUDED.descricao_funcional,
  componentes_principais = EXCLUDED.componentes_principais,
  rpcs_chamadas = EXCLUDED.rpcs_chamadas;

-- =====================================================================================================
-- 7) AJUDA "?" (RD-95) · chaves pe.* publicadas, na rota compartilhada (a tela lê por rota, chave única global)
-- =====================================================================================================
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/_compartilhado/planejamento', 'industrial', 'publicado'
FROM (VALUES
 ('pe.ciclo.nome', 'Preparar o ciclo', 'Nome do ciclo',
  'Como você vai chamar este planejamento. Já vem preenchido com "Planejamento" e o ano; mude se quiser.',
  'Dá nome ao ciclo nas telas e no caderno do planejamento.',
  'Planejamento 2027',
  'Deixar vago: todo ciclo precisa de um nome para a equipe se achar.',
  1),
 ('pe.ciclo.ano_base', 'Preparar o ciclo', 'Ano do plano',
  'O ano que o plano cobre. É o ano das metas e do orçamento.',
  'Organiza as metas mês a mês e o orçamento por esse ano.',
  '2027',
  'Escolher um ano já encerrado: o plano é para o ano que vem.',
  2),
 ('pe.ciclo.horizonte', 'Preparar o ciclo', 'Horizonte da visão',
  'Até que ano a visão de longo prazo olha (ex.: de 2027 a 2030).',
  'Separa o que é meta do ano do que é visão de alguns anos.',
  '2027 a 2030',
  'Pôr um horizonte menor que o ano do plano.',
  3),
 ('pe.participante.papel', 'Preparar o ciclo', 'Papel no planejamento',
  'O que a pessoa faz no planejamento: decide, preenche, facilita ou só consulta.',
  'Define quem pode aprovar, quem edita e quem só acompanha.',
  'O sócio decide; o controller preenche; o consultor facilita.',
  'Dar "decide" a todos: quem decide aprova o plano e as metas.',
  4),
 ('pe.diagnostico.dado_ate', 'Diagnóstico', 'Dado até',
  'Você não preenche: é a data do último dado que entrou em cada número do diagnóstico.',
  'Mostra até quando o número está atualizado, para não decidir com dado velho.',
  'Receita até 30/11/2026.',
  'Confundir "dado até" com o período do plano: um é o passado medido, o outro é o futuro planejado.',
  5),
 ('pe.swot.quadrante', 'Diagnóstico', 'Quadrante da FOFA',
  'Onde o ponto entra: força ou fraqueza (de dentro), oportunidade ou ameaça (de fora).',
  'Organiza a análise FOFA para o mapa e o plano de ação.',
  'Concentração em poucos clientes = fraqueza.',
  'Pôr algo de fora (preço do boi) como força interna.',
  6),
 ('pe.swot.evidencia', 'Diagnóstico', 'Evidência',
  'O número do diagnóstico que sustenta o item (vem junto da sugestão da IA).',
  'Liga cada ponto da FOFA a um dado real, não a um achismo.',
  '10 maiores clientes = 48% da receita.',
  'Afirmar sem número: todo item forte tem uma evidência ao lado.',
  7),
 ('pe.ambiente.impacto', 'Diagnóstico', 'Impacto do fator',
  'Quanto o fator de fora pesa, de -2 (muito ruim) a +2 (muito bom).',
  'Prioriza o que mais mexe com o negócio na matriz de ambiente.',
  'Alta do diesel: impacto -2.',
  'Usar só 0: sem diferença de peso, a matriz não ajuda a priorizar.',
  8),
 ('pe.ambiente.probabilidade', 'Diagnóstico', 'Probabilidade',
  'Chance de o fator acontecer: 1 (baixa), 2 (média), 3 (alta).',
  'Cruza com o impacto para destacar o que é provável e pesado.',
  'Dissídio acima da inflação: probabilidade 3.',
  'Marcar tudo como 3: perde o sentido de priorizar.',
  9),
 ('pe.identidade.missao', 'Identidade', 'Missão',
  'Por que a empresa existe, em uma frase. Para que ela serve, hoje.',
  'Dá o norte do plano; os objetivos precisam servir à missão.',
  'Entregar carne com segurança e no prazo para o varejo da região.',
  'Escrever uma frase genérica que serviria para qualquer empresa.',
  10),
 ('pe.identidade.visao', 'Identidade', 'Visão',
  'Aonde a empresa quer chegar no horizonte (ex.: até 2030).',
  'Define o destino de longo prazo que os objetivos perseguem.',
  'Ser a referência em cortes nobres no Centro-Oeste até 2030.',
  'Confundir visão (longo prazo) com a meta do ano.',
  11),
 ('pe.identidade.valores', 'Identidade', 'Valores',
  'As atitudes inegociáveis da empresa, em poucas palavras cada.',
  'Guiam as decisões e entram no caderno do planejamento.',
  'Segurança, palavra cumprida, respeito ao produtor.',
  'Listar vinte valores: poucos e verdadeiros valem mais.',
  12),
 ('pe.objetivo.perspectiva', 'Mapa estratégico', 'Perspectiva (BSC)',
  'Em qual das 4 camadas o objetivo entra: Financeira, Clientes, Processos ou Pessoas.',
  'Monta o mapa de causa e efeito: pessoas e processos sustentam clientes e resultado.',
  'Reduzir a quebra de câmara = Processos.',
  'Pôr tudo em Financeira: o mapa precisa das 4 camadas.',
  13),
 ('pe.objetivo.codigo', 'Mapa estratégico', 'Código do objetivo',
  'Um rótulo curto do objetivo (ex.: F1, C2), para ligar causa e efeito.',
  'Facilita desenhar as ligações entre objetivos no mapa.',
  'F1 = aumentar a margem.',
  'Repetir o mesmo código em dois objetivos.',
  14),
 ('pe.kpi.indicador', 'Metas e KPIs', 'Indicador',
  'O indicador do catálogo que mede o objetivo (há sugestões do ramo).',
  'É o número que diz se o objetivo está sendo alcançado.',
  'Rendimento de carcaça %.',
  'Escolher um indicador que não mede aquele objetivo.',
  15),
 ('pe.kpi.linha_base', 'Metas e KPIs', 'Linha de base',
  'Você não preenche: é o valor atual do indicador, calculado dos últimos 12 meses.',
  'Mostra de onde a empresa parte, para a meta fazer sentido.',
  'Rendimento médio dos últimos 12 meses: 51,2%.',
  'Chutar a base em vez de usar o valor calculado.',
  16),
 ('pe.kpi.meta_ano', 'Metas e KPIs', 'Meta do ano',
  'O valor que a empresa quer alcançar no ano do plano.',
  'É desdobrada mês a mês e vira o farol dos painéis.',
  'Chegar a 53% de rendimento em 2027.',
  'Pôr uma meta muito distante da base, sem um caminho claro.',
  17),
 ('pe.kpi.sentido', 'Metas e KPIs', 'Sentido da meta',
  'Se o bom é o número subir (maior), descer (menor) ou ficar estável (neutro).',
  'Define a cor do farol: verde quando vai na direção certa.',
  'Devolução %: menor é melhor.',
  'Marcar "maior" num indicador em que o bom é cair (devolução, quebra).',
  18),
 ('pe.kpi.sazonalidade', 'Metas e KPIs', 'Como dividir a meta no ano',
  'Como a meta anual vira meta de cada mês: pela sazonalidade histórica, linear (igual) ou manual.',
  'Distribui a meta de um jeito realista mês a mês.',
  'Vendas com pico no fim do ano: usar a sazonalidade histórica.',
  'Dividir igual (linear) um indicador bem sazonal.',
  19)
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem)
ON CONFLICT (chave) DO NOTHING;
