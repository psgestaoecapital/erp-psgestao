-- Indústria · SÓ-DEMO · seed de producao_frigorifico (desossa) na DEMO Indústria Modelo
-- Objetivo (blueprint tela 60 "Rendimento por origem e por corte", /dashboard/produtividade/rendimento):
--   os requisitos 4d118a35 (entrada/saída reais do sistema vinculado) e cc744358 (sugestão de rendimento
--   pelo histórico) JÁ estão implementados no código (fn_prod_rendimento_sugerir, matriz com kg_entrada/
--   real_total_saida), mas NÃO eram demonstráveis na DEMO: ind_atak_fato tinha só compra_gado e
--   miudos_5quarto, SEM o domínio producao_frigorifico que a função lê (PERFIL_TMV PCP0301/F630 consumo
--   da origem e PCP0302/F621 produção do corte). Este seed cria ~12 dias de desossa coerentes com os
--   rendimentos padrão cadastrados, para a tela mostrar entrada/saída reais e a sugestão bater com o padrão.
--
-- Segurança/escopo: APENAS a empresa DEMO (companies.is_demo via id b0700000-...0005 — RD-69/LGPD, nada de
--   cliente real). Aditiva (só INSERT), idempotente (não insere se já houver producao_frigorifico na DEMO).
--   Códigos externos espelham os cadastrados (prod_produto.chave_externa 283/284 e cortes); nenhum dado
--   pessoal. Prova RD-38: a regressão de fn_prod_rendimento_sugerir recupera o padrão de cada ligação
--   (coxão mole 47 → 29%/19%; miolo da alcatra 80 → 9%; etc.), conferido por simulação antes do merge.

DO $$
DECLARE
  v_comp uuid := 'b0700000-0000-4000-a000-000000000005';
  v_plant uuid;
  v_is_demo boolean;
  v_ins int;
BEGIN
  -- trava SÓ-DEMO: só roda se a empresa for DEMO
  SELECT c.is_demo INTO v_is_demo FROM public.companies c WHERE c.id = v_comp;
  IF COALESCE(v_is_demo, false) IS NOT TRUE THEN
    RAISE NOTICE 'empresa % não é DEMO — seed ignorado', v_comp;
    RETURN;
  END IF;

  -- idempotência: não refaz se já houver produção de frigorífico na DEMO
  IF EXISTS (SELECT 1 FROM public.ind_atak_fato f
              WHERE f.company_id = v_comp AND f.dominio = 'producao_frigorifico') THEN
    RAISE NOTICE 'DEMO já tem producao_frigorifico — seed ignorado';
    RETURN;
  END IF;

  SELECT ip.id INTO v_plant FROM public.industrial_plants ip
   WHERE ip.company_id = v_comp ORDER BY ip.created_at LIMIT 1;
  IF v_plant IS NULL THEN
    RAISE NOTICE 'DEMO sem planta industrial — seed ignorado';
    RETURN;
  END IF;

  WITH dias AS (
    SELECT d,
           (current_date - d)::text AS data,
           'DEMO'||to_char(current_date - d, 'YYYYMMDD') AS numdoc,
           (1000 + 50*d)::numeric AS x283,                 -- entrada bola sem alcatra (kg)
           (800 + 40*d + 100*(d % 2))::numeric AS x284     -- entrada bola com alcatra (kg) — não colinear com x283
      FROM generate_series(0, 11) d
  ),
  rend AS (  -- rendimentos padrão cadastrados (só origens 283/284, cortes com código externo)
    SELECT po.chave_externa AS oc, ps.chave_externa AS cc, ps.nome AS cnome, e.rendimento_padrao_pct AS pct
      FROM public.prod_estrutura e
      JOIN public.prod_produto po ON po.id = e.origem_produto_id
      JOIN public.prod_produto ps ON ps.id = e.produto_id
     WHERE e.company_id = v_comp AND e.plant_id = v_plant AND e.ativo
       AND po.chave_externa IN ('283','284') AND ps.chave_externa IS NOT NULL
  ),
  -- consumo da origem (entrada): PCP0301 / F630
  ent AS (
    SELECT di.data, di.numdoc, '283'::text cod, 'BOLA SEM ALCATRA'::text nome, di.x283 kg FROM dias di
    UNION ALL
    SELECT di.data, di.numdoc, '284', 'BOLA COM ALCATRA', di.x284 FROM dias di
  ),
  -- produção do corte (saída): PCP0302 / F621, soma das contribuições por origem
  sai AS (
    SELECT di.data, di.numdoc, r.cc cod, upper(r.cnome) nome,
           round(sum(CASE r.oc WHEN '283' THEN di.x283 WHEN '284' THEN di.x284 END * r.pct / 100.0), 1) kg
      FROM dias di JOIN rend r ON true
     GROUP BY di.data, di.numdoc, r.cc, r.cnome
  ),
  linhas AS (
    SELECT 'F630' tmv, 'PCP0301' perfil, cod, nome, kg, data, numdoc FROM ent
    UNION ALL
    SELECT 'F621', 'PCP0302', cod, nome, kg, data, numdoc FROM sai
  )
  INSERT INTO public.ind_atak_fato (company_id, cod_filial, dominio, chave_fato, raw, imported_at)
  SELECT v_comp, 'DEMO', 'producao_frigorifico',
         l.tmv||'|'||l.numdoc||'|'||l.cod||'|0|DEMO|PS' AS chave_fato,
         jsonb_build_object(
           'COD_PRODUTO',     l.cod,
           'DESC_PRODUTO_EST', l.nome,
           'DATA_ESTOQUE',    l.data,
           'QTDE_KG',         l.kg,
           'QTDE_UN',         l.kg,
           'PERFIL_TMV',      l.perfil,
           'COD_TIPO_MV',     l.tmv,
           'NUM_DOCTO',       l.numdoc,
           'COD_FILIAL',      'DEMO',
           'TURNO',           '1',
           'CHAVE_FATO',      l.tmv||'|'||l.numdoc||'|'||l.cod,
           'FONTE_DEMO',      true
         ) AS raw,
         now()
    FROM linhas l;

  GET DIAGNOSTICS v_ins = ROW_COUNT;
  RAISE NOTICE 'seed producao_frigorifico DEMO: % linhas', v_ins;
END $$;
