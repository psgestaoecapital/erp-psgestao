-- Produção · P4 · UTILIDADES (épico do CEO 07/12). Energia, água, frio, vapor, ar e gás entram no custo do produto.
--   Cadastro: RECURSO (o que se compra: energia em kWh, água em m³…) → MEDIDOR (relógio/hidrômetro, leitura acumulada ou
--   consumo do período; "geral" = o da entrada) → CONSUMIDOR (quem gasta: a sala inteira ou um equipamento ligado a passos).
--   Leitura pelo celular (manual), por planilha CSV (importado) ou por conector (conector, pelo código do medidor).
--   Custo do mês: tarifa × consumo, OU a conta lançada no Gestão Empresarial (contas a pagar do fornecedor, competência do mês)
--   ÷ consumo do medidor geral = tarifa efetiva.
--   Rateio: recurso → consumidor (pelo próprio medidor ou por % fixo) → sala (R$/kg processado na sala) ou passos (R$ por
--   segundo de passo; cada peça paga os segundos do passo) → produto. Alimenta a cascata do P3 (fn__prod_custo_cascata), que
--   hoje mostra "sem dado".
--   Toda a conta no banco; retrato mensal (prod_util_resultado/prod_util_recurso_mes) recalculado por rotina diária (05:10)
--   e pelo botão "Recalcular". A cascata só lê o retrato (sem conta pesada por produto).
-- Depende de (em tempo de execução): P2 (fn__prod_eh_gestor, #8081) e P5 (prod_volume_mes, #8079).
-- Padrão do épico: SECURITY DEFINER + fn_prod_assert_planta + fn__guarda_empresa nas escritas + REVOKE anon; internas fn__*
-- sem EXECUTE para usuário; autoria por auth.uid().

-- ============================================================================================================
-- 1) Tabelas
-- ============================================================================================================
CREATE TABLE IF NOT EXISTS public.prod_util_recurso (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  plant_id         uuid NOT NULL REFERENCES public.industrial_plants(id) ON DELETE CASCADE,
  nome             text NOT NULL CHECK (length(btrim(nome)) BETWEEN 2 AND 80),
  tipo             text NOT NULL DEFAULT 'energia' CHECK (tipo IN ('energia','agua','frio','vapor','ar','gas','outro')),
  unidade          text NOT NULL DEFAULT 'kWh' CHECK (length(btrim(unidade)) BETWEEN 1 AND 12),
  custo_fonte      text NOT NULL DEFAULT 'tarifa' CHECK (custo_fonte IN ('tarifa','conta_ge')),
  tarifa           numeric CHECK (tarifa IS NULL OR tarifa >= 0),
  ge_fornecedor_id uuid,
  ge_fornecedor_nome text,
  excluido_em      timestamptz,
  excluido_por     uuid,
  criado_por       uuid,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_prod_util_recurso_nome ON public.prod_util_recurso (company_id, plant_id, lower(btrim(nome))) WHERE excluido_em IS NULL;

CREATE TABLE IF NOT EXISTS public.prod_util_medidor (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  plant_id       uuid NOT NULL REFERENCES public.industrial_plants(id) ON DELETE CASCADE,
  recurso_id     uuid NOT NULL REFERENCES public.prod_util_recurso(id) ON DELETE CASCADE,
  nome           text NOT NULL CHECK (length(btrim(nome)) BETWEEN 2 AND 80),
  codigo_externo text,
  leitura_tipo   text NOT NULL DEFAULT 'acumulado' CHECK (leitura_tipo IN ('acumulado','consumo')),
  geral          boolean NOT NULL DEFAULT false,
  fator          numeric NOT NULL DEFAULT 1 CHECK (fator > 0),
  excluido_em    timestamptz,
  excluido_por   uuid,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_prod_util_medidor_recurso ON public.prod_util_medidor (recurso_id) WHERE excluido_em IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_prod_util_medidor_codigo ON public.prod_util_medidor (company_id, lower(btrim(codigo_externo)))
  WHERE excluido_em IS NULL AND codigo_externo IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.prod_util_consumidor (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  plant_id    uuid NOT NULL REFERENCES public.industrial_plants(id) ON DELETE CASCADE,
  recurso_id  uuid NOT NULL REFERENCES public.prod_util_recurso(id) ON DELETE CASCADE,
  nome        text NOT NULL CHECK (length(btrim(nome)) BETWEEN 2 AND 80),
  medidor_id  uuid REFERENCES public.prod_util_medidor(id) ON DELETE SET NULL,
  pct_fixo    numeric CHECK (pct_fixo IS NULL OR (pct_fixo > 0 AND pct_fixo <= 100)),
  alocacao    text NOT NULL DEFAULT 'sala' CHECK (alocacao IN ('sala','passos')),
  setor_id    uuid REFERENCES public.prod_setor(id) ON DELETE SET NULL,
  excluido_em timestamptz,
  excluido_por uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_prod_util_consumidor_recurso ON public.prod_util_consumidor (recurso_id) WHERE excluido_em IS NULL;

CREATE TABLE IF NOT EXISTS public.prod_util_consumidor_passo (
  consumidor_id uuid NOT NULL REFERENCES public.prod_util_consumidor(id) ON DELETE CASCADE,
  passo_id      uuid NOT NULL REFERENCES public.prod_passo(id) ON DELETE CASCADE,
  company_id    uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  PRIMARY KEY (consumidor_id, passo_id)
);
CREATE INDEX IF NOT EXISTS ix_prod_util_consumidor_passo_passo ON public.prod_util_consumidor_passo (passo_id);

CREATE TABLE IF NOT EXISTS public.prod_util_leitura (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  plant_id     uuid NOT NULL REFERENCES public.industrial_plants(id) ON DELETE CASCADE,
  medidor_id   uuid NOT NULL REFERENCES public.prod_util_medidor(id) ON DELETE CASCADE,
  lido_em      date NOT NULL,
  valor        numeric NOT NULL CHECK (valor >= 0),
  origem       text NOT NULL DEFAULT 'manual' CHECK (origem IN ('manual','importado','conector')),
  observacao   text,
  lido_por     uuid,
  excluida_em  timestamptz,
  excluida_por uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_prod_util_leitura_dia ON public.prod_util_leitura (medidor_id, lido_em) WHERE excluida_em IS NULL;

-- retrato mensal (o que a cascata e a tela leem)
CREATE TABLE IF NOT EXISTS public.prod_util_recurso_mes (
  recurso_id          uuid NOT NULL REFERENCES public.prod_util_recurso(id) ON DELETE CASCADE,
  competencia         date NOT NULL CHECK (competencia = date_trunc('month', competencia)::date),
  company_id          uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  plant_id            uuid NOT NULL REFERENCES public.industrial_plants(id) ON DELETE CASCADE,
  consumo_total       numeric,
  custo_total         numeric,
  tarifa_efetiva      numeric,
  custo_fonte         text,
  consumo_rateado     numeric,
  consumo_nao_rateado numeric,
  pendencias          jsonb NOT NULL DEFAULT '[]'::jsonb,
  calculado_em        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (recurso_id, competencia)
);

CREATE TABLE IF NOT EXISTS public.prod_util_resultado (
  consumidor_id uuid NOT NULL REFERENCES public.prod_util_consumidor(id) ON DELETE CASCADE,
  competencia   date NOT NULL CHECK (competencia = date_trunc('month', competencia)::date),
  company_id    uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  plant_id      uuid NOT NULL REFERENCES public.industrial_plants(id) ON DELETE CASCADE,
  recurso_id    uuid NOT NULL REFERENCES public.prod_util_recurso(id) ON DELETE CASCADE,
  consumo       numeric,
  custo         numeric,
  base          text NOT NULL CHECK (base IN ('kg','seg')),
  base_qtd      numeric,
  rs_por_base   numeric,
  pendencia     text,
  calculado_em  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (consumidor_id, competencia)
);
CREATE INDEX IF NOT EXISTS ix_prod_util_resultado_planta ON public.prod_util_resultado (company_id, plant_id, competencia);

-- RLS: leitura por empresa; escrita só pelas RPCs (SECURITY DEFINER)
ALTER TABLE public.prod_util_recurso ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS prod_util_recurso_sel ON public.prod_util_recurso;
CREATE POLICY prod_util_recurso_sel ON public.prod_util_recurso FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
ALTER TABLE public.prod_util_medidor ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS prod_util_medidor_sel ON public.prod_util_medidor;
CREATE POLICY prod_util_medidor_sel ON public.prod_util_medidor FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
ALTER TABLE public.prod_util_consumidor ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS prod_util_consumidor_sel ON public.prod_util_consumidor;
CREATE POLICY prod_util_consumidor_sel ON public.prod_util_consumidor FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
ALTER TABLE public.prod_util_consumidor_passo ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS prod_util_consumidor_passo_sel ON public.prod_util_consumidor_passo;
CREATE POLICY prod_util_consumidor_passo_sel ON public.prod_util_consumidor_passo FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
ALTER TABLE public.prod_util_leitura ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS prod_util_leitura_sel ON public.prod_util_leitura;
CREATE POLICY prod_util_leitura_sel ON public.prod_util_leitura FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
ALTER TABLE public.prod_util_recurso_mes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS prod_util_recurso_mes_sel ON public.prod_util_recurso_mes;
CREATE POLICY prod_util_recurso_mes_sel ON public.prod_util_recurso_mes FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
ALTER TABLE public.prod_util_resultado ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS prod_util_resultado_sel ON public.prod_util_resultado;
CREATE POLICY prod_util_resultado_sel ON public.prod_util_resultado FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
REVOKE ALL ON public.prod_util_recurso FROM PUBLIC, anon;
REVOKE ALL ON public.prod_util_medidor FROM PUBLIC, anon;
REVOKE ALL ON public.prod_util_consumidor FROM PUBLIC, anon;
REVOKE ALL ON public.prod_util_consumidor_passo FROM PUBLIC, anon;
REVOKE ALL ON public.prod_util_leitura FROM PUBLIC, anon;
REVOKE ALL ON public.prod_util_recurso_mes FROM PUBLIC, anon;
REVOKE ALL ON public.prod_util_resultado FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.prod_util_recurso FROM authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.prod_util_medidor FROM authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.prod_util_consumidor FROM authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.prod_util_consumidor_passo FROM authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.prod_util_leitura FROM authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.prod_util_recurso_mes FROM authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.prod_util_resultado FROM authenticated;
GRANT SELECT ON public.prod_util_recurso, public.prod_util_medidor, public.prod_util_consumidor, public.prod_util_consumidor_passo,
  public.prod_util_leitura, public.prod_util_recurso_mes, public.prod_util_resultado TO authenticated;

-- ============================================================================================================
-- 2) Contas internas (sem EXECUTE para usuário)
-- ============================================================================================================

-- 2.1) Consumo de um medidor no mês. Acumulado: última leitura até o fim do mês − última antes do mês (sem leitura anterior,
--      a primeira do mês serve de base e o consumo fica "parcial"). Consumo: soma das leituras do mês. × fator do medidor.
CREATE OR REPLACE FUNCTION public.fn__prod_util_consumo_medidor(p_medidor_id uuid, p_competencia date)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE
  v_ini date := date_trunc('month', p_competencia)::date; v_fim date; m record;
  v_ant numeric; v_ult numeric; v_pri numeric; v_n int; v_soma numeric;
BEGIN
  v_fim := (v_ini + interval '1 month')::date;
  SELECT * INTO m FROM prod_util_medidor WHERE id = p_medidor_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('consumo', NULL, 'leituras', 0); END IF;
  SELECT count(*), sum(valor) INTO v_n, v_soma FROM prod_util_leitura
   WHERE medidor_id = p_medidor_id AND excluida_em IS NULL AND lido_em >= v_ini AND lido_em < v_fim;
  IF m.leitura_tipo = 'consumo' THEN
    RETURN jsonb_build_object('consumo', CASE WHEN v_n > 0 THEN round(v_soma * m.fator, 3) END, 'leituras', v_n, 'parcial', false);
  END IF;
  SELECT valor INTO v_ant FROM prod_util_leitura WHERE medidor_id = p_medidor_id AND excluida_em IS NULL AND lido_em < v_ini ORDER BY lido_em DESC LIMIT 1;
  SELECT valor INTO v_ult FROM prod_util_leitura WHERE medidor_id = p_medidor_id AND excluida_em IS NULL AND lido_em >= v_ini AND lido_em < v_fim ORDER BY lido_em DESC LIMIT 1;
  SELECT valor INTO v_pri FROM prod_util_leitura WHERE medidor_id = p_medidor_id AND excluida_em IS NULL AND lido_em >= v_ini AND lido_em < v_fim ORDER BY lido_em LIMIT 1;
  IF v_ult IS NULL THEN RETURN jsonb_build_object('consumo', NULL, 'leituras', 0, 'parcial', false); END IF;
  IF v_ant IS NOT NULL THEN
    RETURN jsonb_build_object('consumo', round(GREATEST(v_ult - v_ant, 0) * m.fator, 3), 'leituras', v_n, 'parcial', false);
  END IF;
  IF v_n >= 2 THEN
    RETURN jsonb_build_object('consumo', round(GREATEST(v_ult - v_pri, 0) * m.fator, 3), 'leituras', v_n, 'parcial', true);
  END IF;
  RETURN jsonb_build_object('consumo', NULL, 'leituras', v_n, 'parcial', true);
END $fn$;
REVOKE ALL ON FUNCTION public.fn__prod_util_consumo_medidor(uuid, date) FROM PUBLIC, anon, authenticated;

-- 2.2) Calcula o mês de uma planta e grava o retrato. Devolve o resumo.
CREATE OR REPLACE FUNCTION public.fn__prod_util_calcular(p_company_id uuid, p_plant_id uuid, p_competencia date)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE
  v_comp date := date_trunc('month', COALESCE(p_competencia, current_date))::date;
  v_fim date; r record; k record; v_cons_total numeric; v_custo numeric; v_tarifa numeric; v_pend jsonb; v_tem_geral boolean;
  v_cons numeric; v_rateado numeric; v_base numeric; v_n int := 0; v_vol boolean;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  v_fim := (v_comp + interval '1 month')::date;
  v_vol := to_regclass('public.prod_volume_mes') IS NOT NULL;
  DELETE FROM prod_util_resultado WHERE company_id = p_company_id AND plant_id = p_plant_id AND competencia = v_comp;
  DELETE FROM prod_util_recurso_mes WHERE company_id = p_company_id AND plant_id = p_plant_id AND competencia = v_comp;

  FOR r IN SELECT * FROM prod_util_recurso WHERE company_id = p_company_id AND plant_id = p_plant_id AND excluido_em IS NULL LOOP
    v_pend := '[]'::jsonb;
    -- consumo total: medidor(es) geral(is); sem geral, a soma de todos os medidores do recurso
    SELECT bool_or(geral) INTO v_tem_geral FROM prod_util_medidor WHERE recurso_id = r.id AND excluido_em IS NULL;
    SELECT sum((public.fn__prod_util_consumo_medidor(md.id, v_comp)->>'consumo')::numeric) INTO v_cons_total
      FROM prod_util_medidor md WHERE md.recurso_id = r.id AND md.excluido_em IS NULL AND (md.geral OR NOT COALESCE(v_tem_geral, false));
    IF v_cons_total IS NULL THEN v_pend := v_pend || to_jsonb('sem_leitura'::text); END IF;

    -- custo do mês: tarifa × consumo, ou a conta do fornecedor no GE (competência do mês) ÷ consumo
    IF r.custo_fonte = 'conta_ge' THEN
      SELECT sum(p.valor) INTO v_custo FROM erp_pagar p
       WHERE p.company_id = p_company_id AND p.deleted_at IS NULL AND p.fornecedor_id = r.ge_fornecedor_id
         AND COALESCE(p.status, '') NOT IN ('cancelado','cancelada','estornado')
         AND COALESCE(p.data_competencia, p.data_emissao, p.data_vencimento) >= v_comp
         AND COALESCE(p.data_competencia, p.data_emissao, p.data_vencimento) < v_fim;
      IF r.ge_fornecedor_id IS NULL THEN v_pend := v_pend || to_jsonb('sem_fornecedor'::text);
      ELSIF v_custo IS NULL THEN v_pend := v_pend || to_jsonb('sem_conta_no_mes'::text); END IF;
      v_tarifa := CASE WHEN v_cons_total > 0 THEN v_custo / v_cons_total END;
    ELSE
      v_tarifa := r.tarifa;
      IF v_tarifa IS NULL THEN v_pend := v_pend || to_jsonb('sem_tarifa'::text); END IF;
      v_custo := v_cons_total * v_tarifa;
    END IF;

    -- consumidores: pelo próprio medidor ou pelo % fixo do total
    v_rateado := 0;
    FOR k IN SELECT * FROM prod_util_consumidor WHERE recurso_id = r.id AND excluido_em IS NULL LOOP
      v_cons := CASE WHEN k.medidor_id IS NOT NULL THEN (public.fn__prod_util_consumo_medidor(k.medidor_id, v_comp)->>'consumo')::numeric
                     WHEN k.pct_fixo IS NOT NULL THEN v_cons_total * k.pct_fixo / 100.0 END;
      v_rateado := v_rateado + COALESCE(v_cons, 0);
      IF k.alocacao = 'sala' THEN
        -- kg que passou pela sala no mês: peças das origens montadas na sala × kg por peça da origem
        IF v_vol AND k.setor_id IS NOT NULL THEN
          EXECUTE $q$
            SELECT sum(v.pecas * COALESCE(mo.kg_peca_manual, (public.fn__prod_kg_por_peca($1, $2, mo.origem_produto_id)->>'valor')::numeric))
              FROM prod_montagem_origem mo
              JOIN prod_volume_mes v ON v.company_id = mo.company_id AND v.plant_id = mo.plant_id AND v.produto_id = mo.origem_produto_id
                                    AND v.competencia = $3 AND v.tipo = 'entrada'
             WHERE mo.company_id = $1 AND mo.plant_id = $2 AND mo.setor_id = $4 $q$
            INTO v_base USING p_company_id, p_plant_id, v_comp, k.setor_id;
        ELSE v_base := NULL; END IF;
        INSERT INTO prod_util_resultado (consumidor_id, competencia, company_id, plant_id, recurso_id, consumo, custo, base, base_qtd, rs_por_base, pendencia)
        VALUES (k.id, v_comp, p_company_id, p_plant_id, r.id, round(v_cons, 3), round(v_cons * v_tarifa, 2), 'kg', round(v_base, 3),
                CASE WHEN v_base > 0 AND v_tarifa IS NOT NULL AND v_cons IS NOT NULL THEN round(v_cons * v_tarifa / v_base, 6) END,
                CASE WHEN v_cons IS NULL THEN 'sem_consumo' WHEN v_tarifa IS NULL THEN 'sem_custo' WHEN k.setor_id IS NULL THEN 'sem_sala'
                     WHEN NOT v_vol OR v_base IS NULL OR v_base = 0 THEN 'sem_volume' END);
      ELSE
        -- segundos de passo no mês: Σ (s por peça × peças do mês). Comum = entrada da origem; próprio = saída do produto ×
        -- a parte da origem (entrada da origem ÷ entrada de todas as origens do produto; sem volume, partes iguais), como no BI.
        IF v_vol THEN
          EXECUTE $q$
            SELECT sum(pa.seg_por_peca * CASE WHEN pa.produto_id IS NULL THEN ve.pecas
                     ELSE vs.pecas * COALESCE(ve.pecas / NULLIF(o.entrada_total, 0), 1.0 / NULLIF(o.n_origens, 0)) END)
              FROM prod_util_consumidor_passo cp JOIN prod_passo pa ON pa.id = cp.passo_id AND pa.excluido_em IS NULL
              LEFT JOIN prod_volume_mes ve ON ve.company_id = pa.company_id AND ve.plant_id = pa.plant_id AND ve.produto_id = pa.origem_produto_id
                                          AND ve.competencia = $2 AND ve.tipo = 'entrada'
              LEFT JOIN prod_volume_mes vs ON vs.company_id = pa.company_id AND vs.plant_id = pa.plant_id AND vs.produto_id = pa.produto_id
                                          AND vs.competencia = $2 AND vs.tipo = 'saida'
              LEFT JOIN LATERAL (
                SELECT count(*) AS n_origens, sum(v2.pecas) AS entrada_total
                  FROM prod_estrutura e
                  LEFT JOIN prod_volume_mes v2 ON v2.company_id = e.company_id AND v2.plant_id = e.plant_id AND v2.produto_id = e.origem_produto_id
                                              AND v2.competencia = $2 AND v2.tipo = 'entrada'
                 WHERE e.company_id = pa.company_id AND e.plant_id = pa.plant_id AND e.produto_id = pa.produto_id AND e.ativo) o ON pa.produto_id IS NOT NULL
             WHERE cp.consumidor_id = $1 $q$
            INTO v_base USING k.id, v_comp;
        ELSE v_base := NULL; END IF;
        INSERT INTO prod_util_resultado (consumidor_id, competencia, company_id, plant_id, recurso_id, consumo, custo, base, base_qtd, rs_por_base, pendencia)
        VALUES (k.id, v_comp, p_company_id, p_plant_id, r.id, round(v_cons, 3), round(v_cons * v_tarifa, 2), 'seg', round(v_base, 1),
                CASE WHEN v_base > 0 AND v_tarifa IS NOT NULL AND v_cons IS NOT NULL THEN round(v_cons * v_tarifa / v_base, 8) END,
                CASE WHEN v_cons IS NULL THEN 'sem_consumo' WHEN v_tarifa IS NULL THEN 'sem_custo'
                     WHEN NOT EXISTS (SELECT 1 FROM prod_util_consumidor_passo WHERE consumidor_id = k.id) THEN 'sem_passos'
                     WHEN NOT v_vol OR v_base IS NULL OR v_base = 0 THEN 'sem_volume' END);
      END IF;
      v_n := v_n + 1;
    END LOOP;

    INSERT INTO prod_util_recurso_mes (recurso_id, competencia, company_id, plant_id, consumo_total, custo_total, tarifa_efetiva, custo_fonte,
                                       consumo_rateado, consumo_nao_rateado, pendencias)
    VALUES (r.id, v_comp, p_company_id, p_plant_id, round(v_cons_total, 3), round(v_custo, 2), round(v_tarifa, 6), r.custo_fonte,
            round(v_rateado, 3), CASE WHEN v_cons_total IS NOT NULL THEN round(GREATEST(v_cons_total - v_rateado, 0), 3) END, v_pend);
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'competencia', v_comp, 'consumidores', v_n);
END $fn$;
REVOKE ALL ON FUNCTION public.fn__prod_util_calcular(uuid, uuid, date) FROM PUBLIC, anon, authenticated;

-- 2.3) Rotina diária: mês atual e anterior de toda planta com recurso cadastrado
CREATE OR REPLACE FUNCTION public.fn__prod_util_rotina()
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE r record; n int := 0;
BEGIN
  FOR r IN SELECT DISTINCT company_id, plant_id FROM prod_util_recurso WHERE excluido_em IS NULL LOOP
    BEGIN
      PERFORM public.fn__prod_util_calcular(r.company_id, r.plant_id, (date_trunc('month', current_date) - interval '1 month')::date);
      PERFORM public.fn__prod_util_calcular(r.company_id, r.plant_id, date_trunc('month', current_date)::date);
      n := n + 1;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'prod utilidades: planta % falhou: %', r.plant_id, SQLERRM;
    END;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'plantas', n);
END $fn$;
REVOKE ALL ON FUNCTION public.fn__prod_util_rotina() FROM PUBLIC, anon, authenticated;

-- 2.4) Utilidades de uma origem para um produto (lê o retrato; usa o mês pedido ou o último calculado antes dele)
--      sala: R$/kg da sala da origem. passos: s por peça × R$/s de cada consumidor ligado ao passo (comum × fator da origem).
CREATE OR REPLACE FUNCTION public.fn__prod_util_origem(p_company_id uuid, p_plant_id uuid, p_origem jsonb, p_kg numeric, p_competencia date)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_comp date; v_setor uuid; v_sala numeric; v_passos_peca numeric; v_fator numeric; v_tem boolean;
BEGIN
  SELECT EXISTS (SELECT 1 FROM prod_util_recurso WHERE company_id = p_company_id AND plant_id = p_plant_id AND excluido_em IS NULL) INTO v_tem;
  IF NOT v_tem THEN RETURN jsonb_build_object('rs_kg', NULL, 'pendencia', 'sem_utilidades'); END IF;
  SELECT max(competencia) INTO v_comp FROM prod_util_resultado
   WHERE company_id = p_company_id AND plant_id = p_plant_id AND competencia <= date_trunc('month', p_competencia)::date AND rs_por_base IS NOT NULL;
  IF v_comp IS NULL THEN RETURN jsonb_build_object('rs_kg', NULL, 'pendencia', 'utilidades_sem_leitura'); END IF;
  SELECT mo.setor_id INTO v_setor FROM prod_montagem_origem mo
   WHERE mo.company_id = p_company_id AND mo.plant_id = p_plant_id AND mo.origem_produto_id = (p_origem->>'origem_produto_id')::uuid;
  SELECT sum(u.rs_por_base) INTO v_sala FROM prod_util_resultado u JOIN prod_util_consumidor k ON k.id = u.consumidor_id
   WHERE u.company_id = p_company_id AND u.plant_id = p_plant_id AND u.competencia = v_comp AND u.base = 'kg' AND k.setor_id = v_setor;
  v_fator := (p_origem->>'fator_comum')::numeric;
  SELECT sum((p->>'seg_por_peca')::numeric * u.rs_por_base * CASE WHEN (p->>'comum')::boolean THEN COALESCE(v_fator, 0) ELSE 1 END)
    INTO v_passos_peca
    FROM jsonb_array_elements(p_origem->'passos') p
    JOIN prod_util_consumidor_passo cp ON cp.passo_id = (p->>'id')::uuid
    JOIN prod_util_resultado u ON u.consumidor_id = cp.consumidor_id AND u.competencia = v_comp AND u.base = 'seg'
   WHERE (p->>'seg_por_peca') IS NOT NULL;
  RETURN jsonb_build_object(
    'rs_kg', round(COALESCE(v_sala, 0) + CASE WHEN p_kg > 0 THEN COALESCE(v_passos_peca, 0) / p_kg ELSE 0 END, 4),
    'sala_rs_kg', round(v_sala, 4), 'passos_rs_kg', CASE WHEN p_kg > 0 THEN round(v_passos_peca / p_kg, 4) END,
    'competencia', v_comp,
    'pendencia', CASE WHEN v_comp < date_trunc('month', p_competencia)::date THEN 'utilidades_mes_anterior' END);
END $fn$;
REVOKE ALL ON FUNCTION public.fn__prod_util_origem(uuid, uuid, jsonb, numeric, date) FROM PUBLIC, anon, authenticated;

-- 2.5) Cascata do P3 agora com utilidades (mesmo corpo da 20261209190245, só o bloco de utilidades muda)
CREATE OR REPLACE FUNCTION public.fn__prod_custo_cascata(p_company_id uuid, p_plant_id uuid, p_produto_id uuid, p_competencia date DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_mo jsonb; v_kg numeric; o jsonb; v_out jsonb := '[]'::jsonb; v_mp_kg_origem numeric; v_mp numeric; v_mo_kg numeric;
  v_util numeric; v_total numeric; v_caro jsonb; v_pend jsonb; v_uj jsonb;
BEGIN
  v_mo := public.fn__prod_custo_produto(p_company_id, p_plant_id, p_produto_id, p_competencia);
  v_kg := (v_mo->>'kg_peca')::numeric;
  FOR o IN SELECT * FROM jsonb_array_elements(v_mo->'origens') LOOP
    SELECT mo.custo_mp_kg INTO v_mp_kg_origem FROM prod_montagem_origem mo
     WHERE mo.company_id = p_company_id AND mo.plant_id = p_plant_id AND mo.origem_produto_id = (o->>'origem_produto_id')::uuid;
    -- MP por kg do corte: o kg da origem se espalha pelo kg que sai dela (divisão pelo peso)
    v_mp := CASE WHEN v_mp_kg_origem IS NOT NULL AND (o->>'soma_rendimento_pct')::numeric > 0
                 THEN round(v_mp_kg_origem / ((o->>'soma_rendimento_pct')::numeric / 100.0), 4) END;
    v_mo_kg := (o->>'mo_rs_kg')::numeric;
    -- P4: utilidades da origem (sala + passos ligados a equipamento), do retrato mensal
    v_uj := public.fn__prod_util_origem(p_company_id, p_plant_id, o, v_kg, (v_mo->>'competencia')::date);
    v_util := (v_uj->>'rs_kg')::numeric;
    v_total := COALESCE(v_mp, 0) + COALESCE(v_mo_kg, 0) + COALESCE(v_util, 0);
    -- passo mais caro, em R$/kg do corte
    SELECT p || jsonb_build_object('rs_kg', round((p->>'custo_peca')::numeric / v_kg, 4)) INTO v_caro
      FROM jsonb_array_elements(o->'passos') p
     WHERE (p->>'custo_peca') IS NOT NULL AND (p->>'custo_peca')::numeric > 0 AND v_kg > 0
     ORDER BY (p->>'custo_peca')::numeric DESC LIMIT 1;
    v_pend := COALESCE(o->'pendencias', '[]'::jsonb);
    IF v_mp IS NULL THEN v_pend := v_pend || to_jsonb('sem_custo_mp'::text); END IF;
    IF (v_uj->>'pendencia') IS NOT NULL THEN v_pend := v_pend || to_jsonb(v_uj->>'pendencia'); END IF;
    v_out := v_out || (o || jsonb_build_object(
      'custo_mp_kg_origem', v_mp_kg_origem, 'mp_rs_kg', v_mp, 'mo_rs_kg', v_mo_kg, 'utilidades_rs_kg', v_util,
      'utilidades', v_uj,
      'total_rs_kg', round(v_total, 4), 'total_completo', v_mp IS NOT NULL AND v_mo_kg IS NOT NULL AND v_util IS NOT NULL,
      'passo_mais_caro', v_caro,
      'passos', (SELECT COALESCE(jsonb_agg(p || jsonb_build_object('rs_kg', CASE WHEN v_kg > 0 AND (p->>'custo_peca') IS NOT NULL
                                                                            THEN round((p->>'custo_peca')::numeric / v_kg, 4) END)), '[]'::jsonb)
                   FROM jsonb_array_elements(o->'passos') p),
      'pendencias', (SELECT COALESCE(jsonb_agg(DISTINCT x), '[]'::jsonb) FROM jsonb_array_elements_text(v_pend) x)));
  END LOOP;
  RETURN v_mo || jsonb_build_object('origens', v_out);
END $fn$;
REVOKE ALL ON FUNCTION public.fn__prod_custo_cascata(uuid, uuid, uuid, date) FROM PUBLIC, anon, authenticated;

-- ============================================================================================================
-- 3) RPCs da tela Utilidades (guarda de planta; cadastro só gestor; leitura qualquer pessoa da empresa)
-- ============================================================================================================

-- 3.1) Tudo da tela num chamado: recursos, medidores (última leitura e consumo do mês), consumidores (resultado do mês),
--      salas e passos para ligar, e os meses já calculados.
CREATE OR REPLACE FUNCTION public.fn_prod_util_painel(p_company_id uuid, p_plant_id uuid, p_competencia date DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_comp date := date_trunc('month', COALESCE(p_competencia, current_date))::date; v_rec jsonb; v_salas jsonb; v_passos jsonb; v_meses jsonb;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', r.id, 'nome', r.nome, 'tipo', r.tipo, 'unidade', r.unidade, 'custo_fonte', r.custo_fonte, 'tarifa', r.tarifa,
      'ge_fornecedor_id', r.ge_fornecedor_id, 'ge_fornecedor_nome', r.ge_fornecedor_nome,
      'mes', (SELECT to_jsonb(m) - 'company_id' - 'plant_id' FROM prod_util_recurso_mes m WHERE m.recurso_id = r.id AND m.competencia = v_comp),
      'medidores', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', md.id, 'nome', md.nome, 'codigo_externo', md.codigo_externo,
                      'leitura_tipo', md.leitura_tipo, 'geral', md.geral, 'fator', md.fator,
                      'consumo_mes', public.fn__prod_util_consumo_medidor(md.id, v_comp),
                      'ultima', (SELECT jsonb_build_object('id', l.id, 'lido_em', l.lido_em, 'valor', l.valor, 'origem', l.origem, 'minha', l.lido_por = auth.uid())
                                   FROM prod_util_leitura l WHERE l.medidor_id = md.id AND l.excluida_em IS NULL ORDER BY l.lido_em DESC LIMIT 1))
                      ORDER BY md.geral DESC, md.nome), '[]'::jsonb)
                      FROM prod_util_medidor md WHERE md.recurso_id = r.id AND md.excluido_em IS NULL),
      'consumidores', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', k.id, 'nome', k.nome, 'medidor_id', k.medidor_id, 'pct_fixo', k.pct_fixo,
                      'alocacao', k.alocacao, 'setor_id', k.setor_id,
                      'passos', (SELECT COALESCE(jsonb_agg(cp.passo_id), '[]'::jsonb) FROM prod_util_consumidor_passo cp WHERE cp.consumidor_id = k.id),
                      'resultado', (SELECT to_jsonb(u) - 'company_id' - 'plant_id' FROM prod_util_resultado u WHERE u.consumidor_id = k.id AND u.competencia = v_comp))
                      ORDER BY k.nome), '[]'::jsonb)
                      FROM prod_util_consumidor k WHERE k.recurso_id = r.id AND k.excluido_em IS NULL))
      ORDER BY r.nome), '[]'::jsonb) INTO v_rec
    FROM prod_util_recurso r WHERE r.company_id = p_company_id AND r.plant_id = p_plant_id AND r.excluido_em IS NULL;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', s.id, 'nome', s.nome) ORDER BY s.ordem NULLS LAST, s.nome), '[]'::jsonb) INTO v_salas
    FROM prod_setor s WHERE s.company_id = p_company_id AND s.plant_id = p_plant_id AND COALESCE(s.ativo, true);
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', pa.id, 'nome', pa.nome, 'origem_codigo', op.codigo, 'produto', pp.nome, 'comum', pa.produto_id IS NULL)
           ORDER BY op.codigo, (pa.produto_id IS NOT NULL), pp.nome NULLS FIRST, pa.ordem), '[]'::jsonb) INTO v_passos
    FROM prod_passo pa JOIN prod_produto op ON op.id = pa.origem_produto_id LEFT JOIN prod_produto pp ON pp.id = pa.produto_id
   WHERE pa.company_id = p_company_id AND pa.plant_id = p_plant_id AND pa.excluido_em IS NULL;
  SELECT COALESCE(jsonb_agg(DISTINCT m.competencia), '[]'::jsonb) INTO v_meses
    FROM prod_util_recurso_mes m WHERE m.company_id = p_company_id AND m.plant_id = p_plant_id;
  RETURN jsonb_build_object('ok', true, 'competencia', v_comp, 'gestor', public.fn__prod_eh_gestor(p_company_id),
    'recursos', v_rec, 'salas', v_salas, 'passos', v_passos, 'meses', v_meses);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_util_painel(uuid, uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_util_painel(uuid, uuid, date) TO authenticated, service_role;

-- 3.2) Recurso: incluir/editar (p_dados com id para editar). Só gestor.
CREATE OR REPLACE FUNCTION public.fn_prod_util_recurso_salvar(p_company_id uuid, p_plant_id uuid, p_dados jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_id uuid := NULLIF(p_dados->>'id', '')::uuid; v_nome text := btrim(COALESCE(p_dados->>'nome', ''));
  v_fonte text := COALESCE(NULLIF(p_dados->>'custo_fonte', ''), 'tarifa'); v_tarifa numeric := NULLIF(p_dados->>'tarifa', '')::numeric;
  v_forn uuid := NULLIF(p_dados->>'ge_fornecedor_id', '')::uuid; v_forn_nome text;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF NOT public.fn__prod_eh_gestor(p_company_id) THEN RETURN jsonb_build_object('ok', false, 'erro', 'Só gestor de produção, supervisor ou MASTER cadastra utilidades.'); END IF;
  IF length(v_nome) < 2 THEN RETURN jsonb_build_object('ok', false, 'erro', 'Dê um nome ao recurso (ex.: Energia elétrica).'); END IF;
  IF v_fonte NOT IN ('tarifa','conta_ge') THEN RETURN jsonb_build_object('ok', false, 'erro', 'Escolha como sai o custo: tarifa ou conta lançada.'); END IF;
  IF v_tarifa IS NOT NULL AND v_tarifa < 0 THEN RETURN jsonb_build_object('ok', false, 'erro', 'A tarifa não pode ser negativa.'); END IF;
  IF v_fonte = 'conta_ge' AND v_forn IS NOT NULL THEN
    SELECT max(fornecedor_nome) INTO v_forn_nome FROM erp_pagar WHERE company_id = p_company_id AND fornecedor_id = v_forn AND deleted_at IS NULL;
    IF v_forn_nome IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Fornecedor sem conta lançada nesta empresa.'); END IF;
  END IF;
  IF v_id IS NULL THEN
    INSERT INTO prod_util_recurso (company_id, plant_id, nome, tipo, unidade, custo_fonte, tarifa, ge_fornecedor_id, ge_fornecedor_nome, criado_por)
    VALUES (p_company_id, p_plant_id, v_nome, COALESCE(NULLIF(p_dados->>'tipo', ''), 'energia'), COALESCE(NULLIF(btrim(p_dados->>'unidade'), ''), 'kWh'),
            v_fonte, v_tarifa, CASE WHEN v_fonte = 'conta_ge' THEN v_forn END, CASE WHEN v_fonte = 'conta_ge' THEN v_forn_nome END, auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE prod_util_recurso SET nome = v_nome, tipo = COALESCE(NULLIF(p_dados->>'tipo', ''), tipo), unidade = COALESCE(NULLIF(btrim(p_dados->>'unidade'), ''), unidade),
           custo_fonte = v_fonte, tarifa = v_tarifa, ge_fornecedor_id = CASE WHEN v_fonte = 'conta_ge' THEN v_forn END,
           ge_fornecedor_nome = CASE WHEN v_fonte = 'conta_ge' THEN v_forn_nome END, updated_at = now()
     WHERE id = v_id AND company_id = p_company_id AND plant_id = p_plant_id AND excluido_em IS NULL;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'Recurso não encontrado nesta planta.'); END IF;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
EXCEPTION WHEN unique_violation THEN
  RETURN jsonb_build_object('ok', false, 'erro', 'Já existe um recurso com esse nome nesta planta.');
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_util_recurso_salvar(uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_util_recurso_salvar(uuid, uuid, jsonb) TO authenticated, service_role;

-- 3.3) Medidor: incluir/editar. Só gestor.
CREATE OR REPLACE FUNCTION public.fn_prod_util_medidor_salvar(p_company_id uuid, p_plant_id uuid, p_dados jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_id uuid := NULLIF(p_dados->>'id', '')::uuid; v_rec uuid := NULLIF(p_dados->>'recurso_id', '')::uuid; v_nome text := btrim(COALESCE(p_dados->>'nome', ''));
  v_tipo text := COALESCE(NULLIF(p_dados->>'leitura_tipo', ''), 'acumulado'); v_fator numeric := COALESCE(NULLIF(p_dados->>'fator', '')::numeric, 1);
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF NOT public.fn__prod_eh_gestor(p_company_id) THEN RETURN jsonb_build_object('ok', false, 'erro', 'Só gestor de produção, supervisor ou MASTER cadastra medidores.'); END IF;
  IF length(v_nome) < 2 THEN RETURN jsonb_build_object('ok', false, 'erro', 'Dê um nome ao medidor (ex.: Relógio da Desossa).'); END IF;
  IF v_tipo NOT IN ('acumulado','consumo') THEN RETURN jsonb_build_object('ok', false, 'erro', 'Escolha o tipo de leitura.'); END IF;
  IF v_fator <= 0 THEN RETURN jsonb_build_object('ok', false, 'erro', 'O fator do medidor tem de ser maior que zero.'); END IF;
  IF v_id IS NULL THEN
    IF NOT EXISTS (SELECT 1 FROM prod_util_recurso WHERE id = v_rec AND company_id = p_company_id AND plant_id = p_plant_id AND excluido_em IS NULL) THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'Recurso não encontrado nesta planta.'); END IF;
    INSERT INTO prod_util_medidor (company_id, plant_id, recurso_id, nome, codigo_externo, leitura_tipo, geral, fator)
    VALUES (p_company_id, p_plant_id, v_rec, v_nome, NULLIF(btrim(p_dados->>'codigo_externo'), ''), v_tipo, COALESCE((p_dados->>'geral')::boolean, false), v_fator)
    RETURNING id INTO v_id;
  ELSE
    UPDATE prod_util_medidor SET nome = v_nome, codigo_externo = NULLIF(btrim(p_dados->>'codigo_externo'), ''), leitura_tipo = v_tipo,
           geral = COALESCE((p_dados->>'geral')::boolean, geral), fator = v_fator, updated_at = now()
     WHERE id = v_id AND company_id = p_company_id AND plant_id = p_plant_id AND excluido_em IS NULL;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'Medidor não encontrado nesta planta.'); END IF;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
EXCEPTION WHEN unique_violation THEN
  RETURN jsonb_build_object('ok', false, 'erro', 'Esse código de medidor já está em uso nesta empresa.');
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_util_medidor_salvar(uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_util_medidor_salvar(uuid, uuid, jsonb) TO authenticated, service_role;

-- 3.4) Consumidor: incluir/editar, com a sala ou os passos. Só gestor.
CREATE OR REPLACE FUNCTION public.fn_prod_util_consumidor_salvar(p_company_id uuid, p_plant_id uuid, p_dados jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_id uuid := NULLIF(p_dados->>'id', '')::uuid; v_rec uuid := NULLIF(p_dados->>'recurso_id', '')::uuid; v_nome text := btrim(COALESCE(p_dados->>'nome', ''));
  v_med uuid := NULLIF(p_dados->>'medidor_id', '')::uuid; v_pct numeric := NULLIF(p_dados->>'pct_fixo', '')::numeric;
  v_aloc text := COALESCE(NULLIF(p_dados->>'alocacao', ''), 'sala'); v_setor uuid := NULLIF(p_dados->>'setor_id', '')::uuid;
  v_passos uuid[] := ARRAY(SELECT jsonb_array_elements_text(COALESCE(p_dados->'passos', '[]'::jsonb))::uuid);
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF NOT public.fn__prod_eh_gestor(p_company_id) THEN RETURN jsonb_build_object('ok', false, 'erro', 'Só gestor de produção, supervisor ou MASTER cadastra consumidores.'); END IF;
  IF length(v_nome) < 2 THEN RETURN jsonb_build_object('ok', false, 'erro', 'Dê um nome ao consumidor (ex.: Climatização da Desossa).'); END IF;
  IF v_id IS NOT NULL THEN SELECT recurso_id INTO v_rec FROM prod_util_consumidor WHERE id = v_id AND company_id = p_company_id AND plant_id = p_plant_id AND excluido_em IS NULL; END IF;
  IF v_rec IS NULL OR NOT EXISTS (SELECT 1 FROM prod_util_recurso WHERE id = v_rec AND company_id = p_company_id AND plant_id = p_plant_id AND excluido_em IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Recurso não encontrado nesta planta.'); END IF;
  IF v_med IS NULL AND v_pct IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Escolha o medidor do consumidor ou informe o % do total que ele gasta.'); END IF;
  IF v_med IS NOT NULL AND NOT EXISTS (SELECT 1 FROM prod_util_medidor WHERE id = v_med AND recurso_id = v_rec AND excluido_em IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'O medidor escolhido é de outro recurso.'); END IF;
  IF v_pct IS NOT NULL AND (v_pct <= 0 OR v_pct > 100) THEN RETURN jsonb_build_object('ok', false, 'erro', 'O % vai de 0 a 100.'); END IF;
  IF v_aloc NOT IN ('sala','passos') THEN RETURN jsonb_build_object('ok', false, 'erro', 'Escolha se o gasto vai para a sala ou para passos.'); END IF;
  IF v_aloc = 'sala' AND (v_setor IS NULL OR NOT EXISTS (SELECT 1 FROM prod_setor WHERE id = v_setor AND company_id = p_company_id AND plant_id = p_plant_id)) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Escolha a sala que recebe o gasto.'); END IF;
  IF v_aloc = 'passos' AND (cardinality(v_passos) = 0 OR EXISTS (SELECT 1 FROM unnest(v_passos) x WHERE NOT EXISTS (
        SELECT 1 FROM prod_passo pa WHERE pa.id = x AND pa.company_id = p_company_id AND pa.plant_id = p_plant_id AND pa.excluido_em IS NULL))) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Escolha os passos que usam este equipamento.'); END IF;
  IF v_id IS NULL THEN
    INSERT INTO prod_util_consumidor (company_id, plant_id, recurso_id, nome, medidor_id, pct_fixo, alocacao, setor_id)
    VALUES (p_company_id, p_plant_id, v_rec, v_nome, v_med, CASE WHEN v_med IS NULL THEN v_pct END, v_aloc, CASE WHEN v_aloc = 'sala' THEN v_setor END)
    RETURNING id INTO v_id;
  ELSE
    UPDATE prod_util_consumidor SET nome = v_nome, medidor_id = v_med, pct_fixo = CASE WHEN v_med IS NULL THEN v_pct END, alocacao = v_aloc,
           setor_id = CASE WHEN v_aloc = 'sala' THEN v_setor END, updated_at = now()
     WHERE id = v_id;
  END IF;
  DELETE FROM prod_util_consumidor_passo WHERE consumidor_id = v_id;
  IF v_aloc = 'passos' THEN
    INSERT INTO prod_util_consumidor_passo (consumidor_id, passo_id, company_id) SELECT DISTINCT v_id, x, p_company_id FROM unnest(v_passos) x;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_util_consumidor_salvar(uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_util_consumidor_salvar(uuid, uuid, jsonb) TO authenticated, service_role;

-- 3.5) Tirar recurso, medidor ou consumidor (exclusão lógica). Só gestor.
CREATE OR REPLACE FUNCTION public.fn_prod_util_item_excluir(p_company_id uuid, p_plant_id uuid, p_tipo text, p_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF NOT public.fn__prod_eh_gestor(p_company_id) THEN RETURN jsonb_build_object('ok', false, 'erro', 'Só gestor de produção, supervisor ou MASTER tira itens de utilidades.'); END IF;
  IF p_tipo = 'recurso' THEN
    UPDATE prod_util_recurso SET excluido_em = now(), excluido_por = auth.uid() WHERE id = p_id AND company_id = p_company_id AND plant_id = p_plant_id AND excluido_em IS NULL;
  ELSIF p_tipo = 'medidor' THEN
    UPDATE prod_util_medidor SET excluido_em = now(), excluido_por = auth.uid() WHERE id = p_id AND company_id = p_company_id AND plant_id = p_plant_id AND excluido_em IS NULL;
  ELSIF p_tipo = 'consumidor' THEN
    UPDATE prod_util_consumidor SET excluido_em = now(), excluido_por = auth.uid() WHERE id = p_id AND company_id = p_company_id AND plant_id = p_plant_id AND excluido_em IS NULL;
  ELSE
    RETURN jsonb_build_object('ok', false, 'erro', 'Tipo de item inválido.');
  END IF;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'Item não encontrado nesta planta.'); END IF;
  RETURN jsonb_build_object('ok', true);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_util_item_excluir(uuid, uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_util_item_excluir(uuid, uuid, text, uuid) TO authenticated, service_role;

-- 3.6) Leitura pelo celular (qualquer pessoa da empresa). Acumulado não pode voltar.
CREATE OR REPLACE FUNCTION public.fn_prod_util_leitura_registrar(p_company_id uuid, p_plant_id uuid, p_medidor_id uuid, p_lido_em date, p_valor numeric,
  p_observacao text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE m record; v_ant numeric; v_dep numeric; v_dia date := COALESCE(p_lido_em, current_date);
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  PERFORM public.fn__guarda_empresa(p_company_id);
  SELECT * INTO m FROM prod_util_medidor WHERE id = p_medidor_id AND company_id = p_company_id AND plant_id = p_plant_id AND excluido_em IS NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'Medidor não encontrado nesta planta.'); END IF;
  IF p_valor IS NULL OR p_valor < 0 THEN RETURN jsonb_build_object('ok', false, 'erro', 'Digite o número que aparece no medidor.'); END IF;
  IF v_dia > current_date THEN RETURN jsonb_build_object('ok', false, 'erro', 'A data da leitura não pode ser no futuro.'); END IF;
  IF m.leitura_tipo = 'acumulado' THEN
    SELECT valor INTO v_ant FROM prod_util_leitura WHERE medidor_id = m.id AND excluida_em IS NULL AND lido_em < v_dia ORDER BY lido_em DESC LIMIT 1;
    SELECT valor INTO v_dep FROM prod_util_leitura WHERE medidor_id = m.id AND excluida_em IS NULL AND lido_em > v_dia ORDER BY lido_em LIMIT 1;
    IF v_ant IS NOT NULL AND p_valor < v_ant THEN
      RETURN jsonb_build_object('ok', false, 'erro', format('A leitura é menor que a anterior (%s). Confira o número; se o medidor foi trocado, cadastre um medidor novo.', v_ant)); END IF;
    IF v_dep IS NOT NULL AND p_valor > v_dep THEN
      RETURN jsonb_build_object('ok', false, 'erro', format('A leitura é maior que a do dia seguinte já lançada (%s). Confira a data.', v_dep)); END IF;
  END IF;
  INSERT INTO prod_util_leitura (company_id, plant_id, medidor_id, lido_em, valor, origem, observacao, lido_por)
  VALUES (p_company_id, p_plant_id, m.id, v_dia, p_valor, 'manual', left(p_observacao, 300), auth.uid())
  ON CONFLICT (medidor_id, lido_em) WHERE excluida_em IS NULL
  DO UPDATE SET valor = EXCLUDED.valor, origem = 'manual', observacao = EXCLUDED.observacao, lido_por = EXCLUDED.lido_por, updated_at = now();
  RETURN jsonb_build_object('ok', true, 'consumo_mes', public.fn__prod_util_consumo_medidor(m.id, v_dia));
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_util_leitura_registrar(uuid, uuid, uuid, date, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_util_leitura_registrar(uuid, uuid, uuid, date, numeric, text) TO authenticated, service_role;

-- 3.7) Tirar leitura (a própria, ou qualquer uma se gestor)
CREATE OR REPLACE FUNCTION public.fn_prod_util_leitura_excluir(p_company_id uuid, p_plant_id uuid, p_leitura_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE r record;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  PERFORM public.fn__guarda_empresa(p_company_id);
  SELECT * INTO r FROM prod_util_leitura WHERE id = p_leitura_id AND company_id = p_company_id AND plant_id = p_plant_id AND excluida_em IS NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'Leitura não encontrada.'); END IF;
  IF r.lido_por IS DISTINCT FROM auth.uid() AND NOT public.fn__prod_eh_gestor(p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Só quem leu ou o gestor de produção tira a leitura.'); END IF;
  UPDATE prod_util_leitura SET excluida_em = now(), excluida_por = auth.uid() WHERE id = r.id;
  RETURN jsonb_build_object('ok', true);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_util_leitura_excluir(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_util_leitura_excluir(uuid, uuid, uuid) TO authenticated, service_role;

-- 3.8) Leituras em lote: planilha CSV (importado) ou conector (conector). Acha o medidor pelo código ou pelo nome.
--      Nunca sobrescreve leitura manual. p_linhas = [{medidor, data (AAAA-MM-DD ou DD/MM/AAAA), valor}]. Só gestor (ou serviço).
CREATE OR REPLACE FUNCTION public.fn_prod_util_leituras_importar(p_company_id uuid, p_plant_id uuid, p_linhas jsonb, p_origem text DEFAULT 'importado')
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE l jsonb; i int := 0; v_med uuid; v_dia date; v_val numeric; v_txt text; v_ins int := 0; v_upd int := 0; v_ign int := 0;
  v_erros jsonb := '[]'::jsonb; v_atual record; v_origem text := CASE WHEN p_origem = 'conector' THEN 'conector' ELSE 'importado' END;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF NOT public.fn__prod_eh_gestor(p_company_id) THEN RETURN jsonb_build_object('ok', false, 'erro', 'Só gestor de produção, supervisor ou MASTER importa leituras.'); END IF;
  IF jsonb_typeof(p_linhas) IS DISTINCT FROM 'array' OR jsonb_array_length(p_linhas) = 0 THEN RETURN jsonb_build_object('ok', false, 'erro', 'A planilha está vazia.'); END IF;
  IF jsonb_array_length(p_linhas) > 5000 THEN RETURN jsonb_build_object('ok', false, 'erro', 'Importe no máximo 5.000 linhas por vez.'); END IF;
  FOR l IN SELECT * FROM jsonb_array_elements(p_linhas) LOOP
    i := i + 1;
    v_txt := lower(btrim(COALESCE(l->>'medidor', '')));
    SELECT md.id INTO v_med FROM prod_util_medidor md
     WHERE md.company_id = p_company_id AND md.plant_id = p_plant_id AND md.excluido_em IS NULL
       AND (lower(btrim(md.codigo_externo)) = v_txt OR lower(btrim(md.nome)) = v_txt)
     ORDER BY (lower(btrim(md.codigo_externo)) = v_txt) DESC NULLS LAST LIMIT 1;
    IF v_med IS NULL THEN v_erros := v_erros || jsonb_build_object('linha', i, 'erro', format('Medidor "%s" não encontrado.', l->>'medidor')); CONTINUE; END IF;
    BEGIN
      v_dia := CASE WHEN (l->>'data') ~ '^\d{2}/\d{2}/\d{4}$' THEN to_date(l->>'data', 'DD/MM/YYYY') ELSE (l->>'data')::date END;
      -- com vírgula: formato brasileiro (ponto de milhar, vírgula decimal); sem vírgula: número simples (ponto decimal)
      v_val := CASE WHEN (l->>'valor') ~ ',' THEN replace(replace(btrim(l->>'valor'), '.', ''), ',', '.')::numeric ELSE btrim(l->>'valor')::numeric END;
    EXCEPTION WHEN OTHERS THEN
      v_erros := v_erros || jsonb_build_object('linha', i, 'erro', 'Data ou valor ilegível.'); CONTINUE;
    END;
    IF v_dia IS NULL OR v_val IS NULL OR v_val < 0 OR v_dia > current_date THEN
      v_erros := v_erros || jsonb_build_object('linha', i, 'erro', 'Data ou valor inválido.'); CONTINUE; END IF;
    SELECT * INTO v_atual FROM prod_util_leitura WHERE medidor_id = v_med AND lido_em = v_dia AND excluida_em IS NULL;
    IF FOUND THEN
      IF v_atual.origem = 'manual' OR v_atual.valor = v_val THEN v_ign := v_ign + 1; CONTINUE; END IF;
      UPDATE prod_util_leitura SET valor = v_val, origem = v_origem, lido_por = auth.uid(), updated_at = now() WHERE id = v_atual.id;
      v_upd := v_upd + 1;
    ELSE
      INSERT INTO prod_util_leitura (company_id, plant_id, medidor_id, lido_em, valor, origem, lido_por)
      VALUES (p_company_id, p_plant_id, v_med, v_dia, v_val, v_origem, auth.uid());
      v_ins := v_ins + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'inseridas', v_ins, 'atualizadas', v_upd, 'ignoradas', v_ign, 'erros', v_erros);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_util_leituras_importar(uuid, uuid, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_util_leituras_importar(uuid, uuid, jsonb, text) TO authenticated, service_role;

-- 3.9) Últimas leituras de um medidor (para conferir/tirar)
CREATE OR REPLACE FUNCTION public.fn_prod_util_leituras(p_company_id uuid, p_plant_id uuid, p_medidor_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v jsonb;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', l.id, 'lido_em', l.lido_em, 'valor', l.valor, 'origem', l.origem, 'minha', l.lido_por = auth.uid())
           ORDER BY l.lido_em DESC), '[]'::jsonb) INTO v
    FROM (SELECT * FROM prod_util_leitura WHERE medidor_id = p_medidor_id AND company_id = p_company_id AND plant_id = p_plant_id AND excluida_em IS NULL
           ORDER BY lido_em DESC LIMIT 31) l;
  RETURN jsonb_build_object('ok', true, 'leituras', v);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_util_leituras(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_util_leituras(uuid, uuid, uuid) TO authenticated, service_role;

-- 3.10) Recalcular o mês (qualquer pessoa da empresa: é só a conta sobre o que já está gravado)
CREATE OR REPLACE FUNCTION public.fn_prod_util_recalcular(p_company_id uuid, p_plant_id uuid, p_competencia date DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  PERFORM public.fn__guarda_empresa(p_company_id);
  RETURN public.fn__prod_util_calcular(p_company_id, p_plant_id, p_competencia);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_util_recalcular(uuid, uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_util_recalcular(uuid, uuid, date) TO authenticated, service_role;

-- 3.11) Fornecedores com conta lançada no Gestão Empresarial (para ligar a conta de luz/água). Só nome e quantidade, sem valores.
CREATE OR REPLACE FUNCTION public.fn_prod_util_fornecedores_ge(p_company_id uuid, p_plant_id uuid, p_termo text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v jsonb; v_t text := '%' || lower(btrim(COALESCE(p_termo, ''))) || '%';
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  IF NOT public.fn__prod_eh_gestor(p_company_id) THEN RETURN jsonb_build_object('ok', false, 'erro', 'Só gestor de produção, supervisor ou MASTER liga a conta do fornecedor.'); END IF;
  SELECT COALESCE(jsonb_agg(x ORDER BY x->>'nome'), '[]'::jsonb) INTO v FROM (
    SELECT jsonb_build_object('id', p.fornecedor_id, 'nome', max(p.fornecedor_nome), 'contas_12m', count(*)) x
      FROM erp_pagar p
     WHERE p.company_id = p_company_id AND p.deleted_at IS NULL AND p.fornecedor_id IS NOT NULL
       AND COALESCE(p.data_competencia, p.data_emissao, p.data_vencimento) >= (current_date - interval '12 months')
       AND lower(COALESCE(p.fornecedor_nome, '')) LIKE v_t
     GROUP BY p.fornecedor_id ORDER BY count(*) DESC LIMIT 30) s;
  RETURN jsonb_build_object('ok', true, 'fornecedores', v);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_util_fornecedores_ge(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_util_fornecedores_ge(uuid, uuid, text) TO authenticated, service_role;

-- ============================================================================================================
-- 4) Rotina diária (05:10; nunca :00/:30)
-- ============================================================================================================
DO $cronblk$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'prod-utilidades-diario') THEN
      PERFORM cron.unschedule('prod-utilidades-diario');
    END IF;
    PERFORM cron.schedule('prod-utilidades-diario', '10 5 * * *', $cron$ SELECT public.fn__prod_util_rotina(); $cron$);
  END IF;
END $cronblk$;

-- ============================================================================================================
-- 5) Menu e "?" (RD-95)
-- ============================================================================================================
INSERT INTO public.module_catalog (id, nome, rota, grupo, subgrupo, icone, ordem, ativo, is_shared, ramos_aplicaveis, surface_in_groups) VALUES
  ('producao_utilidades', 'Utilidades', '/dashboard/produtividade/utilidades', 'industrial', 'producao', 'Zap', 3, true, true, NULL, ARRAY[]::text[])
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.system_screens
  (id, rota, area, titulo, descricao_funcional, modulo, estado_real, prioridade_monitoramento, rpcs_chamadas, auditavel_robo, motivo_nao_auditavel)
VALUES
  ('prod_utilidades', '/dashboard/produtividade/utilidades', 'industria', 'Utilidades',
   'Energia, água, frio, vapor, ar e gás no custo do produto. Recurso → medidor → consumidor (sala ou passos). Leitura no celular, por planilha CSV ou conector. Custo = tarifa × consumo ou a conta lançada no GE ÷ consumo. Rateio para a sala (R$/kg processado) ou para os passos (R$ por segundo) e daí para o produto (cascata do Custo do produto).',
   'produtividade', 'pronto', 'alta',
   ARRAY['fn_prod_util_painel','fn_prod_util_recurso_salvar','fn_prod_util_medidor_salvar','fn_prod_util_consumidor_salvar','fn_prod_util_item_excluir',
         'fn_prod_util_leitura_registrar','fn_prod_util_leitura_excluir','fn_prod_util_leituras','fn_prod_util_leituras_importar','fn_prod_util_recalcular',
         'fn_prod_util_fornecedores_ge']::text[], true, NULL)
ON CONFLICT (id) DO UPDATE SET
  rota = EXCLUDED.rota, titulo = EXCLUDED.titulo, descricao_funcional = EXCLUDED.descricao_funcional, modulo = EXCLUDED.modulo,
  estado_real = EXCLUDED.estado_real, prioridade_monitoramento = EXCLUDED.prioridade_monitoramento, rpcs_chamadas = EXCLUDED.rpcs_chamadas,
  auditavel_robo = EXCLUDED.auditavel_robo, motivo_nao_auditavel = EXCLUDED.motivo_nao_auditavel, atualizado_em = now();

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, 'Utilidades', v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/produtividade/utilidades', 'industria', 'publicado'
FROM (VALUES
  ('producao.util.tela', 'Utilidades', 'Cadastre o que a fábrica gasta (energia, água, frio), os medidores e quem consome. Lance as leituras e o custo vai para o produto.', 'Completa o custo do produto com energia, água e frio.', 'Energia elétrica → relógio da Desossa → climatização da Desossa', 'Cadastrar sem leitura: sem leitura não há consumo.', 1),
  ('producao.util.planta', 'Planta', 'Escolha a planta.', 'Recursos e medidores são da planta.', 'Planta principal', 'Lançar leitura na planta errada.', 2),
  ('producao.util.competencia', 'Mês', 'O mês do consumo e do custo.', 'O custo do produto usa o mês escolhido (ou o último calculado antes dele).', 'nov/2026', 'Comparar meses com leitura incompleta.', 3),
  ('producao.util.leitura_medidor', 'Medidor', 'O relógio, hidrômetro ou medidor que você está lendo.', 'Cada medidor tem as próprias leituras.', 'Relógio da Desossa', 'Ler o medidor de outra sala.', 4),
  ('producao.util.leitura_data', 'Data da leitura', 'O dia em que leu o medidor. Padrão: hoje.', 'O consumo do mês é a diferença entre a última leitura do mês e a do mês anterior.', '30/11/2026', 'Lançar com a data errada: o consumo cai no mês errado.', 5),
  ('producao.util.leitura_valor', 'Leitura', 'O número que aparece no medidor (acumulado) ou o consumo do período, conforme o medidor.', 'É a base do consumo.', '125.430', 'Digitar o consumo num medidor de leitura acumulada.', 6),
  ('producao.util.leitura_salvar', 'Salvar leitura', 'Grava a leitura. Leitura acumulada menor que a anterior é recusada.', 'O consumo do mês é recalculado.', 'Salvar', 'Corrigir troca de medidor lançando número menor: cadastre um medidor novo.', 7),
  ('producao.util.importar', 'Importar planilha', 'Arquivo CSV com as colunas medidor, data e valor (separadas por ; ou ,). O medidor é o código ou o nome.', 'Lança muitas leituras de uma vez (sistema da concessionária, supervisório).', 'REL-DES;30/11/2026;125430', 'Planilha com cabeçalho diferente: a primeira linha pode ser o cabeçalho.', 8),
  ('producao.util.recalcular', 'Recalcular', 'Refaz a conta do mês com as leituras e contas atuais. A conta também roda sozinha todo dia de madrugada.', 'Ver na hora o efeito de uma leitura nova.', 'Recalcular', 'Achar que o custo do produto mudou sem recalcular.', 9),
  ('producao.util.recurso', 'Recurso', 'O que a fábrica compra e gasta: energia, água, frio, vapor, ar comprimido ou gás.', 'Cada recurso tem custo, medidores e consumidores.', 'Energia elétrica', 'Misturar dois recursos num só.', 10),
  ('producao.util.tipo', 'Tipo', 'Energia, água, frio, vapor, ar ou gás.', 'Organiza a tela e os relatórios.', 'Energia', 'Usar "outro" quando existe o tipo certo.', 11),
  ('producao.util.unidade', 'Unidade', 'A unidade do medidor.', 'Mostra consumo e tarifa na unidade certa.', 'kWh', 'Medidor em MWh com unidade kWh: use o fator do medidor.', 12),
  ('producao.util.custo_fonte', 'Custo vem de', 'Tarifa (R$ por unidade) ou a conta lançada no Gestão Empresarial para o fornecedor.', 'A conta lançada traz o valor real do mês; a tarifa serve enquanto não há conta.', 'Conta lançada', 'Escolher conta lançada sem a conta do mês no contas a pagar.', 13),
  ('producao.util.tarifa', 'Tarifa', 'Quanto custa cada unidade (R$ por kWh, por m³…), com impostos.', 'Custo do mês = tarifa × consumo.', 'R$ 0,68 por kWh', 'Usar a tarifa sem impostos.', 14),
  ('producao.util.fornecedor', 'Fornecedor da conta', 'O fornecedor da conta (concessionária) no contas a pagar. Vale a conta com competência do mês.', 'Custo do mês = conta do mês; tarifa efetiva = conta ÷ consumo do medidor geral.', 'Companhia de energia', 'Lançar a conta sem competência: vale a data de emissão.', 15),
  ('producao.util.medidor', 'Medidor', 'Relógio, hidrômetro ou medidor de frio/vapor do recurso.', 'As leituras viram consumo.', 'Relógio geral', 'Cadastrar o mesmo medidor duas vezes.', 16),
  ('producao.util.leitura_tipo', 'Tipo de leitura', 'Acumulado: o número só cresce (relógio). Consumo: cada leitura já é o gasto do período.', 'Diz como o consumo do mês é calculado.', 'Acumulado', 'Marcar consumo num relógio comum.', 17),
  ('producao.util.geral', 'Medidor geral', 'Marque no medidor da entrada (o que a concessionária cobra).', 'Dá o consumo total; o que os consumidores não explicam aparece como "não rateado".', 'Relógio geral', 'Marcar como geral o medidor de uma sala.', 18),
  ('producao.util.codigo', 'Código do medidor', 'O código usado na planilha ou no conector.', 'Acha o medidor na importação.', 'REL-DES', 'Repetir o código de outro medidor.', 19),
  ('producao.util.fator', 'Fator', 'Multiplica a leitura (ex.: medidor com TC ou que mostra em MWh). Padrão 1.', 'Converte a leitura para a unidade do recurso.', '40', 'Deixar 1 num medidor com multiplicador.', 20),
  ('producao.util.consumidor', 'Consumidor', 'Quem gasta o recurso: a climatização de uma sala, uma serra, um túnel.', 'É a ponte entre o medidor e o produto.', 'Climatização da Desossa', 'Deixar consumidor sem medidor e sem %.', 21),
  ('producao.util.consumo_por', 'Consumo por', 'O medidor próprio do consumidor ou um % fixo do total do recurso.', 'Diz quanto do recurso ele gasta.', '35% do total', '% que somados passam de 100.', 22),
  ('producao.util.alocacao', 'Vai para', 'Sala: o gasto se divide pelo kg que passou pela sala. Passos: o gasto se divide pelos segundos dos passos que usam o equipamento.', 'Leva o custo até o produto.', 'Sala Desossa', 'Ligar a climatização a passos: ela serve a sala inteira.', 23),
  ('producao.util.sala', 'Sala', 'A sala que recebe o gasto.', 'Custo por kg processado na sala.', 'Desossa', 'Escolher sala sem produto montado: não há kg para dividir.', 24),
  ('producao.util.passos', 'Passos', 'Os passos que usam o equipamento.', 'Cada peça paga os segundos que passa nesses passos.', 'Esteira, Seladora', 'Esquecer passo que usa o equipamento.', 25),
  ('producao.util.resultado', 'Resultado do mês', 'Consumo, custo e quanto vai por kg (sala) ou por hora de passo.', 'Conferir antes de olhar o custo do produto.', 'R$ 0,12 por kg', 'Ler "sem volume": falta o volume do mês (BI de Produtividade).', 26),
  ('producao.util.nao_rateado', 'Não rateado', 'Consumo do medidor geral que nenhum consumidor explica (áreas comuns, perdas).', 'Mostra o que ainda não entra no custo do produto.', '1.200 kWh', 'Ignorar: um não rateado alto indica consumidor faltando.', 27)
) AS v(chave, rotulo, o_que, para_que, exemplo, erro, ordem)
ON CONFLICT (chave) DO NOTHING;
