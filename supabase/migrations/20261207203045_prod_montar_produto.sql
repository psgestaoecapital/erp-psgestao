-- Produção · P1 do épico do CEO (07/12): MONTAR O PRODUTO.
-- O usuário só vê PRODUTO e PASSOS. Fluxo, etapa, posto e estrutura continuam como tabelas e são criados POR TRÁS:
--   * cada ORIGEM (ex.: 283 bola sem alcatra) ganha uma raia própria (prod_fluxo, modo compartilhado, produto_origem_id);
--   * cada PASSO vira uma etapa dessa raia (prod_fluxo_etapa) com o seu posto (prod_posto) e o cargo do posto;
--   * a ligação origem → produto é a prod_estrutura (rendimento %), e a raia é ligada ao produto pela própria estrutura.
-- Passo "comum à origem" (produto_id nulo) é cadastrado uma vez por origem e reaproveitado por todos os cortes dela.
-- Nada do que existe se perde: as raias e etapas antigas ficam como estão; o assistente só cria e liga.
--
-- ADITIVA: 4 tabelas novas (prod_montagem_origem, prod_passo, prod_passo_modelo, prod_cargo_custo_hora), RPCs novas
-- (SECURITY DEFINER + fn_prod_assert_planta + REVOKE anon) e internas sem guarda (fn__*, sem EXECUTE para usuário).
-- Um CREATE OR REPLACE de função existente: fn_prod_ficha_tempos passa a esconder da rota de um produto os passos
-- PRÓPRIOS de outro produto da mesma origem (o resto é idêntico à definição viva).
-- Menu: "Montar produto" vira a 1ª tela de Produção. RD-95: "?" de todos os campos (erp_ajuda_campo).
-- Nenhum dado de cliente é alterado. O piloto (coxão mole) entra só na DEMO, na migration seguinte.

-- ============================================================================================================
-- 1) Tabelas
-- ============================================================================================================

-- 1.1) Uma raia de passos por origem (a raia é criada por trás; o usuário nunca a vê)
CREATE TABLE IF NOT EXISTS public.prod_montagem_origem (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id        uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  plant_id          uuid NOT NULL REFERENCES public.industrial_plants(id) ON DELETE CASCADE,
  origem_produto_id uuid NOT NULL REFERENCES public.prod_produto(id) ON DELETE CASCADE,
  fluxo_id          uuid NOT NULL REFERENCES public.prod_fluxo(id) ON DELETE CASCADE,
  setor_id          uuid REFERENCES public.prod_setor(id) ON DELETE SET NULL,
  -- como o custo dos passos comuns é dividido entre os cortes da origem (P3): pelo peso (padrão) ou por peças
  divisao           text NOT NULL DEFAULT 'peso' CHECK (divisao IN ('peso','pecas')),
  -- peso da peça de origem informado à mão, quando o sistema de produção não traz (kg por peça)
  kg_peca_manual    numeric CHECK (kg_peca_manual IS NULL OR kg_peca_manual > 0),
  criado_por        uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_prod_montagem_origem UNIQUE (company_id, plant_id, origem_produto_id)
);
ALTER TABLE public.prod_montagem_origem ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.prod_montagem_origem FROM PUBLIC, anon;
GRANT SELECT ON public.prod_montagem_origem TO authenticated;
DROP POLICY IF EXISTS prod_montagem_origem_sel ON public.prod_montagem_origem;
CREATE POLICY prod_montagem_origem_sel ON public.prod_montagem_origem FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());

-- 1.2) O PASSO que o usuário vê. 1:1 com a etapa (e o posto) criados por trás.
CREATE TABLE IF NOT EXISTS public.prod_passo (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id        uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  plant_id          uuid NOT NULL REFERENCES public.industrial_plants(id) ON DELETE CASCADE,
  origem_produto_id uuid NOT NULL REFERENCES public.prod_produto(id) ON DELETE CASCADE,
  produto_id        uuid REFERENCES public.prod_produto(id) ON DELETE CASCADE,   -- NULO = passo comum à origem
  fluxo_id          uuid NOT NULL REFERENCES public.prod_fluxo(id) ON DELETE CASCADE,
  etapa_id          uuid NOT NULL UNIQUE REFERENCES public.prod_fluxo_etapa(id) ON DELETE CASCADE,
  ordem             integer NOT NULL DEFAULT 1,
  nome              text NOT NULL CHECK (btrim(nome) <> ''),
  cargo_id          uuid REFERENCES public.prod_cargo(id) ON DELETE SET NULL,
  pessoas           numeric NOT NULL DEFAULT 1 CHECK (pessoas >= 0),
  -- tempo: "N peças em mm:ss" (tempo_seg + qtd_pecas) ou "s por peça" (tempo_seg com qtd_pecas = 1). Nulo = a medir.
  modo_tempo        text NOT NULL DEFAULT 'seg_por_peca' CHECK (modo_tempo IN ('pecas_em_tempo','seg_por_peca')),
  tempo_seg         numeric CHECK (tempo_seg IS NULL OR tempo_seg > 0),
  qtd_pecas         numeric NOT NULL DEFAULT 1 CHECK (qtd_pecas > 0),
  seg_por_peca      numeric GENERATED ALWAYS AS (CASE WHEN tempo_seg IS NOT NULL THEN round(tempo_seg / qtd_pecas, 4) END) STORED,
  -- tempo de passagem (esteira, túnel): conta no tempo da linha, mas não tem gente (sem custo de mão de obra)
  passagem          boolean NOT NULL DEFAULT false,
  recurso           text,                    -- equipamento ou câmara (opcional); a ligação ao consumidor vem no P4
  excluido_em       timestamptz,
  excluido_por      uuid,
  criado_por        uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.prod_passo ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.prod_passo FROM PUBLIC, anon;
GRANT SELECT ON public.prod_passo TO authenticated;
DROP POLICY IF EXISTS prod_passo_sel ON public.prod_passo;
CREATE POLICY prod_passo_sel ON public.prod_passo FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
CREATE INDEX IF NOT EXISTS ix_prod_passo_origem ON public.prod_passo (company_id, plant_id, origem_produto_id) WHERE excluido_em IS NULL;
CREATE INDEX IF NOT EXISTS ix_prod_passo_produto ON public.prod_passo (produto_id) WHERE excluido_em IS NULL AND produto_id IS NOT NULL;

-- 1.3) Modelos de passos (catálogo global, sem dono). Tempos só onde há medição de referência; o resto vem "a medir".
CREATE TABLE IF NOT EXISTS public.prod_passo_modelo (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  modelo       text NOT NULL,
  modelo_nome  text NOT NULL,
  descricao    text,
  ordem        integer NOT NULL,
  nome         text NOT NULL,
  comum        boolean NOT NULL DEFAULT false,
  tempo_seg    numeric,
  qtd_pecas    numeric NOT NULL DEFAULT 1,
  pessoas      numeric NOT NULL DEFAULT 1,
  passagem     boolean NOT NULL DEFAULT false,
  recurso      text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_prod_passo_modelo UNIQUE (modelo, ordem)
);
ALTER TABLE public.prod_passo_modelo ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.prod_passo_modelo FROM PUBLIC, anon;
GRANT SELECT ON public.prod_passo_modelo TO authenticated;
DROP POLICY IF EXISTS prod_passo_modelo_sel ON public.prod_passo_modelo;
CREATE POLICY prod_passo_modelo_sel ON public.prod_passo_modelo FOR SELECT TO authenticated USING (true);

INSERT INTO public.prod_passo_modelo (modelo, modelo_nome, descricao, ordem, nome, comum, tempo_seg, qtd_pecas, pessoas, passagem, recurso) VALUES
  -- Desossa de bola: tempos de referência medidos em chão de fábrica (cronometragem de 12/2026)
  ('desossa_bola', 'Desossa de bola', 'Passos da bola (sem alcatra) até a caixa: câmara, aranha, osso da anqueta e o corte.', 1, 'Tirar da câmara', true, 275, 15, 1, false, 'Câmara de resfriamento'),
  ('desossa_bola', 'Desossa de bola', NULL, 2, 'Aranha', true, 6, 1, 1, false, NULL),
  ('desossa_bola', 'Desossa de bola', NULL, 3, 'Osso da anqueta', true, 15, 1, 1, false, NULL),
  ('desossa_bola', 'Desossa de bola', NULL, 10, 'Tirar o corte', false, 12, 1, 1, false, NULL),
  ('desossa_bola', 'Desossa de bola', NULL, 11, 'Refile', false, 10, 1, 1, false, NULL),
  ('desossa_bola', 'Desossa de bola', NULL, 12, 'Esteira', false, 67, 1, 0, true, 'Esteira'),
  ('desossa_bola', 'Desossa de bola', NULL, 13, 'Embalar', false, 12, 1, 1, false, NULL),
  ('desossa_bola', 'Desossa de bola', NULL, 14, 'Seladora', false, NULL, 1, 1, false, 'Seladora'),
  ('desossa_bola', 'Desossa de bola', NULL, 15, 'Encolhimento', false, NULL, 1, 1, false, 'Túnel de encolhimento'),
  ('desossa_bola', 'Desossa de bola', NULL, 16, 'Embalagem secundária', false, NULL, 1, 1, false, NULL),
  ('desossa_bola', 'Desossa de bola', NULL, 17, 'Armazenamento', false, NULL, 1, 1, false, 'Câmara de estocagem'),
  -- Traseiro e dianteiro: só a sequência típica, todos "a medir" (sem número inventado)
  ('traseiro', 'Desossa de traseiro', 'Sequência típica do traseiro. Todos os tempos começam "a medir".', 1, 'Tirar da câmara', true, NULL, 1, 1, false, 'Câmara de resfriamento'),
  ('traseiro', 'Desossa de traseiro', NULL, 2, 'Separar a ponta de agulha', true, NULL, 1, 1, false, NULL),
  ('traseiro', 'Desossa de traseiro', NULL, 3, 'Separar a bola e o alcatra', true, NULL, 1, 1, false, NULL),
  ('traseiro', 'Desossa de traseiro', NULL, 10, 'Tirar o corte', false, NULL, 1, 1, false, NULL),
  ('traseiro', 'Desossa de traseiro', NULL, 11, 'Refile', false, NULL, 1, 1, false, NULL),
  ('traseiro', 'Desossa de traseiro', NULL, 12, 'Embalar', false, NULL, 1, 1, false, NULL),
  ('dianteiro', 'Desossa de dianteiro', 'Sequência típica do dianteiro. Todos os tempos começam "a medir".', 1, 'Tirar da câmara', true, NULL, 1, 1, false, 'Câmara de resfriamento'),
  ('dianteiro', 'Desossa de dianteiro', NULL, 2, 'Separar o pescoço e o peito', true, NULL, 1, 1, false, NULL),
  ('dianteiro', 'Desossa de dianteiro', NULL, 3, 'Tirar a paleta', true, NULL, 1, 1, false, NULL),
  ('dianteiro', 'Desossa de dianteiro', NULL, 10, 'Tirar o corte', false, NULL, 1, 1, false, NULL),
  ('dianteiro', 'Desossa de dianteiro', NULL, 11, 'Refile', false, NULL, 1, 1, false, NULL),
  ('dianteiro', 'Desossa de dianteiro', NULL, 12, 'Embalar', false, NULL, 1, 1, false, NULL)
ON CONFLICT (modelo, ordem) DO NOTHING;

-- 1.4) Custo/hora do cargo. P1: valor informado à mão ("estimado"). O P3 grava aqui o custo mensal tirado da folha.
CREATE TABLE IF NOT EXISTS public.prod_cargo_custo_hora (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  plant_id     uuid NOT NULL REFERENCES public.industrial_plants(id) ON DELETE CASCADE,
  cargo_id     uuid NOT NULL REFERENCES public.prod_cargo(id) ON DELETE CASCADE,
  competencia  date,                              -- 1º dia do mês; NULO = valor manual vigente (vale para todo mês sem folha)
  fonte        text NOT NULL DEFAULT 'manual' CHECK (fonte IN ('manual','folha')),
  valor        numeric NOT NULL CHECK (valor > 0),
  pessoas      integer,
  horas_pagas  numeric,
  custo_total  numeric,
  atualizado_por uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_prod_cargo_custo_hora ON public.prod_cargo_custo_hora (cargo_id, fonte, COALESCE(competencia, '1900-01-01'::date));
ALTER TABLE public.prod_cargo_custo_hora ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.prod_cargo_custo_hora FROM PUBLIC, anon, authenticated;   -- custo de pessoa: só pelas RPCs

-- ============================================================================================================
-- 2) Internas (sem guarda; só as RPCs e as migrations chamam). Sem EXECUTE para usuário.
-- ============================================================================================================

-- 2.1) Garante a raia (prod_fluxo) da origem e devolve o fluxo_id.
CREATE OR REPLACE FUNCTION public.fn__prod_montar_origem_garantir(p_company_id uuid, p_plant_id uuid, p_origem_produto_id uuid, p_setor_id uuid)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_fluxo uuid; v_setor uuid := p_setor_id; v_nome text; v_ordem int;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);  -- sem sessão (migration/rotina) passa; com sessão, só a empresa do usuário
  SELECT mo.fluxo_id INTO v_fluxo FROM prod_montagem_origem mo
    JOIN prod_fluxo f ON f.id = mo.fluxo_id AND f.deleted_at IS NULL
   WHERE mo.company_id = p_company_id AND mo.plant_id = p_plant_id AND mo.origem_produto_id = p_origem_produto_id;
  IF v_fluxo IS NOT NULL THEN
    IF p_setor_id IS NOT NULL THEN
      UPDATE prod_montagem_origem SET setor_id = p_setor_id, updated_at = now()
       WHERE company_id = p_company_id AND plant_id = p_plant_id AND origem_produto_id = p_origem_produto_id AND setor_id IS DISTINCT FROM p_setor_id;
      UPDATE prod_fluxo SET setor_id = p_setor_id, updated_at = now() WHERE id = v_fluxo AND setor_id IS DISTINCT FROM p_setor_id;
    END IF;
    RETURN v_fluxo;
  END IF;
  -- setor: o informado → o da raia que a estrutura já usa → um setor de desossa → o primeiro setor ativo
  IF v_setor IS NULL THEN
    SELECT f.setor_id INTO v_setor FROM prod_estrutura e JOIN prod_fluxo f ON f.id = e.fluxo_id
     WHERE e.company_id = p_company_id AND e.plant_id = p_plant_id AND e.origem_produto_id = p_origem_produto_id AND e.ativo AND f.setor_id IS NOT NULL
     LIMIT 1;
  END IF;
  IF v_setor IS NULL THEN
    SELECT s.id INTO v_setor FROM prod_setor s WHERE s.company_id = p_company_id AND s.plant_id = p_plant_id AND COALESCE(s.ativo, true)
     ORDER BY (public.fn_prod_norm(s.nome) LIKE '%desoss%') DESC, s.ordem NULLS LAST, s.nome LIMIT 1;
  END IF;
  IF v_setor IS NULL THEN RAISE EXCEPTION 'Cadastre ao menos um setor (sala) da planta antes de montar o produto.'; END IF;
  SELECT 'Passos · ' || COALESCE(NULLIF(btrim(o.codigo), '') || ' ', '') || o.nome INTO v_nome FROM prod_produto o WHERE o.id = p_origem_produto_id;
  SELECT COALESCE(max(ordem), 0) + 1 INTO v_ordem FROM prod_fluxo WHERE company_id = p_company_id AND plant_id = p_plant_id AND deleted_at IS NULL;
  INSERT INTO prod_fluxo (company_id, plant_id, setor_id, nome, modo, produto_id, produto_origem_id, ordem, direcao, ativo)
  VALUES (p_company_id, p_plant_id, v_setor, left(v_nome, 120), 'compartilhado', NULL, p_origem_produto_id, v_ordem, 'desmontagem', true)
  RETURNING id INTO v_fluxo;
  INSERT INTO prod_montagem_origem (company_id, plant_id, origem_produto_id, fluxo_id, setor_id, criado_por)
  VALUES (p_company_id, p_plant_id, p_origem_produto_id, v_fluxo, v_setor, auth.uid())
  ON CONFLICT (company_id, plant_id, origem_produto_id) DO UPDATE SET fluxo_id = EXCLUDED.fluxo_id, setor_id = EXCLUDED.setor_id, updated_at = now();
  RETURN v_fluxo;
END $fn$;

-- 2.2) Liga origem → produto (estrutura) com o rendimento e a raia da origem. Devolve o id da estrutura.
CREATE OR REPLACE FUNCTION public.fn__prod_montar_ligar(p_company_id uuid, p_plant_id uuid, p_produto_id uuid, p_origem_produto_id uuid,
  p_rendimento_pct numeric, p_fonte text, p_fluxo_id uuid)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_id uuid;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);  -- sem sessão (migration/rotina) passa; com sessão, só a empresa do usuário
  IF p_rendimento_pct IS NOT NULL AND (p_rendimento_pct <= 0 OR p_rendimento_pct > 100) THEN
    RAISE EXCEPTION 'O rendimento precisa ficar entre 0 e 100%%.'; END IF;
  SELECT e.id INTO v_id FROM prod_estrutura e
   WHERE e.company_id = p_company_id AND e.plant_id = p_plant_id AND e.origem_produto_id = p_origem_produto_id AND e.produto_id = p_produto_id
   ORDER BY e.ativo DESC, e.updated_at DESC LIMIT 1;
  IF v_id IS NULL THEN
    IF public.fn_prod_estrutura_alcanca(p_company_id, p_produto_id, p_origem_produto_id, NULL) THEN
      RAISE EXCEPTION 'Esta origem já sai deste produto (ligação em círculo).'; END IF;
    INSERT INTO prod_estrutura (company_id, plant_id, origem_produto_id, produto_id, fluxo_id, tipo_saida, rendimento_padrao_pct, fonte_padrao,
                                status, ativo, criado_por, atualizado_por)
    VALUES (p_company_id, p_plant_id, p_origem_produto_id, p_produto_id, p_fluxo_id, 'principal', p_rendimento_pct, p_fonte,
            'rascunho', true, auth.uid(), auth.uid()) RETURNING id INTO v_id;
  ELSE
    UPDATE prod_estrutura SET ativo = true, fluxo_id = p_fluxo_id,
           rendimento_padrao_pct = COALESCE(p_rendimento_pct, rendimento_padrao_pct),
           fonte_padrao = CASE WHEN p_rendimento_pct IS NOT NULL THEN p_fonte ELSE fonte_padrao END,
           atualizado_por = auth.uid(), updated_at = now()
     WHERE id = v_id;
  END IF;
  RETURN v_id;
END $fn$;

-- 2.3) Grava um passo (cria ou altera) com a etapa e o posto por trás. p_dados:
--   {id?, origem_produto_id, produto_id? (nulo = comum), nome, cargo_id?, pessoas, tempo_seg?, qtd_pecas?, modo_tempo?,
--    passagem?, recurso?, ordem?}
CREATE OR REPLACE FUNCTION public.fn__prod_montar_passo_gravar(p_company_id uuid, p_plant_id uuid, p_dados jsonb)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE
  v_id uuid := NULLIF(p_dados->>'id', '')::uuid;
  v_origem uuid := NULLIF(p_dados->>'origem_produto_id', '')::uuid;
  v_prod uuid := NULLIF(p_dados->>'produto_id', '')::uuid;
  v_nome text := NULLIF(btrim(COALESCE(p_dados->>'nome', '')), '');
  v_cargo uuid := NULLIF(p_dados->>'cargo_id', '')::uuid;
  v_passagem boolean := COALESCE((p_dados->>'passagem')::boolean, false);
  v_pessoas numeric := COALESCE(NULLIF(p_dados->>'pessoas', '')::numeric, CASE WHEN COALESCE((p_dados->>'passagem')::boolean, false) THEN 0 ELSE 1 END);
  v_tempo numeric := NULLIF(p_dados->>'tempo_seg', '')::numeric;
  v_qtd numeric := COALESCE(NULLIF(p_dados->>'qtd_pecas', '')::numeric, 1);
  v_modo text := COALESCE(NULLIF(p_dados->>'modo_tempo', ''), CASE WHEN COALESCE(NULLIF(p_dados->>'qtd_pecas', '')::numeric, 1) <> 1 THEN 'pecas_em_tempo' ELSE 'seg_por_peca' END);
  v_recurso text := NULLIF(btrim(COALESCE(p_dados->>'recurso', '')), '');
  v_ordem int := NULLIF(p_dados->>'ordem', '')::int;
  v_fluxo uuid; v_setor uuid; v_etapa uuid; v_posto uuid; v_num int; v_seg numeric;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);  -- sem sessão (migration/rotina) passa; com sessão, só a empresa do usuário
  IF v_nome IS NULL THEN RAISE EXCEPTION 'Dê um nome ao passo.'; END IF;
  IF v_pessoas < 0 THEN RAISE EXCEPTION 'O número de pessoas não pode ser negativo.'; END IF;
  IF v_tempo IS NOT NULL AND v_tempo <= 0 THEN RAISE EXCEPTION 'O tempo precisa ser maior que zero (ou deixe em branco: "a medir").'; END IF;
  IF v_qtd <= 0 THEN RAISE EXCEPTION 'O número de peças precisa ser maior que zero.'; END IF;
  IF v_modo NOT IN ('pecas_em_tempo','seg_por_peca') THEN v_modo := 'seg_por_peca'; END IF;
  IF v_cargo IS NOT NULL AND NOT EXISTS (SELECT 1 FROM prod_cargo c WHERE c.id = v_cargo AND c.company_id = p_company_id AND c.plant_id = p_plant_id) THEN
    RAISE EXCEPTION 'Cargo não encontrado nesta planta.'; END IF;
  v_seg := CASE WHEN v_tempo IS NOT NULL THEN round(v_tempo / v_qtd, 4) END;

  IF v_id IS NOT NULL THEN
    SELECT pa.etapa_id, pa.fluxo_id, pa.origem_produto_id, pa.produto_id INTO v_etapa, v_fluxo, v_origem, v_prod
      FROM prod_passo pa WHERE pa.id = v_id AND pa.company_id = p_company_id AND pa.plant_id = p_plant_id AND pa.excluido_em IS NULL;
    IF v_etapa IS NULL THEN RAISE EXCEPTION 'Passo não encontrado.'; END IF;
    SELECT posto_id INTO v_posto FROM prod_fluxo_etapa WHERE id = v_etapa;
    UPDATE prod_passo SET nome = v_nome, cargo_id = v_cargo, pessoas = v_pessoas, tempo_seg = v_tempo, qtd_pecas = v_qtd, modo_tempo = v_modo,
           passagem = v_passagem, recurso = v_recurso, ordem = COALESCE(v_ordem, ordem), updated_at = now()
     WHERE id = v_id;
    UPDATE prod_fluxo_etapa SET nome = v_nome, tempo_ciclo_seg = v_seg, pessoas = v_pessoas,
           tipo = CASE WHEN v_passagem THEN 'equipamento' ELSE 'manual' END, unidade = 'peça', updated_at = now()
     WHERE id = v_etapa;
    UPDATE prod_posto SET atividade = v_nome, cargo_id = v_cargo, updated_at = now() WHERE id = v_posto;
    RETURN v_id;
  END IF;

  IF v_origem IS NULL THEN RAISE EXCEPTION 'Escolha a origem do passo.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM prod_produto o WHERE o.id = v_origem AND o.company_id = p_company_id AND o.plant_id = p_plant_id) THEN
    RAISE EXCEPTION 'Origem não encontrada nesta planta.'; END IF;
  IF v_prod IS NOT NULL AND NOT EXISTS (SELECT 1 FROM prod_produto p WHERE p.id = v_prod AND p.company_id = p_company_id AND p.plant_id = p_plant_id) THEN
    RAISE EXCEPTION 'Produto não encontrado nesta planta.'; END IF;
  v_fluxo := public.fn__prod_montar_origem_garantir(p_company_id, p_plant_id, v_origem, NULL);
  SELECT setor_id INTO v_setor FROM prod_fluxo WHERE id = v_fluxo;
  IF v_ordem IS NULL THEN
    SELECT COALESCE(max(ordem), 0) + 1 INTO v_ordem FROM prod_passo
     WHERE fluxo_id = v_fluxo AND excluido_em IS NULL AND produto_id IS NOT DISTINCT FROM v_prod;
  END IF;
  -- posto por trás: número livre no setor
  SELECT COALESCE(max(ordem_linha), 0) + 1 INTO v_num FROM prod_posto WHERE company_id = p_company_id AND plant_id = p_plant_id AND setor_id = v_setor;
  WHILE EXISTS (SELECT 1 FROM prod_posto WHERE company_id = p_company_id AND plant_id = p_plant_id AND setor_id = v_setor AND numero = v_num::text) LOOP
    v_num := v_num + 1;
  END LOOP;
  INSERT INTO prod_posto (company_id, plant_id, setor_id, numero, atividade, cargo_id, alocacao, ordem_linha, ativo)
  VALUES (p_company_id, p_plant_id, v_setor, v_num::text, v_nome, v_cargo, 'fixa', v_num, true) RETURNING id INTO v_posto;
  -- etapa por trás: comuns primeiro (1..), próprios depois (100+)
  INSERT INTO prod_fluxo_etapa (company_id, plant_id, fluxo_id, posto_id, ordem, nome, tipo, tempo_ciclo_seg, pessoas, unidade)
  VALUES (p_company_id, p_plant_id, v_fluxo, v_posto, CASE WHEN v_prod IS NULL THEN v_ordem ELSE 100 + v_ordem END, v_nome,
          CASE WHEN v_passagem THEN 'equipamento' ELSE 'manual' END, v_seg, v_pessoas, 'peça')
  RETURNING id INTO v_etapa;
  INSERT INTO prod_passo (company_id, plant_id, origem_produto_id, produto_id, fluxo_id, etapa_id, ordem, nome, cargo_id, pessoas,
                          modo_tempo, tempo_seg, qtd_pecas, passagem, recurso, criado_por)
  VALUES (p_company_id, p_plant_id, v_origem, v_prod, v_fluxo, v_etapa, v_ordem, v_nome, v_cargo, v_pessoas,
          v_modo, v_tempo, v_qtd, v_passagem, v_recurso, auth.uid())
  RETURNING id INTO v_id;
  RETURN v_id;
END $fn$;

-- 2.4) Tira um passo (soft): o passo, a etapa e o posto por trás saem da rota; o histórico fica.
CREATE OR REPLACE FUNCTION public.fn__prod_montar_passo_tirar(p_company_id uuid, p_plant_id uuid, p_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_etapa uuid; v_posto uuid;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);  -- sem sessão (migration/rotina) passa; com sessão, só a empresa do usuário
  UPDATE prod_passo SET excluido_em = now(), excluido_por = auth.uid(), updated_at = now()
   WHERE id = p_id AND company_id = p_company_id AND plant_id = p_plant_id AND excluido_em IS NULL
  RETURNING etapa_id INTO v_etapa;
  IF v_etapa IS NULL THEN RETURN; END IF;
  UPDATE prod_fluxo_etapa SET deleted_at = now(), deleted_by = auth.uid(), delete_motivo = 'Passo removido em Montar produto', updated_at = now()
   WHERE id = v_etapa AND deleted_at IS NULL RETURNING posto_id INTO v_posto;
  UPDATE prod_posto SET ativo = false, updated_at = now() WHERE id = v_posto
     AND NOT EXISTS (SELECT 1 FROM prod_fluxo_etapa fe WHERE fe.posto_id = v_posto AND fe.deleted_at IS NULL);
END $fn$;

-- 2.5) kg por peça de um produto: sistema de produção (desossa: kg ÷ peças dos últimos 120 dias) → peso aproximado do cadastro.
CREATE OR REPLACE FUNCTION public.fn__prod_kg_por_peca(p_company_id uuid, p_plant_id uuid, p_produto_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_kg numeric; v_pc numeric; v_n int; v_codigos text[]; v_cad numeric; v_desde text := to_char(current_date - 120, 'YYYY-MM-DD');
BEGIN
  SELECT array_agg(DISTINCT c) INTO v_codigos FROM (
    SELECT btrim(pp.chave_externa) c FROM prod_produto pp WHERE pp.id = p_produto_id AND NULLIF(btrim(pp.chave_externa), '') IS NOT NULL
    UNION SELECT btrim(ce.codigo) FROM prod_produto_codigo_externo ce WHERE ce.produto_id = p_produto_id AND ce.ativo) x;
  IF v_codigos IS NOT NULL THEN
    -- a fonte guarda FOTOS acumuladas do mesmo documento (QTDE crescente): só a última foto por (documento, código)
    SELECT sum(u.kg), sum(u.pc), count(*) INTO v_kg, v_pc, v_n
      FROM (SELECT DISTINCT ON (f.raw->>'CHAVE_FATO', f.raw->>'COD_PRODUTO')
                   (f.raw->>'QTDE_PRI')::numeric AS kg, (f.raw->>'QTDE_INTERNA')::numeric AS pc
              FROM ind_atak_fato f
             WHERE f.company_id = p_company_id AND f.dominio = 'desossa_rendimento'
               AND f.raw->>'DATA_ESTOQUE' >= v_desde AND f.raw->>'COD_PRODUTO' = ANY (v_codigos)
               AND f.raw->>'COD_TIPO_MV' = 'F621'
             ORDER BY f.raw->>'CHAVE_FATO', f.raw->>'COD_PRODUTO', (f.raw->>'QTDE_PRI')::numeric DESC, f.imported_at DESC) u;
    IF v_pc > 0 AND v_kg > 0 THEN
      RETURN jsonb_build_object('valor', round(v_kg / v_pc, 3), 'fonte', 'producao', 'registros', v_n, 'kg', round(v_kg, 1), 'pecas', v_pc);
    END IF;
  END IF;
  SELECT peso_aprox_kg INTO v_cad FROM prod_produto WHERE id = p_produto_id;
  IF v_cad > 0 THEN RETURN jsonb_build_object('valor', v_cad, 'fonte', 'cadastro'); END IF;
  RETURN jsonb_build_object('valor', NULL, 'fonte', 'sem_dado');
END $fn$;

-- 2.6) Custo/hora do cargo numa competência. Ordem: folha do mês (P3) → ficha do RH da função ligada → valor manual (estimado).
CREATE OR REPLACE FUNCTION public.fn__prod_cargo_custo_hora(p_company_id uuid, p_plant_id uuid, p_cargo_id uuid, p_competencia date DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE r record; v_funcao uuid; v_rh jsonb; v_comp date := date_trunc('month', COALESCE(p_competencia, current_date))::date;
BEGIN
  IF p_cargo_id IS NULL THEN RETURN jsonb_build_object('valor', NULL, 'fonte', 'sem_cargo', 'estimado', true); END IF;
  SELECT * INTO r FROM prod_cargo_custo_hora k
   WHERE k.cargo_id = p_cargo_id AND k.company_id = p_company_id AND k.fonte = 'folha' AND k.competencia <= v_comp
   ORDER BY k.competencia DESC LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('valor', r.valor, 'fonte', 'folha', 'competencia', r.competencia, 'estimado', false,
      'pessoas', r.pessoas, 'horas_pagas', r.horas_pagas, 'atrasada', r.competencia < v_comp);
  END IF;
  SELECT c.funcao_mao_obra_id INTO v_funcao FROM prod_cargo c WHERE c.id = p_cargo_id;
  IF v_funcao IS NOT NULL THEN
    v_rh := public.fn_funcao_custo_hora(v_funcao);
    IF (v_rh->>'custo_hora') IS NOT NULL THEN
      RETURN jsonb_build_object('valor', (v_rh->>'custo_hora')::numeric, 'fonte', 'ficha_rh', 'estimado', COALESCE(v_rh->>'origem', '') = 'manual');
    END IF;
  END IF;
  SELECT * INTO r FROM prod_cargo_custo_hora k WHERE k.cargo_id = p_cargo_id AND k.company_id = p_company_id AND k.fonte = 'manual' AND k.competencia IS NULL;
  IF FOUND THEN RETURN jsonb_build_object('valor', r.valor, 'fonte', 'manual', 'estimado', true); END IF;
  RETURN jsonb_build_object('valor', NULL, 'fonte', 'sem_dado', 'estimado', true);
END $fn$;

-- 2.7) Custo de mão de obra do produto, por origem. É o motor do "R$/kg estimado" do P1 e da cascata do P3.
--   custo do passo por peça = s por peça × pessoas × custo/hora ÷ 3600 (passagem e "a medir" não custam)
--   passo comum: custo por peça da ORIGEM, dividido entre os cortes pelo PESO (padrão: R$ por kg de saída da origem,
--   igual para todos os cortes) ou por PEÇAS (÷ nº de cortes da origem)
--   R$/kg = (Σ próprios + parte dos comuns) ÷ kg por peça
CREATE OR REPLACE FUNCTION public.fn__prod_custo_produto(p_company_id uuid, p_plant_id uuid, p_produto_id uuid, p_competencia date DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE
  v_comp date := date_trunc('month', COALESCE(p_competencia, current_date))::date;
  v_kgp jsonb; v_kg numeric; o record; v_origens jsonb := '[]'::jsonb; v_passos jsonb; v_cargos jsonb;
  v_comum_origem numeric; v_proprio numeric; v_parte_comum numeric; v_kg_origem numeric; v_kg_origem_fonte text;
  v_soma_rend numeric; v_n_cortes int; v_kg_saida numeric; v_fator numeric; v_total numeric; v_pend jsonb; v_mo record;
BEGIN
  v_kgp := public.fn__prod_kg_por_peca(p_company_id, p_plant_id, p_produto_id);
  v_kg := (v_kgp->>'valor')::numeric;

  -- custo/hora de cada cargo usado (uma vez por cargo)
  SELECT COALESCE(jsonb_object_agg(c.cargo_id::text, public.fn__prod_cargo_custo_hora(p_company_id, p_plant_id, c.cargo_id, v_comp)), '{}'::jsonb)
    INTO v_cargos
    FROM (SELECT DISTINCT pa.cargo_id FROM prod_passo pa
           WHERE pa.company_id = p_company_id AND pa.plant_id = p_plant_id AND pa.excluido_em IS NULL AND pa.cargo_id IS NOT NULL
             AND (pa.produto_id = p_produto_id OR (pa.produto_id IS NULL AND pa.origem_produto_id IN (
                  SELECT e.origem_produto_id FROM prod_estrutura e WHERE e.company_id = p_company_id AND e.plant_id = p_plant_id
                     AND e.produto_id = p_produto_id AND e.ativo)))) c;

  FOR o IN
    SELECT e.id AS estrutura_id, e.origem_produto_id, e.rendimento_padrao_pct AS rend, e.fonte_padrao, op.codigo, op.nome
      FROM prod_estrutura e JOIN prod_produto op ON op.id = e.origem_produto_id
     WHERE e.company_id = p_company_id AND e.plant_id = p_plant_id AND e.produto_id = p_produto_id AND e.ativo
     ORDER BY op.codigo
  LOOP
    SELECT * INTO v_mo FROM prod_montagem_origem mo WHERE mo.company_id = p_company_id AND mo.plant_id = p_plant_id AND mo.origem_produto_id = o.origem_produto_id;
    -- passos (comuns e próprios) com o custo por peça (da origem, para os comuns; do corte, para os próprios)
    WITH ps AS (
      SELECT pa.*, (v_cargos->(pa.cargo_id::text)) AS ch,
             CASE WHEN pa.passagem OR pa.seg_por_peca IS NULL OR pa.pessoas = 0 THEN 0
                  WHEN (v_cargos->(pa.cargo_id::text)->>'valor') IS NULL THEN NULL
                  ELSE round(pa.seg_por_peca * pa.pessoas * (v_cargos->(pa.cargo_id::text)->>'valor')::numeric / 3600.0, 6) END AS custo_peca
        FROM prod_passo pa
       WHERE pa.company_id = p_company_id AND pa.plant_id = p_plant_id AND pa.excluido_em IS NULL AND pa.origem_produto_id = o.origem_produto_id
         AND (pa.produto_id IS NULL OR pa.produto_id = p_produto_id))
    SELECT COALESCE(sum(custo_peca) FILTER (WHERE produto_id IS NULL), 0), COALESCE(sum(custo_peca) FILTER (WHERE produto_id IS NOT NULL), 0),
           COALESCE(jsonb_agg(jsonb_build_object('id', id, 'nome', nome, 'comum', produto_id IS NULL, 'ordem', ordem, 'seg_por_peca', seg_por_peca,
             'pessoas', pessoas, 'passagem', passagem, 'a_medir', seg_por_peca IS NULL, 'cargo_id', cargo_id,
             'custo_hora', (ch->>'valor')::numeric, 'custo_hora_fonte', ch->>'fonte', 'custo_hora_estimado', COALESCE((ch->>'estimado')::boolean, true),
             'custo_peca_base', custo_peca) ORDER BY (produto_id IS NOT NULL), ordem), '[]'::jsonb),
           jsonb_agg(DISTINCT CASE WHEN seg_por_peca IS NULL THEN 'a_medir' WHEN NOT passagem AND pessoas > 0 AND cargo_id IS NULL THEN 'sem_cargo'
                                   WHEN NOT passagem AND pessoas > 0 AND custo_peca IS NULL THEN 'sem_custo_hora' END)
      INTO v_comum_origem, v_proprio, v_passos, v_pend
      FROM ps;

    -- divisão dos comuns entre os cortes da origem
    SELECT COALESCE(sum(e2.rendimento_padrao_pct), 0), count(*) INTO v_soma_rend, v_n_cortes
      FROM prod_estrutura e2 WHERE e2.company_id = p_company_id AND e2.plant_id = p_plant_id AND e2.origem_produto_id = o.origem_produto_id AND e2.ativo;
    -- kg da peça de origem: informado → sistema de produção → cadastro → derivado do corte (kg do corte ÷ rendimento)
    v_kg_origem := v_mo.kg_peca_manual; v_kg_origem_fonte := CASE WHEN v_kg_origem IS NOT NULL THEN 'manual' END;
    IF v_kg_origem IS NULL THEN
      SELECT (j->>'valor')::numeric, j->>'fonte' INTO v_kg_origem, v_kg_origem_fonte FROM (SELECT public.fn__prod_kg_por_peca(p_company_id, p_plant_id, o.origem_produto_id) j) x;
    END IF;
    IF v_kg_origem IS NULL AND v_kg > 0 AND o.rend > 0 THEN
      v_kg_origem := round(v_kg / (o.rend / 100.0), 3); v_kg_origem_fonte := 'derivado';
    END IF;
    IF COALESCE(v_mo.divisao, 'peso') = 'pecas' THEN
      v_fator := CASE WHEN v_n_cortes > 0 THEN 1.0 / v_n_cortes END;
      v_kg_saida := NULL;
    ELSE
      v_kg_saida := CASE WHEN v_kg_origem > 0 AND v_soma_rend > 0 THEN v_kg_origem * v_soma_rend / 100.0 END;
      -- parte do corte por peça = custo da origem × (kg do corte por peça ÷ kg de saída da origem)
      v_fator := CASE WHEN v_kg_saida > 0 AND v_kg > 0 THEN v_kg / v_kg_saida END;
    END IF;
    v_parte_comum := CASE WHEN v_comum_origem = 0 THEN 0 WHEN v_fator IS NOT NULL THEN round(v_comum_origem * v_fator, 6) END;
    v_total := CASE WHEN v_parte_comum IS NOT NULL THEN v_proprio + v_parte_comum END;
    IF v_parte_comum IS NULL THEN v_pend := v_pend || to_jsonb('sem_peso_origem'::text); END IF;
    IF v_kg IS NULL THEN v_pend := v_pend || to_jsonb('sem_kg_peca'::text); END IF;

    -- custo final de cada passo para ESTE corte (o comum já dividido)
    SELECT jsonb_agg(p || jsonb_build_object('custo_peca',
             CASE WHEN (p->>'comum')::boolean THEN CASE WHEN v_fator IS NOT NULL AND (p->>'custo_peca_base') IS NOT NULL
                                                         THEN round((p->>'custo_peca_base')::numeric * v_fator, 6) END
                  ELSE (p->>'custo_peca_base')::numeric END)) INTO v_passos
      FROM jsonb_array_elements(v_passos) p;

    v_origens := v_origens || jsonb_build_object(
      'estrutura_id', o.estrutura_id, 'origem_produto_id', o.origem_produto_id, 'codigo', o.codigo, 'nome', o.nome,
      'rendimento_pct', o.rend, 'rendimento_fonte', o.fonte_padrao, 'divisao', COALESCE(v_mo.divisao, 'peso'),
      'kg_peca_origem', v_kg_origem, 'kg_peca_origem_fonte', v_kg_origem_fonte, 'kg_saida_origem', round(v_kg_saida, 3),
      'soma_rendimento_pct', v_soma_rend, 'cortes_da_origem', v_n_cortes, 'fator_comum', round(v_fator, 6),
      'custo_comum_origem_peca', round(v_comum_origem, 4), 'custo_comum_peca', round(v_parte_comum, 4),
      'custo_proprio_peca', round(v_proprio, 4), 'custo_mo_peca', round(v_total, 4),
      'mo_rs_kg', CASE WHEN v_total IS NOT NULL AND v_kg > 0 THEN round(v_total / v_kg, 4) END,
      'passos', COALESCE(v_passos, '[]'::jsonb),
      'pendencias', COALESCE((SELECT jsonb_agg(DISTINCT x) FROM jsonb_array_elements_text(COALESCE(v_pend, '[]'::jsonb)) x WHERE x IS NOT NULL), '[]'::jsonb));
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'competencia', v_comp, 'kg_peca', v_kg, 'kg_peca_fonte', v_kgp->>'fonte', 'kg_peca_info', v_kgp,
    'cargos', v_cargos, 'origens', v_origens);
END $fn$;

REVOKE ALL ON FUNCTION public.fn__prod_montar_origem_garantir(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn__prod_montar_ligar(uuid, uuid, uuid, uuid, numeric, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn__prod_montar_passo_gravar(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn__prod_montar_passo_tirar(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn__prod_kg_por_peca(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn__prod_cargo_custo_hora(uuid, uuid, uuid, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn__prod_custo_produto(uuid, uuid, uuid, date) FROM PUBLIC, anon, authenticated;

-- ============================================================================================================
-- 3) RPCs da tela (guarda de planta/empresa em todas)
-- ============================================================================================================

-- 3.1) Busca o produto no cadastro e no sistema de produção (códigos que ainda não estão no cadastro)
CREATE OR REPLACE FUNCTION public.fn_prod_montar_buscar(p_company_id uuid, p_plant_id uuid, p_termo text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_t text := NULLIF(btrim(COALESCE(p_termo, '')), ''); v_cad jsonb; v_ext jsonb; v_desde text := to_char(current_date - 180, 'YYYY-MM-DD');
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  SELECT COALESCE(jsonb_agg(x ORDER BY x->>'montado' DESC, x->>'codigo'), '[]'::jsonb) INTO v_cad FROM (
    SELECT jsonb_build_object('id', p.id, 'codigo', p.codigo, 'nome', p.nome, 'papel', p.papel,
      'montado', EXISTS (SELECT 1 FROM prod_passo pa WHERE pa.produto_id = p.id AND pa.excluido_em IS NULL),
      'origens', (SELECT count(*) FROM prod_estrutura e WHERE e.produto_id = p.id AND e.ativo)) x
      FROM prod_produto p
     WHERE p.company_id = p_company_id AND p.plant_id = p_plant_id AND p.ativo AND p.papel IN ('acabado', 'intermediario', 'subproduto')
       AND (v_t IS NULL OR p.nome ILIKE '%' || v_t || '%' OR p.codigo ILIKE v_t || '%' OR p.chave_externa = v_t)
       AND (v_t IS NOT NULL OR EXISTS (SELECT 1 FROM prod_passo pa WHERE pa.produto_id = p.id AND pa.excluido_em IS NULL))
     ORDER BY p.codigo LIMIT 30) q;
  IF v_t IS NOT NULL AND length(v_t) >= 2 THEN
    WITH achados AS (
      SELECT f.raw->>'COD_PRODUTO' codigo, max(f.raw->>'DESC_PRODUTO_EST') descricao, count(DISTINCT f.raw->>'CHAVE_FATO') n
        FROM ind_atak_fato f
       WHERE f.company_id = p_company_id AND f.dominio = 'desossa_rendimento' AND f.raw->>'DATA_ESTOQUE' >= v_desde
         AND f.raw->>'COD_TIPO_MV' = 'F621'
         AND (f.raw->>'DESC_PRODUTO_EST' ILIKE '%' || v_t || '%' OR f.raw->>'COD_PRODUTO' = v_t)
       GROUP BY 1 ORDER BY 3 DESC LIMIT 15)
    SELECT COALESCE(jsonb_agg(jsonb_build_object('codigo', a.codigo, 'descricao', a.descricao, 'registros', a.n) ORDER BY a.n DESC), '[]'::jsonb)
      INTO v_ext FROM achados a
     WHERE NOT EXISTS (SELECT 1 FROM public.fn_prod_codigos_externos(p_company_id, p_plant_id) c WHERE c.codigo = a.codigo);
  END IF;
  RETURN jsonb_build_object('ok', true, 'cadastro', v_cad, 'producao', COALESCE(v_ext, '[]'::jsonb));
END $fn$;

-- 3.2) Traz para o cadastro um produto que só existe no sistema de produção
CREATE OR REPLACE FUNCTION public.fn_prod_montar_importar(p_company_id uuid, p_plant_id uuid, p_codigo text, p_descricao text, p_papel text DEFAULT 'acabado')
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_cod text := NULLIF(btrim(COALESCE(p_codigo, '')), ''); v_id uuid;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  IF v_cod IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Informe o código.'); END IF;
  SELECT c.produto_id INTO v_id FROM public.fn_prod_codigos_externos(p_company_id, p_plant_id) c WHERE c.codigo = v_cod LIMIT 1;
  IF v_id IS NOT NULL THEN RETURN jsonb_build_object('ok', true, 'id', v_id, 'ja_existia', true); END IF;
  INSERT INTO prod_produto (company_id, plant_id, codigo, nome, papel, chave_externa, ativo)
  VALUES (p_company_id, p_plant_id, v_cod, COALESCE(NULLIF(btrim(p_descricao), ''), 'Produto ' || v_cod),
          CASE WHEN p_papel IN ('acabado','intermediario','origem','subproduto') THEN p_papel ELSE 'acabado' END, v_cod, true)
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'ja_existia', false);
END $fn$;

-- 3.3) Origens sugeridas: as já ligadas + as que o sistema de produção mostra entrando nos dias em que o produto sai
CREATE OR REPLACE FUNCTION public.fn_prod_montar_origens_sugerir(p_company_id uuid, p_plant_id uuid, p_produto_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_out jsonb; v_ini text := to_char(current_date - 60, 'YYYY-MM-DD'); v_kg_corte numeric;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  v_kg_corte := (public.fn__prod_kg_por_peca(p_company_id, p_plant_id, p_produto_id)->>'valor')::numeric;
  WITH codes AS (SELECT produto_id, codigo FROM public.fn_prod_codigos_externos(p_company_id, p_plant_id)),
  meus AS (SELECT codigo FROM codes WHERE produto_id = p_produto_id),
  dias AS (
    SELECT DISTINCT left(f.raw->>'DATA_ESTOQUE', 10) dia FROM ind_atak_fato f
     WHERE f.company_id = p_company_id AND f.dominio = 'producao_frigorifico' AND f.raw->>'DATA_ESTOQUE' >= v_ini
       AND f.raw->>'COD_PRODUTO' IN (SELECT codigo FROM meus) AND f.raw->>'COD_TIPO_MV' = 'F621' AND f.raw->>'PERFIL_TMV' = 'PCP0302'),
  ent AS (
    SELECT c.produto_id, count(DISTINCT left(f.raw->>'DATA_ESTOQUE', 10)) n_dias FROM ind_atak_fato f
      JOIN codes c ON c.codigo = f.raw->>'COD_PRODUTO'
     WHERE f.company_id = p_company_id AND f.dominio = 'producao_frigorifico' AND f.raw->>'DATA_ESTOQUE' >= v_ini
       AND left(f.raw->>'DATA_ESTOQUE', 10) IN (SELECT dia FROM dias)
       AND f.raw->>'COD_TIPO_MV' = 'F630' AND f.raw->>'PERFIL_TMV' = 'PCP0301' AND c.produto_id <> p_produto_id
     GROUP BY c.produto_id ORDER BY 2 DESC LIMIT 8),
  ligadas AS (
    SELECT e.origem_produto_id, e.rendimento_padrao_pct, e.fonte_padrao FROM prod_estrutura e
     WHERE e.company_id = p_company_id AND e.plant_id = p_plant_id AND e.produto_id = p_produto_id AND e.ativo),
  todas AS (SELECT origem_produto_id AS id FROM ligadas UNION SELECT produto_id FROM ent)
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'origem_produto_id', p.id, 'codigo', p.codigo, 'nome', p.nome,
      'ja_ligada', l.origem_produto_id IS NOT NULL, 'dias_juntos', COALESCE(en.n_dias, 0),
      'rendimento_pct', COALESCE(l.rendimento_padrao_pct,
         CASE WHEN v_kg_corte > 0 AND (public.fn__prod_kg_por_peca(p_company_id, p_plant_id, p.id)->>'valor')::numeric > 0
              THEN round(100.0 * v_kg_corte / (public.fn__prod_kg_por_peca(p_company_id, p_plant_id, p.id)->>'valor')::numeric, 1) END),
      'rendimento_fonte', CASE WHEN l.rendimento_padrao_pct IS NOT NULL THEN COALESCE(l.fonte_padrao, 'manual') ELSE 'historico_kg_peca' END)
      ORDER BY (l.origem_produto_id IS NOT NULL) DESC, COALESCE(en.n_dias, 0) DESC, p.codigo), '[]'::jsonb)
    INTO v_out
    FROM todas t JOIN prod_produto p ON p.id = t.id
    LEFT JOIN ligadas l ON l.origem_produto_id = t.id LEFT JOIN ent en ON en.produto_id = t.id
   WHERE p.company_id = p_company_id AND p.plant_id = p_plant_id;
  RETURN jsonb_build_object('ok', true, 'origens', v_out);
END $fn$;

-- 3.4) Liga (ou ajusta) uma origem do produto: rendimento %, sala, raia por trás
CREATE OR REPLACE FUNCTION public.fn_prod_montar_origem_salvar(p_company_id uuid, p_plant_id uuid, p_produto_id uuid, p_origem_produto_id uuid,
  p_rendimento_pct numeric DEFAULT NULL, p_setor_id uuid DEFAULT NULL, p_fonte text DEFAULT 'manual', p_divisao text DEFAULT NULL, p_kg_peca_origem numeric DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_fluxo uuid; v_est uuid;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  IF p_produto_id IS NULL OR p_origem_produto_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Escolha o produto e a origem.'); END IF;
  IF p_produto_id = p_origem_produto_id THEN RETURN jsonb_build_object('ok', false, 'erro', 'A origem não pode ser o próprio produto.'); END IF;
  IF (SELECT count(*) FROM prod_produto WHERE id IN (p_produto_id, p_origem_produto_id) AND company_id = p_company_id AND plant_id = p_plant_id) <> 2 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Produto ou origem não encontrado nesta planta.'); END IF;
  IF p_setor_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM prod_setor s WHERE s.id = p_setor_id AND s.company_id = p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Sala não encontrada.'); END IF;
  IF p_divisao IS NOT NULL AND p_divisao NOT IN ('peso','pecas') THEN RETURN jsonb_build_object('ok', false, 'erro', 'Divisão inválida.'); END IF;
  v_fluxo := public.fn__prod_montar_origem_garantir(p_company_id, p_plant_id, p_origem_produto_id, p_setor_id);
  v_est := public.fn__prod_montar_ligar(p_company_id, p_plant_id, p_produto_id, p_origem_produto_id, p_rendimento_pct,
             CASE WHEN p_fonte IN ('manual','historico','historico_kg_peca','cronometrado','estimado') THEN p_fonte ELSE 'manual' END, v_fluxo);
  UPDATE prod_montagem_origem SET divisao = COALESCE(p_divisao, divisao),
         kg_peca_manual = CASE WHEN p_kg_peca_origem IS NULL THEN kg_peca_manual WHEN p_kg_peca_origem <= 0 THEN NULL ELSE p_kg_peca_origem END,
         updated_at = now()
   WHERE company_id = p_company_id AND plant_id = p_plant_id AND origem_produto_id = p_origem_produto_id;
  RETURN jsonb_build_object('ok', true, 'estrutura_id', v_est, 'fluxo_id', v_fluxo);
END $fn$;

-- 3.5) Tira a origem do produto: arquiva a ligação e os passos PRÓPRIOS do produto nessa origem (os comuns ficam: são da origem)
CREATE OR REPLACE FUNCTION public.fn_prod_montar_origem_remover(p_company_id uuid, p_plant_id uuid, p_produto_id uuid, p_origem_produto_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE r record; v_n int := 0;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  UPDATE prod_estrutura SET ativo = false, atualizado_por = auth.uid(), updated_at = now()
   WHERE company_id = p_company_id AND plant_id = p_plant_id AND produto_id = p_produto_id AND origem_produto_id = p_origem_produto_id AND ativo;
  FOR r IN SELECT id FROM prod_passo WHERE company_id = p_company_id AND plant_id = p_plant_id AND produto_id = p_produto_id
              AND origem_produto_id = p_origem_produto_id AND excluido_em IS NULL LOOP
    PERFORM public.fn__prod_montar_passo_tirar(p_company_id, p_plant_id, r.id); v_n := v_n + 1;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'passos_removidos', v_n);
END $fn$;

-- 3.6) Salva um passo
CREATE OR REPLACE FUNCTION public.fn_prod_montar_passo_salvar(p_company_id uuid, p_plant_id uuid, p_dados jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_id uuid;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  v_id := public.fn__prod_montar_passo_gravar(p_company_id, p_plant_id, p_dados);
  RETURN jsonb_build_object('ok', true, 'id', v_id);
EXCEPTION WHEN raise_exception OR check_violation THEN
  RETURN jsonb_build_object('ok', false, 'erro', SQLERRM);
END $fn$;

-- 3.7) Tira um passo
CREATE OR REPLACE FUNCTION public.fn_prod_montar_passo_excluir(p_company_id uuid, p_plant_id uuid, p_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  IF NOT EXISTS (SELECT 1 FROM prod_passo WHERE id = p_id AND company_id = p_company_id AND plant_id = p_plant_id AND excluido_em IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Passo não encontrado.'); END IF;
  PERFORM public.fn__prod_montar_passo_tirar(p_company_id, p_plant_id, p_id);
  RETURN jsonb_build_object('ok', true);
END $fn$;

-- 3.8) Reordena (arrastar): recebe os ids na nova ordem; reflete na etapa por trás
CREATE OR REPLACE FUNCTION public.fn_prod_montar_passos_ordenar(p_company_id uuid, p_plant_id uuid, p_ids uuid[])
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE i int; v_n int := 0;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  IF p_ids IS NULL OR array_length(p_ids, 1) IS NULL THEN RETURN jsonb_build_object('ok', true, 'n', 0); END IF;
  FOR i IN 1 .. array_length(p_ids, 1) LOOP
    UPDATE prod_passo SET ordem = i, updated_at = now()
     WHERE id = p_ids[i] AND company_id = p_company_id AND plant_id = p_plant_id AND excluido_em IS NULL;
    IF FOUND THEN
      v_n := v_n + 1;
      UPDATE prod_fluxo_etapa fe SET ordem = CASE WHEN pa.produto_id IS NULL THEN i ELSE 100 + i END, updated_at = now()
        FROM prod_passo pa WHERE pa.id = p_ids[i] AND fe.id = pa.etapa_id;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'n', v_n);
END $fn$;

-- 3.9) Copia os passos PRÓPRIOS de outro produto (mesma origem quando houver; senão os da 1ª origem do modelo)
CREATE OR REPLACE FUNCTION public.fn_prod_montar_copiar(p_company_id uuid, p_plant_id uuid, p_de_produto_id uuid, p_para_produto_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE o record; s record; v_fonte uuid; v_n int := 0; v_origens int := 0;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  IF p_de_produto_id = p_para_produto_id THEN RETURN jsonb_build_object('ok', false, 'erro', 'Escolha outro produto para copiar.'); END IF;
  IF NOT EXISTS (SELECT 1 FROM prod_passo WHERE produto_id = p_de_produto_id AND company_id = p_company_id AND plant_id = p_plant_id AND excluido_em IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'O produto escolhido ainda não tem passos próprios.'); END IF;
  -- se o destino ainda não tem origem, herda as origens do modelo (com o mesmo rendimento como ponto de partida)
  IF NOT EXISTS (SELECT 1 FROM prod_estrutura WHERE produto_id = p_para_produto_id AND company_id = p_company_id AND plant_id = p_plant_id AND ativo) THEN
    FOR o IN SELECT e.origem_produto_id, e.rendimento_padrao_pct FROM prod_estrutura e
              WHERE e.produto_id = p_de_produto_id AND e.company_id = p_company_id AND e.plant_id = p_plant_id AND e.ativo AND e.origem_produto_id <> p_para_produto_id LOOP
      PERFORM public.fn__prod_montar_ligar(p_company_id, p_plant_id, p_para_produto_id, o.origem_produto_id, NULL, 'manual',
        public.fn__prod_montar_origem_garantir(p_company_id, p_plant_id, o.origem_produto_id, NULL));
    END LOOP;
  END IF;
  FOR o IN SELECT e.origem_produto_id FROM prod_estrutura e WHERE e.produto_id = p_para_produto_id AND e.company_id = p_company_id AND e.plant_id = p_plant_id AND e.ativo LOOP
    IF EXISTS (SELECT 1 FROM prod_passo WHERE produto_id = p_para_produto_id AND origem_produto_id = o.origem_produto_id AND excluido_em IS NULL) THEN CONTINUE; END IF;
    SELECT origem_produto_id INTO v_fonte FROM prod_passo
     WHERE produto_id = p_de_produto_id AND company_id = p_company_id AND plant_id = p_plant_id AND excluido_em IS NULL
     ORDER BY (origem_produto_id = o.origem_produto_id) DESC, created_at LIMIT 1;
    v_origens := v_origens + 1;
    FOR s IN SELECT * FROM prod_passo WHERE produto_id = p_de_produto_id AND origem_produto_id = v_fonte AND excluido_em IS NULL ORDER BY ordem LOOP
      PERFORM public.fn__prod_montar_passo_gravar(p_company_id, p_plant_id, jsonb_build_object(
        'origem_produto_id', o.origem_produto_id, 'produto_id', p_para_produto_id, 'nome', s.nome, 'cargo_id', s.cargo_id, 'pessoas', s.pessoas,
        'tempo_seg', s.tempo_seg, 'qtd_pecas', s.qtd_pecas, 'modo_tempo', s.modo_tempo, 'passagem', s.passagem, 'recurso', s.recurso, 'ordem', s.ordem));
      v_n := v_n + 1;
    END LOOP;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'passos_copiados', v_n, 'origens', v_origens);
END $fn$;

-- 3.10) Modelos
CREATE OR REPLACE FUNCTION public.fn_prod_montar_modelos()
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('modelo', m.modelo, 'nome', m.modelo_nome, 'descricao', m.descricao, 'passos', m.passos) ORDER BY m.modelo_nome), '[]'::jsonb)
    FROM (SELECT modelo, min(modelo_nome) modelo_nome, max(descricao) descricao,
                 jsonb_agg(jsonb_build_object('nome', nome, 'comum', comum, 'tempo_seg', tempo_seg, 'qtd_pecas', qtd_pecas, 'pessoas', pessoas,
                   'passagem', passagem, 'recurso', recurso) ORDER BY ordem) passos
            FROM prod_passo_modelo GROUP BY modelo) m;
$fn$;

CREATE OR REPLACE FUNCTION public.fn_prod_montar_modelo_aplicar(p_company_id uuid, p_plant_id uuid, p_produto_id uuid, p_origem_produto_id uuid, p_modelo text,
  p_cargo_id uuid DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE m record; v_tem_comum boolean; v_tem_proprio boolean; v_c int := 0; v_p int := 0;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  IF NOT EXISTS (SELECT 1 FROM prod_passo_modelo WHERE modelo = p_modelo) THEN RETURN jsonb_build_object('ok', false, 'erro', 'Modelo não encontrado.'); END IF;
  IF NOT EXISTS (SELECT 1 FROM prod_estrutura e WHERE e.company_id = p_company_id AND e.plant_id = p_plant_id AND e.produto_id = p_produto_id
                    AND e.origem_produto_id = p_origem_produto_id AND e.ativo) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Ligue a origem ao produto antes de usar o modelo.'); END IF;
  v_tem_comum := EXISTS (SELECT 1 FROM prod_passo WHERE company_id = p_company_id AND plant_id = p_plant_id AND origem_produto_id = p_origem_produto_id
                           AND produto_id IS NULL AND excluido_em IS NULL);
  v_tem_proprio := EXISTS (SELECT 1 FROM prod_passo WHERE company_id = p_company_id AND plant_id = p_plant_id AND origem_produto_id = p_origem_produto_id
                           AND produto_id = p_produto_id AND excluido_em IS NULL);
  FOR m IN SELECT * FROM prod_passo_modelo WHERE modelo = p_modelo ORDER BY ordem LOOP
    IF m.comum AND v_tem_comum THEN CONTINUE; END IF;
    IF NOT m.comum AND v_tem_proprio THEN CONTINUE; END IF;
    PERFORM public.fn__prod_montar_passo_gravar(p_company_id, p_plant_id, jsonb_build_object(
      'origem_produto_id', p_origem_produto_id, 'produto_id', CASE WHEN m.comum THEN NULL ELSE p_produto_id END, 'nome', m.nome,
      'cargo_id', CASE WHEN m.passagem THEN NULL ELSE p_cargo_id END, 'pessoas', m.pessoas, 'tempo_seg', m.tempo_seg, 'qtd_pecas', m.qtd_pecas,
      'passagem', m.passagem, 'recurso', m.recurso));
    IF m.comum THEN v_c := v_c + 1; ELSE v_p := v_p + 1; END IF;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'comuns', v_c, 'proprios', v_p, 'comuns_ja_existiam', v_tem_comum, 'proprios_ja_existiam', v_tem_proprio);
END $fn$;

-- 3.11) Custo/hora informado à mão para o cargo (fica "estimado" até a folha do mês existir — P3)
CREATE OR REPLACE FUNCTION public.fn_prod_cargo_custo_hora_salvar(p_company_id uuid, p_plant_id uuid, p_cargo_id uuid, p_valor numeric)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  IF NOT EXISTS (SELECT 1 FROM prod_cargo c WHERE c.id = p_cargo_id AND c.company_id = p_company_id AND c.plant_id = p_plant_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Cargo não encontrado nesta planta.'); END IF;
  IF p_valor IS NULL OR p_valor <= 0 THEN
    DELETE FROM prod_cargo_custo_hora WHERE cargo_id = p_cargo_id AND fonte = 'manual' AND competencia IS NULL;
    RETURN jsonb_build_object('ok', true, 'removido', true);
  END IF;
  INSERT INTO prod_cargo_custo_hora (company_id, plant_id, cargo_id, competencia, fonte, valor, atualizado_por)
  VALUES (p_company_id, p_plant_id, p_cargo_id, NULL, 'manual', round(p_valor, 2), auth.uid())
  ON CONFLICT (cargo_id, fonte, COALESCE(competencia, '1900-01-01'::date)) DO UPDATE SET valor = EXCLUDED.valor, atualizado_por = EXCLUDED.atualizado_por, updated_at = now();
  INSERT INTO audit_log_global (company_id, user_id, tabela, registro_id, acao, valor_novo)
  VALUES (p_company_id, auth.uid(), 'prod_cargo_custo_hora', p_cargo_id::text, 'custo_hora_manual', jsonb_build_object('valor', round(p_valor, 2)));
  RETURN jsonb_build_object('ok', true);
END $fn$;

-- 3.12) Tudo o que a tela precisa de um produto, numa chamada
CREATE OR REPLACE FUNCTION public.fn_prod_montar_obter(p_company_id uuid, p_plant_id uuid, p_produto_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_prod jsonb; v_custo jsonb; v_origens jsonb; v_cargos jsonb; v_setores jsonb; v_outros jsonb;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  SELECT jsonb_build_object('id', p.id, 'codigo', p.codigo, 'nome', p.nome, 'papel', p.papel, 'peso_aprox_kg', p.peso_aprox_kg) INTO v_prod
    FROM prod_produto p WHERE p.id = p_produto_id AND p.company_id = p_company_id AND p.plant_id = p_plant_id;
  IF v_prod IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Produto não encontrado nesta planta.'); END IF;
  v_custo := public.fn__prod_custo_produto(p_company_id, p_plant_id, p_produto_id, NULL);

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'origem_produto_id', e.origem_produto_id, 'codigo', o.codigo, 'nome', o.nome, 'estrutura_id', e.id,
      'rendimento_pct', e.rendimento_padrao_pct, 'rendimento_fonte', e.fonte_padrao,
      'setor_id', mo.setor_id, 'divisao', COALESCE(mo.divisao, 'peso'), 'kg_peca_manual', mo.kg_peca_manual,
      'cortes', (SELECT COALESCE(jsonb_agg(jsonb_build_object('produto_id', c.id, 'codigo', c.codigo, 'nome', c.nome, 'rendimento_pct', e2.rendimento_padrao_pct) ORDER BY c.codigo), '[]'::jsonb)
                   FROM prod_estrutura e2 JOIN prod_produto c ON c.id = e2.produto_id
                  WHERE e2.company_id = p_company_id AND e2.plant_id = p_plant_id AND e2.origem_produto_id = e.origem_produto_id AND e2.ativo),
      'comuns', (SELECT COALESCE(jsonb_agg(public.fn__prod_passo_json(pa) ORDER BY pa.ordem), '[]'::jsonb) FROM prod_passo pa
                  WHERE pa.company_id = p_company_id AND pa.plant_id = p_plant_id AND pa.origem_produto_id = e.origem_produto_id
                    AND pa.produto_id IS NULL AND pa.excluido_em IS NULL),
      'proprios', (SELECT COALESCE(jsonb_agg(public.fn__prod_passo_json(pa) ORDER BY pa.ordem), '[]'::jsonb) FROM prod_passo pa
                  WHERE pa.company_id = p_company_id AND pa.plant_id = p_plant_id AND pa.origem_produto_id = e.origem_produto_id
                    AND pa.produto_id = p_produto_id AND pa.excluido_em IS NULL)
    ) ORDER BY o.codigo), '[]'::jsonb) INTO v_origens
    FROM prod_estrutura e JOIN prod_produto o ON o.id = e.origem_produto_id
    LEFT JOIN prod_montagem_origem mo ON mo.company_id = e.company_id AND mo.plant_id = e.plant_id AND mo.origem_produto_id = e.origem_produto_id
   WHERE e.company_id = p_company_id AND e.plant_id = p_plant_id AND e.produto_id = p_produto_id AND e.ativo;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', c.id, 'nome', c.nome,
      'custo_hora', public.fn__prod_cargo_custo_hora(p_company_id, p_plant_id, c.id, NULL)) ORDER BY c.nome), '[]'::jsonb) INTO v_cargos
    FROM prod_cargo c WHERE c.company_id = p_company_id AND c.plant_id = p_plant_id AND COALESCE(c.ativo, true);
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', s.id, 'nome', s.nome) ORDER BY s.ordem NULLS LAST, s.nome), '[]'::jsonb) INTO v_setores
    FROM prod_setor s WHERE s.company_id = p_company_id AND s.plant_id = p_plant_id AND COALESCE(s.ativo, true);
  -- outros produtos já montados (para "Copiar de outro produto")
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', x.id, 'codigo', x.codigo, 'nome', x.nome) ORDER BY x.codigo), '[]'::jsonb) INTO v_outros
    FROM (SELECT DISTINCT p.id, p.codigo, p.nome FROM prod_passo pa JOIN prod_produto p ON p.id = pa.produto_id
           WHERE pa.company_id = p_company_id AND pa.plant_id = p_plant_id AND pa.excluido_em IS NULL AND pa.produto_id <> p_produto_id LIMIT 200) x;

  RETURN jsonb_build_object('ok', true, 'produto', v_prod, 'kg_peca', v_custo->'kg_peca', 'kg_peca_fonte', v_custo->>'kg_peca_fonte',
    'origens', v_origens, 'custo', v_custo, 'cargos', v_cargos, 'setores', v_setores, 'outros_montados', v_outros);
END $fn$;

-- helper de serialização do passo (usado pelo obter)
CREATE OR REPLACE FUNCTION public.fn__prod_passo_json(pa public.prod_passo)
 RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'public' AS $fn$
  SELECT jsonb_build_object('id', pa.id, 'origem_produto_id', pa.origem_produto_id, 'produto_id', pa.produto_id, 'comum', pa.produto_id IS NULL,
    'ordem', pa.ordem, 'nome', pa.nome, 'cargo_id', pa.cargo_id, 'pessoas', pa.pessoas, 'modo_tempo', pa.modo_tempo,
    'tempo_seg', pa.tempo_seg, 'qtd_pecas', pa.qtd_pecas, 'seg_por_peca', pa.seg_por_peca, 'a_medir', pa.seg_por_peca IS NULL,
    'passagem', pa.passagem, 'recurso', pa.recurso, 'etapa_id', pa.etapa_id);
$fn$;
REVOKE ALL ON FUNCTION public.fn__prod_passo_json(public.prod_passo) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.fn_prod_montar_buscar(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_montar_buscar(uuid, uuid, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_prod_montar_importar(uuid, uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_montar_importar(uuid, uuid, text, text, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_prod_montar_origens_sugerir(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_montar_origens_sugerir(uuid, uuid, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_prod_montar_origem_salvar(uuid, uuid, uuid, uuid, numeric, uuid, text, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_montar_origem_salvar(uuid, uuid, uuid, uuid, numeric, uuid, text, text, numeric) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_prod_montar_origem_remover(uuid, uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_montar_origem_remover(uuid, uuid, uuid, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_prod_montar_passo_salvar(uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_montar_passo_salvar(uuid, uuid, jsonb) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_prod_montar_passo_excluir(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_montar_passo_excluir(uuid, uuid, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_prod_montar_passos_ordenar(uuid, uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_montar_passos_ordenar(uuid, uuid, uuid[]) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_prod_montar_copiar(uuid, uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_montar_copiar(uuid, uuid, uuid, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_prod_montar_modelos() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_montar_modelos() TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_prod_montar_modelo_aplicar(uuid, uuid, uuid, uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_montar_modelo_aplicar(uuid, uuid, uuid, uuid, text, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_prod_cargo_custo_hora_salvar(uuid, uuid, uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_cargo_custo_hora_salvar(uuid, uuid, uuid, numeric) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_prod_montar_obter(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_montar_obter(uuid, uuid, uuid) TO authenticated, service_role;

-- ============================================================================================================
-- 4) Ficha de tempos: na rota de um produto, esconde os passos PRÓPRIOS de outro produto da mesma origem.
--    (definição viva lida com pg_get_functiondef em 07/12; só o filtro NOT EXISTS prod_passo é novo)
-- ============================================================================================================
CREATE OR REPLACE FUNCTION public.fn_prod_ficha_tempos(p_company_id uuid, p_plant_id uuid, p_produto_id uuid, p_origem_produto_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_prod jsonb; v_origens jsonb; v_fluxo record; v_postos jsonb;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  SELECT jsonb_build_object('id', p.id, 'codigo', p.codigo, 'nome', p.nome, 'papel', p.papel) INTO v_prod
    FROM public.prod_produto p WHERE p.id = p_produto_id AND p.company_id = p_company_id AND p.plant_id = p_plant_id;
  IF v_prod IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Produto não encontrado nesta planta.'); END IF;

  -- origens possíveis (da estrutura): de qual origem este produto é feito, com o rendimento padrão
  SELECT COALESCE(jsonb_agg(DISTINCT jsonb_build_object('origem_produto_id', e.origem_produto_id, 'codigo', o.codigo, 'nome', o.nome,
            'rendimento_pct', e.rendimento_padrao_pct, 'estrutura_id', e.id)), '[]'::jsonb) INTO v_origens
    FROM public.prod_estrutura e JOIN public.prod_produto o ON o.id = e.origem_produto_id
   WHERE e.company_id = p_company_id AND e.plant_id = p_plant_id AND e.produto_id = p_produto_id AND e.ativo;

  -- rota pela ESTRUTURA: a ligação produto→fluxo é gravada na prod_estrutura (fluxo_id), raia compartilhada.
  SELECT f.id, f.nome INTO v_fluxo
    FROM public.prod_estrutura e
    JOIN public.prod_fluxo f ON f.id = e.fluxo_id AND f.deleted_at IS NULL AND f.ativo
   WHERE e.company_id = p_company_id AND e.plant_id = p_plant_id AND e.produto_id = p_produto_id AND e.ativo
     AND e.fluxo_id IS NOT NULL
     AND (p_origem_produto_id IS NULL OR e.origem_produto_id = p_origem_produto_id)
   ORDER BY f.ordem LIMIT 1;

  -- queda: fluxo específico do produto (modo antigo), caso ainda exista
  IF v_fluxo.id IS NULL THEN
    SELECT f.id, f.nome INTO v_fluxo FROM public.prod_fluxo f
     WHERE f.company_id = p_company_id AND f.plant_id = p_plant_id AND f.produto_id = p_produto_id AND f.deleted_at IS NULL AND f.ativo
     ORDER BY f.ordem LIMIT 1;
  END IF;

  IF v_fluxo.id IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'produto', v_prod, 'origens', v_origens, 'fluxo', NULL, 'postos', '[]'::jsonb);
  END IF;

  SELECT COALESCE(jsonb_agg(x ORDER BY (x->>'ordem')::int), '[]'::jsonb) INTO v_postos FROM (
    SELECT jsonb_build_object(
      'etapa_id', fe.id, 'ordem', fe.ordem, 'posto_id', po.id, 'posto_numero', po.numero, 'posto_nome', COALESCE(NULLIF(btrim(po.atividade), ''), po.numero),
      'tarefa_id', (SELECT t.id FROM public.prod_tarefa t WHERE t.etapa_id = fe.id AND t.ativo ORDER BY t.ordem LIMIT 1),
      'cargo_id', po.cargo_id, 'cargo_nome', (SELECT cg.nome FROM public.prod_cargo cg WHERE cg.id = po.cargo_id),
      'amostras', ag.n, 'media_seg_peca', ag.media_seg_peca, 'media_seg_kg', ag.media_seg_kg,
      'kg_h_homem', CASE WHEN ag.media_seg_kg > 0 THEN round(3600.0 / ag.media_seg_kg, 1) END,
      'desvio_seg_kg', ag.desvio_seg_kg, 'outliers', ag.outliers,
      'padrao', (SELECT jsonb_build_object('tempo', tp.tempo, 'unidade', tp.unidade_tempo, 'origem', tp.origem, 'vigencia_inicio', tp.vigencia_inicio)
                   FROM public.prod_tempo_padrao tp WHERE tp.company_id = p_company_id AND tp.plant_id = p_plant_id
                     AND tp.posto_id = po.id AND tp.produto_id IS NOT DISTINCT FROM p_produto_id
                     AND tp.origem_produto_id IS NOT DISTINCT FROM p_origem_produto_id AND tp.vigencia_fim IS NULL
                   ORDER BY tp.vigencia_inicio DESC LIMIT 1),
      'custo_hora', cst.custo_hora, 'custo_hora_motivo', cst.motivo,
      'custo_kg', CASE WHEN ag.media_seg_kg > 0 AND cst.custo_hora IS NOT NULL THEN round((ag.media_seg_kg / 3600.0) * cst.custo_hora, 4) END
    ) x
    FROM public.prod_fluxo_etapa fe
    JOIN public.prod_posto po ON po.id = fe.posto_id
    LEFT JOIN LATERAL (
      SELECT count(*) AS n, round(avg(tt.seg_por_peca), 1) AS media_seg_peca,
             round(avg(tt.seg_por_kg) FILTER (WHERE tt.seg_por_kg IS NOT NULL), 2) AS media_seg_kg,
             round(stddev_samp(tt.seg_por_kg) FILTER (WHERE tt.seg_por_kg IS NOT NULL), 2) AS desvio_seg_kg,
             (SELECT count(*) FROM public.prod_tarefa_tempo z JOIN public.prod_tarefa zt ON zt.id = z.tarefa_id
               WHERE zt.etapa_id = fe.id AND z.seg_por_kg IS NOT NULL
                 AND (p_origem_produto_id IS NULL OR z.origem_produto_id = p_origem_produto_id)
                 AND (z.produto_id IS NULL OR z.produto_id = p_produto_id)
                 AND abs(z.seg_por_kg - (SELECT avg(z2.seg_por_kg) FROM public.prod_tarefa_tempo z2 JOIN public.prod_tarefa zt2 ON zt2.id = z2.tarefa_id WHERE zt2.etapa_id = fe.id AND z2.seg_por_kg IS NOT NULL AND (p_origem_produto_id IS NULL OR z2.origem_produto_id = p_origem_produto_id) AND (z2.produto_id IS NULL OR z2.produto_id = p_produto_id)))
                     > 2 * COALESCE((SELECT stddev_samp(z3.seg_por_kg) FROM public.prod_tarefa_tempo z3 JOIN public.prod_tarefa zt3 ON zt3.id = z3.tarefa_id WHERE zt3.etapa_id = fe.id AND z3.seg_por_kg IS NOT NULL AND (p_origem_produto_id IS NULL OR z3.origem_produto_id = p_origem_produto_id) AND (z3.produto_id IS NULL OR z3.produto_id = p_produto_id)), 0)) AS outliers
        FROM public.prod_tarefa_tempo tt JOIN public.prod_tarefa t ON t.id = tt.tarefa_id
       WHERE t.etapa_id = fe.id AND (p_origem_produto_id IS NULL OR tt.origem_produto_id = p_origem_produto_id)
         AND (tt.produto_id IS NULL OR tt.produto_id = p_produto_id)
    ) ag ON true
    LEFT JOIN LATERAL (
      SELECT CASE WHEN cg.funcao_mao_obra_id IS NULL THEN NULL ELSE (public.fn_funcao_custo_hora(cg.funcao_mao_obra_id)->>'custo_hora')::numeric END AS custo_hora,
             CASE WHEN po.cargo_id IS NULL THEN 'Posto sem cargo definido: defina o cargo do posto para calcular o R$/kg.'
                  WHEN cg.funcao_mao_obra_id IS NULL THEN 'Sem custo/hora: o cargo "' || COALESCE(cg.nome, '—') || '" não está ligado a uma função do RH.'
                  WHEN (public.fn_funcao_custo_hora(cg.funcao_mao_obra_id)->>'custo_hora') IS NULL THEN 'Sem custo/hora: a função do RH ligada ao cargo "' || COALESCE(cg.nome, '—') || '" não tem ficha conferida.'
                  ELSE NULL END AS motivo
        FROM (SELECT 1) _ LEFT JOIN public.prod_cargo cg ON cg.id = po.cargo_id
    ) cst ON true
    WHERE fe.fluxo_id = v_fluxo.id AND fe.deleted_at IS NULL
      -- passo PRÓPRIO de outro produto da mesma origem (Montar produto) não entra na rota deste produto
      AND NOT EXISTS (SELECT 1 FROM public.prod_passo pa WHERE pa.etapa_id = fe.id AND pa.excluido_em IS NULL
                         AND pa.produto_id IS NOT NULL AND pa.produto_id <> p_produto_id)
  ) q;

  RETURN jsonb_build_object('ok', true, 'produto', v_prod, 'origens', v_origens,
    'fluxo', jsonb_build_object('id', v_fluxo.id, 'nome', v_fluxo.nome), 'postos', v_postos);
END $function$;
REVOKE ALL ON FUNCTION public.fn_prod_ficha_tempos(uuid, uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_ficha_tempos(uuid, uuid, uuid, uuid) TO authenticated, service_role;

-- ============================================================================================================
-- 5) Menu (1ª tela de Produção), system_screens e "?" (RD-95)
-- ============================================================================================================
INSERT INTO public.module_catalog (id, nome, rota, grupo, subgrupo, icone, ordem, ativo, is_shared, ramos_aplicaveis, surface_in_groups) VALUES
  ('producao_montar_produto', 'Montar produto', '/dashboard/produtividade/montar', 'industrial', 'producao', 'Boxes', 0, true, true, NULL, ARRAY[]::text[])
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.system_screens
  (id, rota, area, titulo, descricao_funcional, modulo, estado_real, prioridade_monitoramento, rpcs_chamadas, auditavel_robo, motivo_nao_auditavel)
VALUES
  ('prod_montar_produto', '/dashboard/produtividade/montar', 'industria', 'Montar produto',
   'Assistente do produto: busca no cadastro e no sistema de produção → origens sugeridas pelo histórico com o rendimento % editável → passos arrastáveis (nome, cargo, pessoas, tempo "N peças em mm:ss" ou "s por peça", comum à origem, recurso, passagem). Raia, etapas, postos e estrutura são criados por trás. Resultado imediato: R$/kg de mão de obra por origem, passo mais caro e o que falta. Modelos (desossa de bola, traseiro, dianteiro) e copiar de outro produto.',
   'produtividade', 'pronto', 'alta',
   ARRAY['fn_prod_montar_buscar','fn_prod_montar_importar','fn_prod_montar_obter','fn_prod_montar_origens_sugerir','fn_prod_montar_origem_salvar','fn_prod_montar_origem_remover','fn_prod_montar_passo_salvar','fn_prod_montar_passo_excluir','fn_prod_montar_passos_ordenar','fn_prod_montar_copiar','fn_prod_montar_modelos','fn_prod_montar_modelo_aplicar','fn_prod_cargo_custo_hora_salvar']::text[],
   true, NULL)
ON CONFLICT (id) DO UPDATE SET
  rota = EXCLUDED.rota, titulo = EXCLUDED.titulo, descricao_funcional = EXCLUDED.descricao_funcional, modulo = EXCLUDED.modulo,
  estado_real = EXCLUDED.estado_real, prioridade_monitoramento = EXCLUDED.prioridade_monitoramento, rpcs_chamadas = EXCLUDED.rpcs_chamadas,
  auditavel_robo = EXCLUDED.auditavel_robo, motivo_nao_auditavel = EXCLUDED.motivo_nao_auditavel, atualizado_em = now();

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, 'Montar produto', v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/produtividade/montar', 'industria', 'publicado'
FROM (VALUES
  ('producao.montar.tela', 'Montar produto', 'Escolha o produto, ligue as origens e liste os passos. O resto o sistema monta sozinho.', 'É a base do tempo padrão, do custo por passo e do BI de produtividade.', 'Coxão mole: origens bola sem alcatra e com alcatra, 11 passos.', 'Montar o produto pela raia antiga em vez de pelos passos.', 1),
  ('producao.montar.planta', 'Planta', 'Escolha a planta (unidade) onde o produto é feito.', 'Passos, salas e cargos são da planta.', 'Planta principal', 'Montar na planta errada.', 2),
  ('producao.montar.produto', 'Produto', 'O produto final que você vai montar.', 'Tudo nesta tela é deste produto.', '47 Coxão mole', 'Escolher a origem (a bola) no lugar do corte.', 3),
  ('producao.montar.busca', 'Buscar produto', 'Digite o código ou parte do nome. Aparecem o cadastro e os códigos do sistema de produção que ainda não estão no cadastro.', 'Achar o produto sem sair da tela.', '47 ou coxão mole', 'Buscar pelo nome da caixa em vez do corte.', 4),
  ('producao.montar.importar', 'Trazer do sistema de produção', 'Traz para o cadastro o produto que só existe no sistema de produção, com o mesmo código.', 'O código liga o produto ao histórico (kg, peças, rendimento).', 'Trazer 47 COXÃO MOLE RESF CXG', 'Criar à mão um produto com outro código.', 5),
  ('producao.montar.kg_peca', 'Kg por peça', 'Peso médio de uma peça do produto: média do sistema de produção (kg ÷ peças dos últimos 120 dias) ou o peso do cadastro.', 'Transforma o custo por peça em R$/kg.', '7,78 kg por peça', 'Deixar o produto sem peso no cadastro quando não há histórico.', 6),
  ('producao.montar.copiar', 'Copiar de outro produto', 'Escolha um produto já montado para copiar os passos próprios dele.', 'Monta cortes parecidos em segundos; depois ajuste o que for diferente.', 'Copiar do coxão mole para o coxão duro', 'Esquecer de revisar os tempos copiados.', 7),
  ('producao.montar.origens', 'Origens', 'De onde o produto sai (ex.: bola sem alcatra, bola com alcatra). Pode ter mais de uma.', 'Cada origem tem os seus passos comuns e o seu rendimento.', '283 Bola sem alcatra e 284 Bola com alcatra', 'Somar origens diferentes como se fossem uma.', 8),
  ('producao.montar.rendimento', 'Rendimento %', 'Quanto deste produto sai de 100 kg da origem. Vem do histórico; você pode corrigir.', 'Divide o custo dos passos comuns pelo peso de cada corte.', '29', 'Digitar o peso em kg no lugar do percentual.', 9),
  ('producao.montar.sala', 'Sala', 'A sala (setor) onde os passos desta origem acontecem.', 'Agrupa os passos no BI por sala (ex.: Desossa).', 'Desossa', 'Deixar a origem na sala errada.', 10),
  ('producao.montar.origem_remover', 'Tirar origem', 'Tira a origem deste produto. Os passos próprios dele nessa origem saem; os comuns continuam (são da origem).', 'Corrigir uma origem ligada por engano.', 'Tirar 284 do coxão duro', 'Achar que os passos comuns também somem.', 11),
  ('producao.montar.sugestoes', 'Origens sugeridas', 'Origens que o histórico mostra entrando nos dias em que o produto sai, com o rendimento estimado pelo peso médio das peças.', 'Ligar a origem certa com um toque.', '283 · 29,9% · 41 dias', 'Ligar sem conferir o rendimento sugerido.', 12),
  ('producao.montar.outra_origem', 'Ligar outra origem', 'Busque no cadastro uma origem que não apareceu nas sugestões.', 'Quando o histórico ainda não tem a origem.', 'Traseiro', 'Ligar o próprio produto como origem.', 13),
  ('producao.montar.passos', 'Passos', 'A sequência de trabalho da origem até a caixa. Arraste para mudar a ordem.', 'Cada passo vira um posto por trás e entra no tempo e no custo.', 'Câmara, aranha, osso da anqueta, tirar o coxão mole, refile, embalar', 'Juntar dois trabalhos diferentes num passo só.', 14),
  ('producao.montar.modelo', 'Usar modelo', 'Aplica uma sequência pronta. Só preenche os grupos que ainda estão vazios.', 'Começar sem digitar tudo.', 'Desossa de bola', 'Aplicar o modelo e não revisar cargos e tempos.', 15),
  ('producao.montar.comum', 'Comum à origem', 'Sim: o passo é feito na origem inteira e serve a todos os cortes dela (cadastrado uma vez). Não: só deste produto.', 'O custo do passo comum é dividido entre os cortes da origem.', 'Aranha (comum) · Refile (próprio)', 'Cadastrar o mesmo passo comum em cada corte.', 16),
  ('producao.montar.proprio', 'Passos próprios', 'Os passos que só este produto tem, nesta origem.', 'Custam inteiros para este produto.', 'Tirar o coxão mole, refile, embalar', 'Marcar como próprio um passo que todos os cortes usam.', 17),
  ('producao.montar.novo_passo', 'Incluir passo', 'Abre o formulário para um passo novo no grupo.', 'Completar a sequência.', 'Incluir "Seladora"', 'Incluir no grupo errado (comum × próprio).', 18),
  ('producao.montar.passo_nome', 'Nome do passo', 'O nome do trabalho, como a equipe chama.', 'Aparece no celular, no custo e no BI.', 'Refile', 'Nomes genéricos como "Passo 1".', 19),
  ('producao.montar.passagem', 'Tempo de passagem', 'Sim quando o produto só passa (esteira, túnel) e ninguém trabalha nele ali.', 'Conta no tempo da linha, mas não tem custo de mão de obra.', 'Esteira 67 s, 0 pessoa', 'Marcar a esteira com pessoas e custo.', 20),
  ('producao.montar.cargo', 'Cargo', 'O cargo de quem faz o passo (lista de cargos da planta, ligada ao RH).', 'O custo/hora do cargo vira o custo do passo.', 'Desossador', 'Deixar sem cargo: o passo fica sem custo.', 21),
  ('producao.montar.pessoas', 'Pessoas', 'Quantas pessoas fazem o passo ao mesmo tempo.', 'Multiplica o custo do passo e a capacidade do posto.', '1', 'Contar o turno inteiro em vez de quem está no passo.', 22),
  ('producao.montar.modo_tempo', 'Como informar o tempo', '"Segundos por peça" ou "N peças em mm:ss" (ex.: 15 peças em 4:35).', 'O sistema guarda os dois e calcula o segundo por peça.', '15 peças em 4:35', 'Misturar minutos e segundos no campo de segundos.', 23),
  ('producao.montar.seg_peca', 'Segundos por peça', 'Quantos segundos leva para uma peça. Em branco = "a medir".', 'Base do tempo padrão e do custo do passo.', '12', 'Digitar o tempo de uma caixa inteira.', 24),
  ('producao.montar.pecas', 'Peças', 'Quantas peças foram feitas no tempo informado.', 'Divide o tempo pelas peças.', '15', 'Deixar 1 quando o tempo é de um lote.', 25),
  ('producao.montar.mmss', 'Tempo (mm:ss)', 'Minutos e segundos do lote, com dois-pontos.', 'Junto com as peças, dá o segundo por peça.', '4:35', 'Escrever 4,35 em vez de 4:35.', 26),
  ('producao.montar.recurso', 'Recurso', 'Equipamento ou câmara usado no passo (opcional).', 'Liga o passo às utilidades (energia, frio) no módulo Utilidades.', 'Seladora · Câmara 2', 'Pôr o nome da pessoa no lugar do equipamento.', 27),
  ('producao.montar.salvar_passo', 'Salvar passo', 'Grava o passo; o posto e a etapa por trás são criados ou ajustados sozinhos.', 'O resultado (R$/kg) atualiza na hora.', 'Salvar "Refile 10 s"', 'Fechar sem salvar.', 28),
  ('producao.montar.tempo', 'Tempo', 'O tempo do passo por peça; "A medir" quando ainda não tem tempo.', 'Passo a medir não entra no custo até ser medido.', '12 s por peça', 'Achar que "a medir" custa zero de verdade.', 29),
  ('producao.montar.custo_passo', 'R$ por peça', 'Custo do passo por peça: segundos × pessoas × custo/hora ÷ 3600. No comum, já é a parte deste corte.', 'Mostra onde está o custo.', 'R$ 0,0893', 'Comparar custo de passo comum sem a divisão.', 30),
  ('producao.montar.resultado', 'Resultado', 'R$/kg de mão de obra estimado de cada origem, atualizado a cada mudança.', 'Ver na hora quanto o produto custa de mão de obra.', 'R$ 0,0455/kg', 'Ler como custo total (faltam matéria-prima e utilidades).', 31),
  ('producao.montar.r_proprio', 'Passos próprios', 'Soma dos passos só deste produto, por peça.', 'Parte do custo que é só dele.', 'R$ 0,2529 por peça', 'Esquecer passos "a medir".', 32),
  ('producao.montar.r_comum', 'Parte dos comuns', 'A parte deste corte nos passos comuns da origem: pelo peso (kg do corte ÷ kg de saída da origem) ou por peças.', 'Distribui o trabalho da origem entre os cortes.', 'R$ 0,0932 por peça', 'Dividir igual entre cortes de pesos muito diferentes.', 33),
  ('producao.montar.r_kg_saida', 'Kg de saída da origem', 'Peso da peça de origem × soma dos rendimentos dos cortes ligados a ela.', 'Base da divisão pelo peso.', '26 kg × 85% = 22,1 kg', 'Rendimentos que somam mais de 100%.', 34),
  ('producao.montar.divisao', 'Dividir os comuns', 'Pelo peso de cada corte (padrão) ou em partes iguais por peça.', 'Muda a parte dos passos comuns que cada corte carrega.', 'Pelo peso', 'Trocar sem combinar com o custo.', 35),
  ('producao.montar.mais_caro', 'Passo mais caro', 'O passo que mais pesa no custo por peça deste corte.', 'Onde olhar primeiro para melhorar.', 'Tirar o coxão mole', 'Olhar só o tempo sem as pessoas.', 36),
  ('producao.montar.pendencias', 'O que falta', 'O que ainda impede o custo de ficar completo, com o próximo passo.', 'Completar o produto sem adivinhar.', 'Há passos a medir', 'Ignorar a pendência e usar o número.', 37),
  ('producao.montar.custo_hora', 'Custo/hora dos cargos', 'De onde vem o custo/hora de cada cargo: folha do mês, ficha do RH ou valor estimado.', 'Transforma tempo em reais.', 'Desossador R$ 26,78/h', 'Usar valor estimado para sempre sem ligar à folha.', 38),
  ('producao.montar.custo_hora_valor', 'R$ por hora', 'Valor estimado do custo/hora do cargo enquanto não há folha. Fica marcado "estimado".', 'Ter R$/kg antes da folha do mês.', '26,78', 'Digitar o salário mensal em vez do custo por hora.', 39)
) AS v(chave, rotulo, o_que, para_que, exemplo, erro, ordem)
ON CONFLICT (chave) DO NOTHING;
