-- P&M · P0 uso real (Eng. Chefe 02/12, item 1) — MRR/Cobrança contavam 1 contrato de 13
-- RE-ENTREGA (Eng. Chefe 08/12) do conteúdo da #7487 com versão nova + bypass interno no resolver (passo 0).
--
-- SINTOMA (agência piloto, uso real 01/12): "MRR" R$ 7.200 e "Contratos a cobrar: 1",
--   enquanto a GE tem 13 contratos ativos (8 mensais = R$ 16.193,33 + 5 de cobrança única).
-- CAUSA: o espelho public.agency_contratos gravava o `tipo` olhando o `tipo` da GE
--   ('servico'/'projeto') em vez da PERIODICIDADE, e a Cobrança/MRR só contam tipo='recorrente'.
--   fn_pm_fee_gerar_do_contrato derivava o tipo exigindo `numero_parcelas IS NULL`, então
--   contrato mensal com nº de parcelas definido virava 'projeto' e saía do MRR. Além disso,
--   1 contrato ativo da GE não tinha espelho.
--
-- CORREÇÃO (só em dado DERIVADO/espelho; nada que a agência preencheu é tocado):
--   (1) fn_pm_fee_gerar_do_contrato: tipo sai SÓ da periodicidade
--       (mensal|bimestral|trimestral|semestral|anual → recorrente; o resto → projeto);
--   (2) recalcula o `tipo` dos espelhos já ligados a um contrato da GE, pela periodicidade;
--   (3) cria o espelho que falta (contrato ativo de receita, empresa que usa P&M, sem espelho).
--
-- Migration ADITIVA e IDEMPOTENTE. Não altera erp_contratos nem campos preenchidos pela agência.
--
-- PROVA RD-38 (agência piloto, BEGIN…ROLLBACK, só leitura antes do merge):
--   ANTES: fn_pm_mrr_canonico ⇒ mrr = 7200.00, n_contratos = 1 (GE: 8 mensais = 16193.33).
--   DEPOIS da correção+backfill (mesma lógica da fn_pm_mrr_canonico):
--     SELECT sum(valor), count(*) sobre os espelhos ativos tipo='recorrente'
--     ⇒ mrr_corrigido = 16193.33, n_recorrentes = 8.  ✔ bate com a GE.
--   Blast radius (produção, leitura): tipo a corrigir = 13 espelhos / 2 empresas;
--   espelhos a criar = 4 / 2 empresas.

-- ── (0) bypass interno em fn_agency_cliente_resolver (REQUER OK DO CEO: mexe na guarda) ──
-- Por que a #7487 (versão 20261210160145) derrubou o deploy-migrations em 08/12 (run 48149244699): o passo (3)
-- chama fn_pm_fee_gerar_do_contrato, que já tem o bypass de chamada interna (sem JWT / service_role), mas ela chama
-- fn_agency_cliente_resolver, que NÃO tinha o bypass e fazia RAISE 'sem_acesso' sem usuário (deploy e gatilho do
-- fee rodam sem JWT). Aquela versão nunca foi aplicada (a transação voltou) e foi retirada da main; esta PR
-- re-entrega o mesmo conserto com versão nova. Bypass IGUAL ao de fn_pm_fee_gerar_do_contrato; o resto é idêntico
-- à definição viva (pg_get_functiondef em 08/12). Usuário logado continua restrito à própria empresa.
CREATE OR REPLACE FUNCTION public.fn_agency_cliente_resolver(p_company_id uuid, p_erp_cliente_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_agency_id uuid;
  v_interno boolean := coalesce(current_setting('request.jwt.claims', true), '') = '';
BEGIN
  IF p_company_id IS NULL OR p_erp_cliente_id IS NULL THEN
    RETURN NULL;
  END IF;
  -- chamada interna (gatilho/migration sem JWT) ou service_role passa; usuário só na própria empresa
  IF NOT (v_interno OR auth.role() = 'service_role' OR is_admin() OR p_company_id IN (SELECT get_user_company_ids())) THEN
    RAISE EXCEPTION 'sem_acesso';
  END IF;

  SELECT id INTO v_agency_id
  FROM agency_clientes
  WHERE company_id = p_company_id AND erp_cliente_id = p_erp_cliente_id
  LIMIT 1;

  IF v_agency_id IS NULL THEN
    INSERT INTO agency_clientes (company_id, erp_cliente_id, nome)
    SELECT p_company_id, p_erp_cliente_id,
           COALESCE(NULLIF(btrim(ec.nome_fantasia), ''), NULLIF(btrim(ec.razao_social), ''), 'Cliente')
    FROM erp_clientes ec
    WHERE ec.id = p_erp_cliente_id
    RETURNING id INTO v_agency_id;
  END IF;

  RETURN v_agency_id;
END;
$function$;

-- grants iguais aos de hoje (proacl em 08/12: só postgres e service_role executam)
REVOKE ALL ON FUNCTION public.fn_agency_cliente_resolver(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_agency_cliente_resolver(uuid, uuid) TO service_role;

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

-- ── (3) cria o espelho que falta pela FUNÇÃO CANÔNICA (não por INSERT direto) ──
-- (AJUSTE Eng. Chefe 02/12) O INSERT direto nascia SEM agency_contrato_itens e com o cliente
-- resolvido "na mão", diferente do caminho normal do fee. Chamamos fn_pm_fee_gerar_do_contrato,
-- que é idempotente (1 fee por contrato da GE), resolve o cliente por fn_agency_cliente_resolver
-- e cria o item do contrato. Em migration não há JWT → v_interno=true, então a guarda de acesso
-- da função passa. Mesmo filtro da reconciliação (contrato ativo de receita, empresa que usa P&M,
-- ainda sem espelho).
SELECT public.fn_pm_fee_gerar_do_contrato(gc.id)
  FROM public.erp_contratos gc
 WHERE gc.status='ativo' AND COALESCE(gc.natureza,'receita')='receita'
   AND EXISTS (SELECT 1 FROM public.agency_servico s WHERE s.company_id = gc.company_id)
   AND NOT EXISTS (SELECT 1 FROM public.agency_contratos ac WHERE ac.erp_contrato_id = gc.id);
