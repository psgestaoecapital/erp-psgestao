-- conserto-main 01/12 (gilberto-esteira): fn_demo_reset ficava VERMELHO no @pos-migration com
--   fn_demo_reset falhou: 23503 "update or delete on erp_hub_frota_veiculo violates FK
--   erp_viagem_veiculo_id_fkey on erp_viagem" (veiculo id 4b124cff... referenciado por erp_viagem DEM1A01).
-- Causa provada no dado (RD-38):
--   * A FK erp_viagem.veiculo_id -> erp_hub_frota_veiculo é ON DELETE NO ACTION.
--   * fn_demo_seed_industria_frota (DEMO 005) passou a criar 3 viagens FICTÍCIAS vinculadas aos 3 veículos.
--   * No bloco de idempotência o seed apagava os VEÍCULOS ANTES das VIAGENS -> a partir do 2º reset o DELETE
--     dos veículos batia na FK e falhava. fn_demo_reset vermelho derruba TODA a família SST/EPI/LTCAT da 005
--     no @pos (caminho-compliance-epi, caminho-compliance-sst-ltcat, demo-industria-sst, epi-entrega-digest,
--     ltcat-funcoes-77, ltcat-riscos-setor-77) e congela a fila de migrations.
-- Correção: reordenar a limpeza para a ordem correta das FKs — filhos NO ACTION da viagem (assinatura,
--   participante) -> viagem (a cascata cobre lançamento/evento/obra/título) -> veículo; escopo pelos VEÍCULOS
--   da demo, cobrindo também viagens que a rotina "frota alimenta sozinha" mantenha. NÃO toca nenhuma
--   verificação de teste. Tudo FICTÍCIO/is_demo (RD-69/LGPD); nenhum dado de cliente é tocado.
-- Idempotente (CREATE OR REPLACE do seed); re-rodável. Mantém o corpo original intacto, só muda a ordem/escopo
-- das limpezas no topo.

-- ci-sem-guarda: fn_demo_seed_industria_frota — seed de manutenção da DEMO, não é escrita por usuário: trava
-- hard no ÚNICO tenant DEMO de indústria (p_company_id = c fixo; só companies.is_demo) e é chamada só pelo
-- fn_demo_reset (service_role); nenhum company_id de registro vem do chamador, logo não há empresa a conferir.
CREATE OR REPLACE FUNCTION public.fn_demo_seed_industria_frota(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  c  constant uuid := 'b0700000-0000-4000-a000-000000000005';
  v1 uuid; v2 uuid; v3 uuid;  -- veículos
  g1 uuid; g2 uuid; g3 uuid;  -- viagens
BEGIN
  -- trava: só a DEMO de indústria
  IF p_company_id IS DISTINCT FROM c THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'so_empresa_demo_industria');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.companies WHERE id = c AND is_demo IS TRUE) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nao_e_demo');
  END IF;

  -- delete físico liberado SÓ nesta transação e SÓ nas linhas da demo (idempotência do reset)
  PERFORM set_config('app.permitir_delete_fisico', 'on', true);

  -- idempotência: zera só o que ESTE seed cria para a DEMO 005
  DELETE FROM public.erp_hub_frota_custo               WHERE company_id = c;
  DELETE FROM public.erp_hub_frota_documento           WHERE company_id = c;
  DELETE FROM public.erp_hub_frota_manutencao_registro WHERE company_id = c;
  DELETE FROM public.erp_hub_frota_manutencao_plano    WHERE company_id = c;

  -- conserto-main 01/12 (gilberto-esteira): APAGAR AS VIAGENS ANTES DOS VEÍCULOS.
  -- A FK erp_viagem.veiculo_id -> erp_hub_frota_veiculo é NO ACTION; apagar o veículo com viagem apontando
  -- para ele falha com 23503. Ordem: filhos NO ACTION da viagem -> viagem (cascata cobre
  -- lançamento/evento/obra/título) -> veículo. Escopo pelos veículos da demo (pega também as viagens
  -- mantidas pela rotina "frota alimenta sozinha"); depois varre o resto pelas placas FICTÍCIAS.
  DELETE FROM public.erp_viagem_assinatura
    WHERE viagem_id IN (
      SELECT vv.id FROM public.erp_viagem vv
      WHERE vv.company_id = c
        AND vv.veiculo_id IN (SELECT fv.id FROM public.erp_hub_frota_veiculo fv WHERE fv.company_id = c));
  DELETE FROM public.erp_viagem_participante
    WHERE viagem_id IN (
      SELECT vv.id FROM public.erp_viagem vv
      WHERE vv.company_id = c
        AND vv.veiculo_id IN (SELECT fv.id FROM public.erp_hub_frota_veiculo fv WHERE fv.company_id = c));
  DELETE FROM public.erp_viagem
    WHERE company_id = c
      AND veiculo_id IN (SELECT fv.id FROM public.erp_hub_frota_veiculo fv WHERE fv.company_id = c);
  -- restante das viagens/abastecimentos FICTÍCIOS deste seed (sem veículo vinculado), por placa exclusiva da demo
  DELETE FROM public.erp_viagem_lancamento             WHERE company_id = c AND placa IN ('DEM1A01','DEM2B02','DEM3C03');
  DELETE FROM public.erp_viagem                        WHERE company_id = c AND placa IN ('DEM1A01','DEM2B02','DEM3C03');
  -- agora sem viagem referenciando: apaga os veículos da demo
  DELETE FROM public.erp_hub_frota_veiculo             WHERE company_id = c;

  -- ===== Veículos (placas e marca/modelo GENÉRICOS e FICTÍCIOS) =====
  INSERT INTO public.erp_hub_frota_veiculo
    (company_id, placa, modelo, marca, ano, tipo, km_inicial, combustivel, valor_aquisicao, data_entrada, observacao, ativo)
  VALUES (c, 'DEM1A01', 'Furgão frigorífico 4x2', 'Genérica', 2021, 'caminhao', 182000, 'diesel', 320000, current_date - 900, 'Veículo FICTÍCIO (demonstração)', true)
  RETURNING id INTO v1;
  INSERT INTO public.erp_hub_frota_veiculo
    (company_id, placa, modelo, marca, ano, tipo, km_inicial, combustivel, valor_aquisicao, data_entrada, observacao, ativo)
  VALUES (c, 'DEM2B02', 'Furgão de entrega', 'Genérica', 2022, 'caminhao', 96000, 'diesel', 165000, current_date - 540, 'Veículo FICTÍCIO (demonstração)', true)
  RETURNING id INTO v2;
  INSERT INTO public.erp_hub_frota_veiculo
    (company_id, placa, modelo, marca, ano, tipo, km_inicial, combustivel, valor_aquisicao, data_entrada, observacao, ativo)
  VALUES (c, 'DEM3C03', 'Caminhonete cabine dupla', 'Genérica', 2023, 'caminhonete', 60500, 'diesel', 198000, current_date - 300, 'Veículo FICTÍCIO (demonstração)', true)
  RETURNING id INTO v3;

  -- ===== Planos de manutenção (1 vencido, 1 verde, 1 amarelo) =====
  -- V1: proxima_km = 174000+10000 = 184000 <= km_atual 184600 -> VENCIDO (vermelho)
  INSERT INTO public.erp_hub_frota_manutencao_plano (company_id, veiculo_id, tipo, intervalo_km, ultimo_km, observacao)
  VALUES (c, v1, 'Troca de óleo e filtros', 10000, 174000, 'Plano FICTÍCIO (demonstração)');
  -- V2: proxima_km = 90000+10000 = 100000, km_atual 97200 -> faltam 2800 > 20% -> verde
  INSERT INTO public.erp_hub_frota_manutencao_plano (company_id, veiculo_id, tipo, intervalo_km, ultimo_km, observacao)
  VALUES (c, v2, 'Revisão preventiva', 10000, 90000, 'Plano FICTÍCIO (demonstração)');
  -- V3: proxima_km = 52500+10000 = 62500, km_atual 61300 -> faltam 1200 <= 20% -> amarelo
  INSERT INTO public.erp_hub_frota_manutencao_plano (company_id, veiculo_id, tipo, intervalo_km, ultimo_km, observacao)
  VALUES (c, v3, 'Rodízio de pneus', 10000, 52500, 'Plano FICTÍCIO (demonstração)');

  -- Registro de manutenção já feita (histórico) do V1
  INSERT INTO public.erp_hub_frota_manutencao_registro (company_id, veiculo_id, tipo, data, km_na_manutencao, valor, fornecedor, descricao)
  VALUES (c, v1, 'Troca de óleo e filtros', current_date - 45, 174000, 1800, 'Oficina de Demonstração', 'Manutenção FICTÍCIA (demonstração)');

  -- ===== Custos de manutenção (feed de CUSTO TOTAL) =====
  INSERT INTO public.erp_hub_frota_custo (company_id, veiculo_id, categoria, descricao, valor, fornecedor_nome, data_custo)
  VALUES
    (c, v1, 'manutencao', 'Revisão + troca de óleo', 1800, 'Oficina de Demonstração', current_date - 45),
    (c, v1, 'pneu',       'Jogo de pneus',          1200, 'Oficina de Demonstração', current_date - 20),
    (c, v2, 'manutencao', 'Revisão preventiva',      900, 'Oficina de Demonstração', current_date - 30),
    (c, v3, 'manutencao', 'Alinhamento e balanceamento', 600, 'Oficina de Demonstração', current_date - 15);

  -- ===== Documentos (1 vencido, 1 amarelo, 1 verde) =====
  INSERT INTO public.erp_hub_frota_documento (company_id, veiculo_id, tipo, vencimento, valor, observacao)
  VALUES
    (c, v1, 'licenciamento', current_date - 20,  180, 'Documento FICTÍCIO (demonstração)'),  -- vencido
    (c, v3, 'licenciamento', current_date + 15,  180, 'Documento FICTÍCIO (demonstração)'),  -- amarelo
    (c, v2, 'seguro',        current_date + 180, 2400, 'Documento FICTÍCIO (demonstração)'); -- verde

  -- ===== Viagens (km percorrido por placa, feed de CUSTO POR KM) =====
  -- origem_registro restrito a {administrativo,campo,planilha}; vínculo exige obra_id OU carga (uso: carga).
  INSERT INTO public.erp_viagem (company_id, numero, colaborador_nome, placa, periodo_inicio, periodo_fim, origem, destino, km_inicial, km_final, adiantamento, status, origem_registro, carga, fechada_em, observacao)
  VALUES (c, 9001, 'Motorista Demonstração 1', 'DEM1A01', current_date - 10, current_date - 9, 'Centro de distribuição', 'Clientes (rota)', 182000, 184600, 0, 'fechada', 'administrativo', 'Carga refrigerada (demonstração)', now(), 'Viagem FICTÍCIA (demonstração)')
  RETURNING id INTO g1;
  INSERT INTO public.erp_viagem (company_id, numero, colaborador_nome, placa, periodo_inicio, periodo_fim, origem, destino, km_inicial, km_final, adiantamento, status, origem_registro, carga, fechada_em, observacao)
  VALUES (c, 9002, 'Motorista Demonstração 2', 'DEM2B02', current_date - 8, current_date - 8, 'Centro de distribuição', 'Clientes (rota)', 96000, 97200, 0, 'fechada', 'administrativo', 'Entregas (demonstração)', now(), 'Viagem FICTÍCIA (demonstração)')
  RETURNING id INTO g2;
  INSERT INTO public.erp_viagem (company_id, numero, colaborador_nome, placa, periodo_inicio, periodo_fim, origem, destino, km_inicial, km_final, adiantamento, status, origem_registro, carga, fechada_em, observacao)
  VALUES (c, 9003, 'Motorista Demonstração 3', 'DEM3C03', current_date - 6, current_date - 6, 'Centro de distribuição', 'Clientes (rota)', 60500, 61300, 0, 'fechada', 'administrativo', 'Apoio operacional (demonstração)', now(), 'Viagem FICTÍCIA (demonstração)')
  RETURNING id INTO g3;

  -- ===== Abastecimentos (litros + custo de combustível, feed de CONSUMO MÉDIO) =====
  INSERT INTO public.erp_viagem_lancamento (company_id, viagem_id, tipo, data, fornecedor_nome, categoria, descricao, forma_pagamento, pago_colaborador, valor, placa, hodometro, litros, tanque_cheio, origem_registro, carga, rateio)
  VALUES
    (c, g1, 'abastecimento', current_date - 10, 'Posto de Demonstração', 'combustivel', 'Abastecimento', 'cartao_empresa', false, 3100, 'DEM1A01', 183200, 360, true, 'administrativo', 'Carga refrigerada (demonstração)', false),
    (c, g1, 'abastecimento', current_date - 9,  'Posto de Demonstração', 'combustivel', 'Abastecimento', 'cartao_empresa', false, 2900, 'DEM1A01', 184600, 340, true, 'administrativo', 'Carga refrigerada (demonstração)', false),
    (c, g2, 'abastecimento', current_date - 8,  'Posto de Demonstração', 'combustivel', 'Abastecimento', 'cartao_empresa', false, 1050, 'DEM2B02', 97200, 150, true, 'administrativo', 'Entregas (demonstração)', false),
    (c, g3, 'abastecimento', current_date - 6,  'Posto de Demonstração', 'combustivel', 'Abastecimento', 'cartao_empresa', false,  560, 'DEM3C03', 61300,  80, true, 'administrativo', 'Apoio operacional (demonstração)', false);

  RETURN jsonb_build_object('ok', true, 'bloco', 'industria_frota',
    'veiculos',   (SELECT count(*) FROM public.erp_hub_frota_veiculo WHERE company_id = c AND excluido_em IS NULL),
    'planos',     (SELECT count(*) FROM public.erp_hub_frota_manutencao_plano WHERE company_id = c AND excluido_em IS NULL),
    'documentos', (SELECT count(*) FROM public.erp_hub_frota_documento WHERE company_id = c AND excluido_em IS NULL),
    'custos',     (SELECT count(*) FROM public.erp_hub_frota_custo WHERE company_id = c AND excluido_em IS NULL),
    'viagens',    (SELECT count(*) FROM public.erp_viagem WHERE company_id = c AND origem_registro = 'demo_frota' AND excluido_em IS NULL),
    'abastecimentos', (SELECT count(*) FROM public.erp_viagem_lancamento WHERE company_id = c AND origem_registro = 'demo_frota' AND excluido_em IS NULL));
END $function$;

-- Mesma superfície de permissão da definição anterior (20261116121345): seed só pelo service_role via fn_demo_reset.
REVOKE ALL ON FUNCTION public.fn_demo_seed_industria_frota(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_demo_seed_industria_frota(uuid) TO service_role;
