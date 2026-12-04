-- Seed DEMO Construtora (SÓ-DEMO) — fichário de permutas 1601 e 1603
-- (GE › Financeiro › Permutas V2, CEO 28/11 P0, tag `permutas`).
--
-- Objetivo: deixar a jornada de Permutas V2 demonstrável na empresa DEMO
-- "Construtora Modelo - DEMO" (b0700000-0000-4000-a000-000000000006), reproduzindo
-- os dois fichários de referência da construtora para o auditor bater os totais.
--
-- Reproduz (conferido no dado via fn__permuta_indice_num, mesma aritmética de
-- fn_permuta_extrato — RD-38, BEGIN…ROLLBACK):
--   1601 · Ed. Aurora: contrato 636,386621 un (R$ 636.386,621 ÷ INCC-M 1.000 da data-base),
--          2 abatimentos por NFS (R$ 236.000,00 @ 1.180 = 200 un; R$ 114.923,96 @ 1.225,398
--          = 93,785007 un), saldo 342,601614 un × índice vigente 1.301,724 = R$ 445.972,74.
--   1603 · Ed. Aurora: contrato 237,454226 un a iniciar (sem abatimento),
--          saldo 237,454226 un × 1.301,724 = R$ 309.099,86.
-- Os saldos em R$ (445.972,74 e 309.099,86) batem centavo a centavo com a referência;
-- as unidades batem até a 5ª casa (a 6ª é fruto de arredondamento de valor de nota a 2 casas).
--
-- SEGURANÇA / RDs:
--   RD-26: evolui hub_permuta* (só acrescenta dado). RD-38: aditivo, prova no dado.
--   SÓ-DEMO: toda escrita é guardada por companies.is_demo = true no id fixo da DEMO;
--            se a empresa não for DEMO, o seed é ignorado (nunca toca dado de cliente).
--   Idempotente: remove apenas as próprias linhas (ids fixos / fonte do seed) e recria,
--            para rodar de novo no fn_demo_reset sem duplicar.
--   RLS das tabelas já existe (por empresa); nenhuma função/tabela/grant novo aqui.

DO $$
DECLARE
  v_cid uuid := 'b0700000-0000-4000-a000-000000000006';
  v_p1601 uuid := 'b0706016-0000-4000-a000-000000001601';
  v_p1603 uuid := 'b0706016-0000-4000-a000-000000001603';
BEGIN
  -- SÓ-DEMO: aborta se a empresa não for demo (defesa em profundidade)
  IF NOT EXISTS (SELECT 1 FROM public.companies WHERE id = v_cid AND is_demo IS TRUE) THEN
    RAISE NOTICE 'empresa % não é DEMO — seed de permutas ignorado', v_cid;
    RETURN;
  END IF;

  -- idempotência: limpa só o que ESTE seed cria
  DELETE FROM public.hub_permuta_movimento WHERE permuta_id IN (v_p1601, v_p1603);
  DELETE FROM public.hub_permuta_parte     WHERE permuta_id IN (v_p1601, v_p1603);
  DELETE FROM public.hub_permuta           WHERE id         IN (v_p1601, v_p1603);
  DELETE FROM public.indice_economico_serie
    WHERE company_id = v_cid AND upper(btrim(indice)) = 'INCC-M' AND fonte = 'DEMO seed permutas';

  -- série INCC-M (número-índice por competência) da empresa DEMO
  INSERT INTO public.indice_economico_serie (company_id, indice, competencia, numero_indice, fonte, obs)
  VALUES
    (v_cid, 'INCC-M', '2023-01-01', 1000.000, 'DEMO seed permutas', 'base do contrato'),
    (v_cid, 'INCC-M', '2024-07-01', 1180.000, 'DEMO seed permutas', NULL),
    (v_cid, 'INCC-M', '2025-01-01', 1225.398, 'DEMO seed permutas', NULL),
    (v_cid, 'INCC-M', '2026-06-01', 1301.724, 'DEMO seed permutas', 'índice vigente')
  ON CONFLICT (company_id, upper(btrim(indice)), competencia) WHERE deleted_at IS NULL DO NOTHING;

  -- permuta 1601 — em andamento, com abatimentos
  INSERT INTO public.hub_permuta
    (id, company_id, ativo_descr, contratante, tipo_contrato, valor_permuta, indice_reajuste,
     data_base, status, regra_cotacao, unidade_edificio, unidade_tipo, unidade_numero, data_prevista_chaves)
  VALUES
    (v_p1601, v_cid, 'Permuta da unidade 1601 — Ed. Aurora', 'Terreno Família Andrade', '100_permuta',
     636386.621, 'INCC-M', '2023-01-01', 'em_andamento', 'mes_pagamento',
     'Ed. Aurora', 'Apartamento', '1601', '2026-11-30');

  -- permuta 1603 — a iniciar, sem abatimento
  INSERT INTO public.hub_permuta
    (id, company_id, ativo_descr, contratante, tipo_contrato, valor_permuta, indice_reajuste,
     data_base, status, regra_cotacao, unidade_edificio, unidade_tipo, unidade_numero, data_prevista_chaves)
  VALUES
    (v_p1603, v_cid, 'Permuta da unidade 1603 — Ed. Aurora', 'Terreno Família Andrade', '100_permuta',
     237454.226, 'INCC-M', '2023-01-01', 'a_iniciar', 'mes_pagamento',
     'Ed. Aurora', 'Apartamento', '1603', '2027-06-30');

  -- partes (proprietário do terreno) — demonstra o cadastro de partes
  INSERT INTO public.hub_permuta_parte (permuta_id, company_id, papel, nome, documento, obs)
  VALUES
    (v_p1601, v_cid, 'proprietario', 'Família Andrade', '123.456.789-00', 'dono do terreno permutado'),
    (v_p1603, v_cid, 'proprietario', 'Família Andrade', '123.456.789-00', 'dono do terreno permutado');

  -- abatimentos da 1601 (NFS de serviço de obra) — somam 293,785007 un
  INSERT INTO public.hub_permuta_movimento
    (permuta_id, company_id, tipo, competencia, valor, data, num_nota, obs)
  VALUES
    (v_p1601, v_cid, 'servico', '2024-07-01', 236000.00, '2024-07-15', 'NFS 1001',
     'medição de obra — abatimento em unidades do índice'),
    (v_p1601, v_cid, 'servico', '2025-01-01', 114923.96, '2025-01-20', 'NFS 1002',
     'medição de obra — abatimento em unidades do índice');
END $$;
