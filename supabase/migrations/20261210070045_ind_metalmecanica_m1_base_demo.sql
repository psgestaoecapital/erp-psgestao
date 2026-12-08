-- Indústria · METAL-MECÂNICA (implementos rodoviários) · M1 — BASE E DEMO. Code: code-desenvolvedor-3.
-- Tarefa noturna P0 do CEO (07/12 17:41). Decisões: erp_contexto_projeto d5c37fd9 (o épico de Produção vale para a MONTAGEM),
-- dd6c1332 (épico P1–P6) e Documento Mestre V1 da vertical (erp_documento_vertical 2156d9b1, telas 200–217).
--
-- O que entra:
--   1) Estrutura (ADITIVA) da ficha de MONTAGEM, evoluindo a ficha técnica única (fichas_tecnicas/ficha_itens, decisão V1):
--      - fichas_tecnicas ganha: tipo_ficha (simples | modelo | opcional), modelo_id, plant_id, revisao, preco_praticado,
--        dado_exemplo. As fichas antigas do Comércio continuam 'simples' e a tela delas não muda.
--      - ficha_itens ganha: conjunto, item do estoque da GE (erp_produtos), perda %, método de coeficiente, parâmetros e
--        memória de cálculo (mesmo vocabulário do motor do catálogo do Hub, projetos_servicos_bom), tipo (material/terceiro)
--        e a ação do opcional (soma/troca + item trocado).
--      - tabelas novas: ficha_conjunto, ficha_passo (passos por conjunto com setor, cargo, pessoas e tempo),
--        ficha_alteracao (o que mudou), ficha_revisao (versão publicada + retrato dos custos) e ind_preco_config
--        (formação de preço por empresa: R$/h indireto, margem ou markup, impostos "a confirmar", comissão e frete).
--      - catálogo global do preset do ramo: ind_ramo_preset (setores e cargos copiáveis, como o modelo do frigorífico).
--   2) RPCs da tela 200 (Configuração do ramo): resumo e aplicar o preset. SECURITY DEFINER + fn__guarda_empresa /
--      fn_prod_assert_planta; REVOKE de anon/PUBLIC. Gravação só pelas RPCs (tabelas novas: só SELECT por empresa).
--   3) Menu Indústria › Metal-mecânica (ramo 'metalmecanica'), system_screens e "?" (RD-95).
--   4) DEMO NOVA "Metal-mecânica Modelo - DEMO" (b0700000-…-00d), com o acesso dos usuários das outras DEMOs:
--      planta, preset aplicado, 60 itens de estoque com custo médio, folha fictícia (3 pessoas por cargo, LGPD) e o
--      custo/hora do cargo calculado pelo caminho do épico (P3), 2 modelos de reboque boiadeiro (2 e 3 eixos) com
--      6 conjuntos, materiais, passos e serviços de terceiros, 3 opcionais por modelo e a formação de preço.
--      TUDO marcado "Dado de exemplo". Nenhuma empresa real é tocada: toda escrita de dado é na DEMO …00d.
-- Não altera RLS/policy/grant de tabela existente, nem função existente. Único DDL em tabela existente fora o ADD COLUMN:
-- o CHECK de companies.industria_subtipo é AMPLIADO com 'metalmecanica' (mesma lista + 1 valor).

-- ============================================================================================================
-- 1) Estrutura
-- ============================================================================================================

-- 1.0) companies.industria_subtipo aceita 'metalmecanica' (o CHECK só AMPLIA a lista: nenhum valor existente muda).
ALTER TABLE public.companies DROP CONSTRAINT IF EXISTS companies_industria_subtipo_check;
ALTER TABLE public.companies ADD CONSTRAINT companies_industria_subtipo_check
  CHECK (industria_subtipo = ANY (ARRAY['bovinos','suinos','aves','misto','laticinio','embutidos','outros','metalmecanica']::text[]));

-- 1.1) Ficha técnica única: o modelo (reboque) e o opcional são fichas; os conjuntos/passos ficam em tabelas filhas.
ALTER TABLE public.fichas_tecnicas ADD COLUMN IF NOT EXISTS tipo_ficha text NOT NULL DEFAULT 'simples';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fichas_tecnicas_tipo_ficha_chk') THEN
    ALTER TABLE public.fichas_tecnicas ADD CONSTRAINT fichas_tecnicas_tipo_ficha_chk CHECK (tipo_ficha IN ('simples','modelo','opcional'));
  END IF;
END $$;
ALTER TABLE public.fichas_tecnicas ADD COLUMN IF NOT EXISTS modelo_id uuid REFERENCES public.fichas_tecnicas(id) ON DELETE CASCADE;
ALTER TABLE public.fichas_tecnicas ADD COLUMN IF NOT EXISTS plant_id uuid REFERENCES public.industrial_plants(id) ON DELETE SET NULL;
ALTER TABLE public.fichas_tecnicas ADD COLUMN IF NOT EXISTS revisao integer NOT NULL DEFAULT 0;
ALTER TABLE public.fichas_tecnicas ADD COLUMN IF NOT EXISTS preco_praticado numeric CHECK (preco_praticado IS NULL OR preco_praticado >= 0);
ALTER TABLE public.fichas_tecnicas ADD COLUMN IF NOT EXISTS dado_exemplo boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS ix_fichas_tecnicas_montagem ON public.fichas_tecnicas (company_id, tipo_ficha) WHERE excluido_em IS NULL AND tipo_ficha <> 'simples';
CREATE INDEX IF NOT EXISTS ix_fichas_tecnicas_modelo ON public.fichas_tecnicas (modelo_id) WHERE modelo_id IS NOT NULL;

-- 1.2) Conjuntos do modelo (chassi, carroceria, eixos e suspensão, elétrica, pintura e acabamento, montagem final)
CREATE TABLE IF NOT EXISTS public.ficha_conjunto (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  ficha_id     uuid NOT NULL REFERENCES public.fichas_tecnicas(id) ON DELETE CASCADE,
  nome         text NOT NULL CHECK (btrim(nome) <> ''),
  ordem        integer NOT NULL DEFAULT 1,
  excluido_em  timestamptz,
  excluido_por uuid,
  criado_por   uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_ficha_conjunto_ficha ON public.ficha_conjunto (ficha_id) WHERE excluido_em IS NULL;
ALTER TABLE public.ficha_conjunto ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ficha_conjunto FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ficha_conjunto TO authenticated;
DROP POLICY IF EXISTS ficha_conjunto_sel ON public.ficha_conjunto;
CREATE POLICY ficha_conjunto_sel ON public.ficha_conjunto FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());

-- 1.3) Itens: material do estoque da GE ou serviço de terceiro, com perda, coeficiente e memória de cálculo
ALTER TABLE public.ficha_itens ADD COLUMN IF NOT EXISTS conjunto_id uuid REFERENCES public.ficha_conjunto(id) ON DELETE CASCADE;
ALTER TABLE public.ficha_itens ADD COLUMN IF NOT EXISTS produto_id uuid REFERENCES public.erp_produtos(id) ON DELETE SET NULL;
ALTER TABLE public.ficha_itens ADD COLUMN IF NOT EXISTS tipo_item text NOT NULL DEFAULT 'material';
ALTER TABLE public.ficha_itens ADD COLUMN IF NOT EXISTS perda_pct numeric NOT NULL DEFAULT 0;
ALTER TABLE public.ficha_itens ADD COLUMN IF NOT EXISTS metodo_coeficiente text;
ALTER TABLE public.ficha_itens ADD COLUMN IF NOT EXISTS calculo_params jsonb;
ALTER TABLE public.ficha_itens ADD COLUMN IF NOT EXISTS memoria_calculo text;
ALTER TABLE public.ficha_itens ADD COLUMN IF NOT EXISTS acao_opcional text;
ALTER TABLE public.ficha_itens ADD COLUMN IF NOT EXISTS substitui_produto_id uuid REFERENCES public.erp_produtos(id) ON DELETE SET NULL;
ALTER TABLE public.ficha_itens ADD COLUMN IF NOT EXISTS updated_at timestamptz;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ficha_itens_tipo_item_chk') THEN
    ALTER TABLE public.ficha_itens ADD CONSTRAINT ficha_itens_tipo_item_chk CHECK (tipo_item IN ('material','terceiro'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ficha_itens_perda_chk') THEN
    ALTER TABLE public.ficha_itens ADD CONSTRAINT ficha_itens_perda_chk CHECK (perda_pct >= 0 AND perda_pct < 100);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ficha_itens_metodo_chk') THEN
    ALTER TABLE public.ficha_itens ADD CONSTRAINT ficha_itens_metodo_chk
      CHECK (metodo_coeficiente IS NULL OR metodo_coeficiente IN ('direto','chapa_m2','perfil_m'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ficha_itens_acao_opcional_chk') THEN
    ALTER TABLE public.ficha_itens ADD CONSTRAINT ficha_itens_acao_opcional_chk CHECK (acao_opcional IS NULL OR acao_opcional IN ('soma','troca'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS ix_ficha_itens_conjunto ON public.ficha_itens (conjunto_id) WHERE excluido_em IS NULL;
CREATE INDEX IF NOT EXISTS ix_ficha_itens_produto ON public.ficha_itens (produto_id) WHERE produto_id IS NOT NULL;

-- 1.4) Passos do conjunto (corte, dobra, solda, montagem, pintura, elétrica, inspeção). Tempo em MINUTOS por unidade
--      do modelo; o custo usa o custo/hora do cargo pelo caminho do épico (fn__prod_cargo_custo_hora: folha → ficha do
--      RH → valor estimado). etapa_id liga o passo à etapa/posto do épico (preenchido na M5, para o "Medir").
CREATE TABLE IF NOT EXISTS public.ficha_passo (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  ficha_id     uuid NOT NULL REFERENCES public.fichas_tecnicas(id) ON DELETE CASCADE,
  conjunto_id  uuid REFERENCES public.ficha_conjunto(id) ON DELETE CASCADE,
  ordem        integer NOT NULL DEFAULT 1,
  nome         text NOT NULL CHECK (btrim(nome) <> ''),
  tipo         text NOT NULL DEFAULT 'montagem'
               CHECK (tipo IN ('corte','dobra','solda','montagem','pintura','eletrica','inspecao','expedicao','outro')),
  setor_id     uuid REFERENCES public.prod_setor(id) ON DELETE SET NULL,
  cargo_id     uuid REFERENCES public.prod_cargo(id) ON DELETE SET NULL,
  pessoas      numeric NOT NULL DEFAULT 1 CHECK (pessoas >= 0),
  tempo_min    numeric CHECK (tempo_min IS NULL OR tempo_min > 0),   -- nulo = "a medir"
  custo_hora_manual numeric CHECK (custo_hora_manual IS NULL OR custo_hora_manual > 0),  -- sem folha: estimado
  etapa_id     uuid REFERENCES public.prod_fluxo_etapa(id) ON DELETE SET NULL,
  excluido_em  timestamptz,
  excluido_por uuid,
  criado_por   uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_ficha_passo_ficha ON public.ficha_passo (ficha_id) WHERE excluido_em IS NULL;
ALTER TABLE public.ficha_passo ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ficha_passo FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ficha_passo TO authenticated;
DROP POLICY IF EXISTS ficha_passo_sel ON public.ficha_passo;
CREATE POLICY ficha_passo_sel ON public.ficha_passo FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());

-- 1.5) Trilha: cada alteração (o que mudou, quem, quando) e cada revisão publicada (versão + retrato dos custos dos itens)
CREATE TABLE IF NOT EXISTS public.ficha_alteracao (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  ficha_id    uuid NOT NULL REFERENCES public.fichas_tecnicas(id) ON DELETE CASCADE,
  o_que       text NOT NULL,
  revisao_id  uuid,                    -- preenchido quando a alteração entra numa revisão publicada
  por         uuid,
  em          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_ficha_alteracao_ficha ON public.ficha_alteracao (ficha_id, em DESC);
ALTER TABLE public.ficha_alteracao ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ficha_alteracao FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ficha_alteracao TO authenticated;
DROP POLICY IF EXISTS ficha_alteracao_sel ON public.ficha_alteracao;
CREATE POLICY ficha_alteracao_sel ON public.ficha_alteracao FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());

CREATE TABLE IF NOT EXISTS public.ficha_revisao (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  ficha_id    uuid NOT NULL REFERENCES public.fichas_tecnicas(id) ON DELETE CASCADE,
  versao      integer NOT NULL,
  resumo      text NOT NULL,
  custos      jsonb NOT NULL DEFAULT '{}'::jsonb,   -- {produto_id: custo unitário na revisão}
  custo_total numeric,
  por         uuid,
  em          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_ficha_revisao UNIQUE (ficha_id, versao)
);
ALTER TABLE public.ficha_revisao ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ficha_revisao FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ficha_revisao TO authenticated;
DROP POLICY IF EXISTS ficha_revisao_sel ON public.ficha_revisao;
CREATE POLICY ficha_revisao_sel ON public.ficha_revisao FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());

-- 1.6) Formação de preço por empresa (decisão do CEO: margem alvo sobre o preço de venda; alternativa markup).
--      Alíquotas são PARÂMETRO da empresa, com selo "a confirmar com o contador" até aliquotas_confirmadas (RD-107).
CREATE TABLE IF NOT EXISTS public.ind_preco_config (
  company_id        uuid PRIMARY KEY REFERENCES public.companies(id) ON DELETE CASCADE,
  indireto_hora     numeric NOT NULL DEFAULT 0 CHECK (indireto_hora >= 0),       -- R$ por hora de mão de obra
  modo_preco        text NOT NULL DEFAULT 'margem' CHECK (modo_preco IN ('margem','markup')),
  margem_alvo_pct   numeric NOT NULL DEFAULT 15 CHECK (margem_alvo_pct >= 0 AND margem_alvo_pct < 100),
  markup_pct        numeric NOT NULL DEFAULT 30 CHECK (markup_pct >= 0),
  ipi_pct           numeric NOT NULL DEFAULT 0 CHECK (ipi_pct >= 0 AND ipi_pct < 100),
  icms_pct          numeric NOT NULL DEFAULT 0 CHECK (icms_pct >= 0 AND icms_pct < 100),
  pis_cofins_pct    numeric NOT NULL DEFAULT 0 CHECK (pis_cofins_pct >= 0 AND pis_cofins_pct < 100),
  ibs_cbs_pct       numeric NOT NULL DEFAULT 0 CHECK (ibs_cbs_pct >= 0 AND ibs_cbs_pct < 100),
  comissao_pct      numeric NOT NULL DEFAULT 0 CHECK (comissao_pct >= 0 AND comissao_pct < 100),
  frete_valor       numeric NOT NULL DEFAULT 0 CHECK (frete_valor >= 0),
  aliquotas_confirmadas boolean NOT NULL DEFAULT false,
  aliquotas_obs     text,
  atualizado_por    uuid,
  atualizado_em     timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.ind_preco_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ind_preco_config FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ind_preco_config TO authenticated;
DROP POLICY IF EXISTS ind_preco_config_sel ON public.ind_preco_config;
CREATE POLICY ind_preco_config_sel ON public.ind_preco_config FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());

-- 1.7) Preset do ramo (catálogo global, sem dono): setores e cargos copiáveis para a planta da empresa
CREATE TABLE IF NOT EXISTS public.ind_ramo_preset (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ramo        text NOT NULL,
  ramo_nome   text NOT NULL,
  cnae        text,
  tipo        text NOT NULL CHECK (tipo IN ('setor','cargo','conjunto')),
  nome        text NOT NULL,
  ordem       integer NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_ind_ramo_preset UNIQUE (ramo, tipo, nome)
);
ALTER TABLE public.ind_ramo_preset ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ind_ramo_preset FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ind_ramo_preset TO authenticated;
DROP POLICY IF EXISTS ind_ramo_preset_sel ON public.ind_ramo_preset;
CREATE POLICY ind_ramo_preset_sel ON public.ind_ramo_preset FOR SELECT TO authenticated USING (true);

INSERT INTO public.ind_ramo_preset (ramo, ramo_nome, cnae, tipo, nome, ordem) VALUES
  ('metalmecanica','Implementos rodoviários','29.30-1','setor','Corte',1),
  ('metalmecanica','Implementos rodoviários','29.30-1','setor','Dobra',2),
  ('metalmecanica','Implementos rodoviários','29.30-1','setor','Solda/Chassi',3),
  ('metalmecanica','Implementos rodoviários','29.30-1','setor','Carroceria',4),
  ('metalmecanica','Implementos rodoviários','29.30-1','setor','Eixos e suspensão',5),
  ('metalmecanica','Implementos rodoviários','29.30-1','setor','Elétrica',6),
  ('metalmecanica','Implementos rodoviários','29.30-1','setor','Pintura',7),
  ('metalmecanica','Implementos rodoviários','29.30-1','setor','Montagem final',8),
  ('metalmecanica','Implementos rodoviários','29.30-1','setor','Qualidade',9),
  ('metalmecanica','Implementos rodoviários','29.30-1','setor','Expedição',10),
  ('metalmecanica','Implementos rodoviários','29.30-1','cargo','Operador de corte/dobra',1),
  ('metalmecanica','Implementos rodoviários','29.30-1','cargo','Soldador',2),
  ('metalmecanica','Implementos rodoviários','29.30-1','cargo','Montador',3),
  ('metalmecanica','Implementos rodoviários','29.30-1','cargo','Pintor',4),
  ('metalmecanica','Implementos rodoviários','29.30-1','cargo','Eletricista',5),
  ('metalmecanica','Implementos rodoviários','29.30-1','cargo','Inspetor',6),
  ('metalmecanica','Implementos rodoviários','29.30-1','cargo','Ajudante',7),
  ('metalmecanica','Implementos rodoviários','29.30-1','conjunto','Chassi',1),
  ('metalmecanica','Implementos rodoviários','29.30-1','conjunto','Carroceria',2),
  ('metalmecanica','Implementos rodoviários','29.30-1','conjunto','Eixos e suspensão',3),
  ('metalmecanica','Implementos rodoviários','29.30-1','conjunto','Elétrica',4),
  ('metalmecanica','Implementos rodoviários','29.30-1','conjunto','Pintura e acabamento',5),
  ('metalmecanica','Implementos rodoviários','29.30-1','conjunto','Montagem final',6)
ON CONFLICT (ramo, tipo, nome) DO NOTHING;

-- ============================================================================================================
-- 2) Internas (sem guarda própria; sem EXECUTE para usuário)
-- ============================================================================================================

-- 2.1) Copia o preset (setores e cargos) para a planta. Idempotente pelo nome (não duplica nem renomeia o que existe).
CREATE OR REPLACE FUNCTION public.fn__ind_preset_aplicar(p_company_id uuid, p_plant_id uuid, p_ramo text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_set int := 0; v_car int := 0; n int;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF NOT EXISTS (SELECT 1 FROM ind_ramo_preset WHERE ramo = p_ramo) THEN RAISE EXCEPTION 'Ramo sem modelo pronto: %', p_ramo; END IF;
  INSERT INTO prod_setor (company_id, plant_id, nome, ordem, ativo)
  SELECT p_company_id, p_plant_id, r.nome, r.ordem, true FROM ind_ramo_preset r
   WHERE r.ramo = p_ramo AND r.tipo = 'setor'
     AND NOT EXISTS (SELECT 1 FROM prod_setor s WHERE s.company_id = p_company_id AND s.plant_id = p_plant_id AND lower(btrim(s.nome)) = lower(r.nome));
  GET DIAGNOSTICS v_set = ROW_COUNT;
  INSERT INTO prod_cargo (company_id, plant_id, nome, ativo)
  SELECT p_company_id, p_plant_id, r.nome, true FROM ind_ramo_preset r
   WHERE r.ramo = p_ramo AND r.tipo = 'cargo'
     AND NOT EXISTS (SELECT 1 FROM prod_cargo c WHERE c.company_id = p_company_id AND c.plant_id = p_plant_id AND lower(btrim(c.nome)) = lower(r.nome));
  GET DIAGNOSTICS v_car = ROW_COUNT;
  RETURN jsonb_build_object('ok', true, 'setores_criados', v_set, 'cargos_criados', v_car);
END $fn$;
REVOKE ALL ON FUNCTION public.fn__ind_preset_aplicar(uuid, uuid, text) FROM PUBLIC, anon, authenticated;

-- ============================================================================================================
-- 3) RPCs da tela 200 (Configuração do ramo)
-- ============================================================================================================

-- 3.1) Resumo do ramo: empresa, plantas, preset (o que já existe na planta), modelos e o que falta.
CREATE OR REPLACE FUNCTION public.fn_mm_ramo_resumo(p_company_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_sub text; v_plants jsonb; v_preset jsonb; v_fichas jsonb; v_cfg jsonb; v_itens int;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  SELECT c.industria_subtipo INTO v_sub FROM companies c WHERE c.id = p_company_id;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', p.id, 'nome', p.nome_planta,
           'setores', (SELECT count(*) FROM prod_setor s WHERE s.plant_id = p.id AND COALESCE(s.ativo, true)),
           'cargos',  (SELECT count(*) FROM prod_cargo c WHERE c.plant_id = p.id AND COALESCE(c.ativo, true)),
           'faltam_setores', (SELECT COALESCE(jsonb_agg(r.nome ORDER BY r.ordem), '[]'::jsonb) FROM ind_ramo_preset r
                               WHERE r.ramo = 'metalmecanica' AND r.tipo = 'setor'
                                 AND NOT EXISTS (SELECT 1 FROM prod_setor s WHERE s.plant_id = p.id AND lower(btrim(s.nome)) = lower(r.nome))),
           'faltam_cargos', (SELECT COALESCE(jsonb_agg(r.nome ORDER BY r.ordem), '[]'::jsonb) FROM ind_ramo_preset r
                               WHERE r.ramo = 'metalmecanica' AND r.tipo = 'cargo'
                                 AND NOT EXISTS (SELECT 1 FROM prod_cargo c WHERE c.plant_id = p.id AND lower(btrim(c.nome)) = lower(r.nome)))
         ) ORDER BY p.nome_planta), '[]'::jsonb)
    INTO v_plants FROM industrial_plants p WHERE p.company_id = p_company_id AND COALESCE(p.is_active, true);
  SELECT jsonb_build_object('ramo_nome', max(r.ramo_nome), 'cnae', max(r.cnae),
           'setores', jsonb_agg(r.nome ORDER BY r.ordem) FILTER (WHERE r.tipo = 'setor'),
           'cargos', jsonb_agg(r.nome ORDER BY r.ordem) FILTER (WHERE r.tipo = 'cargo'),
           'conjuntos', jsonb_agg(r.nome ORDER BY r.ordem) FILTER (WHERE r.tipo = 'conjunto'))
    INTO v_preset FROM ind_ramo_preset r WHERE r.ramo = 'metalmecanica';
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', f.id, 'codigo', f.codigo, 'nome', f.nome, 'revisao', f.revisao,
           'opcionais', (SELECT count(*) FROM fichas_tecnicas o WHERE o.modelo_id = f.id AND o.excluido_em IS NULL),
           'conjuntos', (SELECT count(*) FROM ficha_conjunto k WHERE k.ficha_id = f.id AND k.excluido_em IS NULL),
           'dado_exemplo', f.dado_exemplo) ORDER BY f.codigo, f.nome), '[]'::jsonb)
    INTO v_fichas FROM fichas_tecnicas f
   WHERE f.company_id = p_company_id AND f.tipo_ficha = 'modelo' AND f.excluido_em IS NULL;
  SELECT count(*) INTO v_itens FROM erp_produtos e
   WHERE e.company_id = p_company_id AND e.deleted_at IS NULL AND COALESCE(e.ativo, true) AND COALESCE(e.uso_producao, false);
  SELECT to_jsonb(k) - 'company_id' - 'atualizado_por' INTO v_cfg FROM ind_preco_config k WHERE k.company_id = p_company_id;
  RETURN jsonb_build_object('ok', true, 'ramo_ativo', lower(COALESCE(v_sub, '')) = 'metalmecanica', 'industria_subtipo', v_sub,
    'plantas', v_plants, 'preset', v_preset, 'modelos', v_fichas, 'itens_producao', v_itens, 'preco_config', v_cfg,
    'demo', EXISTS (SELECT 1 FROM companies c WHERE c.id = p_company_id AND c.is_demo));
END $fn$;
REVOKE ALL ON FUNCTION public.fn_mm_ramo_resumo(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mm_ramo_resumo(uuid) TO authenticated, service_role;

-- 3.2) Aplica o preset "Implementos rodoviários" na planta (só cria o que falta) e liga o ramo da empresa quando vazio.
CREATE OR REPLACE FUNCTION public.fn_mm_preset_aplicar(p_company_id uuid, p_plant_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_res jsonb; v_ligou boolean := false;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  v_res := public.fn__ind_preset_aplicar(p_company_id, p_plant_id, 'metalmecanica');
  UPDATE companies SET industria_subtipo = 'metalmecanica'
   WHERE id = p_company_id AND (industria_subtipo IS NULL OR btrim(industria_subtipo) = '');
  v_ligou := FOUND;
  RETURN v_res || jsonb_build_object('ramo_ligado', v_ligou);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_mm_preset_aplicar(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mm_preset_aplicar(uuid, uuid) TO authenticated, service_role;

-- ============================================================================================================
-- 4) Menu Indústria › Metal-mecânica, system_screens e "?" (RD-95)
-- ============================================================================================================
INSERT INTO public.module_subgrupos (id, label, grupo, ordem, ativo, descricao)
VALUES ('metalmecanica', 'Metal-mecânica', 'industrial', 15, true, 'Implementos rodoviários: modelos, ficha de montagem, custo e preço, produtividade e importação')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.module_catalog (id, nome, rota, grupo, subgrupo, icone, ordem, ativo, is_shared, ramos_aplicaveis, surface_in_groups, descricao) VALUES
  ('metalmecanica_inicio', 'Configuração do ramo', '/dashboard/industrial/metalmecanica', 'industrial', 'metalmecanica', 'Factory', 300, true, true,
   ARRAY['metalmecanica']::text[], ARRAY[]::text[], 'Implementos rodoviários: preset de setores e cargos, modelos, itens do estoque e formação de preço.')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.plan_modules (id, plan_id, module_id)
SELECT gen_random_uuid(), pm.plan_id, 'metalmecanica_inicio' FROM (SELECT DISTINCT plan_id FROM public.plan_modules WHERE module_id = 'producao_montar_produto') pm
 WHERE NOT EXISTS (SELECT 1 FROM public.plan_modules x WHERE x.plan_id = pm.plan_id AND x.module_id = 'metalmecanica_inicio');

INSERT INTO public.system_screens
  (id, rota, area, titulo, descricao_funcional, modulo, estado_real, prioridade_monitoramento, rpcs_chamadas, auditavel_robo, motivo_nao_auditavel)
VALUES
  ('mm_configuracao_ramo', '/dashboard/industrial/metalmecanica', 'industria', 'Metal-mecânica · Configuração do ramo',
   'Tela 200: liga o ramo "Implementos rodoviários" (CNAE 29.30-1), aplica o preset de setores e cargos na planta (só o que falta), mostra os modelos, os itens de estoque de produção e a formação de preço da empresa, com os atalhos para as próximas telas.',
   'metalmecanica', 'pronto', 'alta', ARRAY['fn_mm_ramo_resumo','fn_mm_preset_aplicar']::text[], true, NULL)
ON CONFLICT (id) DO UPDATE SET rota = EXCLUDED.rota, titulo = EXCLUDED.titulo, descricao_funcional = EXCLUDED.descricao_funcional,
  modulo = EXCLUDED.modulo, estado_real = EXCLUDED.estado_real, rpcs_chamadas = EXCLUDED.rpcs_chamadas, atualizado_em = now();

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, 'Metal-mecânica', v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/industrial/metalmecanica', 'industria', 'publicado'
FROM (VALUES
  ('mm.ramo.tela', 'Configuração do ramo', 'Confira o ramo, aplique o modelo de setores e cargos e siga para os modelos de reboque.', 'Deixa a fábrica pronta para montar a ficha e o custo de cada modelo.', 'Implementos rodoviários · 10 setores · 7 cargos', 'Montar fichas antes de ter setores e cargos.', 1),
  ('mm.ramo.status', 'Ramo da empresa', 'Mostra se a empresa está no ramo Implementos rodoviários (CNAE 29.30-1).', 'O ramo libera o menu Metal-mecânica.', 'Ativo', 'Achar que o menu aparece sem o ramo ligado.', 2),
  ('mm.ramo.planta', 'Planta', 'A fábrica (unidade) onde os setores e cargos ficam.', 'Setores, cargos e passos são da planta.', 'Fábrica matriz', 'Aplicar o modelo na planta errada.', 3),
  ('mm.ramo.preset', 'Aplicar modelo do ramo', 'Cria na planta os setores e cargos que ainda faltam. Não apaga nem renomeia o que já existe.', 'Começar sem digitar setor por setor.', 'Cria Corte, Dobra, Solda/Chassi e mais 7 setores', 'Aplicar e esperar que apague setores antigos.', 4),
  ('mm.ramo.setores', 'Setores', 'Os setores de produção do modelo do ramo e quais ainda faltam na planta.', 'Cada passo da ficha acontece num setor.', 'Solda/Chassi', 'Juntar Pintura e Montagem final num setor só.', 5),
  ('mm.ramo.cargos', 'Cargos', 'Os cargos do modelo do ramo e quais ainda faltam na planta.', 'O custo/hora do cargo vem da folha e vira custo do passo.', 'Soldador', 'Usar o nome da pessoa no lugar do cargo.', 6),
  ('mm.ramo.modelos', 'Modelos', 'Os modelos de reboque cadastrados, com revisão, conjuntos e opcionais.', 'Atalho para a ficha e o custo de cada modelo.', 'Reboque boiadeiro 3 eixos · rev. 1', 'Cadastrar cada pedido como modelo novo.', 7),
  ('mm.ramo.itens', 'Itens de produção', 'Quantos itens do estoque estão marcados para uso na produção.', 'A ficha busca os materiais nesse cadastro, com o custo médio.', '60 itens', 'Criar material fora do estoque.', 8),
  ('mm.ramo.preco', 'Formação de preço', 'Os parâmetros de preço da empresa: R$/h indireto, margem ou markup, impostos, comissão e frete.', 'Base do preço sugerido de cada modelo.', 'Margem alvo 18% · R$ 38/h indireto', 'Usar alíquota sem conferir com o contador.', 9),
  ('mm.ramo.demo', 'Dado de exemplo', 'Os dados desta empresa são fictícios, para demonstração.', 'Mostra o caminho completo sem dado real.', 'Reboque boiadeiro 2 eixos (exemplo)', 'Usar os números de exemplo para vender.', 10)
) AS v(chave, rotulo, o_que, para_que, exemplo, erro, ordem)
ON CONFLICT (chave) DO NOTHING;

-- ============================================================================================================
-- 5) DEMO "Metal-mecânica Modelo - DEMO" (b0700000-…-00d). Toda escrita abaixo é só nesta empresa (is_demo).
-- ============================================================================================================
INSERT INTO public.companies (id, org_id, razao_social, nome_fantasia, is_demo, ambiente_tenant, cnpj, restrita_ps_admin, uf_fiscal, industria_subtipo, cnae)
VALUES ('b0700000-0000-4000-a000-00000000000d', 'c830f980-9be9-40c1-bb46-584cdc92dd65',
        'Metal-mecânica Modelo Demonstração LTDA', 'Metal-mecânica Modelo - DEMO', true, 'auditoria', '55500000000754', false, 'SC',
        'metalmecanica', '2930101')
ON CONFLICT (id) DO NOTHING;

-- 5.0) A casca da DEMO já pode existir (criada pela #8120, migration 20261210050145, sem subtipo/fiscal): o INSERT acima
--      pula e estes campos ficariam vazios. Completa SÓ a DEMO (id fixo + is_demo) e só o que estiver vazio/diferente.
UPDATE public.companies
   SET industria_subtipo = 'metalmecanica', uf_fiscal = 'SC', cnpj = '55500000000754', cnae = '2930101'
 WHERE id = 'b0700000-0000-4000-a000-00000000000d' AND is_demo
   AND (industria_subtipo IS DISTINCT FROM 'metalmecanica' OR uf_fiscal IS DISTINCT FROM 'SC'
        OR cnpj IS DISTINCT FROM '55500000000754' OR cnae IS DISTINCT FROM '2930101');

DO $demo$
DECLARE
  c_emp constant uuid := 'b0700000-0000-4000-a000-00000000000d';
  c_plant constant uuid := 'b0700000-0000-4000-a00d-000000000001';
  c_comp constant date := date_trunc('month', current_date - interval '1 month')::date;  -- última folha fechada
  v_ok boolean;
BEGIN
  SELECT is_demo INTO v_ok FROM companies WHERE id = c_emp;
  IF NOT COALESCE(v_ok, false) THEN RAISE NOTICE 'DEMO metal-mecânica ausente ou não-demo: nada gravado'; RETURN; END IF;

  -- 5.1) Assinaturas (Indústria + Gestão Empresarial, que tem o estoque) e acesso dos usuários das outras DEMOs
  INSERT INTO tenant_subscriptions (company_id, plan_id, status, monthly_price_brl, billing_cycle, tier, observacao)
  SELECT c_emp, p.plan_id, 'active', 0, 'monthly', 'pro', p.obs
    FROM (VALUES ('v15_industrial_grande', 'Demonstração · Metal-mecânica (Indústria)'),
                 ('v15_gestao_empresarial_pro', 'Demonstração · Metal-mecânica (estoque, compras e fiscal da GE)')) AS p(plan_id, obs)
   WHERE NOT EXISTS (SELECT 1 FROM tenant_subscriptions ts WHERE ts.company_id = c_emp AND ts.plan_id = p.plan_id);

  INSERT INTO user_companies (user_id, company_id, role, origem)
  SELECT DISTINCT ON (uc.user_id) uc.user_id, c_emp, uc.role, uc.origem
    FROM user_companies uc JOIN companies d ON d.id = uc.company_id
   WHERE d.is_demo AND d.id::text LIKE 'b0700000-0000-4000-a000-%' AND d.id <> c_emp
     AND NOT EXISTS (SELECT 1 FROM user_companies x WHERE x.user_id = uc.user_id AND x.company_id = c_emp)
   ORDER BY uc.user_id, (d.id = 'b0700000-0000-4000-a000-000000000005') DESC, uc.created_at;

  INSERT INTO demo_por_area (area, company_id) VALUES ('industria_metalmecanica', c_emp)
  ON CONFLICT (area) DO UPDATE SET company_id = EXCLUDED.company_id;

  -- 5.2) Planta e preset
  INSERT INTO industrial_plants (id, company_id, nome_planta, codigo_planta, cidade_estado, num_turnos, horas_turno, dias_operacao_mes, num_linhas_producao, is_active)
  VALUES (c_plant, c_emp, 'Fábrica de implementos (exemplo)', 'FAB-01', 'Chapecó/SC', 1, 8.8, 21, 1, true)
  ON CONFLICT (id) DO NOTHING;
  PERFORM fn__ind_preset_aplicar(c_emp, c_plant, 'metalmecanica');

  -- 5.3) 60 itens de estoque (GE) com custo médio. Perfis: peso_liquido = kg por metro. Sem custo médio = "estimado".
  INSERT INTO erp_produtos (company_id, codigo, nome, descricao, tipo, categoria, unidade, unidade_compra, unidade_inventario, fator_conversao,
                            preco_custo, preco_custo_medio, custo_medio_origem, peso_liquido, uso_venda, uso_compra, uso_producao, ativo, classificacao_bom)
  SELECT c_emp, v.cod, v.nome, 'Dado de exemplo', 'produto', v.cat, v.un, v.un, v.un, 1, v.custo,
         CASE WHEN v.medio THEN v.custo END, CASE WHEN v.medio THEN 'exemplo' END, v.kgm, false, true, true, true, 'material'
    FROM (VALUES
      ('MM-001','Chapa aço carbono 2,00 mm','Chapas','KG',7.40,true,NULL::numeric),
      ('MM-002','Chapa aço carbono 2,65 mm','Chapas','KG',7.35,true,NULL),
      ('MM-003','Chapa aço carbono 3,00 mm','Chapas','KG',7.30,true,NULL),
      ('MM-004','Chapa aço carbono 4,75 mm','Chapas','KG',7.20,true,NULL),
      ('MM-005','Chapa aço carbono 6,30 mm','Chapas','KG',7.15,true,NULL),
      ('MM-006','Chapa aço carbono 8,00 mm','Chapas','KG',7.10,true,NULL),
      ('MM-007','Chapa xadrez 3,00 mm (piso)','Chapas','KG',8.20,true,NULL),
      ('MM-008','Chapa galvanizada 1,25 mm','Chapas','KG',9.80,true,NULL),
      ('MM-009','Perfil U 6" x 2" 4,75 mm (9,30 kg/m)','Perfis','KG',8.10,true,9.30),
      ('MM-010','Perfil U 4" x 1.1/2" 3,00 mm (4,60 kg/m)','Perfis','KG',8.15,true,4.60),
      ('MM-011','Viga I 8" longarina (15,00 kg/m)','Perfis','KG',8.90,true,15.00),
      ('MM-012','Tubo retangular 80x40x2,00 mm (3,60 kg/m)','Perfis','KG',9.20,true,3.60),
      ('MM-013','Tubo retangular 50x30x1,50 mm (1,70 kg/m)','Perfis','KG',9.40,true,1.70),
      ('MM-014','Tubo redondo 1.1/2" x 2,00 mm (2,00 kg/m)','Perfis','KG',9.30,true,2.00),
      ('MM-015','Cantoneira 2" x 3/16" (3,60 kg/m)','Perfis','KG',8.40,true,3.60),
      ('MM-016','Barra chata 2" x 1/4" (2,50 kg/m)','Perfis','KG',8.30,true,2.50),
      ('MM-017','Perfil cartola 75x40x2,00 mm (2,40 kg/m)','Perfis','KG',8.60,true,2.40),
      ('MM-018','Tubo quadrado 40x40x1,50 mm (1,80 kg/m)','Perfis','KG',9.30,true,1.80),
      ('MM-019','Parafuso sextavado M12x40 classe 8.8','Fixação','UN',1.15,true,NULL),
      ('MM-020','Parafuso sextavado M16x50 classe 8.8','Fixação','UN',2.40,true,NULL),
      ('MM-021','Grampo U de mola 3/4"','Fixação','UN',18.50,true,NULL),
      ('MM-022','Porca sextavada M12','Fixação','UN',0.45,true,NULL),
      ('MM-023','Porca autotravante M16','Fixação','UN',0.95,true,NULL),
      ('MM-024','Arruela lisa M12','Fixação','UN',0.18,true,NULL),
      ('MM-025','Rebite de repuxo 3/16"','Fixação','UN',0.22,true,NULL),
      ('MM-026','Dobradiça de porteira','Fixação','UN',38.00,true,NULL),
      ('MM-027','Trinco de porteira','Fixação','UN',52.00,true,NULL),
      ('MM-028','Eixo tubular 10 t','Rodagem e suspensão','UN',4850.00,true,NULL),
      ('MM-029','Cubo de roda 10 furos','Rodagem e suspensão','UN',690.00,true,NULL),
      ('MM-030','Tambor de freio','Rodagem e suspensão','UN',540.00,true,NULL),
      ('MM-031','Feixe de molas 10 lâminas','Rodagem e suspensão','UN',1180.00,true,NULL),
      ('MM-032','Suporte de mola (balancim)','Rodagem e suspensão','UN',260.00,true,NULL),
      ('MM-033','Pino-rei 2"','Rodagem e suspensão','UN',395.00,true,NULL),
      ('MM-034','Pé de apoio (par)','Rodagem e suspensão','UN',1650.00,true,NULL),
      ('MM-035','Câmara de freio 30/30','Rodagem e suspensão','UN',420.00,true,NULL),
      ('MM-036','Válvula relé de freio','Rodagem e suspensão','UN',310.00,true,NULL),
      ('MM-037','Pneu 275/80 R22.5','Rodagem e suspensão','UN',2150.00,true,NULL),
      ('MM-038','Roda de aço 22.5 x 8.25','Rodagem e suspensão','UN',790.00,true,NULL),
      ('MM-039','Para-lama plástico','Rodagem e suspensão','UN',210.00,true,NULL),
      ('MM-040','Mangueira de ar do freio','Rodagem e suspensão','M',14.50,true,NULL),
      ('MM-041','Ajustador de freio automático','Rodagem e suspensão','UN',360.00,true,NULL),
      ('MM-042','Lanterna traseira LED','Elétrica','UN',145.00,true,NULL),
      ('MM-043','Lanterna lateral LED âmbar','Elétrica','UN',32.00,true,NULL),
      ('MM-044','Lâmpada LED de placa','Elétrica','UN',28.00,true,NULL),
      ('MM-045','Chicote elétrico principal 7 vias','Elétrica','UN',980.00,true,NULL),
      ('MM-046','Tomada 7 polos','Elétrica','UN',65.00,false,NULL),
      ('MM-047','Faixa refletiva','Elétrica','M',9.80,false,NULL),
      ('MM-048','Primer epóxi','Pintura','L',46.00,true,NULL),
      ('MM-049','Tinta PU de acabamento','Pintura','L',69.00,true,NULL),
      ('MM-050','Thinner','Pintura','L',22.00,true,NULL),
      ('MM-051','Massa poliéster','Pintura','KG',34.00,true,NULL),
      ('MM-052','Eletrodo E7018','Consumíveis de solda','KG',29.00,true,NULL),
      ('MM-053','Arame MIG ER70S-6 1,0 mm','Consumíveis de solda','KG',18.50,true,NULL),
      ('MM-054','Gás de solda mistura argônio/CO2','Consumíveis de solda','M3',14.00,true,NULL),
      ('MM-055','Disco de corte 7"','Consumíveis de solda','UN',9.50,true,NULL),
      ('MM-056','Disco flap 7"','Consumíveis de solda','UN',14.00,true,NULL),
      ('MM-057','Oxigênio industrial','Consumíveis de solda','M3',11.00,true,NULL),
      ('MM-058','Piso de borracha antiderrapante','Acessórios','M2',98.00,true,NULL),
      ('MM-059','Suspensão pneumática (por eixo)','Acessórios','UN',9800.00,true,NULL),
      ('MM-060','Caixa de ferramentas em aço','Acessórios','UN',480.00,false,NULL)
    ) AS v(cod, nome, cat, un, custo, medio, kgm)
   WHERE NOT EXISTS (SELECT 1 FROM erp_produtos e WHERE e.company_id = c_emp AND e.codigo = v.cod);

  -- 5.4) Folha fictícia: 3 pessoas por cargo (LGPD: retrato só com 3+), horas normais 220 h, competência da última folha.
  --      O cargo é ligado à FUNÇÃO da folha (prod_cargo_folha_vinculo) e o custo/hora sai pela conta do épico (P3).
  INSERT INTO ind_pessoa (company_id, matricula, nome, vinculo, apura_ponto, setor, ativo, origem, observacao)
  SELECT c_emp, 9000 + f.n, 'Pessoa exemplo ' || lpad(f.n::text, 2, '0'), 'clt', false, f.setor, true, 'manual', 'Dado de exemplo'
    FROM (SELECT row_number() OVER (ORDER BY c.ord, g.i)::int AS n, c.setor
            FROM (VALUES (1,'Operador de corte/dobra','CORTE'),(2,'Soldador','SOLDA/CHASSI'),(3,'Montador','MONTAGEM FINAL'),
                         (4,'Pintor','PINTURA'),(5,'Eletricista','ELÉTRICA'),(6,'Inspetor','QUALIDADE'),(7,'Ajudante','EXPEDIÇÃO')) AS c(ord, cargo, setor)
            CROSS JOIN generate_series(1, 3) g(i)) f
   WHERE NOT EXISTS (SELECT 1 FROM ind_pessoa p WHERE p.company_id = c_emp AND p.matricula = 9000 + f.n);

  INSERT INTO folha_competencia (company_id, matricula, competencia, nome, cargo, salario_base, total_vencimentos, total_descontos, liquido,
                                 remuneracao, total_geral, fgts_mes, origem, custo_estimado)
  SELECT c_emp, 9000 + f.n, c_comp, 'Pessoa exemplo ' || lpad(f.n::text, 2, '0'), f.cargo, f.sal, f.sal, round(f.sal * 0.11, 2), round(f.sal * 0.89, 2),
         f.sal, round(f.sal * 1.68, 2), round(f.sal * 0.08, 2), 'exemplo', false
    FROM (SELECT row_number() OVER (ORDER BY c.ord, g.i)::int AS n, c.cargo, (c.sal + (g.i - 2) * 120)::numeric AS sal
            FROM (VALUES (1,'Operador de corte/dobra',3100),(2,'Soldador',3600),(3,'Montador',3000),
                         (4,'Pintor',2900),(5,'Eletricista',3400),(6,'Inspetor',3800),(7,'Ajudante',2200)) AS c(ord, cargo, sal)
            CROSS JOIN generate_series(1, 3) g(i)) f
   WHERE NOT EXISTS (SELECT 1 FROM folha_competencia x WHERE x.company_id = c_emp AND x.matricula = 9000 + f.n AND x.competencia = c_comp);

  INSERT INTO folha_verba (folha_competencia_id, company_id, matricula, competencia, codigo_verba, descricao, valor, tipo, referencia_horas, origem)
  SELECT fc.id, c_emp, fc.matricula, c_comp, '001', 'HORAS NORMAIS', fc.salario_base, 'provento', 220, 'exemplo'
    FROM folha_competencia fc
   WHERE fc.company_id = c_emp AND fc.competencia = c_comp
     AND NOT EXISTS (SELECT 1 FROM folha_verba v WHERE v.folha_competencia_id = fc.id AND v.codigo_verba = '001');

  INSERT INTO prod_cargo_folha_vinculo (company_id, plant_id, cargo_id, tipo, valor)
  SELECT c_emp, c_plant, c.id, 'funcao', c.nome FROM prod_cargo c
   WHERE c.company_id = c_emp AND c.plant_id = c_plant
  ON CONFLICT (cargo_id, tipo, valor) DO NOTHING;
  PERFORM fn__prod_custo_hora_folha_calcular(c_emp, c_comp);

  -- 5.5) Formação de preço da DEMO (alíquotas ilustrativas, "a confirmar com o contador")
  INSERT INTO ind_preco_config (company_id, indireto_hora, modo_preco, margem_alvo_pct, markup_pct, ipi_pct, icms_pct, pis_cofins_pct,
                                ibs_cbs_pct, comissao_pct, frete_valor, aliquotas_confirmadas, aliquotas_obs)
  VALUES (c_emp, 38, 'margem', 18, 35, 0, 12, 3.65, 0, 3, 0, false,
          'Dado de exemplo. Alíquotas ilustrativas: confirme NCM, IPI, ICMS, PIS/COFINS e IBS/CBS com o contador.')
  ON CONFLICT (company_id) DO NOTHING;
END $demo$;

-- 5.6) Modelos, conjuntos, materiais, terceiros, passos e opcionais (2 e 3 eixos). Quantidades por modelo: (q2, q3).
DO $modelos$
DECLARE
  c_emp constant uuid := 'b0700000-0000-4000-a000-00000000000d';
  c_plant constant uuid := 'b0700000-0000-4000-a00d-000000000001';
  m record; v_ficha uuid; v_conj uuid; v_op uuid; r record; v_prod uuid; v_qtd numeric; v_mem text; v_kgm numeric; v_ok boolean;
BEGIN
  SELECT is_demo INTO v_ok FROM companies WHERE id = c_emp;
  IF NOT COALESCE(v_ok, false) THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM fichas_tecnicas WHERE company_id = c_emp AND tipo_ficha = 'modelo') THEN RETURN; END IF;  -- idempotente

  FOR m IN SELECT * FROM (VALUES (2, 'RB-2E', 'Reboque boiadeiro 2 eixos', 165000::numeric), (3, 'RB-3E', 'Reboque boiadeiro 3 eixos', 215000::numeric)) AS t(eixos, cod, nome, praticado) LOOP
    INSERT INTO fichas_tecnicas (company_id, codigo, nome, categoria, descricao, unidade, tipo_ficha, plant_id, revisao, preco_praticado, dado_exemplo, ativo)
    VALUES (c_emp, m.cod, m.nome, 'Implementos rodoviários', 'Dado de exemplo. Reboque boiadeiro de ' || m.eixos || ' eixos, carroceria em tubo e piso xadrez.',
            'UN', 'modelo', c_plant, 1, m.praticado, true, true)
    RETURNING id INTO v_ficha;

    -- conjuntos
    INSERT INTO ficha_conjunto (company_id, ficha_id, nome, ordem)
    SELECT c_emp, v_ficha, r2.nome, r2.ordem FROM ind_ramo_preset r2 WHERE r2.ramo = 'metalmecanica' AND r2.tipo = 'conjunto';

    -- materiais: (conjunto, código, método, q2, q3, perda %, espessura mm)
    FOR r IN SELECT * FROM (VALUES
      ('Chassi','MM-011','perfil_m',18,23,5,NULL::numeric),
      ('Chassi','MM-009','perfil_m',14,17,5,NULL),
      ('Chassi','MM-005','chapa_m2',2.0,2.5,10,6.3),
      ('Chassi','MM-033','direto',1,1,0,NULL),
      ('Chassi','MM-034','direto',1,1,0,NULL),
      ('Chassi','MM-052','direto',6,8,5,NULL),
      ('Chassi','MM-053','direto',14,18,5,NULL),
      ('Chassi','MM-054','direto',9,12,0,NULL),
      ('Chassi','MM-057','direto',4,5,0,NULL),
      ('Chassi','MM-055','direto',10,12,0,NULL),
      ('Chassi','MM-019','direto',40,50,5,NULL),
      ('Chassi','MM-022','direto',40,50,5,NULL),
      ('Carroceria','MM-012','perfil_m',120,150,5,NULL),
      ('Carroceria','MM-013','perfil_m',160,200,5,NULL),
      ('Carroceria','MM-007','chapa_m2',22,28,8,3.0),
      ('Carroceria','MM-003','chapa_m2',18,23,10,3.0),
      ('Carroceria','MM-015','perfil_m',30,38,5,NULL),
      ('Carroceria','MM-026','direto',6,6,0,NULL),
      ('Carroceria','MM-027','direto',4,4,0,NULL),
      ('Carroceria','MM-025','direto',300,380,5,NULL),
      ('Carroceria','MM-053','direto',10,13,5,NULL),
      ('Carroceria','MM-054','direto',7,9,0,NULL),
      ('Carroceria','MM-056','direto',8,10,0,NULL),
      ('Eixos e suspensão','MM-028','direto',2,3,0,NULL),
      ('Eixos e suspensão','MM-029','direto',4,6,0,NULL),
      ('Eixos e suspensão','MM-030','direto',4,6,0,NULL),
      ('Eixos e suspensão','MM-031','direto',4,6,0,NULL),
      ('Eixos e suspensão','MM-032','direto',6,8,0,NULL),
      ('Eixos e suspensão','MM-021','direto',8,12,0,NULL),
      ('Eixos e suspensão','MM-035','direto',4,6,0,NULL),
      ('Eixos e suspensão','MM-036','direto',1,1,0,NULL),
      ('Eixos e suspensão','MM-041','direto',4,6,0,NULL),
      ('Eixos e suspensão','MM-040','direto',18,24,5,NULL),
      ('Eixos e suspensão','MM-020','direto',24,36,5,NULL),
      ('Eixos e suspensão','MM-023','direto',24,36,5,NULL),
      ('Elétrica','MM-045','direto',1,1,0,NULL),
      ('Elétrica','MM-042','direto',2,2,0,NULL),
      ('Elétrica','MM-043','direto',10,14,0,NULL),
      ('Elétrica','MM-044','direto',1,1,0,NULL),
      ('Elétrica','MM-046','direto',1,1,0,NULL),
      ('Elétrica','MM-047','direto',24,30,5,NULL),
      ('Pintura e acabamento','MM-048','direto',28,36,5,NULL),
      ('Pintura e acabamento','MM-049','direto',34,44,5,NULL),
      ('Pintura e acabamento','MM-050','direto',18,24,0,NULL),
      ('Pintura e acabamento','MM-051','direto',4,5,5,NULL),
      ('Montagem final','MM-037','direto',8,12,0,NULL),
      ('Montagem final','MM-038','direto',8,12,0,NULL),
      ('Montagem final','MM-039','direto',4,6,0,NULL)
    ) AS t(conj, cod, metodo, q2, q3, perda, esp) LOOP
      SELECT k.id INTO v_conj FROM ficha_conjunto k WHERE k.ficha_id = v_ficha AND k.nome = r.conj;
      SELECT e.id, e.peso_liquido INTO v_prod, v_kgm FROM erp_produtos e WHERE e.company_id = c_emp AND e.codigo = r.cod;
      v_qtd := CASE WHEN m.eixos = 2 THEN r.q2 ELSE r.q3 END;
      IF r.metodo = 'chapa_m2' THEN
        v_mem := replace(v_qtd::text, '.', ',') || ' m² × ' || replace(r.esp::text, '.', ',') || ' mm × 7,85 = ' || replace(round(v_qtd * r.esp * 7.85, 2)::text, '.', ',') || ' kg';
        INSERT INTO ficha_itens (ficha_id, conjunto_id, produto_id, ordem, codigo, nome, unidade, quantidade, preco_unitario, perda_pct, tipo_item,
                                 metodo_coeficiente, calculo_params, memoria_calculo)
        SELECT v_ficha, v_conj, v_prod, (SELECT count(*) + 1 FROM ficha_itens x WHERE x.conjunto_id = v_conj), e.codigo, e.nome, 'KG',
               round(v_qtd * r.esp * 7.85, 3), NULL, r.perda, 'material', 'chapa_m2', jsonb_build_object('m2', v_qtd, 'espessura_mm', r.esp), v_mem
          FROM erp_produtos e WHERE e.id = v_prod;
      ELSIF r.metodo = 'perfil_m' THEN
        v_mem := replace(v_qtd::text, '.', ',') || ' m × ' || replace(v_kgm::text, '.', ',') || ' kg/m = ' || replace(round(v_qtd * v_kgm, 2)::text, '.', ',') || ' kg';
        INSERT INTO ficha_itens (ficha_id, conjunto_id, produto_id, ordem, codigo, nome, unidade, quantidade, preco_unitario, perda_pct, tipo_item,
                                 metodo_coeficiente, calculo_params, memoria_calculo)
        SELECT v_ficha, v_conj, v_prod, (SELECT count(*) + 1 FROM ficha_itens x WHERE x.conjunto_id = v_conj), e.codigo, e.nome, 'KG',
               round(v_qtd * v_kgm, 3), NULL, r.perda, 'material', 'perfil_m', jsonb_build_object('metros', v_qtd, 'kg_m', v_kgm), v_mem
          FROM erp_produtos e WHERE e.id = v_prod;
      ELSE
        INSERT INTO ficha_itens (ficha_id, conjunto_id, produto_id, ordem, codigo, nome, unidade, quantidade, preco_unitario, perda_pct, tipo_item, metodo_coeficiente)
        SELECT v_ficha, v_conj, v_prod, (SELECT count(*) + 1 FROM ficha_itens x WHERE x.conjunto_id = v_conj), e.codigo, e.nome, e.unidade,
               v_qtd, NULL, r.perda, 'material', 'direto'
          FROM erp_produtos e WHERE e.id = v_prod;
      END IF;
    END LOOP;

    -- serviços de terceiros: (conjunto, nome, fornecedor, v2, v3)
    INSERT INTO ficha_itens (ficha_id, conjunto_id, ordem, nome, unidade, quantidade, preco_unitario, fornecedor, tipo_item, perda_pct, obs)
    SELECT v_ficha, k.id, 100 + t.o, t.nome, 'SV', 1, CASE WHEN m.eixos = 2 THEN t.v2 ELSE t.v3 END, t.forn, 'terceiro', 0, 'Dado de exemplo'
      FROM (VALUES (1,'Pintura e acabamento','Jateamento do chassi e da carroceria','Fornecedor exemplo A',2800::numeric,3500::numeric),
                   (2,'Pintura e acabamento','Galvanização de peças pequenas','Fornecedor exemplo B',1900,2400),
                   (3,'Eixos e suspensão','Alinhamento dos eixos','Fornecedor exemplo C',450,600)) AS t(o, conj, nome, forn, v2, v3)
      JOIN ficha_conjunto k ON k.ficha_id = v_ficha AND k.nome = t.conj;

    -- passos: (conjunto, ordem, nome, tipo, setor, cargo, pessoas, min2, min3)
    INSERT INTO ficha_passo (company_id, ficha_id, conjunto_id, ordem, nome, tipo, setor_id, cargo_id, pessoas, tempo_min)
    SELECT c_emp, v_ficha, k.id, t.o, t.nome, t.tipo,
           (SELECT s.id FROM prod_setor s WHERE s.plant_id = c_plant AND s.nome = t.setor),
           (SELECT g.id FROM prod_cargo g WHERE g.plant_id = c_plant AND g.nome = t.cargo),
           t.pes, CASE WHEN m.eixos = 2 THEN t.m2 ELSE t.m3 END
      FROM (VALUES
        ('Chassi',1,'Cortar longarinas e travessas','corte','Corte','Operador de corte/dobra',1,240::numeric,300::numeric),
        ('Chassi',2,'Dobrar as chapas do chassi','dobra','Dobra','Operador de corte/dobra',1,120,150),
        ('Chassi',3,'Montar e soldar o chassi','solda','Solda/Chassi','Soldador',2,960,1200),
        ('Chassi',4,'Inspecionar o chassi','inspecao','Qualidade','Inspetor',1,60,60),
        ('Carroceria',1,'Cortar os tubos da carroceria','corte','Corte','Operador de corte/dobra',1,300,380),
        ('Carroceria',2,'Soldar a carroceria','solda','Carroceria','Soldador',2,1440,1800),
        ('Carroceria',3,'Montar porteiras e piso','montagem','Carroceria','Montador',2,240,300),
        ('Eixos e suspensão',1,'Montar eixos e molas','montagem','Eixos e suspensão','Montador',2,360,480),
        ('Eixos e suspensão',2,'Montar o sistema de freio','montagem','Eixos e suspensão','Montador',1,180,240),
        ('Elétrica',1,'Instalar chicote e lanternas','eletrica','Elétrica','Eletricista',1,300,360),
        ('Pintura e acabamento',1,'Preparar e aplicar massa','pintura','Pintura','Pintor',2,360,450),
        ('Pintura e acabamento',2,'Pintar primer e acabamento','pintura','Pintura','Pintor',2,480,600),
        ('Montagem final',1,'Montar rodas, pneus e para-lamas','montagem','Montagem final','Montador',2,180,240),
        ('Montagem final',2,'Inspeção final e teste de freio e luzes','inspecao','Qualidade','Inspetor',1,120,120),
        ('Montagem final',3,'Preparar a expedição','expedicao','Expedição','Ajudante',1,60,60)
      ) AS t(conj, o, nome, tipo, setor, cargo, pes, m2, m3)
      JOIN ficha_conjunto k ON k.ficha_id = v_ficha AND k.nome = t.conj;

    -- 3 opcionais: soma (piso de borracha), troca (suspensão pneumática no lugar do feixe de molas), soma (caixa de ferramentas)
    INSERT INTO fichas_tecnicas (company_id, codigo, nome, categoria, descricao, unidade, tipo_ficha, modelo_id, plant_id, revisao, dado_exemplo, ativo)
    VALUES (c_emp, m.cod || '-OP1', 'Piso de borracha antiderrapante', 'Opcional', 'Dado de exemplo. Soma o piso de borracha sobre a chapa xadrez.', 'UN', 'opcional', v_ficha, c_plant, 1, true, true)
    RETURNING id INTO v_op;
    INSERT INTO ficha_itens (ficha_id, produto_id, ordem, codigo, nome, unidade, quantidade, perda_pct, tipo_item, metodo_coeficiente, acao_opcional)
    SELECT v_op, e.id, 1, e.codigo, e.nome, e.unidade, CASE WHEN m.eixos = 2 THEN 22 ELSE 28 END, 5, 'material', 'direto', 'soma'
      FROM erp_produtos e WHERE e.company_id = c_emp AND e.codigo = 'MM-058';
    INSERT INTO ficha_passo (company_id, ficha_id, ordem, nome, tipo, setor_id, cargo_id, pessoas, tempo_min)
    SELECT c_emp, v_op, 1, 'Colar o piso de borracha', 'montagem',
           (SELECT s.id FROM prod_setor s WHERE s.plant_id = c_plant AND s.nome = 'Carroceria'),
           (SELECT g.id FROM prod_cargo g WHERE g.plant_id = c_plant AND g.nome = 'Montador'), 2, CASE WHEN m.eixos = 2 THEN 180 ELSE 220 END;

    INSERT INTO fichas_tecnicas (company_id, codigo, nome, categoria, descricao, unidade, tipo_ficha, modelo_id, plant_id, revisao, dado_exemplo, ativo)
    VALUES (c_emp, m.cod || '-OP2', 'Suspensão pneumática', 'Opcional', 'Dado de exemplo. Troca os feixes de molas por suspensão pneumática.', 'UN', 'opcional', v_ficha, c_plant, 1, true, true)
    RETURNING id INTO v_op;
    INSERT INTO ficha_itens (ficha_id, produto_id, ordem, codigo, nome, unidade, quantidade, perda_pct, tipo_item, metodo_coeficiente, acao_opcional, substitui_produto_id)
    SELECT v_op, e.id, 1, e.codigo, e.nome, e.unidade, m.eixos, 0, 'material', 'direto', 'troca',
           (SELECT x.id FROM erp_produtos x WHERE x.company_id = c_emp AND x.codigo = 'MM-031')
      FROM erp_produtos e WHERE e.company_id = c_emp AND e.codigo = 'MM-059';

    INSERT INTO fichas_tecnicas (company_id, codigo, nome, categoria, descricao, unidade, tipo_ficha, modelo_id, plant_id, revisao, dado_exemplo, ativo)
    VALUES (c_emp, m.cod || '-OP3', 'Caixa de ferramentas', 'Opcional', 'Dado de exemplo. Soma a caixa de ferramentas no chassi.', 'UN', 'opcional', v_ficha, c_plant, 1, true, true)
    RETURNING id INTO v_op;
    INSERT INTO ficha_itens (ficha_id, produto_id, ordem, codigo, nome, unidade, quantidade, perda_pct, tipo_item, metodo_coeficiente, acao_opcional)
    SELECT v_op, e.id, 1, e.codigo, e.nome, e.unidade, 1, 0, 'material', 'direto', 'soma'
      FROM erp_produtos e WHERE e.company_id = c_emp AND e.codigo = 'MM-060';
    INSERT INTO ficha_passo (company_id, ficha_id, ordem, nome, tipo, setor_id, cargo_id, pessoas, tempo_min)
    SELECT c_emp, v_op, 1, 'Soldar o suporte da caixa', 'solda',
           (SELECT s.id FROM prod_setor s WHERE s.plant_id = c_plant AND s.nome = 'Solda/Chassi'),
           (SELECT g.id FROM prod_cargo g WHERE g.plant_id = c_plant AND g.nome = 'Soldador'), 1, 60;

    -- revisão 1 publicada com o retrato dos custos da época (as chapas e a viga estavam mais baratas: o aviso
    -- "custo de item subiu desde a última revisão" aparece na tela de custo — dado de exemplo)
    INSERT INTO ficha_revisao (company_id, ficha_id, versao, resumo, custos, por, em)
    SELECT c_emp, v_ficha, 1, 'Revisão inicial do modelo (dado de exemplo).',
           COALESCE(jsonb_object_agg(e.id, CASE WHEN e.codigo IN ('MM-003','MM-005','MM-007','MM-011') THEN round(COALESCE(e.preco_custo_medio, e.preco_custo) * 0.94, 2)
                                                ELSE COALESCE(e.preco_custo_medio, e.preco_custo) END), '{}'::jsonb),
           NULL, now() - interval '20 days'
      FROM erp_produtos e WHERE e.company_id = c_emp AND e.id IN (SELECT i.produto_id FROM ficha_itens i WHERE i.ficha_id = v_ficha AND i.produto_id IS NOT NULL);
    INSERT INTO ficha_alteracao (company_id, ficha_id, o_que, revisao_id, em)
    SELECT c_emp, v_ficha, 'Ficha criada com 6 conjuntos, materiais, passos e serviços de terceiros (dado de exemplo).', rv.id, now() - interval '20 days'
      FROM ficha_revisao rv WHERE rv.ficha_id = v_ficha AND rv.versao = 1;
  END LOOP;
END $modelos$;
