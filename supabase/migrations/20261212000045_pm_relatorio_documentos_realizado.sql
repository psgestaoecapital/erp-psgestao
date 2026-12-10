-- P&M · Relatório de Documentos (tela 116 · req 1b542419 · FATIA 2) — REALIZADO lido da GE (faturado/recebido).
-- Code: desenvolvedor_5_g.
--
-- CONTEXTO: a fatia 1 (#8311, na main) entrega as 25 colunas do DOCUMENTO comercial (fee/orçamento) — valores do
--   documento, nada lançado. Esta fatia 2 acrescenta o REALIZADO financeiro, lido da GE, SÓ LEITURA: nada é gravado
--   no financeiro, nenhum título é criado/baixado/alterado. É o par que o auditor pediu (documento × realizado).
--
-- O QUE FAZ (tudo ADITIVO; nenhuma tabela/coluna/dado de cliente é removido ou reescrito):
--   fn_pm_documentos_realizado(p_company_id): devolve, por documento, o faturado e o recebido da GE.
--     - fee (agency_contratos): vínculo erp_contrato_id -> erp_contratos.id -> erp_receber.contrato_id;
--     - orçamento (agency_propostas): vínculo contrato_id -> erp_contratos.id -> erp_receber.contrato_id.
--     faturado = soma dos títulos a receber (exclui cancelado e soft-deleted); recebido = soma do valor_pago.
--     A tela casa pelo doc_id (id do fee / da proposta). Documento sem título ligado não aparece (realizado = —).
--
-- ## Base legal
--   Nenhuma. É leitura de dado financeiro interno da própria empresa; sem efeito fiscal, sem NFS-e, sem envio a terceiro.
--
-- SEGURANÇA: SECURITY DEFINER + STABLE + search_path fixo. Guarda de empresa FAIL-CLOSED igual à fn_pm_fee_queima —
--   usuário logado só lê a própria empresa (get_user_company_ids/is_admin); conexão interna (sem JWT) e service_role
--   passam. REVOKE anon/PUBLIC, GRANT só a authenticated. Toca financeiro de cliente => PR com revisao-eng-chefe.
--   RD-52: arquivo + PR, acima da última da main (20261211195145), dentro de agora + 2 dias, faixa Dev 5 (segundos :45).
--
-- PROVA RD-38 (BEGIN…ROLLBACK, só leitura, DEMO P&M b0700000-0000-4000-a000-000000000002):
--   fee:       4 documentos · faturado R$ 31.173,00 · recebido R$ 3.500,00 (35 títulos)
--   orçamento: 1 documento  · faturado R$ 10.500,00 · recebido R$ 3.500,00 (3 títulos)
--   (títulos aberto/pago/vencido; nenhum cancelado nem soft-deleted na DEMO.)

CREATE OR REPLACE FUNCTION public.fn_pm_documentos_realizado(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_docs jsonb := '[]'::jsonb;
BEGIN
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'company_obrigatorio');
  END IF;

  -- mesma régua de acesso de fn_pm_fee_queima: membro da empresa ou admin (fail-closed);
  -- conexão interna (sem JWT) e service_role passam (auth.uid() nulo).
  IF auth.uid() IS NOT NULL AND NOT public.is_admin()
     AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  WITH fee AS (
    SELECT ac.id AS doc_id,
           round(sum(r.valor) FILTER (WHERE r.status IS DISTINCT FROM 'cancelado')::numeric, 2) AS faturado,
           round(sum(coalesce(r.valor_pago, 0))::numeric, 2)                                     AS recebido
    FROM agency_contratos ac
    JOIN erp_receber r
      ON r.contrato_id = ac.erp_contrato_id
     AND r.company_id  = ac.company_id
     AND r.deleted_at IS NULL
    WHERE ac.company_id = p_company_id
      AND ac.erp_contrato_id IS NOT NULL
    GROUP BY ac.id
  ),
  orc AS (
    SELECT ap.id AS doc_id,
           round(sum(r.valor) FILTER (WHERE r.status IS DISTINCT FROM 'cancelado')::numeric, 2) AS faturado,
           round(sum(coalesce(r.valor_pago, 0))::numeric, 2)                                     AS recebido
    FROM agency_propostas ap
    JOIN erp_contratos ec
      ON ec.id = ap.contrato_id
     AND ec.company_id = ap.company_id
    JOIN erp_receber r
      ON r.contrato_id = ec.id
     AND r.company_id  = ap.company_id
     AND r.deleted_at IS NULL
    WHERE ap.company_id = p_company_id
      AND ap.deleted_at IS NULL
    GROUP BY ap.id
  ),
  uni AS (
    SELECT 'fee'::text AS origem, doc_id, faturado, recebido FROM fee
    UNION ALL
    SELECT 'orcamento'::text AS origem, doc_id, faturado, recebido FROM orc
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'origem',   origem,
    'doc_id',   doc_id,
    'faturado', faturado,
    'recebido', recebido
  ) ORDER BY origem, doc_id), '[]'::jsonb) INTO v_docs
  FROM uni;

  RETURN jsonb_build_object('ok', true, 'company_id', p_company_id, 'documentos', v_docs);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_documentos_realizado(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_documentos_realizado(uuid) TO authenticated;

-- RD-95: "?" das duas colunas novas de realizado. Aditivo (só texto), idempotente.
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o, v.p, v.e, v.x, v.ordem, '/dashboard/pm/relatorio-documentos', 'pm', 'publicado'
FROM (VALUES
 ('pm.relatorio_documentos.col_realizado_faturado', 'Relatório de Documentos · Coluna', 'Faturado (realizado)',
  'Nada a preencher: soma os títulos a receber emitidos na GE a partir do contrato ligado a este documento.',
  'Mostra o quanto já virou título a receber de verdade, ao lado do valor do documento comercial — sem sair da tela.',
  'Um fee de R$ 3.500/mês com 3 meses emitidos aparece com Faturado R$ 10.500.',
  'Comparar com o "Valor" e achar erro: o valor é o documento; o faturado é o que já foi emitido no financeiro.',
  16),
 ('pm.relatorio_documentos.col_realizado_recebido', 'Relatório de Documentos · Coluna', 'Recebido (realizado)',
  'Nada a preencher: soma o que já foi pago (baixado) dos títulos a receber ligados a este documento, lido da GE.',
  'Indica o caixa realizado do documento; a diferença para o Faturado é o que está em aberto a receber.',
  'Faturado R$ 10.500 e Recebido R$ 3.500 mostram R$ 7.000 ainda a receber desse fee.',
  'Confundir com "A faturar": recebido é dinheiro que entrou; a faturar é o que ainda falta emitir.',
  17)
) AS v(chave, grupo, rotulo, o, p, e, x, ordem)
ON CONFLICT (chave) DO NOTHING;
