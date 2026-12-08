-- Conserto · Produção (épico do CEO 07/12) · DEMO Indústria (b0700000-…-005): o PILOTO DURA a cada reset.
-- CAUSA-RAIZ (RD-38, provado em produção 07/12): o piloto do P1 (20261209190145) rodou no deploy e o ledger o registra,
--   mas a DEMO 005 tem 0 passos: o seed principal do reset (fn_gold_sst_seed_reparar) apaga prod_setor, o que leva junto
--   a montagem das origens e os passos. Migration de seed é one-shot; o reset diário desfaz.
-- CORREÇÃO (mesmo padrão de rh_quadro/frota/ehs_calendario):
--   1) fn_demo_seed_producao_piloto(005): o corpo do piloto do P1, agora função idempotente (só carrega se o coxão mole
--      não tem passos); trava is_demo + company 005; dado 100% fictício (RD-69).
--   2) fn_demo_seed_producao(005): despachante TOLERANTE dos seeds de Produção. Chama, se existirem, _piloto, _bi (P5),
--      _medir (P2) e _utilidades (P4), cada um no seu bloco de exceção, para as próximas PRs do épico só criarem a SUA função
--      (sem reescrever o fn_demo_reset de novo).
--   3) fn_demo_reset: corpo VIVO ATUAL (pg_get_functiondef em 07/12, md5 5626ca1f8543bfa3ee855b50186910fd, igual ao da
--      20261202230047) com APENAS o bloco "producao" acrescentado no fim do ramo da 005, antes do plano.
--   4) Recarrega o piloto agora (a DEMO volta a ter o coxão mole montado sem esperar o próximo reset).
-- Não cria/altera tabela nem RLS; só semeia dado FICTÍCIO na DEMO.

-- ci-sem-guarda: fn_demo_seed_producao_piloto — seed da DEMO; trava is_demo=true + company 005; dado 100% fictício da própria empresa DEMO.
CREATE OR REPLACE FUNCTION public.fn_demo_seed_producao_piloto(p_company_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE
  c constant uuid := 'b0700000-0000-4000-a000-000000000005';
  v_plant uuid; v_setor uuid; v_desossador uuid; v_camara uuid;
  v_47 uuid; v_283 uuid; v_284 uuid; v_53 uuid; v_id uuid; r record;
  v_f283 uuid; v_f284 uuid;
BEGIN
  IF p_company_id IS DISTINCT FROM c THEN RETURN jsonb_build_object('ok', false, 'erro', 'so_empresa_demo_005'); END IF;
  IF NOT EXISTS (SELECT 1 FROM companies WHERE id = c AND is_demo IS TRUE) THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_e_demo'); END IF;
  SELECT id INTO v_plant FROM industrial_plants WHERE company_id = c ORDER BY created_at LIMIT 1;
  IF v_plant IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'demo_sem_planta'); END IF;

  -- produtos (código do sistema de produção como chave), sem duplicar
  FOR r IN SELECT * FROM (VALUES
      ('283', 'Bola sem alcatra', 'intermediario', 26.0::numeric),
      ('284', 'Bola com alcatra', 'intermediario', 40.0),
      ('47',  'Coxão mole', 'acabado', 7.6),
      ('46',  'Coxão duro', 'acabado', 5.7),
      ('61',  'Patinho', 'acabado', 4.4),
      ('90',  'Lagarto', 'acabado', 2.3),
      ('58',  'Músculo sem osso', 'acabado', 2.1),
      ('80',  'Miolo da alcatra', 'acabado', 3.6),
      ('66',  'Picanha', 'acabado', 1.4),
      ('57',  'Maminha', 'acabado', 1.2),
      ('53',  'Filé mignon', 'acabado', 1.9)) AS t(codigo, nome, papel, peso) LOOP
    INSERT INTO prod_produto (company_id, plant_id, codigo, nome, papel, chave_externa, peso_aprox_kg, ativo)
    VALUES (c, v_plant, r.codigo, r.nome, r.papel, r.codigo, r.peso, true)
    ON CONFLICT (company_id, plant_id, codigo) DO NOTHING;
  END LOOP;
  SELECT id INTO v_47 FROM prod_produto WHERE company_id = c AND plant_id = v_plant AND codigo = '47';
  SELECT id INTO v_283 FROM prod_produto WHERE company_id = c AND plant_id = v_plant AND codigo = '283';
  SELECT id INTO v_284 FROM prod_produto WHERE company_id = c AND plant_id = v_plant AND codigo = '284';
  SELECT id INTO v_53 FROM prod_produto WHERE company_id = c AND plant_id = v_plant AND codigo = '53';

  IF EXISTS (SELECT 1 FROM prod_passo WHERE company_id = c AND produto_id = v_47 AND excluido_em IS NULL) THEN
    RETURN jsonb_build_object('ok', true, 'bloco', 'producao_piloto', 'situacao', 'ja_carregado');
  END IF;

  -- sala Desossa e cargos (cria só se faltar)
  SELECT id INTO v_setor FROM prod_setor WHERE company_id = c AND plant_id = v_plant AND fn_prod_norm(nome) LIKE '%desoss%' ORDER BY ordem NULLS LAST LIMIT 1;
  IF v_setor IS NULL THEN
    INSERT INTO prod_setor (company_id, plant_id, nome, ordem, ativo) VALUES (c, v_plant, 'Desossa', 2, true) RETURNING id INTO v_setor;
  END IF;
  INSERT INTO prod_cargo (company_id, plant_id, nome, ativo) VALUES (c, v_plant, 'Desossador', true), (c, v_plant, 'Operador de câmara fria', true)
  ON CONFLICT (company_id, plant_id, nome) DO NOTHING;
  SELECT id INTO v_desossador FROM prod_cargo WHERE company_id = c AND plant_id = v_plant AND nome = 'Desossador';
  SELECT id INTO v_camara FROM prod_cargo WHERE company_id = c AND plant_id = v_plant AND nome = 'Operador de câmara fria';
  -- custo/hora estimado (fictício) até a folha do mês existir: Desossa R$ 26,78/h; câmara R$ 22,55/h
  INSERT INTO prod_cargo_custo_hora (company_id, plant_id, cargo_id, competencia, fonte, valor)
  VALUES (c, v_plant, v_desossador, NULL, 'manual', 26.78), (c, v_plant, v_camara, NULL, 'manual', 22.55)
  ON CONFLICT (cargo_id, fonte, COALESCE(competencia, '1900-01-01'::date)) DO NOTHING;

  -- raias das origens (por trás) e ligações com rendimento estimado
  v_f283 := fn__prod_montar_origem_garantir(c, v_plant, v_283, v_setor);
  v_f284 := fn__prod_montar_origem_garantir(c, v_plant, v_284, v_setor);
  FOR r IN SELECT * FROM (VALUES
      ('283', '47', 29.0::numeric), ('283', '46', 22.0), ('283', '61', 17.0), ('283', '90', 9.0), ('283', '58', 8.0),
      ('284', '47', 19.0), ('284', '46', 14.0), ('284', '61', 11.0), ('284', '90', 6.0), ('284', '58', 5.0),
      ('284', '80', 9.0), ('284', '66', 4.0), ('284', '57', 3.0), ('284', '53', 5.0)) AS t(origem, corte, pct) LOOP
    PERFORM fn__prod_montar_ligar(c, v_plant,
      (SELECT id FROM prod_produto WHERE company_id = c AND plant_id = v_plant AND codigo = r.corte),
      (SELECT id FROM prod_produto WHERE company_id = c AND plant_id = v_plant AND codigo = r.origem),
      r.pct, 'estimado', CASE r.origem WHEN '283' THEN v_f283 ELSE v_f284 END);
  END LOOP;

  -- passos comuns de cada origem
  FOR r IN SELECT * FROM (VALUES
      (v_283, 1, 'Tirar da câmara', 275::numeric, 15::numeric, 'camara', 'Câmara de resfriamento'),
      (v_283, 2, 'Aranha', 6, 1, 'desossa', NULL),
      (v_283, 3, 'Osso da anqueta', 15, 1, 'desossa', NULL),
      (v_284, 1, 'Tirar da câmara', 275, 15, 'camara', 'Câmara de resfriamento'),
      (v_284, 2, 'Aranha', 6, 1, 'desossa', NULL),
      (v_284, 3, 'Riscar', 25, 1, 'desossa', NULL),
      (v_284, 4, 'Pistão', 45, 1, 'desossa', NULL),
      (v_284, 5, 'Limpar', 35, 1, 'desossa', NULL)) AS t(origem, ordem, nome, tempo, qtd, cargo, recurso) LOOP
    PERFORM fn__prod_montar_passo_gravar(c, v_plant, jsonb_build_object('origem_produto_id', r.origem, 'nome', r.nome, 'ordem', r.ordem,
      'cargo_id', CASE r.cargo WHEN 'camara' THEN v_camara ELSE v_desossador END, 'pessoas', 1,
      'tempo_seg', r.tempo, 'qtd_pecas', r.qtd, 'recurso', r.recurso));
  END LOOP;

  -- passos próprios do coxão mole nas duas origens (mesma sequência)
  FOR v_id IN SELECT unnest(ARRAY[v_283, v_284]) LOOP
    FOR r IN SELECT * FROM (VALUES
        (1, 'Tirar o coxão mole', 12::numeric, 1::numeric, false, NULL::text),
        (2, 'Refile', 10, 1, false, NULL),
        (3, 'Esteira', 67, 0, true, 'Esteira'),
        (4, 'Embalar', 12, 1, false, NULL),
        (5, 'Seladora', NULL, 1, false, 'Seladora'),
        (6, 'Encolhimento', NULL, 1, false, 'Túnel de encolhimento'),
        (7, 'Embalagem secundária', NULL, 1, false, NULL),
        (8, 'Armazenamento', NULL, 1, false, 'Câmara de estocagem')) AS t(ordem, nome, tempo, pessoas, passagem, recurso) LOOP
      PERFORM fn__prod_montar_passo_gravar(c, v_plant, jsonb_build_object('origem_produto_id', v_id, 'produto_id', v_47, 'nome', r.nome, 'ordem', r.ordem,
        'cargo_id', CASE WHEN r.passagem THEN NULL ELSE v_desossador END, 'pessoas', r.pessoas, 'tempo_seg', r.tempo, 'qtd_pecas', 1,
        'passagem', r.passagem, 'recurso', r.recurso));
    END LOOP;
  END LOOP;

  -- mignon 10 s é do filé mignon (origem 284)
  PERFORM fn__prod_montar_passo_gravar(c, v_plant, jsonb_build_object('origem_produto_id', v_284, 'produto_id', v_53, 'nome', 'Tirar o mignon', 'ordem', 1,
    'cargo_id', v_desossador, 'pessoas', 1, 'tempo_seg', 10, 'qtd_pecas', 1));
  RETURN jsonb_build_object('ok', true, 'bloco', 'producao_piloto', 'situacao', 'carregado',
    'passos', (SELECT count(*) FROM prod_passo WHERE company_id = c AND excluido_em IS NULL));
END $fn$;

REVOKE ALL ON FUNCTION public.fn_demo_seed_producao_piloto(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_demo_seed_producao_piloto(uuid) TO service_role;

-- ci-sem-guarda: fn_demo_seed_producao — despachante dos seeds de Produção da DEMO; trava is_demo=true + company 005.
CREATE OR REPLACE FUNCTION public.fn_demo_seed_producao(p_company_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE
  c constant uuid := 'b0700000-0000-4000-a000-000000000005';
  v_out jsonb := '{}'::jsonb; v jsonb; f text;
BEGIN
  IF p_company_id IS DISTINCT FROM c THEN RETURN jsonb_build_object('ok', false, 'erro', 'so_empresa_demo_005'); END IF;
  IF NOT EXISTS (SELECT 1 FROM companies WHERE id = c AND is_demo IS TRUE) THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_e_demo'); END IF;
  -- a ordem importa: o piloto cria produtos, sala, cargos e passos que os outros usam
  FOREACH f IN ARRAY ARRAY['fn_demo_seed_producao_piloto', 'fn_demo_seed_producao_bi', 'fn_demo_seed_producao_medir', 'fn_demo_seed_producao_utilidades'] LOOP
    IF to_regprocedure(format('public.%I(uuid)', f)) IS NULL THEN CONTINUE; END IF;
    BEGIN
      EXECUTE format('SELECT public.%I($1)', f) INTO v USING p_company_id;
    EXCEPTION WHEN OTHERS THEN
      v := jsonb_build_object('ok', false, 'erro', SQLERRM);
    END;
    v_out := v_out || jsonb_build_object(f, v);
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'seeds', v_out);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_demo_seed_producao(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_demo_seed_producao(uuid) TO service_role;

-- ── fn_demo_reset: corpo VIVO ATUAL (md5 5626ca1f…) + o bloco "producao" no fim do ramo da 005 ──
-- ci-sem-guarda: fn_demo_reset — reset de DEMO; trava is_demo=true e só atua em ids b0700000-* hardcoded (CASE v_seed); nenhum registro de cliente é tocado (RD-69/LGPD).
CREATE OR REPLACE FUNCTION public.fn_demo_reset(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_is_demo boolean; v_nome text; v_seed text; v_res jsonb;
  v_gar jsonb; v_leads jsonb; v_com jsonb; v_fin jsonb; v_ban jsonb; v_fis jsonb; v_dre jsonb;
BEGIN
  IF p_company_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'company_id_nulo'); END IF;
  SELECT c.is_demo, coalesce(c.nome_fantasia, c.razao_social, c.id::text) INTO v_is_demo, v_nome
    FROM public.companies c WHERE c.id = p_company_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'empresa_inexistente'); END IF;
  IF v_is_demo IS NOT TRUE THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_e_demo', 'empresa', v_nome); END IF;

  v_seed := CASE p_company_id
    WHEN 'b0700000-0000-4000-a000-000000000001'::uuid THEN 'fn_gold_oficina_seed_reparar'
    WHEN 'b0700000-0000-4000-a000-000000000002'::uuid THEN 'fn_gold_pm_seed_reparar'
    WHEN 'b0700000-0000-4000-a000-000000000003'::uuid THEN 'fn_gold_revenda_seed_reparar'
    WHEN 'b0700000-0000-4000-a000-000000000004'::uuid THEN 'fn_gold_ge_seed_reparar'
    WHEN 'b0700000-0000-4000-a000-000000000005'::uuid THEN 'fn_gold_sst_seed_reparar'
    WHEN 'b0700000-0000-4000-a000-000000000006'::uuid THEN 'fn_demo_seed_construtora'
    ELSE NULL END;
  IF v_seed IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'sem_seed_para_esta_demo', 'empresa', v_nome); END IF;

  -- conserto-main 14/11 (gilberto-esteira): a DEMO 005 apaga prod_setor no seed principal; o complemento de
  -- RH da rodada anterior (rh_pessoa_complemento.setor_id -> prod_setor, FK NO ACTION) bloqueia esse DELETE.
  -- Limpa o complemento FICTÍCIO da 005 ANTES dos seeds (fn_demo_seed_industria_rh_quadro o re-semeia no fim).
  -- is_demo já validado acima; dado 100% fake (RD-69/LGPD); nenhum cliente é tocado.
  IF p_company_id = 'b0700000-0000-4000-a000-000000000005'::uuid THEN
    DELETE FROM public.rh_pessoa_complemento WHERE company_id = p_company_id;
    -- conserto-main 21/11 (code-desenvolvedor-3 · #5748): MESMA FK, outra tabela. rh_vaga.setor_id -> prod_setor
    -- (rh_vaga_setor_id_fkey, ON DELETE RESTRICT) bloqueia o DELETE de prod_setor no seed principal (3 vagas
    -- FICTÍCIAS da 005 deixadas por fn_demo_seed_industria_rh_quadro). Limpa as vagas da 005 ANTES do seed; o
    -- re-seed do quadro as recria no fim (idempotente). Sem isso fn_demo_reset falha com 23503 e TODA a família
    -- SST da 005 fica vermelha.
    DELETE FROM public.rh_vaga WHERE company_id = p_company_id;
  END IF;

  EXECUTE format('SELECT %I($1)', v_seed) INTO v_res USING p_company_id;

  IF p_company_id = 'b0700000-0000-4000-a000-000000000003'::uuid THEN
    v_gar := fn_demo_seed_revenda_garantia(p_company_id);
    v_leads := fn_demo_seed_revenda_leads(p_company_id);
    v_res := COALESCE(v_res, '{}'::jsonb) || jsonb_build_object('garantia', v_gar, 'leads', v_leads);
  END IF;

  IF p_company_id = 'b0700000-0000-4000-a000-000000000004'::uuid THEN
    v_com := fn_demo_seed_ge_comercial(p_company_id);
    v_fin := fn_demo_seed_ge_financeiro(p_company_id);
    v_ban := fn_demo_seed_ge_bancos(p_company_id);
    v_fis := fn_demo_seed_ge_fiscal(p_company_id);
    v_dre := fn_demo_seed_ge_dre(p_company_id);  -- [GE G0-F] Bloco 6: assinatura R$0 + DRE 6 meses
    -- 18/11 (code-desenvolvedor-3 · PDCA cartões, #5477): remove a poluição do e2e "CIELO ACEITE" na DEMO GE
    -- (adquirentes/taxas/repasses de teste), para a lista da tela de cartões não acumular entre rodadas.
    -- 22/11 (code-desenvolvedor-3 · PDCA inventário): mesma ideia para o lixo E2E de inventário (erp_inventarios),
    -- que crescia sem limite (~2.9k cancelados "E2E"), auto-curado a cada reset junto com os cartões.
    v_res := COALESCE(v_res, '{}'::jsonb)
      || jsonb_build_object('comercial', v_com, 'financeiro', v_fin, 'bancos', v_ban, 'fiscal', v_fis, 'dre', v_dre)
      || jsonb_build_object('cartoes_limpeza', public.fn_demo_ge_limpar_cartoes_teste(p_company_id))
      || jsonb_build_object('estoque_limpeza', public.fn_demo_estoque_purgar_lixo_teste(p_company_id));
  END IF;

  -- 02/10: Pauta da P&M com cenário realista (atrasados, vence hoje, aguardando, rodadas)
  IF p_company_id = 'b0700000-0000-4000-a000-000000000002'::uuid THEN
    v_res := COALESCE(v_res, '{}'::jsonb) || jsonb_build_object('pauta', public.fn_demo_seed_pm_pauta(p_company_id));
  END IF;

  -- 02/10 (PM-B): visões salvas da Pauta (link ?visao=)
  IF p_company_id = 'b0700000-0000-4000-a000-000000000002'::uuid THEN
    v_res := COALESCE(v_res, '{}'::jsonb) || jsonb_build_object('pauta_visoes', public.fn_demo_seed_pm_visoes(p_company_id));
  END IF;

  -- 02/10 (PM-C): rodadas, aprovações com prazo e motivos de espera da Pauta
  IF p_company_id = 'b0700000-0000-4000-a000-000000000002'::uuid THEN
    v_res := COALESCE(v_res, '{}'::jsonb) || jsonb_build_object('pauta_fluxo', public.fn_demo_seed_pm_fluxo(p_company_id));
  END IF;

  -- 03/10 (Social): planejamento do mês de 2 clientes, posts e os jobs dos aprovados
  IF p_company_id = 'b0700000-0000-4000-a000-000000000002'::uuid THEN
    v_res := COALESCE(v_res, '{}'::jsonb) || jsonb_build_object('social', public.fn_demo_seed_pm_social(p_company_id));
  END IF;

  -- 02/10 (PM-D): Meu dia — menções com @, anotações e horas de hoje
  IF p_company_id = 'b0700000-0000-4000-a000-000000000002'::uuid THEN
    v_res := COALESCE(v_res, '{}'::jsonb) || jsonb_build_object('pauta_dia', public.fn_demo_seed_pm_dia(p_company_id));
  END IF;

  -- 31/10 (dev7claudeps · PDCA margem-job): serviço/valor/custo nos jobs + fees, para Margem por Serviço e por Fee
  IF p_company_id = 'b0700000-0000-4000-a000-000000000002'::uuid THEN
    v_res := COALESCE(v_res, '{}'::jsonb) || jsonb_build_object('margem', public.fn_demo_seed_pm_margem(p_company_id));
  END IF;

  -- 07/11 (desenvolvedor_4_g · PDCA /dashboard/pm): a cada reset, reaplica a limpeza dos clientes de
  -- teste (E2E/[BOT]/teste/screenshot SEM job/contrato ativo) para o KPI "Clientes ativos" não voltar
  -- a inflar entre rodadas de E2E. Idempotente e travado em empresa is_demo.
  IF p_company_id = 'b0700000-0000-4000-a000-000000000002'::uuid THEN
    v_res := COALESCE(v_res, '{}'::jsonb) || jsonb_build_object('limpeza_clientes_teste', public.fn_demo_pm_limpar_clientes_teste(p_company_id));
  END IF;

  -- 01/11 (PDCA Hub · simulador): simulações salvas reais da construtora DEMO (bloco "Simulações salvas" não fica vazio)
  IF p_company_id = 'b0700000-0000-4000-a000-000000000006'::uuid THEN
    v_res := COALESCE(v_res, '{}'::jsonb) || jsonb_build_object('simulacoes', public.fn_demo_seed_construtora_simulacoes(p_company_id));
  END IF;

  -- 08/11 (dev7claudeps · RH/Postos genérico, CEO 08/11): quadro de postos do abatedouro FICTÍCIO da DEMO de
  -- indústria (setor → posto → pessoa com CPF manual + custo por posto; postos vazios = vagas). RD-69: tudo FAKE.
  IF p_company_id = 'b0700000-0000-4000-a000-000000000005'::uuid THEN
    v_res := COALESCE(v_res, '{}'::jsonb) || jsonb_build_object('postos', public.fn_demo_seed_industria_postos(p_company_id));
  END IF;

  -- 16/11 (code-desenvolvedor-3 · EHS S1 piloto, re-seed RECONCILIADO pós-reversão do #5174): matrizes de
  -- risco (S1.1), EPI (S1.2) e treino (S1.3) por setor/posto, DURÁVEIS a cada reset (os seeds das migrations
  -- são one-shot e o reset os apagava). RECONCILIADO com o caminho protegido SST·LTCAT: a função NÃO semeia
  -- RISCO na Desossa (Desossa começa vazia, como o teste exige); EPI e treino seguem em todos. Roda DEPOIS
  -- dos postos (precisa dos postos/setores). RD-69: tudo FAKE; trava is_demo na função.
  IF p_company_id = 'b0700000-0000-4000-a000-000000000005'::uuid THEN
    v_res := COALESCE(v_res, '{}'::jsonb) || jsonb_build_object('ehs_matrizes', public.fn_demo_seed_ehs_matrizes(p_company_id));
  END IF;

  -- 12/11 (desenvolvedor_4_g · PDCA aud8 Controle de frota, DEMO 005): frota FICTÍCIA (veículos + planos de
  -- manutenção + documentos + custos + viagens/abastecimento) para os 6 KPIs da tela de frota deixarem de
  -- ficar zerados e a jornada de inclusão/edição/custo ser verificável. RD-69: tudo FAKE. Idempotente e is_demo.
  IF p_company_id = 'b0700000-0000-4000-a000-000000000005'::uuid THEN
    v_res := COALESCE(v_res, '{}'::jsonb) || jsonb_build_object('frota', public.fn_demo_seed_industria_frota(p_company_id));
  END IF;

  -- 19/11 (desenvolvedor_4_g · PDCA aud8 Quadro de pessoal, DEMO 005): re-semeia o complemento de RH (cargo,
  -- setor, supervisor, salário-base), a jornada/escala e as VAGAS por colaborador do ponto, que o reset APAGA no
  -- início (conserto-main 14/11 + 21/11) mas deixou de re-semear. Roda por ÚLTIMO no bloco da 005 — depois de
  -- postos recriar prod_setor/prod_cargo que o re-seed referencia por nome. Sem isso Supervisor/Escala/Carga/
  -- Salário ficam "—" na tela /dashboard/industrial/rh/quadro e as 3 vagas somem. Idempotente e is_demo (RD-69).
  IF p_company_id = 'b0700000-0000-4000-a000-000000000005'::uuid THEN
    v_res := COALESCE(v_res, '{}'::jsonb) || jsonb_build_object('rh_quadro', public.fn_demo_seed_industria_rh_quadro(p_company_id));
  END IF;

  -- 20/11 (desenvolvedor_4_g · PDCA /dashboard/ehs/calendario, DEMO 005): gera o Calendário Legal
  -- (fn_demo_seed_ehs_calendario) DEPOIS do seed principal e dos complementos da 005. Sem ele a tela
  -- /dashboard/ehs/calendario abre vazia (KPIs 0/R$0,00). Idempotente (só gera se o calendário estiver
  -- vazio). RD-69: tudo FAKE; trava is_demo + company 005 na função.
  IF p_company_id = 'b0700000-0000-4000-a000-000000000005'::uuid THEN
    v_res := COALESCE(v_res, '{}'::jsonb) || jsonb_build_object('ehs_calendario', public.fn_demo_seed_ehs_calendario(p_company_id));
  END IF;

  -- 07/12 (code-desenvolvedor-3 · épico Produção): o piloto de Produção da 005 (Montar produto, custo, BI, medir,
  -- utilidades) era semeado só por migration (one-shot) e o seed principal o apagava (prod_setor → montagem → passos).
  -- Re-semeia a cada reset, DEPOIS dos postos/RH (usa a sala e os cargos). Tolerante: falha vira registro, não derruba o reset.
  IF p_company_id = 'b0700000-0000-4000-a000-000000000005'::uuid THEN
    v_res := COALESCE(v_res, '{}'::jsonb) || jsonb_build_object('producao', public.fn_demo_seed_producao(p_company_id));
  END IF;
  -- 28/09: a demo nunca fica sem plano (menu vem só de módulo pago)
  v_res := COALESCE(v_res, '{}'::jsonb) || jsonb_build_object('plano', public.fn_demo_garantir_plano(p_company_id));

  RETURN jsonb_build_object('ok', true, 'empresa', v_nome, 'seed', v_seed, 'resultado', v_res);
END $function$;

REVOKE ALL ON FUNCTION public.fn_demo_reset(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_demo_reset(uuid) TO authenticated, service_role;


-- recarrega agora (idempotente; fora da DEMO não faz nada)
SELECT public.fn_demo_seed_producao('b0700000-0000-4000-a000-000000000005'::uuid);
