-- SÓ-DEMO · Permutas 2.0 — fichário das unidades 1601 e 1603 com os números do CEO (03/12) para a prova RD-38.
-- Empresa: "Construtora Modelo - DEMO" (b0700000-0000-4000-a000-000000000006). Toda escrita é guardada por
-- companies.is_demo = true nesse id fixo; se a empresa não for DEMO, nada acontece. Nenhum dado de cliente.
--
-- O seed anterior (20261201070140) não fechava com o fichário de referência: 1601 tinha contrato R$ 636.386,62
-- (índice-base 1.000) e pago R$ 350.923,96; 1603 tinha o saldo como contrato e nenhum aditivo. Este seed recria as
-- duas unidades para reproduzir, centavo a centavo:
--   1601 · contrato 636,386621 INCC-M = R$ 694.215,71 (INCC-M 1.090,871 na data-base 01/2023)
--          pago R$ 365.921,91 (NFS 1001 R$ 191.743,74 @ 1.225,398 + NFS 1002 R$ 174.178,17 @ 1.268,500)
--          saldo 342,601614 INCC-M = R$ 445.972,74 na cotação 1.301,724 (06/2026)
--   1603 · contrato 533,273865 INCC-M = R$ 500.464,19 (INCC-M 938,475 na data-base 03/2021)
--          pago R$ 330.230,41 (Entrada R$ 155.222,61 @ 1.052,300 + Parcela 1/1 R$ 175.007,80 @ 1.180,000)
--          saldo 237,454226 INCC-M = R$ 309.099,86 na cotação 1.301,724
--          aditivos em dinheiro (sem índice): 1º R$ 10.720,22 quitado · 2º R$ 2.349,12 quitado (pago por terceiro) ·
--          3º R$ 93,12 quitado · 5º R$ 1.043,40 em 2 parcelas de R$ 521,70 — 1/2 paga em 20/10/26, 2/2 VENCIDA em 20/11/26.
-- Os pagamentos individuais e os pontos intermediários da série INCC-M são de demonstração (a referência só traz os
-- totais): foram escolhidos para que contrato, pago e saldo batam exatamente com o fichário. O 4º aditivo não consta
-- da referência e não é criado.
-- Idempotente: remove só as linhas deste seed (ids fixos / fonte do seed) e recria. Os itens nascem 'pendente' no
-- financeiro pelos gatilhos da migration 20261205145145.

DO $$
DECLARE
  v_cid   uuid := 'b0700000-0000-4000-a000-000000000006';
  v_p1601 uuid := 'b0706016-0000-4000-a000-000000001601';
  v_p1603 uuid := 'b0706016-0000-4000-a000-000000001603';
  v_a1 uuid := 'b0706016-0000-4000-a000-0000016030a1';
  v_a2 uuid := 'b0706016-0000-4000-a000-0000016030a2';
  v_a3 uuid := 'b0706016-0000-4000-a000-0000016030a3';
  v_a5 uuid := 'b0706016-0000-4000-a000-0000016030a5';
  v_pc51 uuid := 'b0706016-0000-4000-a000-0000016030c1';
  v_pc52 uuid := 'b0706016-0000-4000-a000-0000016030c2';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.companies WHERE id = v_cid AND is_demo IS TRUE) THEN
    RAISE NOTICE 'empresa % não é DEMO — seed de permutas 1601/1603 ignorado', v_cid;
    RETURN;
  END IF;

  -- idempotência: só as linhas deste seed (hub_permuta em cascata leva partes, movimentos, parcelas, aditivos, vínculos)
  DELETE FROM public.hub_permuta WHERE id IN (v_p1601, v_p1603) AND company_id = v_cid;
  DELETE FROM public.indice_economico_serie
   WHERE company_id = v_cid AND upper(btrim(indice)) = 'INCC-M' AND fonte = 'DEMO seed permutas';

  INSERT INTO public.indice_economico_serie (company_id, indice, competencia, numero_indice, fonte, obs)
  VALUES
    (v_cid, 'INCC-M', '2021-03-01',  938.475, 'DEMO seed permutas', 'data-base do contrato 1603'),
    (v_cid, 'INCC-M', '2022-06-01', 1052.300, 'DEMO seed permutas', NULL),
    (v_cid, 'INCC-M', '2023-01-01', 1090.871, 'DEMO seed permutas', 'data-base do contrato 1601'),
    (v_cid, 'INCC-M', '2024-07-01', 1180.000, 'DEMO seed permutas', NULL),
    (v_cid, 'INCC-M', '2025-01-01', 1225.398, 'DEMO seed permutas', NULL),
    (v_cid, 'INCC-M', '2025-10-01', 1268.500, 'DEMO seed permutas', NULL),
    (v_cid, 'INCC-M', '2026-06-01', 1301.724, 'DEMO seed permutas', 'índice vigente')
  ON CONFLICT (company_id, upper(btrim(indice)), competencia) WHERE deleted_at IS NULL DO NOTHING;

  INSERT INTO public.hub_permuta
    (id, company_id, ativo_descr, contratante, tipo_contrato, valor_permuta, indice_reajuste, data_base, status,
     regra_cotacao, unidade_edificio, unidade_tipo, unidade_numero, unidade_box, data_prevista_chaves, lado_chaves)
  VALUES
    (v_p1601, v_cid, 'Permuta da unidade 1601 — Ed. Aurora', 'Terreno Família Andrade', '100_permuta', 694215.71,
     'INCC-M', '2023-01-01', 'em_andamento', 'mes_pagamento', 'Ed. Aurora', 'Apartamento', '1601', NULL, '2026-11-30', NULL),
    (v_p1603, v_cid, 'Permuta da unidade 1603 — Ed. Aurora', 'Terreno Família Andrade', '100_permuta', 500464.19,
     'INCC-M', '2021-03-01', 'em_andamento', 'mes_pagamento', 'Ed. Aurora', 'Apartamento', '1603', NULL, '2027-06-30', NULL);

  INSERT INTO public.hub_permuta_parte (permuta_id, company_id, papel, nome, documento, contato, obs)
  VALUES
    (v_p1601, v_cid, 'proprietario', 'Família Andrade', '123.456.789-00', '(48) 99999-0101', 'dono do terreno permutado'),
    (v_p1603, v_cid, 'proprietario', 'Família Andrade', '123.456.789-00', '(48) 99999-0101', 'dono do terreno permutado');

  -- 1601: duas notas de serviço que abateram o saldo (somam 293,785007 un)
  INSERT INTO public.hub_permuta_movimento (permuta_id, company_id, tipo, competencia, valor, data, num_nota, historico, obs)
  VALUES
    (v_p1601, v_cid, 'servico', '2025-01-01', 191743.74, '2025-01-20', 'NFS 1001', 'Parcela 1/2', 'medição de obra — abatimento em índice'),
    (v_p1601, v_cid, 'servico', '2025-10-01', 174178.17, '2025-10-15', 'NFS 1002', 'Parcela 2/2', 'medição de obra — abatimento em índice');

  -- 1603: entrada + parcela (somam 295,819639 un)
  INSERT INTO public.hub_permuta_movimento (permuta_id, company_id, tipo, competencia, valor, data, num_nota, historico, obs)
  VALUES
    (v_p1603, v_cid, 'servico', '2022-06-01', 155222.61, '2022-06-10', 'NFS 2001', 'Entrada', 'medição de obra — abatimento em índice'),
    (v_p1603, v_cid, 'servico', '2024-07-01', 175007.80, '2024-07-15', 'NFS 2002', 'Parcela 1/1', 'medição de obra — abatimento em índice');

  -- 1603: aditivos em dinheiro (sem índice)
  INSERT INTO public.hub_permuta_aditivo (id, permuta_id, company_id, descricao, tipo, indice, data_base, valor, ordem, pago_por, obs)
  VALUES
    (v_a1, v_p1603, v_cid, '1º aditivo', 'fixo', NULL, '2023-05-02', 10720.22, 1, NULL, 'troca de piso e louças'),
    (v_a2, v_p1603, v_cid, '2º aditivo', 'fixo', NULL, '2024-02-01',  2349.12, 2, 'Andrade Participações (terceiro)', 'ponto extra de ar-condicionado'),
    (v_a3, v_p1603, v_cid, '3º aditivo', 'fixo', NULL, '2024-09-02',    93.12, 3, NULL, 'tomada adicional'),
    (v_a5, v_p1603, v_cid, '5º aditivo', 'fixo', NULL, '2026-09-01',  1043.40, 5, NULL, 'fechamento de sacada');

  INSERT INTO public.hub_permuta_parcela (id, permuta_id, company_id, aditivo_id, tipo, numero, total_parcelas, descricao,
                                          vencimento, valor, baixada, data_baixa)
  VALUES
    (v_pc51, v_p1603, v_cid, v_a5, 'mensal', 1, 2, 'Parcela 1/2', '2026-10-20', 521.70, true,  '2026-10-20'),
    (v_pc52, v_p1603, v_cid, v_a5, 'mensal', 2, 2, 'Parcela 2/2', '2026-11-20', 521.70, false, NULL);

  INSERT INTO public.hub_permuta_movimento (permuta_id, company_id, tipo, competencia, valor, data, historico, aditivo_id, parcela_id, pago_por, obs)
  VALUES
    (v_p1603, v_cid, 'dinheiro', '2023-05-01', 10720.22, '2023-05-10', 'Parcela 1/1', v_a1, NULL, NULL, 'quitação do 1º aditivo'),
    (v_p1603, v_cid, 'dinheiro', '2024-02-01',  2349.12, '2024-02-15', 'Parcela 1/1', v_a2, NULL, 'Andrade Participações (terceiro)', 'quitação do 2º aditivo'),
    (v_p1603, v_cid, 'dinheiro', '2024-09-01',    93.12, '2024-09-10', 'Parcela 1/1', v_a3, NULL, NULL, 'quitação do 3º aditivo'),
    (v_p1603, v_cid, 'dinheiro', '2026-10-01',   521.70, '2026-10-20', 'Parcela 1/2', v_a5, v_pc51, NULL, '1ª parcela do 5º aditivo');
END $$;
