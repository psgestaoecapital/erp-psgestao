-- Frota/Ponto do motorista · Repouso diferido por CICLO de motoristas de longa distância
-- Norma: Portaria MTE 2.141/2026 · MTE · 03/12/2026 (DOU extra) · EC 141/2026 · arts. 235-A a 235-G da CLT · RD-107
-- Link oficial: DOU 03/12/2026 edição extra.
--
-- O QUE ESTA FATIA ENTREGA (BANCO; a tela do cadastro e o relatório vêm em PRs separadas — regra CEO 29/11
-- "tela numa PR, banco em outra"):
--   (radar item 1) cadastro do CICLO de viagem do motorista: saída/retorno e dias fora da base;
--   (radar item 2) SALDO de repousos DEVIDOS, CONCEDIDOS e PENDENTES por ciclo (view v_frota_motorista_ciclo_saldo);
--   (radar item 4) campo "CCT/ACT com diferimento" POR EMPRESA (erp_frota_motorista_config).
-- Ficam para PRs seguintes: a tela do cadastro, o alerta/bloqueio no ponto (art. 7º: 235-D sem fracionar nem
--   acumular) e o relatório para fiscalização (radar itens 3 e 5).
--
-- RD-107 (nunca induzir a erro): NADA é calculado em silêncio. O número de repousos DEVIDOS por ciclo depende da
--   apuração da CCT/ACT (art. 6º, I — média de dois dias de repouso a cada sete) e NÃO é cravado: fica NULL ("a
--   confirmar") até o RH informar; o limite de repousos diferíveis (art. 6º, III) é parâmetro por empresa com base
--   legal citada, nunca número fixo no código. O único cálculo é aritmética factual: dias fora da base
--   (data_retorno - data_saida + 1) e a marca de qualificação "mais de 7 dias consecutivos" (art. 5º, §1º, I).
--
-- SEGURANÇA / RD-94.1: ADITIVA — duas TABELAS novas, uma VIEW nova e quatro FUNÇÕES novas. Nenhuma estrutura
--   existente é alterada; nenhum dado de cliente é tocado; nenhuma regra de dinheiro muda. RLS por company_id, sem
--   policy permissiva, REVOKE anon e PUBLIC, GRANT SELECT só a authenticated. A escrita só acontece por funções
--   SECURITY DEFINER que validam a empresa (get_user_company_ids/is_admin), o usuário (auth.uid) e cada id recebido.
--   A view usa security_invoker=true (a RLS das tabelas-base vale por empresa). Idempotente (IF NOT EXISTS, upsert).
-- RD-52: arquivo em supabase/migrations + PR (faixa code-desenvolvedor-3 :45-:54, acima da main).

BEGIN;

-- 1) CONFIG POR EMPRESA (radar item 4) -------------------------------------------------------------------------
--    Só existe diferimento se a CCT/ACT previr (art. 6º). Sem CCT, o ERP só avisa (aviso já na tela de frota).
CREATE TABLE IF NOT EXISTS public.erp_frota_motorista_config (
  company_id                uuid        PRIMARY KEY REFERENCES public.companies(id) ON DELETE CASCADE,
  cct_act_com_diferimento   boolean     NOT NULL DEFAULT false,
  repousos_diferiveis_max   integer,                 -- art. 6º, III (quantidade máxima diferível na CCT). NULL = a confirmar.
  base_legal                text,                    -- referência da cláusula da CCT/ACT que autoriza o diferimento.
  observacao                text,
  atualizado_em             timestamptz NOT NULL DEFAULT now(),
  atualizado_por            uuid,
  CONSTRAINT ck_frota_mot_config_max CHECK (repousos_diferiveis_max IS NULL OR repousos_diferiveis_max >= 0)
);

COMMENT ON TABLE public.erp_frota_motorista_config IS
  'Portaria MTE 2.141/2026 (RD-107): por empresa, se há CCT/ACT com diferimento de repouso por ciclo e o limite de repousos diferíveis (art. 6º). Escrita só via fn_frota_motorista_config_salvar.';
COMMENT ON COLUMN public.erp_frota_motorista_config.repousos_diferiveis_max IS
  'Quantidade máxima de repousos diferíveis prevista na CCT/ACT (art. 6º, III). NULL = a confirmar; nunca cravado.';

ALTER TABLE public.erp_frota_motorista_config ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS frota_mot_config_sel ON public.erp_frota_motorista_config;
CREATE POLICY frota_mot_config_sel
  ON public.erp_frota_motorista_config
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()));

REVOKE ALL ON public.erp_frota_motorista_config FROM anon, PUBLIC;
GRANT SELECT ON public.erp_frota_motorista_config TO authenticated;

-- 2) CICLO DE VIAGEM DO MOTORISTA (radar itens 1 e 2) ----------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.erp_frota_motorista_ciclo (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id           uuid        NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  funcionario_id       uuid        NOT NULL,   -- motorista (colaborador da empresa). Sem FK rígida para servir várias verticais.
  identificacao        text,                   -- rótulo livre da viagem/rota (opcional).
  data_saida           date        NOT NULL,
  data_retorno         date,                   -- NULL = ciclo em aberto (motorista ainda fora da base).
  repousos_devidos     integer,                -- art. 6º, I (média de 2 a cada 7 dias). NULL = a confirmar; nunca cravado.
  repousos_concedidos  integer     NOT NULL DEFAULT 0,
  veiculo_id           uuid,                   -- vínculo opcional ao veículo da frota.
  observacao           text,
  criado_em            timestamptz NOT NULL DEFAULT now(),
  criado_por           uuid,
  atualizado_em        timestamptz NOT NULL DEFAULT now(),
  atualizado_por       uuid,
  CONSTRAINT ck_frota_mot_ciclo_datas      CHECK (data_retorno IS NULL OR data_retorno >= data_saida),
  CONSTRAINT ck_frota_mot_ciclo_devidos    CHECK (repousos_devidos IS NULL OR repousos_devidos >= 0),
  CONSTRAINT ck_frota_mot_ciclo_concedidos CHECK (repousos_concedidos >= 0)
);

COMMENT ON TABLE public.erp_frota_motorista_ciclo IS
  'Portaria MTE 2.141/2026 (RD-107): ciclo de viagem do motorista de longa distância (saída/retorno, dias fora) e o saldo de repousos devidos/concedidos. Escrita só via fn_frota_motorista_ciclo_*.';
COMMENT ON COLUMN public.erp_frota_motorista_ciclo.repousos_devidos IS
  'Repousos devidos no ciclo, apurados pela CCT/ACT (art. 6º, I). NULL = a confirmar; o ERP não apura em silêncio.';

CREATE INDEX IF NOT EXISTS ix_frota_mot_ciclo_empresa_mot
  ON public.erp_frota_motorista_ciclo (company_id, funcionario_id, data_saida DESC);

ALTER TABLE public.erp_frota_motorista_ciclo ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS frota_mot_ciclo_sel ON public.erp_frota_motorista_ciclo;
CREATE POLICY frota_mot_ciclo_sel
  ON public.erp_frota_motorista_ciclo
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()));

REVOKE ALL ON public.erp_frota_motorista_ciclo FROM anon, PUBLIC;
GRANT SELECT ON public.erp_frota_motorista_ciclo TO authenticated;

-- 3) VIEW DO SALDO (radar item 2): devidos, concedidos, pendentes + dias fora + marcas da norma -----------------
--    security_invoker=true: a RLS das tabelas-base (por company_id) vale para quem consulta.
CREATE OR REPLACE VIEW public.v_frota_motorista_ciclo_saldo
WITH (security_invoker = true) AS
SELECT
  c.id,
  c.company_id,
  c.funcionario_id,
  f.nome_completo                                            AS motorista_nome,
  f.matricula                                                AS motorista_matricula,
  f.cargo                                                    AS motorista_cargo,
  c.identificacao,
  c.data_saida,
  c.data_retorno,
  (COALESCE(c.data_retorno, CURRENT_DATE) - c.data_saida + 1)      AS dias_fora,
  ((COALESCE(c.data_retorno, CURRENT_DATE) - c.data_saida + 1) > 7) AS qualifica_diferimento,  -- art. 5º, §1º, I: +7 dias consecutivos.
  (c.data_retorno IS NULL)                                   AS ciclo_aberto,
  c.repousos_devidos,
  c.repousos_concedidos,
  CASE WHEN c.repousos_devidos IS NULL THEN NULL
       ELSE GREATEST(c.repousos_devidos - c.repousos_concedidos, 0) END AS repousos_pendentes,
  -- Alerta de fruição imediata no retorno (art. 6º, IV): o ciclo voltou e ainda há repouso devido sem conceder.
  (c.data_retorno IS NOT NULL
     AND c.repousos_devidos IS NOT NULL
     AND c.repousos_concedidos < c.repousos_devidos)         AS alerta_fruicao_no_retorno,
  c.veiculo_id,
  c.observacao,
  c.criado_em,
  c.atualizado_em
FROM public.erp_frota_motorista_ciclo c
LEFT JOIN public.compliance_funcionarios f
  ON f.id = c.funcionario_id AND f.company_id = c.company_id;

COMMENT ON VIEW public.v_frota_motorista_ciclo_saldo IS
  'Portaria MTE 2.141/2026 (RD-107): saldo de repousos por ciclo (devidos/concedidos/pendentes), dias fora e marcas da norma (qualifica +7 dias; alerta de fruição no retorno). pendentes NULL = devidos a confirmar.';

REVOKE ALL ON public.v_frota_motorista_ciclo_saldo FROM anon, PUBLIC;
REVOKE ALL ON public.v_frota_motorista_ciclo_saldo FROM authenticated;
GRANT SELECT ON public.v_frota_motorista_ciclo_saldo TO authenticated;

-- 4) FUNÇÕES DE ESCRITA/LEITURA (SECURITY DEFINER; validam empresa, usuário e ids) -----------------------------

-- 4a) Config por empresa (upsert).
CREATE OR REPLACE FUNCTION public.fn_frota_motorista_config_salvar(
  p_company_id              uuid,
  p_cct_act_com_diferimento boolean,
  p_repousos_diferiveis_max integer DEFAULT NULL,
  p_base_legal              text    DEFAULT NULL,
  p_observacao              text    DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_usuario');
  END IF;
  IF NOT (p_company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;
  IF p_repousos_diferiveis_max IS NOT NULL AND p_repousos_diferiveis_max < 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'max_invalido');
  END IF;

  INSERT INTO public.erp_frota_motorista_config
    (company_id, cct_act_com_diferimento, repousos_diferiveis_max, base_legal, observacao, atualizado_em, atualizado_por)
  VALUES
    (p_company_id, COALESCE(p_cct_act_com_diferimento, false), p_repousos_diferiveis_max, p_base_legal, p_observacao, now(), v_uid)
  ON CONFLICT (company_id) DO UPDATE SET
    cct_act_com_diferimento = COALESCE(EXCLUDED.cct_act_com_diferimento, false),
    repousos_diferiveis_max = EXCLUDED.repousos_diferiveis_max,
    base_legal              = EXCLUDED.base_legal,
    observacao              = EXCLUDED.observacao,
    atualizado_em           = now(),
    atualizado_por          = v_uid;

  RETURN jsonb_build_object('ok', true, 'company_id', p_company_id);
END;
$function$;

-- 4b) Ciclo (insert/update — RD-98 incluir/editar).
CREATE OR REPLACE FUNCTION public.fn_frota_motorista_ciclo_salvar(
  p_company_id          uuid,
  p_funcionario_id      uuid,
  p_data_saida          date,
  p_data_retorno        date    DEFAULT NULL,
  p_repousos_devidos    integer DEFAULT NULL,
  p_repousos_concedidos integer DEFAULT 0,
  p_identificacao       text    DEFAULT NULL,
  p_veiculo_id          uuid    DEFAULT NULL,
  p_observacao          text    DEFAULT NULL,
  p_id                  uuid    DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_id  uuid;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_usuario');
  END IF;
  IF NOT (p_company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;
  IF p_funcionario_id IS NULL OR p_data_saida IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'dados_obrigatorios');
  END IF;
  IF p_data_retorno IS NOT NULL AND p_data_retorno < p_data_saida THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'retorno_antes_da_saida');
  END IF;
  IF p_repousos_devidos IS NOT NULL AND p_repousos_devidos < 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'devidos_invalido');
  END IF;
  IF COALESCE(p_repousos_concedidos, 0) < 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'concedidos_invalido');
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.erp_frota_motorista_ciclo
      (company_id, funcionario_id, identificacao, data_saida, data_retorno,
       repousos_devidos, repousos_concedidos, veiculo_id, observacao, criado_por, atualizado_por)
    VALUES
      (p_company_id, p_funcionario_id, p_identificacao, p_data_saida, p_data_retorno,
       p_repousos_devidos, COALESCE(p_repousos_concedidos, 0), p_veiculo_id, p_observacao, v_uid, v_uid)
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.erp_frota_motorista_ciclo SET
      funcionario_id      = p_funcionario_id,
      identificacao       = p_identificacao,
      data_saida          = p_data_saida,
      data_retorno        = p_data_retorno,
      repousos_devidos    = p_repousos_devidos,
      repousos_concedidos = COALESCE(p_repousos_concedidos, 0),
      veiculo_id          = p_veiculo_id,
      observacao          = p_observacao,
      atualizado_em       = now(),
      atualizado_por      = v_uid
    WHERE id = p_id AND company_id = p_company_id
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'ciclo_nao_encontrado');
    END IF;
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$function$;

-- 4c) Excluir ciclo (RD-98 excluir).
CREATE OR REPLACE FUNCTION public.fn_frota_motorista_ciclo_excluir(
  p_id         uuid,
  p_company_id uuid
) RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_del uuid;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_usuario');
  END IF;
  IF NOT (p_company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;

  DELETE FROM public.erp_frota_motorista_ciclo
   WHERE id = p_id AND company_id = p_company_id
  RETURNING id INTO v_del;

  IF v_del IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'ciclo_nao_encontrado');
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_del);
END;
$function$;

-- 4d) Listar o saldo por empresa (leitura). SECURITY DEFINER bypassa RLS, então FILTRA pela empresa validada.
CREATE OR REPLACE FUNCTION public.fn_frota_motorista_ciclo_listar(
  p_company_id     uuid,
  p_funcionario_id uuid DEFAULT NULL
) RETURNS SETOF public.v_frota_motorista_ciclo_saldo
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT (p_company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin()) THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT * FROM public.v_frota_motorista_ciclo_saldo s
     WHERE s.company_id = p_company_id
       AND (p_funcionario_id IS NULL OR s.funcionario_id = p_funcionario_id)
     ORDER BY s.data_saida DESC, s.criado_em DESC;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_frota_motorista_config_salvar(uuid, boolean, integer, text, text)        FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_frota_motorista_ciclo_salvar(uuid, uuid, date, date, integer, integer, text, uuid, text, uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_frota_motorista_ciclo_excluir(uuid, uuid)                                FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_frota_motorista_ciclo_listar(uuid, uuid)                                 FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_frota_motorista_config_salvar(uuid, boolean, integer, text, text)        TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_frota_motorista_ciclo_salvar(uuid, uuid, date, date, integer, integer, text, uuid, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_frota_motorista_ciclo_excluir(uuid, uuid)                                TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_frota_motorista_ciclo_listar(uuid, uuid)                                 TO authenticated;

COMMIT;
