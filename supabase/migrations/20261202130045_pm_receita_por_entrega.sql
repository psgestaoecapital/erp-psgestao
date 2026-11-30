-- P&M · Z2 item 2 (CEO 28/11 · FOCO P&M · rentabilidade REAL) — RECEITA POR ENTREGA.
-- Reparte o fee mensal de cada contrato recorrente entre os ITENS/SERVIÇOS contratados e, dentro de cada item,
-- entre as ENTREGAS (jobs) produzidas no mês. É o lado "receita" da margem por entrega/serviço/cliente (a Z2 pede
-- margem = receita − custo; aqui entregamos a receita atribuída, honesta e reconciliável com o MRR canônico).
--
-- RD-38 (prova no dado): o fee por contrato usa EXATAMENTE a mesma régua do MRR canônico (fn_pm_mrr_canonico):
--   contrato com erp_contrato → COALESCE(erp_contratos.valor_atual, fee_mensal, 0); senão COALESCE(fee_mensal, 0).
--   Logo a SOMA de receita_item de todos os contratos ativos-recorrentes = MRR do mês (reconciliação provada na DEMO
--   P&M b0700000-…-002: 17.300 = 3.500+3.500+3.200+2.800+2.500+1.800).
-- Base do rateio do fee entre itens (origem SEMPRE visível, nunca suposição silenciosa):
--   • 'valor_contratado' quando TODO item tem valor_unitario>0 e quantidade>0 → peso = quantidade × valor_unitario
--     (ex.: Carrossel 8×250=2.000 + Reels 4×375=1.500 = 3.500 = fee);
--   • 'quantidade' quando faltar valor_unitario em algum item mas todos têm quantidade>0 → peso = quantidade;
--   • 'igual' quando nem valor nem quantidade servem de base → rateio por igual entre os itens;
--   • 'contrato_sem_itens' quando o contrato não tem escopo cadastrado → o fee inteiro é uma linha só.
-- Entregas do mês = jobs do contrato no serviço do item, não cancelados, dentro da janela da periodicidade do item
--   (fn_agency_item_janela), mesma contagem de fn_agency_contrato_realizado. receita_por_entrega = receita_item ÷
--   entregas; quando não há entrega medida no mês → NULL + situacao 'sem_entrega' (CEO item 6: "dados insuficientes").
--
-- Somente leitura, SECURITY DEFINER, guarda fn_pm_pode_ver_margem (mesma da tela). REVOKE anon (LGPD: expõe receita/
-- contrato de cliente). ADITIVA e IDEMPOTENTE: cria função nova + chaves de ajuda RD-95 + registra a RPC na tela.
-- NÃO altera dado de cliente, financeiro, permissão nem fn_demo_reset. Code: code-desenvolvedor-3.

CREATE OR REPLACE FUNCTION public.fn_pm_receita_por_entrega(
  p_company_id uuid,
  p_periodo_ref date DEFAULT date_trunc('month', CURRENT_DATE)::date
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_mes_ini date := date_trunc('month', p_periodo_ref)::date;
  v_mes_fim date := (date_trunc('month', p_periodo_ref) + INTERVAL '1 month')::date;
  v_linhas  jsonb;
  v_mrr     numeric;
  v_receita numeric;
  v_entregas integer;
BEGIN
  IF NOT fn_pm_pode_ver_margem(p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;

  -- MRR canônico do mês pela MESMA régua de fn_pm_mrr_canonico (erp_contrato → valor_atual; senão fee_mensal),
  -- calculado inline sobre o escopo já liberado pela guarda (sem redepender do filtro de empresa interno do MRR,
  -- que zera fora de uma sessão autenticada). É o denominador que a distribuição por entrega tem de reconciliar.
  SELECT COALESCE(sum(CASE WHEN c.erp_contrato_id IS NOT NULL
                           THEN COALESCE(gc.valor_atual, c.fee_mensal, 0)
                           ELSE COALESCE(c.fee_mensal, 0) END), 0)
    INTO v_mrr
    FROM agency_contratos c
    LEFT JOIN erp_contratos gc ON gc.id = c.erp_contrato_id
   WHERE c.company_id = p_company_id AND c.status = 'ativo' AND c.tipo = 'recorrente';

  WITH ctr AS (
    SELECT c.id AS contrato_id,
      COALESCE(ac.nome_fantasia, ac.nome, ec.nome_fantasia, ec.razao_social, '—') AS cliente,
      CASE WHEN c.erp_contrato_id IS NOT NULL
           THEN COALESCE(gc.valor_atual, c.fee_mensal, 0)
           ELSE COALESCE(c.fee_mensal, 0) END AS fee
    FROM agency_contratos c
    LEFT JOIN agency_clientes ac ON ac.id = c.cliente_id
    LEFT JOIN erp_clientes   ec ON ec.id = c.erp_cliente_id
    LEFT JOIN erp_contratos  gc ON gc.id = c.erp_contrato_id
    WHERE c.company_id = p_company_id
      AND c.status = 'ativo'
      AND c.tipo   = 'recorrente'
  ),
  itens AS (
    SELECT i.contrato_id, i.id AS item_id, i.servico_id,
      i.tipo_servico, COALESCE(sv.nome, i.tipo_servico) AS servico_nome,
      i.quantidade_contratada AS qtd, i.valor_unitario AS vu, i.unidade,
      COALESCE(NULLIF(lower(btrim(i.periodicidade)), ''), 'mensal') AS periodicidade
    FROM agency_contrato_itens i
    LEFT JOIN agency_servico sv ON sv.id = i.servico_id
    JOIN ctr ON ctr.contrato_id = i.contrato_id
    WHERE i.deleted_at IS NULL
  ),
  base AS (
    SELECT contrato_id,
      bool_and(vu IS NOT NULL AND vu > 0 AND qtd IS NOT NULL AND qtd > 0) AS all_valor,
      bool_and(qtd IS NOT NULL AND qtd > 0) AS all_qtd
    FROM itens GROUP BY contrato_id
  ),
  peso AS (
    SELECT it.*,
      CASE WHEN b.all_valor THEN 'valor_contratado'
           WHEN b.all_qtd   THEN 'quantidade'
           ELSE 'igual' END AS base_rateio,
      CASE WHEN b.all_valor THEN it.qtd * it.vu
           WHEN b.all_qtd   THEN it.qtd
           ELSE 1 END::numeric AS w
    FROM itens it JOIN base b USING (contrato_id)
  ),
  -- Entregas (jobs não cancelados) por item, na janela da periodicidade do item.
  item_ent AS (
    SELECT p.contrato_id, p.item_id,
      (SELECT count(*)::int
         FROM agency_jobs j, LATERAL fn_agency_item_janela(p.periodicidade, p_periodo_ref) jn
        WHERE j.contrato_id = p.contrato_id
          AND j.excluido_em IS NULL
          AND j.status NOT IN ('cancelado','cancelada')
          AND ( (p.servico_id IS NOT NULL AND j.servico_id = p.servico_id)
             OR (p.servico_id IS NULL AND lower(btrim(j.tipo)) = lower(btrim(p.tipo_servico))) )
          AND (jn.ini IS NULL OR (j.created_at::date >= jn.ini AND j.created_at::date < jn.fim))
      ) AS entregas
    FROM peso p
  ),
  linhas_item AS (
    SELECT c.contrato_id, c.cliente, c.fee,
      p.item_id, p.tipo_servico, p.servico_nome, p.qtd, p.vu, p.unidade, p.base_rateio,
      round(100.0 * p.w / NULLIF(sum(p.w) OVER (PARTITION BY c.contrato_id), 0), 2) AS participacao_pct,
      round(c.fee * p.w / NULLIF(sum(p.w) OVER (PARTITION BY c.contrato_id), 0), 2) AS receita_item,
      ie.entregas
    FROM ctr c
    JOIN peso p ON p.contrato_id = c.contrato_id
    JOIN item_ent ie ON ie.item_id = p.item_id
  ),
  linhas_sem AS (
    SELECT c.contrato_id, c.cliente, c.fee,
      NULL::uuid AS item_id, NULL::text AS tipo_servico, '(contrato sem itens)'::text AS servico_nome,
      NULL::numeric AS qtd, NULL::numeric AS vu, NULL::text AS unidade, 'contrato_sem_itens'::text AS base_rateio,
      100.00::numeric AS participacao_pct, c.fee AS receita_item,
      (SELECT count(*)::int FROM agency_jobs j
        WHERE j.contrato_id = c.contrato_id AND j.excluido_em IS NULL
          AND j.status NOT IN ('cancelado','cancelada')
          AND j.created_at::date >= v_mes_ini AND j.created_at::date < v_mes_fim) AS entregas
    FROM ctr c
    WHERE NOT EXISTS (SELECT 1 FROM itens i WHERE i.contrato_id = c.contrato_id)
  ),
  todas AS (
    SELECT * FROM linhas_item
    UNION ALL
    SELECT * FROM linhas_sem
  )
  SELECT
    jsonb_agg(jsonb_build_object(
      'contrato_id', contrato_id,
      'cliente_nome', cliente,
      'servico', servico_nome,
      'tipo_servico', tipo_servico,
      'quantidade_contratada', qtd,
      'valor_unitario', vu,
      'unidade', unidade,
      'base_rateio', base_rateio,
      'participacao_pct', COALESCE(participacao_pct, 0),
      'receita_item', COALESCE(receita_item, 0),
      'entregas', COALESCE(entregas, 0),
      'receita_por_entrega', CASE WHEN COALESCE(entregas,0) > 0
                                  THEN round(receita_item / entregas, 2) ELSE NULL END,
      'situacao', CASE WHEN COALESCE(entregas,0) > 0 THEN 'ok' ELSE 'sem_entrega' END
    ) ORDER BY cliente, receita_item DESC NULLS LAST),
    COALESCE(sum(receita_item), 0),
    COALESCE(sum(entregas), 0)
  INTO v_linhas, v_receita, v_entregas
  FROM todas;

  RETURN jsonb_build_object(
    'ok', true,
    'company_id', p_company_id,
    'periodo_ref', v_mes_ini,
    'periodo_ini', v_mes_ini,
    'periodo_fim', (v_mes_fim - 1),
    'mrr_total', v_mrr,
    'receita_total', v_receita,
    'n_entregas', v_entregas,
    'reconcilia', (round(v_receita, 2) = round(v_mrr, 2)),
    'linhas', COALESCE(v_linhas, '[]'::jsonb)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_receita_por_entrega(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_receita_por_entrega(uuid, date) TO authenticated, service_role;

-- RD-95: chaves de ajuda ("?" em filtro, KPIs e colunas da seção "Receita por entrega").
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
VALUES
('pm.receita_entrega.mes','Receita por entrega','Mês de referência',
 'Escolha o mês que você quer analisar; a receita recorrente (fee) é mensal, então o cálculo é sempre de um mês.',
 'Define de qual mês vêm o fee de cada contrato e as entregas (jobs) contadas para repartir a receita.',
 'Novembro/2026 para ver a receita por entrega do mês corrente.',
 'Escolher um mês sem contrato ativo ou sem entrega: as linhas ficam vazias ou sem receita por entrega.',
 1,'/dashboard/pm/rentabilidade','pm','publicado'),
('pm.receita_entrega.mrr','Receita por entrega','Receita recorrente do mês (MRR)',
 'Valor automático. Soma do fee mensal de todos os contratos ativos recorrentes da empresa, pela mesma régua do MRR canônico.',
 'É o total que a seção reparte entre os serviços e entregas — a soma das receitas por item fecha com este valor.',
 'R$ 17.300,00 de MRR somando 6 contratos ativos.',
 'Comparar com um MRR de outra tela calculado por régua diferente: aqui a régua é a canônica (um número só de MRR no sistema).',
 2,'/dashboard/pm/rentabilidade','pm','publicado'),
('pm.receita_entrega.receita_total','Receita por entrega','Receita distribuída',
 'Valor automático. Soma da receita atribuída a cada item/serviço após repartir o fee de cada contrato.',
 'Confere a reconciliação: deve ser igual ao MRR do mês (nada de receita some ou sobra ao repartir).',
 'R$ 17.300,00 distribuídos, igual ao MRR — reconciliado.',
 'Estranhar centavos de diferença: o arredondamento por item pode gerar pequenas sobras; o indicador de reconciliação sinaliza.',
 3,'/dashboard/pm/rentabilidade','pm','publicado'),
('pm.receita_entrega.n_entregas','Receita por entrega','Entregas no mês',
 'Valor automático. Total de entregas (jobs não cancelados) produzidas no mês, somando todos os contratos.',
 'É o denominador da receita por entrega — quanto cada peça produzida representou da receita.',
 '24 entregas no mês entre todos os clientes.',
 'Esperar que toda linha tenha entrega: um serviço contratado sem job no mês aparece como "sem entrega medida".',
 4,'/dashboard/pm/rentabilidade','pm','publicado'),
('pm.receita_entrega.cliente','Receita por entrega','Cliente',
 'Não se preenche. Cada bloco de linhas é um cliente com contrato ativo recorrente no mês.',
 'Identifica de quem é a receita que está sendo repartida entre os serviços.',
 'Clínica Sorriso Vale, Café Serra Azul…',
 'Dois contratos do mesmo cliente: aparecem separados porque a receita é por contrato.',
 5,'/dashboard/pm/rentabilidade','pm','publicado'),
('pm.receita_entrega.servico','Receita por entrega','Serviço / Entrega',
 'Não se preenche. O item/serviço do contrato (ex.: Reels, Carrossel) ou "(contrato sem itens)" quando o escopo não foi cadastrado.',
 'Mostra em qual serviço a receita do fee está sendo alocada.',
 'Reels (4/mês), Carrossel (8/mês)…',
 'Ver "(contrato sem itens)": cadastre o escopo do contrato para a receita abrir por serviço.',
 6,'/dashboard/pm/rentabilidade','pm','publicado'),
('pm.receita_entrega.base','Receita por entrega','Base do rateio',
 'Não se preenche — é informativo. Mostra como o fee foi repartido entre os itens: por valor contratado, por quantidade ou por igual.',
 'Deixa a régua auditável (RD-38): a receita por serviço nunca é suposta sem dizer de onde veio.',
 '"Por valor contratado" quando cada item tem preço unitário; "Por quantidade" quando falta o preço.',
 'Confiar no valor sem olhar a base: "por igual" significa que faltou preço e quantidade para repartir melhor.',
 7,'/dashboard/pm/rentabilidade','pm','publicado'),
('pm.receita_entrega.receita_item','Receita por entrega','Receita do serviço',
 'Valor automático. A fatia do fee do contrato atribuída a este item/serviço, conforme a base do rateio.',
 'É a receita mensal daquele serviço — a soma de todas as linhas do contrato fecha com o fee.',
 'R$ 2.000,00 de Carrossel (8 peças a R$ 250).',
 'Somar itens de contratos diferentes e esperar o fee de um só: cada contrato reparte o próprio fee.',
 8,'/dashboard/pm/rentabilidade','pm','publicado'),
('pm.receita_entrega.entregas','Receita por entrega','Entregas no mês',
 'Valor automático. Quantos jobs (não cancelados) desse serviço foram produzidos no mês, dentro da janela da periodicidade.',
 'É quanto do contratado foi de fato entregue — base para dividir a receita do serviço por peça.',
 '3 de 4 Reels entregues no mês.',
 'Confundir com o contratado: aqui conta a entrega real; o contratado aparece ao lado do serviço.',
 9,'/dashboard/pm/rentabilidade','pm','publicado'),
('pm.receita_entrega.receita_por_entrega','Receita por entrega','Receita por entrega',
 'Valor automático. A receita do serviço dividida pelas entregas do mês (quanto cada peça produzida representou de receita).',
 'Fecha a conta da receita por entrega — o lado receita da margem por peça/serviço.',
 'R$ 500,00 por Reels quando R$ 1.500 de receita viraram 3 entregas.',
 'Esperar um número quando não houve entrega: sem job medido no mês aparece "—" (dados insuficientes).',
 10,'/dashboard/pm/rentabilidade','pm','publicado')
ON CONFLICT (chave) DO NOTHING;

-- RD-98 p3: registrar a nova RPC consumida pela tela (sem duplicar; preserva a já registrada).
UPDATE public.system_screens
   SET rpcs_chamadas = (
     SELECT ARRAY(SELECT DISTINCT unnest(COALESCE(rpcs_chamadas, ARRAY[]::text[]) || ARRAY['fn_pm_receita_por_entrega']::text[]))
   )
 WHERE rota = '/dashboard/pm/rentabilidade'
   AND NOT ('fn_pm_receita_por_entrega' = ANY(COALESCE(rpcs_chamadas, ARRAY[]::text[])));
