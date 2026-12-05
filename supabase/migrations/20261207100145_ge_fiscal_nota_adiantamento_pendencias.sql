-- GE · Fiscal · Nota de adiantamento (Reforma Tributária) — fatia 1 (backend/leitura).
-- Fonte: Decreto nº 13.194/2026, art. 11; Resolução CGIBS nº 23/2026 — vigente desde 02/12/2026.
-- Regra do decreto: ao RECEBER sinal/entrada ANTES do faturamento (recebível vinculado a
-- orçamento/pedido/venda ainda SEM nota emitida), o contribuinte deve emitir a nota de
-- adiantamento até "recebimento + 5 dias, limitado ao 3º dia do período (mês) seguinte".
--
-- Esta fatia 1 só LÊ: devolve, por empresa, os recebíveis baixados (recebidos) vinculados a
-- pedido/contrato e SEM nota, com o PRAZO calculado e a SITUAÇÃO (no prazo × vencido), para a
-- tela de financeiro poder avisar. NÃO grava pendência, NÃO altera recebível, NÃO emite nota.
-- Fronteira financeira preservada (RD-35): a função apenas consulta erp_receber.
--
-- Fora desta fatia (próximas, documentadas no PR): dispensa quando a entrega/faturamento ocorre
-- em até 5 dias; data de entrega informada (≤ 90 dias da emissão); persistência da pendência +
-- alerta na tela de financeiro e no orçamento/pedido.
--
-- 100% aditiva (RD-38): cria função nova e semeia "?" (RD-95); não toca tabela nem linha existente.
-- Escopo por company_id (mesmo guard de get_user_company_ids/is_admin). REVOKE anon/PUBLIC.
-- Prova da fórmula do prazo (read-only no banco), no corpo do PR.
-- Code: aud8claudeps.

CREATE OR REPLACE FUNCTION public.fn_fiscal_nota_adiantamento_pendencias(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_lista jsonb; v_resumo jsonb;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin()
     AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  WITH cand AS (
    -- Recebível RECEBIDO (baixa) vinculado a pedido/contrato, SEM nota emitida: o dinheiro entrou
    -- antes do faturamento → gera a obrigação da nota de adiantamento.
    SELECT r.id, r.cliente_nome, r.descricao, r.valor, r.valor_pago,
           r.data_pagamento, r.data_competencia,
           (r.pedido_id IS NOT NULL) AS tem_pedido,
           (r.contrato_id IS NOT NULL) AS tem_contrato,
           -- prazo = recebimento + 5 dias, limitado ao 3º dia do período (mês) seguinte
           LEAST(
             r.data_pagamento + 5,
             (date_trunc('month', r.data_pagamento) + interval '1 month')::date + 2
           ) AS prazo
      FROM public.erp_receber r
     WHERE r.company_id = p_company_id
       AND r.deleted_at IS NULL
       AND r.cancelado_em IS NULL
       AND r.data_pagamento IS NOT NULL
       AND COALESCE(r.valor_pago, 0) > 0
       AND r.status IN ('pago','parcial')
       AND (r.pedido_id IS NOT NULL OR r.contrato_id IS NOT NULL)
       AND r.nfse_id IS NULL
       AND (r.numero_nf IS NULL OR r.numero_nf = '')
  ),
  calc AS (
    SELECT c.*,
           (c.prazo - current_date) AS dias_restantes,
           CASE WHEN current_date > c.prazo THEN 'vencido' ELSE 'no_prazo' END AS situacao
      FROM cand c
  )
  SELECT jsonb_agg(jsonb_build_object(
           'receber_id', id,
           'cliente', cliente_nome,
           'descricao', COALESCE(descricao, '(sem descrição)'),
           'valor_recebido', valor_pago,
           'data_recebimento', data_pagamento,
           'vinculo', CASE WHEN tem_pedido THEN 'pedido' WHEN tem_contrato THEN 'contrato' END,
           'prazo_nota', prazo,
           'dias_restantes', dias_restantes,
           'situacao', situacao,
           'rota', '/dashboard/financeiro/receber')
           ORDER BY (situacao = 'vencido') DESC, prazo ASC)
    INTO v_lista
    FROM calc;

  v_lista := COALESCE(v_lista, '[]'::jsonb);

  SELECT jsonb_build_object(
           'gerado_para', current_date,
           'total', jsonb_array_length(v_lista),
           'vencidos', (SELECT count(*) FROM jsonb_array_elements(v_lista) e WHERE e->>'situacao' = 'vencido'),
           'no_prazo', (SELECT count(*) FROM jsonb_array_elements(v_lista) e WHERE e->>'situacao' = 'no_prazo'),
           'valor_total', COALESCE((SELECT sum((e->>'valor_recebido')::numeric) FROM jsonb_array_elements(v_lista) e), 0))
    INTO v_resumo;

  RETURN jsonb_build_object('ok', true, 'gerado_em', now(), 'resumo', v_resumo, 'pendencias', v_lista);
END $function$;

-- Guarda estática (check-fn-guards): SECURITY DEFINER exige REVOKE explícito de anon/PUBLIC no ledger.
REVOKE ALL ON FUNCTION public.fn_fiscal_nota_adiantamento_pendencias(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_nota_adiantamento_pendencias(uuid) TO authenticated, service_role;

-- Ajuda "?" (RD-95) do bloco "Nota de adiantamento" do financeiro. Aditivo e idempotente.
insert into public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
values
  ('ge.financeiro.nota_adiantamento', '/dashboard/financeiro/receber', 'Nota de adiantamento', 'Nota de adiantamento',
   'Não se preenche: é calculado. Lista os recebimentos de sinal/entrada vinculados a pedido ou contrato que ainda não têm nota emitida — pelo decreto, pedem a nota de adiantamento.',
   'Avisa o que precisa de nota de adiantamento antes de vencer o prazo legal, para a empresa não ficar irregular.',
   '2 recebimentos pedem nota de adiantamento: 1 vencido, 1 no prazo.',
   'Esperar aqui recebimentos que já têm nota: só entram os SEM nota; emitida a nota, saem da lista.',
   'gestao_empresarial', 70, 1, 'publicado'),
  ('ge.financeiro.nota_adiantamento_prazo', '/dashboard/financeiro/receber', 'Nota de adiantamento', 'Prazo da nota',
   'Não se preenche: é calculado. Data-limite para emitir a nota: recebimento + 5 dias, no máximo o 3º dia do mês seguinte (Decreto 13.194/2026, art. 11).',
   'Mostra até quando emitir sem ficar em atraso; o vermelho é prazo já vencido.',
   'Recebido em 30/11 → prazo 03/12 (limitado ao 3º dia do mês seguinte).',
   'Contar sempre 5 dias corridos: o prazo é limitado ao 3º dia do período seguinte, então pode ser menor.',
   'gestao_empresarial', 71, 1, 'publicado'),
  ('ge.financeiro.nota_adiantamento_situacao', '/dashboard/financeiro/receber', 'Nota de adiantamento', 'Situação',
   'Não se preenche: é calculado. "Vencido" quando o prazo já passou; "No prazo" quando ainda dá tempo de emitir.',
   'Prioriza o que resolver primeiro: emita hoje os vencidos.',
   'Vencido (vermelho), No prazo (neutro)',
   'Ignorar os "no prazo": são justamente os que ainda dá para regularizar sem atraso.',
   'gestao_empresarial', 72, 1, 'publicado')
on conflict (chave) do update set
  rota = excluded.rota, grupo = excluded.grupo, rotulo = excluded.rotulo,
  o_que_preencher = excluded.o_que_preencher, para_que_serve = excluded.para_que_serve,
  exemplo = excluded.exemplo, erro_comum = excluded.erro_comum,
  vertical = excluded.vertical, ordem = excluded.ordem, versao = excluded.versao, status = excluded.status;
