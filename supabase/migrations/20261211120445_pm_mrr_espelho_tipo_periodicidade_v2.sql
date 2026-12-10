-- P&M · P0 uso real (item 1) — MRR/Cobrança: tipo do espelho sai da PERIODICIDADE (refação limpa)
--
-- CONTEXTO: a migration 20261210160145 (PR #7487) foi revertida (#8187) porque o seu backfill
--   chamava public.fn_pm_fee_gerar_do_contrato no CORPO da migration, que por sua vez chama
--   public.fn_agency_cliente_resolver — e essa função faz RAISE EXCEPTION 'sem_acesso' (P0001)
--   quando não há usuário logado (is_admin() falso e get_user_company_ids() vazio). O `supabase db
--   push` roda sem auth.uid(), então o backfill derrubava o deploy-migrations da main.
--
-- REFAÇÃO (Eng. Chefe, rodada 55): a guarda de acesso fica SÓ dentro das funções chamadas pelo
--   usuário; o corpo da migration NUNCA chama fn_agency_cliente_resolver nem fn_pm_fee_gerar_do_contrato.
--   O backfill é feito por INSERT direto, resolvendo o cliente da agência inline (sem guarda que levanta).
--
-- O QUE FAZ (só em dado DERIVADO/espelho; nada que a agência preencheu é tocado):
--   (1) fn_pm_fee_gerar_do_contrato: o `tipo` do espelho sai SÓ da periodicidade
--       (mensal|bimestral|trimestral|semestral|anual → recorrente; o resto → projeto).
--       Antes exigia numero_parcelas IS NULL, então contrato mensal com nº de parcelas definido
--       virava 'projeto' e saía do MRR. (forward: vale para ativações futuras feitas por usuário/gatilho);
--   (2) recalcula o `tipo` dos espelhos já ligados a um contrato da GE, pela periodicidade;
--   (3) cria por INSERT direto o espelho que falta (contrato ativo de receita, empresa que usa P&M,
--       ainda sem espelho), resolvendo/criando o cliente da agência inline e já com 1 item de contrato.
--
-- Migration ADITIVA e IDEMPOTENTE. Não altera erp_contratos nem campos preenchidos pela agência.
-- Não chama função com guarda que levanta exceção; só INSERT/UPDATE/CREATE OR REPLACE.
--
-- PROVA RD-38 (BEGIN…ROLLBACK, dados de produção, só leitura antes do merge; mesma lógica da
--   fn_pm_mrr_canonico: espelhos ativos tipo='recorrente', valor = erp_contratos.valor_atual):
--   Pdois  (36b69d77-b4ea-414b-8519-2ff6621c8de7): antes 1 recorrente; depois 7 recorrentes = R$ 15.673,33.
--   DEMO P&M (b0700000-0000-4000-a000-000000000002): antes 1 recorrente (R$ 3.500); depois 4 = R$ 5.698,00.
--   (A spec de 02/12 citava 16.193,33/8 na piloto; o dado mudou desde então — o número acima é o atual.)
--   Blast radius: part(2) corrige o tipo de ~10 espelhos (Pdois) / 0 (DEMO); part(3) cria 1 (Pdois) + 3 (DEMO).

-- ── (1) fonte do tipo = periodicidade (forward) ──────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_pm_fee_gerar_do_contrato(p_erp_contrato_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  c erp_contratos%ROWTYPE;
  v_prop agency_propostas%ROWTYPE;
  v_interno boolean := coalesce(current_setting('request.jwt.claims', true), '') = '';
  v_fee uuid; v_agency_cli uuid; v_tipo text; v_itens int := 0; v_usa_pm boolean;
BEGIN
  SELECT * INTO c FROM erp_contratos WHERE id = p_erp_contrato_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'contrato_nao_encontrado'); END IF;
  -- chamada pelo gatilho (sem JWT) passa; usuário só na própria empresa
  IF NOT (v_interno OR auth.role() = 'service_role' OR c.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;
  IF c.status IS DISTINCT FROM 'ativo' THEN RETURN jsonb_build_object('ok', false, 'erro', 'contrato_nao_ativo'); END IF;
  IF COALESCE(c.natureza, 'receita') <> 'receita' THEN RETURN jsonb_build_object('ok', true, 'ignorado', 'despesa'); END IF;

  IF c.proposta_id IS NOT NULL THEN
    SELECT * INTO v_prop FROM agency_propostas WHERE id = c.proposta_id AND company_id = c.company_id;
  END IF;
  v_usa_pm := v_prop.id IS NOT NULL OR EXISTS (SELECT 1 FROM agency_servico s WHERE s.company_id = c.company_id);
  IF NOT v_usa_pm THEN RETURN jsonb_build_object('ok', true, 'ignorado', 'empresa_sem_pm'); END IF;

  -- idempotência: 1 fee por contrato da GE
  SELECT id INTO v_fee FROM agency_contratos WHERE erp_contrato_id = c.id;
  IF v_fee IS NOT NULL THEN
    UPDATE agency_contratos
       SET status = 'ativo', fee_mensal = COALESCE(c.valor_atual, c.valor_mensal, fee_mensal),
           dia_vencimento = COALESCE(c.dia_vencimento, dia_vencimento), data_fim = c.data_fim, atualizado_em = now()
     WHERE id = v_fee;
    RETURN jsonb_build_object('ok', true, 'fee_id', v_fee, 'ja_existia', true);
  END IF;

  -- cliente: o da GE é o mestre; o perfil P&M é resolvido a partir dele
  IF c.cliente_id IS NOT NULL THEN
    v_agency_cli := fn_agency_cliente_resolver(c.company_id, c.cliente_id);
  END IF;
  v_agency_cli := COALESCE(v_agency_cli, v_prop.cliente_id);

  -- tipo do espelho sai da PERIODICIDADE do contrato (recorrente = cobra todo ciclo),
  -- não do nº de parcelas: mensal com nº de parcelas definido continua receita recorrente (MRR).
  v_tipo := CASE WHEN COALESCE(c.periodicidade, 'mensal') IN ('mensal','bimestral','trimestral','semestral','anual')
                 THEN 'recorrente' ELSE 'projeto' END;

  INSERT INTO agency_contratos (company_id, cliente_id, erp_cliente_id, proposta_id, tipo, fee_mensal, valor_projeto,
                                dia_vencimento, data_inicio, data_fim, status, responsavel_id, erp_contrato_id, observacoes)
  VALUES (c.company_id, v_agency_cli, c.cliente_id, v_prop.id, v_tipo,
          COALESCE(c.valor_atual, c.valor_mensal), CASE WHEN v_tipo = 'projeto' THEN COALESCE(c.valor_atual, c.valor_mensal) END,
          c.dia_vencimento, c.data_inicio, c.data_fim, 'ativo', COALESCE(v_prop.responsavel_id, c.solicitante_id), c.id,
          format('Fee gerado na ativação do contrato %s.', COALESCE(c.numero, c.id::text)))
  RETURNING id INTO v_fee;

  IF v_prop.id IS NOT NULL THEN
    INSERT INTO agency_contrato_itens (company_id, contrato_id, servico_id, tipo_servico, quantidade_contratada, unidade,
                                       periodicidade, valor_unitario, origem, confirmado)
    SELECT c.company_id, v_fee, i.servico_id,
           COALESCE(NULLIF(btrim(i.tipo_servico), ''), NULLIF(btrim(i.descricao), ''), 'Serviço'),
           COALESCE(i.quantidade, 1), NULLIF(btrim(i.unidade), ''),
           COALESCE(NULLIF(btrim(i.periodicidade), ''), CASE WHEN v_tipo = 'recorrente' THEN 'mensal' ELSE 'unica' END),
           i.valor_unitario, 'proposta', true
      FROM agency_proposta_itens i
     WHERE i.proposta_id = v_prop.id AND i.excluido_em IS NULL
     ORDER BY i.ordem;
    GET DIAGNOSTICS v_itens = ROW_COUNT;
  END IF;
  IF v_itens = 0 THEN
    INSERT INTO agency_contrato_itens (company_id, contrato_id, tipo_servico, quantidade_contratada, periodicidade,
                                       valor_unitario, origem, confirmado, trecho)
    VALUES (c.company_id, v_fee, left(COALESCE(NULLIF(btrim(c.objeto), ''), NULLIF(btrim(c.nome), ''), 'Objeto do contrato'), 200),
            1, CASE WHEN v_tipo = 'recorrente' THEN 'mensal' ELSE 'unica' END,
            COALESCE(c.valor_atual, c.valor_mensal), 'contrato', false, left(c.escopo, 2000));
    v_itens := 1;
  END IF;

  RETURN jsonb_build_object('ok', true, 'fee_id', v_fee, 'ja_existia', false, 'itens', v_itens);
END $function$;

REVOKE ALL ON FUNCTION public.fn_pm_fee_gerar_do_contrato(uuid) FROM anon, public;

-- ── (2) corrige o `tipo` dos espelhos já ligados a um contrato da GE ──────────
UPDATE public.agency_contratos ac
   SET tipo = CASE WHEN COALESCE(gc.periodicidade,'mensal') IN ('mensal','bimestral','trimestral','semestral','anual')
                   THEN 'recorrente' ELSE 'projeto' END,
       atualizado_em = now()
  FROM public.erp_contratos gc
 WHERE ac.erp_contrato_id = gc.id
   AND ac.tipo IS DISTINCT FROM (CASE WHEN COALESCE(gc.periodicidade,'mensal') IN ('mensal','bimestral','trimestral','semestral','anual')
                                      THEN 'recorrente' ELSE 'projeto' END);

-- ── (3) cria o espelho que falta por INSERT DIRETO (sem chamar função com guarda) ──
-- Elegível: contrato ativo de receita, empresa que usa P&M, ainda sem espelho.
-- 3a) garante o cliente da agência (resolução inline do que fn_agency_cliente_resolver faria,
--     porém SEM a guarda que levanta P0001 — seguro no db push, que roda sem auth.uid()).
INSERT INTO public.agency_clientes (company_id, erp_cliente_id, nome)
SELECT DISTINCT gc.company_id, gc.cliente_id,
       COALESCE(NULLIF(btrim(ec.nome_fantasia), ''), NULLIF(btrim(ec.razao_social), ''), 'Cliente')
  FROM public.erp_contratos gc
  JOIN public.erp_clientes ec ON ec.id = gc.cliente_id
 WHERE gc.status = 'ativo' AND COALESCE(gc.natureza,'receita') = 'receita' AND gc.cliente_id IS NOT NULL
   AND EXISTS (SELECT 1 FROM public.agency_servico s WHERE s.company_id = gc.company_id)
   AND NOT EXISTS (SELECT 1 FROM public.agency_contratos ac WHERE ac.erp_contrato_id = gc.id)
   AND NOT EXISTS (SELECT 1 FROM public.agency_clientes ac2
                    WHERE ac2.company_id = gc.company_id AND ac2.erp_cliente_id = gc.cliente_id);

-- 3b) cria o espelho do contrato (tipo pela periodicidade), com o cliente já resolvido.
INSERT INTO public.agency_contratos (company_id, cliente_id, erp_cliente_id, proposta_id, tipo, fee_mensal, valor_projeto,
                                     dia_vencimento, data_inicio, data_fim, status, responsavel_id, erp_contrato_id, observacoes)
SELECT gc.company_id,
       (SELECT ac2.id FROM public.agency_clientes ac2
         WHERE ac2.company_id = gc.company_id AND ac2.erp_cliente_id = gc.cliente_id
         ORDER BY ac2.created_at NULLS LAST LIMIT 1),
       gc.cliente_id, NULL,
       CASE WHEN COALESCE(gc.periodicidade,'mensal') IN ('mensal','bimestral','trimestral','semestral','anual')
            THEN 'recorrente' ELSE 'projeto' END AS tipo,
       COALESCE(gc.valor_atual, gc.valor_mensal),
       CASE WHEN COALESCE(gc.periodicidade,'mensal') NOT IN ('mensal','bimestral','trimestral','semestral','anual')
            THEN COALESCE(gc.valor_atual, gc.valor_mensal) END,
       gc.dia_vencimento, gc.data_inicio, gc.data_fim, 'ativo', gc.solicitante_id, gc.id,
       format('Fee gerado na reconciliação do contrato %s.', COALESCE(gc.numero, gc.id::text))
  FROM public.erp_contratos gc
 WHERE gc.status = 'ativo' AND COALESCE(gc.natureza,'receita') = 'receita'
   AND EXISTS (SELECT 1 FROM public.agency_servico s WHERE s.company_id = gc.company_id)
   AND NOT EXISTS (SELECT 1 FROM public.agency_contratos ac WHERE ac.erp_contrato_id = gc.id);

-- 3c) 1 item de contrato por espelho recém-criado na reconciliação, se ainda não houver item.
INSERT INTO public.agency_contrato_itens (company_id, contrato_id, tipo_servico, quantidade_contratada, periodicidade,
                                          valor_unitario, origem, confirmado, trecho)
SELECT ac.company_id, ac.id,
       left(COALESCE(NULLIF(btrim(gc.objeto), ''), NULLIF(btrim(gc.nome), ''), 'Objeto do contrato'), 200),
       1, CASE WHEN ac.tipo = 'recorrente' THEN 'mensal' ELSE 'unica' END,
       COALESCE(gc.valor_atual, gc.valor_mensal), 'contrato', false, left(gc.escopo, 2000)
  FROM public.agency_contratos ac
  JOIN public.erp_contratos gc ON gc.id = ac.erp_contrato_id
 WHERE ac.observacoes LIKE 'Fee gerado na reconciliação do contrato %'
   AND NOT EXISTS (SELECT 1 FROM public.agency_contrato_itens i WHERE i.contrato_id = ac.id);
