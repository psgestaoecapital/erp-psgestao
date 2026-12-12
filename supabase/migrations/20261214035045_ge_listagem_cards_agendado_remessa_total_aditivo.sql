-- Financeiro · Despesas a pagar / Receitas a receber (tela compartilhada · fn_ge_listagem_v2)
-- Cards e Total coerentes (NÚCLEO COMPARTILHADO · origem KGF AUTOCENTER/Auto Mecânica Gean).
--
-- DEFEITO (RD-38, provado no dado): o card "Total" vinha com o VALOR em saldo (Σ valor − valor_pago, que
-- praticamente não conta os pagos) e a CONTAGEM com TODAS as linhas — valor e contagem de conjuntos diferentes.
-- Além disso, os lançamentos 'agendado' e 'incluido_remessa' entravam só no Total, sem card próprio, então a
-- soma dos cards visíveis NÃO fechava com o Total.
--
-- CORREÇÃO: o Total passa a ser a SOMA dos cards (conferência visível) e a contagem continua de todas as linhas —
-- valor e contagem do MESMO conjunto. Cada bucket soma, por situação:
--   • pago/conciliado → o que foi pago (COALESCE(NULLIF(valor_pago,0), valor));
--   • vencido/hoje/a_vencer/agendado/incluído na remessa → o SALDO em aberto (valor − valor_pago).
-- Isso mantém a regra de saldo dos abertos (16/11) e torna "Vencidas + Vencem hoje + A vencer + Agendadas +
-- Incluído na remessa + Pagas = Total" exata. Expõe no kpis os buckets 'agendado' e 'incluido_remessa' (só pagar)
-- para a tela desenhar os cards sem filtro. A derivação de `situacao`, o filtro de status (incl. 'pagos' =
-- pago-sem-conciliar e 'conciliado'), a lista e o LIMIT 5000 ficam INALTERADOS. Função só de leitura (sem escrita).
--
-- Observação: NÃO é reader de saldo/DRE/conciliação — único consumidor do kpis.total é esta tela
-- (ListagemPagarReceberView); os e2e só checam `resultados`/`sem_plano`. Migração idempotente (CREATE OR REPLACE).

CREATE OR REPLACE FUNCTION public.fn_ge_listagem_v2(p_company_id uuid, p_tipo text, p_data_inicio date, p_data_fim date, p_status_filtro text DEFAULT 'todos'::text, p_status_filtros text[] DEFAULT NULL::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_resultados jsonb; v_hoje date := CURRENT_DATE;
  v_kpi_vencidos numeric; v_kpi_hoje numeric; v_kpi_avencer numeric; v_kpi_pagos numeric; v_kpi_total numeric;
  v_kpi_agendado numeric := 0; v_kpi_remessa numeric := 0;
  v_cnt_vencidos int; v_cnt_hoje int; v_cnt_avencer int; v_cnt_pagos int;
  v_cnt_agendado int := 0; v_cnt_remessa int := 0;
  v_total_rows int := 0;   -- total de linhas da LISTA (pré-LIMIT 5000), p/ o card Total e o aviso de truncagem
  v_multi boolean := p_status_filtros IS NOT NULL AND cardinality(p_status_filtros) > 0;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF p_data_inicio IS NULL OR p_data_fim IS NULL OR p_data_inicio > p_data_fim THEN
    RAISE EXCEPTION 'Datas invalidas: inicio=% fim=%', p_data_inicio, p_data_fim;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM tenant_subscriptions WHERE company_id = p_company_id AND plan_id = 'v15_gestao_empresarial_pro' AND status = 'active') THEN
    RETURN jsonb_build_object('sem_plano', true);
  END IF;

  IF p_tipo = 'pagar' THEN
    SELECT
      COALESCE(SUM(CASE WHEN data_vencimento < v_hoje AND status NOT IN ('pago','agendado','incluido_remessa') THEN (valor - COALESCE(valor_pago, 0)) ELSE 0 END), 0),
      COALESCE(SUM(CASE WHEN data_vencimento = v_hoje AND status NOT IN ('pago','agendado','incluido_remessa') THEN (valor - COALESCE(valor_pago, 0)) ELSE 0 END), 0),
      COALESCE(SUM(CASE WHEN data_vencimento > v_hoje AND status NOT IN ('pago','agendado','incluido_remessa') THEN (valor - COALESCE(valor_pago, 0)) ELSE 0 END), 0),
      COALESCE(SUM(CASE WHEN status = 'pago' THEN COALESCE(NULLIF(valor_pago, 0), valor) ELSE 0 END), 0),
      COALESCE(SUM(CASE WHEN status = 'agendado' THEN (valor - COALESCE(valor_pago, 0)) ELSE 0 END), 0),
      COALESCE(SUM(CASE WHEN status = 'incluido_remessa' THEN (valor - COALESCE(valor_pago, 0)) ELSE 0 END), 0),
      COUNT(*) FILTER (WHERE data_vencimento < v_hoje AND status NOT IN ('pago','agendado','incluido_remessa')),
      COUNT(*) FILTER (WHERE data_vencimento = v_hoje AND status NOT IN ('pago','agendado','incluido_remessa')),
      COUNT(*) FILTER (WHERE data_vencimento > v_hoje AND status NOT IN ('pago','agendado','incluido_remessa')),
      COUNT(*) FILTER (WHERE status = 'pago'),
      COUNT(*) FILTER (WHERE status = 'agendado'),
      COUNT(*) FILTER (WHERE status = 'incluido_remessa')
    INTO v_kpi_vencidos, v_kpi_hoje, v_kpi_avencer, v_kpi_pagos, v_kpi_agendado, v_kpi_remessa,
         v_cnt_vencidos, v_cnt_hoje, v_cnt_avencer, v_cnt_pagos, v_cnt_agendado, v_cnt_remessa
    FROM erp_pagar
    WHERE company_id = p_company_id AND deleted_at IS NULL AND data_vencimento BETWEEN p_data_inicio AND p_data_fim
      AND COALESCE(status, '') <> 'cancelado';

    -- vencidos: all-time (o overdue é urgente fora do período) — mesmo conjunto da lista (OR vencido all-time).
    SELECT COALESCE(SUM(valor - COALESCE(valor_pago, 0)),0), COUNT(*)
      INTO v_kpi_vencidos, v_cnt_vencidos
    FROM erp_pagar
    WHERE company_id = p_company_id AND deleted_at IS NULL
      AND data_vencimento < v_hoje AND status NOT IN ('pago','agendado','incluido_remessa')
      AND COALESCE(status, '') <> 'cancelado';

    -- total de linhas da LISTA (mesmo conjunto do jsonb_agg: período OU vencido-aberto all-time).
    SELECT COUNT(*) INTO v_total_rows
    FROM erp_pagar d
    WHERE d.company_id = p_company_id AND d.deleted_at IS NULL
      AND COALESCE(d.status, '') <> 'cancelado'
      AND (d.data_vencimento BETWEEN p_data_inicio AND p_data_fim
           OR (d.data_vencimento < v_hoje AND d.status NOT IN ('pago','agendado','incluido_remessa')));

    SELECT jsonb_agg(row_to_json(a)) INTO v_resultados
    FROM (
      SELECT d.id, d.descricao, d.fornecedor_nome AS nome_pessoa, d.categoria, d.valor AS valor_documento, d.valor_pago,
        d.data_vencimento, d.data_pagamento, d.status, d.conciliado, d.numero_documento, d.forma_pagamento, d.observacoes,
        COALESCE(f.cpf_cnpj, f.cnpj_cpf) AS documento,
        CASE WHEN d.status = 'pago' AND d.conciliado THEN 'conciliado'
             WHEN d.status = 'pago' THEN 'pago'
             WHEN d.status = 'agendado' THEN 'agendado'
             WHEN d.status = 'incluido_remessa' THEN 'incluido_remessa'
             WHEN d.data_vencimento < v_hoje THEN 'vencido'
             WHEN d.data_vencimento = v_hoje THEN 'hoje'
             ELSE 'a_vencer' END AS situacao
      FROM erp_pagar d
      LEFT JOIN erp_fornecedores f ON f.id = d.fornecedor_id
      WHERE d.company_id = p_company_id AND d.deleted_at IS NULL
        AND COALESCE(d.status, '') <> 'cancelado'
        AND (d.data_vencimento BETWEEN p_data_inicio AND p_data_fim
             OR (d.data_vencimento < v_hoje AND d.status NOT IN ('pago','agendado','incluido_remessa')))
        AND (
          CASE WHEN v_multi THEN (
                 'todos' = ANY(p_status_filtros)
              OR ('vencidos'         = ANY(p_status_filtros) AND d.data_vencimento < v_hoje AND d.status NOT IN ('pago','agendado','incluido_remessa'))
              OR ('hoje'             = ANY(p_status_filtros) AND d.data_vencimento = v_hoje AND d.status NOT IN ('pago','agendado','incluido_remessa'))
              OR ('avencer'          = ANY(p_status_filtros) AND d.data_vencimento > v_hoje AND d.status NOT IN ('pago','agendado','incluido_remessa'))
              OR ('pagos'            = ANY(p_status_filtros) AND d.status = 'pago' AND NOT COALESCE(d.conciliado,false))
              OR ('conciliado'       = ANY(p_status_filtros) AND d.status = 'pago' AND COALESCE(d.conciliado,false))
              OR ('agendado'         = ANY(p_status_filtros) AND d.status = 'agendado')
              OR ('incluido_remessa' = ANY(p_status_filtros) AND d.status = 'incluido_remessa')
          )
          ELSE (
                 p_status_filtro = 'todos'
              OR (p_status_filtro = 'vencidos'         AND d.data_vencimento < v_hoje AND d.status NOT IN ('pago','agendado','incluido_remessa'))
              OR (p_status_filtro = 'hoje'             AND d.data_vencimento = v_hoje AND d.status NOT IN ('pago','agendado','incluido_remessa'))
              OR (p_status_filtro = 'avencer'          AND d.data_vencimento > v_hoje AND d.status NOT IN ('pago','agendado','incluido_remessa'))
              OR (p_status_filtro = 'pagos'            AND d.status = 'pago' AND NOT COALESCE(d.conciliado,false))
              OR (p_status_filtro = 'conciliado'       AND d.status = 'pago' AND COALESCE(d.conciliado,false))
              OR (p_status_filtro = 'agendado'         AND d.status = 'agendado')
              OR (p_status_filtro = 'incluido_remessa' AND d.status = 'incluido_remessa')
          ) END
        )
      ORDER BY d.data_vencimento ASC, d.descricao LIMIT 5000
    ) a;
  ELSE
    SELECT
      COALESCE(SUM(CASE WHEN data_vencimento < v_hoje AND status NOT IN ('recebido','pago') THEN (valor - COALESCE(valor_pago, 0)) ELSE 0 END), 0),
      COALESCE(SUM(CASE WHEN data_vencimento = v_hoje AND status NOT IN ('recebido','pago') THEN (valor - COALESCE(valor_pago, 0)) ELSE 0 END), 0),
      COALESCE(SUM(CASE WHEN data_vencimento > v_hoje AND status NOT IN ('recebido','pago') THEN (valor - COALESCE(valor_pago, 0)) ELSE 0 END), 0),
      COALESCE(SUM(CASE WHEN status IN ('recebido','pago') THEN COALESCE(NULLIF(valor_pago, 0), valor) ELSE 0 END), 0),
      COUNT(*) FILTER (WHERE data_vencimento < v_hoje AND status NOT IN ('recebido','pago')),
      COUNT(*) FILTER (WHERE data_vencimento = v_hoje AND status NOT IN ('recebido','pago')),
      COUNT(*) FILTER (WHERE data_vencimento > v_hoje AND status NOT IN ('recebido','pago')),
      COUNT(*) FILTER (WHERE status IN ('recebido','pago'))
    INTO v_kpi_vencidos, v_kpi_hoje, v_kpi_avencer, v_kpi_pagos, v_cnt_vencidos, v_cnt_hoje, v_cnt_avencer, v_cnt_pagos
    FROM v_receber_efetivo
    WHERE company_id = p_company_id AND deleted_at IS NULL AND data_vencimento BETWEEN p_data_inicio AND p_data_fim
      AND COALESCE(status, '') NOT IN ('orcamento','renegociado','cancelado');

    SELECT COALESCE(SUM(valor - COALESCE(valor_pago, 0)),0), COUNT(*)
      INTO v_kpi_vencidos, v_cnt_vencidos
    FROM v_receber_efetivo
    WHERE company_id = p_company_id AND deleted_at IS NULL
      AND data_vencimento < v_hoje AND status NOT IN ('recebido','pago')
      AND COALESCE(status, '') NOT IN ('orcamento','renegociado','cancelado');

    SELECT COUNT(*) INTO v_total_rows
    FROM v_receber_efetivo d
    WHERE d.company_id = p_company_id AND d.deleted_at IS NULL
      AND COALESCE(d.status, '') NOT IN ('orcamento','renegociado','cancelado')
      AND (d.data_vencimento BETWEEN p_data_inicio AND p_data_fim
           OR (d.data_vencimento < v_hoje AND d.status NOT IN ('recebido','pago')));

    SELECT jsonb_agg(row_to_json(a)) INTO v_resultados
    FROM (
      SELECT d.id, d.descricao, d.cliente_nome AS nome_pessoa, d.categoria, d.valor AS valor_documento, d.valor_pago,
        d.data_vencimento, d.data_pagamento, d.status, d.conciliado, d.numero_documento, d.forma_pagamento, d.observacoes,
        COALESCE(c.cpf_cnpj, c.cnpj_cpf) AS documento,
        CASE WHEN d.status IN ('recebido','pago') AND d.conciliado THEN 'conciliado'
             WHEN d.status IN ('recebido','pago') THEN 'pago'
             WHEN d.data_vencimento < v_hoje THEN 'vencido'
             WHEN d.data_vencimento = v_hoje THEN 'hoje'
             ELSE 'a_vencer' END AS situacao
      FROM v_receber_efetivo d
      LEFT JOIN erp_clientes c ON c.id = d.cliente_id
      WHERE d.company_id = p_company_id AND d.deleted_at IS NULL
        AND (d.data_vencimento BETWEEN p_data_inicio AND p_data_fim
             OR (d.data_vencimento < v_hoje AND d.status NOT IN ('recebido','pago')))
        AND COALESCE(d.status, '') NOT IN ('orcamento','renegociado','cancelado')
        AND (
          CASE WHEN v_multi THEN (
                 'todos' = ANY(p_status_filtros)
              OR ('vencidos'   = ANY(p_status_filtros) AND d.data_vencimento < v_hoje AND d.status NOT IN ('recebido','pago'))
              OR ('hoje'       = ANY(p_status_filtros) AND d.data_vencimento = v_hoje AND d.status NOT IN ('recebido','pago'))
              OR ('avencer'    = ANY(p_status_filtros) AND d.data_vencimento > v_hoje AND d.status NOT IN ('recebido','pago'))
              OR ('pagos'      = ANY(p_status_filtros) AND d.status IN ('recebido','pago') AND NOT COALESCE(d.conciliado,false))
              OR ('conciliado' = ANY(p_status_filtros) AND d.status IN ('recebido','pago') AND COALESCE(d.conciliado,false))
          )
          ELSE (
                 p_status_filtro = 'todos'
              OR (p_status_filtro = 'vencidos'   AND d.data_vencimento < v_hoje AND d.status NOT IN ('recebido','pago'))
              OR (p_status_filtro = 'hoje'       AND d.data_vencimento = v_hoje AND d.status NOT IN ('recebido','pago'))
              OR (p_status_filtro = 'avencer'    AND d.data_vencimento > v_hoje AND d.status NOT IN ('recebido','pago'))
              OR (p_status_filtro = 'pagos'      AND d.status IN ('recebido','pago') AND NOT COALESCE(d.conciliado,false))
              OR (p_status_filtro = 'conciliado' AND d.status IN ('recebido','pago') AND COALESCE(d.conciliado,false))
          ) END
        )
      ORDER BY d.data_vencimento ASC, d.descricao LIMIT 5000
    ) a;
  END IF;

  -- Total = SOMA dos cards (abertos em saldo + pagos no valor pago + agendado/remessa em saldo) → a soma dos
  -- cards fecha com o Total, e a contagem (v_total_rows) é de TODAS as linhas da lista. (16/11: abertos em saldo.)
  v_kpi_total := v_kpi_vencidos + v_kpi_hoje + v_kpi_avencer + COALESCE(v_kpi_agendado,0) + COALESCE(v_kpi_remessa,0) + v_kpi_pagos;

  RETURN jsonb_build_object(
    'periodo', jsonb_build_object('data_inicio', p_data_inicio, 'data_fim', p_data_fim),
    'tipo', p_tipo,
    'kpis', jsonb_build_object(
      'vencidos', jsonb_build_object('valor', v_kpi_vencidos, 'qtd', v_cnt_vencidos),
      'hoje', jsonb_build_object('valor', v_kpi_hoje, 'qtd', v_cnt_hoje),
      'avencer', jsonb_build_object('valor', v_kpi_avencer, 'qtd', v_cnt_avencer),
      'pagos', jsonb_build_object('valor', v_kpi_pagos, 'qtd', v_cnt_pagos),
      'agendado', jsonb_build_object('valor', v_kpi_agendado, 'qtd', v_cnt_agendado),
      'incluido_remessa', jsonb_build_object('valor', v_kpi_remessa, 'qtd', v_cnt_remessa),
      'total', v_kpi_total),
    'total_rows', v_total_rows,
    'resultados', COALESCE(v_resultados, '[]'::jsonb)
  );
END; $function$;

REVOKE ALL ON FUNCTION public.fn_ge_listagem_v2(uuid, text, date, date, text, text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_ge_listagem_v2(uuid, text, date, date, text, text[]) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_ge_listagem_v2(uuid, text, date, date, text, text[]) TO authenticated, service_role;

-- RD-95 · ajuda dos novos cards (Agendadas, Incluído na remessa) e texto atualizado de Pagas/Total.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('financeiro.pagar.kpi_agendado', '/dashboard/financeiro/pagar', 'Indicadores', 'Agendadas',
   'Nada a preencher: soma das contas AGENDADAS (programadas para pagar, ainda não baixadas) no período. Clique para filtrar só elas.',
   'Mostra quanto está programado para sair, separado das abertas e das já pagas — entra na soma do Total.',
   'R$ 1.004,05 · 3 lançamentos agendados.',
   'Confundir agendada (programada) com paga: agendada ainda não saiu do caixa.',
   'gestao_empresarial', 6, 'publicado'),
  ('financeiro.pagar.kpi_remessa', '/dashboard/financeiro/pagar', 'Indicadores', 'Incluído na remessa',
   'Nada a preencher: soma das contas já incluídas em uma REMESSA bancária (aguardando o banco pagar) no período. Clique para filtrar só elas.',
   'Separa o que já foi mandado ao banco na remessa das demais abertas — entra na soma do Total.',
   'R$ 23.259,85 · 27 lançamentos na remessa.',
   'Achar que já foi pago: na remessa ainda aguarda a confirmação do banco.',
   'gestao_empresarial', 7, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rotulo = EXCLUDED.rotulo, o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum, status = 'publicado';

UPDATE public.erp_ajuda_campo
   SET o_que_preencher = 'Nada a preencher: soma das contas já quitadas no período — PAGO + CONCILIADO (conciliado já é pago). Clique para filtrar só elas.',
       para_que_serve = 'Mostra quanto já saiu do caixa no período. Use os filtros "Conciliado" e "Pagas sem conciliar" para separar o que já bateu com o extrato do que falta conciliar.'
 WHERE chave = 'financeiro.pagar.kpi_pagos';

UPDATE public.erp_ajuda_campo
   SET o_que_preencher = 'Nada a preencher: soma das contas já recebidas no período — RECEBIDO + CONCILIADO (conciliado já é recebido). Clique para filtrar só elas.',
       para_que_serve = 'Mostra quanto já entrou no caixa no período. Use os filtros "Conciliado" e "Recebidas sem conciliar" para separar o que já bateu com o extrato do que falta conciliar.'
 WHERE chave = 'financeiro.receber.kpi_pagos';

UPDATE public.erp_ajuda_campo
   SET o_que_preencher = 'Nada a preencher: é a SOMA dos cards (vencidas + vencem hoje + a vencer + agendadas + incluído na remessa + pagas) e a contagem de TODAS as linhas do filtro. Clique para limpar o filtro de status.',
       para_que_serve = 'Confere a visão completa do período: a soma dos cards acima fecha com este Total.'
 WHERE chave IN ('financeiro.pagar.kpi_total','financeiro.receber.kpi_total');

UPDATE public.erp_ajuda_campo
   SET para_que_serve = 'Filtra a lista por situação (pode combinar). "Pagas" = pago + conciliado; "Conciliado" = só o que já bateu com o extrato; "Pagas sem conciliar" = pago que ainda falta conciliar.'
 WHERE chave IN ('financeiro.pagar.filtro_status','financeiro.receber.filtro_status');
