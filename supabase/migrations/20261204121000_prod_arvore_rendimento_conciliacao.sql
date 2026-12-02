-- Produtividade · Árvore de rendimento por origem + conciliação diária (Frioeste PR2, CEO 02/12). ADITIVA.
-- A conciliação em si já existe (fn_prod_rendimento_mix: esperado = Σ entrada F630 × padrão, real = Σ F621 das famílias,
-- real repartido por origem, série por dia). Esta migration acrescenta o que faltava para MONTAR e GARANTIR sem divergência:
--   - fn_prod_arvore_sugerir_cortes: lista os cortes (F621) que saíram nos dias em que a origem entrou (F630), por família;
--   - fn_prod_arvore_salvar_lote: grava todas as ligações origem→corte de uma vez (reusa fn_prod_estrutura_salvar);
--   - fn_prod_saidas_fora_arvore: todo código que saiu da desossa e não pertence a nenhuma família/estrutura (nada some em silêncio);
--   - prod_rendimento_teste + fn_prod_rendimento_teste_salvar: pesagem manual (bola → cortes), grava a fonte 'teste' no padrão.
-- NUNCA soma QTDE do domínio inflado da desossa (gate check-atak-desossa-snapshot). Núcleo de produção → revisão do Eng. Chefe.

-- 1) Sugerir os cortes de uma origem: o que saiu (F621) nos dias em que a origem entrou (F630), agrupado por família.
CREATE OR REPLACE FUNCTION public.fn_prod_arvore_sugerir_cortes(p_company_id uuid, p_plant_id uuid, p_origem_produto_id uuid, p_data_ini date, p_data_fim date)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_ini text; v_fim text; v_out jsonb;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  IF p_data_ini IS NULL OR p_data_fim IS NULL OR p_data_fim < p_data_ini OR p_data_fim - p_data_ini > 120 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Período inválido (máx. 120 dias).'); END IF;
  v_ini := to_char(p_data_ini, 'YYYY-MM-DD'); v_fim := to_char(p_data_fim + 1, 'YYYY-MM-DD');
  WITH codes AS (SELECT produto_id, codigo FROM public.fn_prod_codigos_externos(p_company_id, p_plant_id)),
  dias AS (
    SELECT DISTINCT left(f.raw->>'DATA_ESTOQUE', 10) dia
      FROM public.ind_atak_fato f JOIN codes c ON c.codigo = f.raw->>'COD_PRODUTO'
     WHERE f.company_id = p_company_id AND f.dominio = 'producao_frigorifico'
       AND f.raw->>'COD_TIPO_MV' = 'F630' AND f.raw->>'PERFIL_TMV' = 'PCP0301'
       AND c.produto_id = p_origem_produto_id AND f.raw->>'DATA_ESTOQUE' >= v_ini AND f.raw->>'DATA_ESTOQUE' < v_fim),
  sai AS (
    SELECT f.raw->>'COD_PRODUTO' cod, max(f.raw->>'DESC_PRODUTO_EST') descr, sum((f.raw->>'QTDE_KG')::numeric) kg
      FROM public.ind_atak_fato f JOIN dias d ON d.dia = left(f.raw->>'DATA_ESTOQUE', 10)
     WHERE f.company_id = p_company_id AND f.dominio = 'producao_frigorifico'
       AND f.raw->>'COD_TIPO_MV' = 'F621' AND f.raw->>'PERFIL_TMV' = 'PCP0302'
     GROUP BY 1),
  prod AS (SELECT c.produto_id, sum(s.kg) kg FROM sai s JOIN codes c ON c.codigo = s.cod GROUP BY c.produto_id),
  nao AS (SELECT s.cod, s.descr, s.kg FROM sai s LEFT JOIN codes c ON c.codigo = s.cod WHERE c.produto_id IS NULL)
  SELECT jsonb_build_object('ok', true,
    'dias', (SELECT count(*) FROM dias),
    'produtos', COALESCE((SELECT jsonb_agg(jsonb_build_object('produto_id', p.produto_id, 'codigo', pp.codigo, 'nome', pp.nome, 'kg', round(p.kg, 1),
        'ja_ligado', EXISTS (SELECT 1 FROM prod_estrutura e WHERE e.company_id = p_company_id AND e.plant_id = p_plant_id
                              AND e.origem_produto_id = p_origem_produto_id AND e.produto_id = p.produto_id AND e.ativo)) ORDER BY p.kg DESC)
      FROM prod p JOIN prod_produto pp ON pp.id = p.produto_id), '[]'::jsonb),
    'nao_mapeados', COALESCE((SELECT jsonb_agg(jsonb_build_object('codigo', cod, 'descricao', descr, 'kg', round(kg, 1)) ORDER BY kg DESC) FROM nao), '[]'::jsonb))
  INTO v_out;
  RETURN v_out;
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_arvore_sugerir_cortes(uuid,uuid,uuid,date,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_arvore_sugerir_cortes(uuid,uuid,uuid,date,date) TO authenticated, service_role;

-- 2) Gravar em lote as ligações origem→corte (reusa fn_prod_estrutura_salvar; pula as que já existem).
CREATE OR REPLACE FUNCTION public.fn_prod_arvore_salvar_lote(p_company_id uuid, p_plant_id uuid, p_origem_produto_id uuid, p_fluxo_id uuid, p_itens jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE it jsonb; v_prod uuid; v_tipo text; v_criadas int := 0; v_existentes int := 0;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  IF jsonb_typeof(p_itens) <> 'array' THEN RETURN jsonb_build_object('ok', false, 'erro', 'Nenhum corte marcado.'); END IF;
  FOR it IN SELECT * FROM jsonb_array_elements(p_itens) LOOP
    v_prod := NULLIF(it->>'produto_id','')::uuid;
    v_tipo := COALESCE(NULLIF(it->>'tipo_saida',''), 'coproduto');
    IF v_prod IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM prod_estrutura e WHERE e.company_id=p_company_id AND e.plant_id=p_plant_id AND e.origem_produto_id=p_origem_produto_id AND e.produto_id=v_prod AND e.ativo) THEN
      v_existentes := v_existentes + 1; CONTINUE; END IF;
    PERFORM public.fn_prod_estrutura_salvar(p_company_id, p_plant_id, NULL, p_origem_produto_id, v_prod, p_fluxo_id, v_tipo, NULL, NULL, 'rascunho', NULL, NULL);
    v_criadas := v_criadas + 1;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'criadas', v_criadas, 'existentes', v_existentes);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_arvore_salvar_lote(uuid,uuid,uuid,uuid,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_arvore_salvar_lote(uuid,uuid,uuid,uuid,jsonb) TO authenticated, service_role;

-- 3) Saídas do ATAK FORA da árvore: todo código que saiu da desossa (F621) e não pertence a nenhuma família/estrutura ativa.
--    É a garantia de "sem divergência": nada some em silêncio. (F621 do producao_frigorifico — nunca o domínio inflado da desossa.)
CREATE OR REPLACE FUNCTION public.fn_prod_saidas_fora_arvore(p_company_id uuid, p_plant_id uuid, p_data_ini date, p_data_fim date)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_ini text; v_fim text; v_out jsonb;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  IF p_data_ini IS NULL OR p_data_fim IS NULL OR p_data_fim < p_data_ini OR p_data_fim - p_data_ini > 120 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Período inválido (máx. 120 dias).'); END IF;
  v_ini := to_char(p_data_ini, 'YYYY-MM-DD'); v_fim := to_char(p_data_fim + 1, 'YYYY-MM-DD');
  WITH codes AS (SELECT produto_id, codigo FROM public.fn_prod_codigos_externos(p_company_id, p_plant_id)),
  cortes_arvore AS (SELECT DISTINCT produto_id FROM prod_estrutura WHERE company_id=p_company_id AND plant_id=p_plant_id AND ativo),
  sai AS (
    SELECT f.raw->>'COD_PRODUTO' cod, max(f.raw->>'DESC_PRODUTO_EST') descr, sum((f.raw->>'QTDE_KG')::numeric) kg
      FROM public.ind_atak_fato f
     WHERE f.company_id = p_company_id AND f.dominio = 'producao_frigorifico'
       AND f.raw->>'COD_TIPO_MV' = 'F621' AND f.raw->>'PERFIL_TMV' = 'PCP0302'
       AND f.raw->>'DATA_ESTOQUE' >= v_ini AND f.raw->>'DATA_ESTOQUE' < v_fim
     GROUP BY 1)
  SELECT COALESCE(jsonb_agg(jsonb_build_object('codigo', s.cod, 'descricao', s.descr, 'kg', round(s.kg, 1)) ORDER BY s.kg DESC), '[]'::jsonb)
    INTO v_out
    FROM sai s LEFT JOIN codes c ON c.codigo = s.cod
   WHERE c.produto_id IS NULL OR c.produto_id NOT IN (SELECT produto_id FROM cortes_arvore);
  RETURN jsonb_build_object('ok', true, 'fora', v_out);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_saidas_fora_arvore(uuid,uuid,date,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_saidas_fora_arvore(uuid,uuid,date,date) TO authenticated, service_role;

-- 4) Teste de rendimento: pesagem manual (kg da bola → kg do corte), com data e responsável; grava a fonte 'teste' no padrão.
CREATE TABLE IF NOT EXISTS public.prod_rendimento_teste (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  plant_id      uuid NOT NULL REFERENCES public.industrial_plants(id) ON DELETE CASCADE,
  estrutura_id  uuid REFERENCES public.prod_estrutura(id) ON DELETE SET NULL,
  origem_produto_id uuid NOT NULL REFERENCES public.prod_produto(id),
  produto_id    uuid NOT NULL REFERENCES public.prod_produto(id),
  kg_entrada    numeric NOT NULL CHECK (kg_entrada > 0),
  kg_saida      numeric NOT NULL CHECK (kg_saida >= 0),
  pct           numeric NOT NULL,
  data          date NOT NULL DEFAULT current_date,
  responsavel   uuid,
  obs           text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.prod_rendimento_teste ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.prod_rendimento_teste FROM PUBLIC, anon;
GRANT SELECT ON public.prod_rendimento_teste TO authenticated;
DROP POLICY IF EXISTS prod_rend_teste_rls ON public.prod_rendimento_teste;
CREATE POLICY prod_rend_teste_rls ON public.prod_rendimento_teste
  FOR SELECT TO authenticated USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());

CREATE OR REPLACE FUNCTION public.fn_prod_rendimento_teste_salvar(p_company_id uuid, p_plant_id uuid, p_estrutura_id uuid, p_kg_entrada numeric, p_kg_saida numeric, p_obs text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_oid uuid; v_cid uuid; v_pct numeric;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  SELECT origem_produto_id, produto_id INTO v_oid, v_cid FROM prod_estrutura
   WHERE id=p_estrutura_id AND company_id=p_company_id AND plant_id=p_plant_id AND ativo;
  IF v_oid IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Ligação não encontrada — monte a árvore primeiro.'); END IF;
  IF p_kg_entrada IS NULL OR p_kg_entrada <= 0 THEN RETURN jsonb_build_object('ok', false, 'erro', 'Informe o peso da bola (entrada) em kg.'); END IF;
  IF p_kg_saida IS NULL OR p_kg_saida < 0 THEN RETURN jsonb_build_object('ok', false, 'erro', 'Informe o peso do corte (saída) em kg.'); END IF;
  v_pct := round(p_kg_saida / p_kg_entrada * 100, 4);
  IF v_pct <= 0 OR v_pct > 100 THEN RETURN jsonb_build_object('ok', false, 'erro', 'O rendimento do teste ficou fora de 0–100% — confira os pesos.'); END IF;
  INSERT INTO prod_rendimento_teste (company_id, plant_id, estrutura_id, origem_produto_id, produto_id, kg_entrada, kg_saida, pct, responsavel, obs)
  VALUES (p_company_id, p_plant_id, p_estrutura_id, v_oid, v_cid, p_kg_entrada, p_kg_saida, v_pct, auth.uid(), NULLIF(btrim(COALESCE(p_obs,'')),''));
  PERFORM public.fn_prod_estrutura_pct(p_company_id, p_plant_id, p_estrutura_id, v_pct, 'teste');
  RETURN jsonb_build_object('ok', true, 'pct', v_pct);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_rendimento_teste_salvar(uuid,uuid,uuid,numeric,numeric,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_rendimento_teste_salvar(uuid,uuid,uuid,numeric,numeric,text) TO authenticated, service_role;

-- 5) Ajuda "?" (RD-95) da montagem da árvore e da conciliação.
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/produtividade/rendimento', 'industria', 'publicado'
FROM (VALUES
  ('prod.rend.montar_arvore', 'Montar árvore', 'Montar a árvore da bola',
   'Escolha a bola (origem) e o período; o sistema lista os cortes que saíram nos mesmos dias. Marque os que saem dessa bola (inclusive osso, sebo, aparas e quebra).',
   'Cadastra de uma vez quais cortes vêm de cada bola, sem ligar um a um no Mapa.',
   'Bola 283 → coxão mole, patinho, lagarto, osso, sebo…', 'Esquecer o osso/quebra: a soma não fecha 100%.', 80),
  ('prod.rend.teste', 'Rendimento', 'Teste de rendimento (pesagem)',
   'Pese a bola na entrada e cada corte na saída; o sistema calcula o % (kg do corte ÷ kg da bola).',
   'Dá um rendimento padrão medido, com data e responsável — a fonte fica "teste".',
   '100 kg de bola → 42 kg de coxão mole = 42%.', 'Trocar entrada e saída: o % passa de 100%.', 81),
  ('prod.rend.fora_arvore', 'Conciliação', 'Saídas do ATAK fora da árvore',
   'Mostra todo código que saiu da desossa no período e não está em nenhuma família/estrutura.',
   'Garante que nada some em silêncio: ou a lista fica vazia, ou cada código é explicado (cadastre a família/ligação).',
   'Um código novo de miúdo que ninguém ligou ainda aparece aqui.', 'Ignorar a lista: o esperado × real nunca fecha.', 82),
  ('prod.rend.tolerancia', 'Conciliação', 'Tolerância (p.p.)',
   'Quantos pontos percentuais de desvio entre esperado e real ainda são verdes (padrão ±3).',
   'O semáforo é só de desempenho — não bloqueia nada.', '±3 p.p.', 'Apertar demais e ver tudo vermelho por ruído normal.', 83)
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
