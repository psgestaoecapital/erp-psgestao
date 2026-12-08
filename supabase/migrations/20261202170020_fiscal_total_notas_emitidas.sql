-- Fiscal · "Total de notas emitidas" (pedido da sócia): valor emitido por período e tipo de nota, para fechar o mês
-- conforme a movimentação da conta. Tela nova + função de LEITURA. Não altera emissão nem tabelas fiscais.
-- ADITIVO/idempotente. Lê as definições vivas (RD-38) e reaproveita a guarda fn__guarda_empresa (não altera nada).

CREATE OR REPLACE FUNCTION public.fn_fiscal_total_emitidas(
  p_company_id uuid, p_ini date, p_fim date, p_tipos text[] DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_nfe boolean; v_nfse boolean; v_nfce boolean;
  v_nfe_bloco jsonb; v_nfse_bloco jsonb; v_nfce_bloco jsonb;
  v_total numeric := 0; v_por_dia jsonb;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);   -- mesma guarda do hub fiscal; levanta exceção sem acesso
  -- tipos selecionados (padrão: todos). NFC-e não tem fonte de dados ainda.
  v_nfe  := p_tipos IS NULL OR array_length(p_tipos,1) IS NULL OR 'nfe'  = ANY(p_tipos);
  v_nfse := p_tipos IS NULL OR array_length(p_tipos,1) IS NULL OR 'nfse' = ANY(p_tipos);
  v_nfce := p_tipos IS NULL OR array_length(p_tipos,1) IS NULL OR 'nfce' = ANY(p_tipos);

  -- ───────── NF-e (modelo 55) ─────────
  WITH base AS (
    SELECT n.status, coalesce(n.finalidade,'normal') AS finalidade, coalesce(n.valor_total,0) AS valor,
           n.cancelado_em,
           (coalesce(n.data_emissao, n.criado_em) AT TIME ZONE 'America/Sao_Paulo')::date AS dia
    FROM erp_nfe_emitidas n
    WHERE n.company_id = p_company_id AND n.ambiente = 'producao'
      AND (coalesce(n.data_emissao, n.criado_em) AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN p_ini AND p_fim
  )
  SELECT jsonb_build_object(
    'fonte_disponivel', true,
    -- autorizadas NÃO canceladas; o total conta só as de finalidade 'normal'
    'autorizadas', jsonb_build_object(
      'quantidade', count(*) FILTER (WHERE status='autorizada' AND cancelado_em IS NULL AND finalidade='normal'),
      'valor',      coalesce(sum(valor) FILTER (WHERE status='autorizada' AND cancelado_em IS NULL AND finalidade='normal'),0)),
    'devolucoes', jsonb_build_object(
      'quantidade', count(*) FILTER (WHERE status='autorizada' AND cancelado_em IS NULL AND finalidade='devolucao'),
      'valor',      coalesce(sum(valor) FILTER (WHERE status='autorizada' AND cancelado_em IS NULL AND finalidade='devolucao'),0)),
    'liquido_apos_devolucoes',
      coalesce(sum(valor) FILTER (WHERE status='autorizada' AND cancelado_em IS NULL AND finalidade='normal'),0)
      - coalesce(sum(valor) FILTER (WHERE status='autorizada' AND cancelado_em IS NULL AND finalidade='devolucao'),0),
    'processando', jsonb_build_object(
      'quantidade', count(*) FILTER (WHERE status IN ('processando','pendente','enviada') AND cancelado_em IS NULL),
      'valor',      coalesce(sum(valor) FILTER (WHERE status IN ('processando','pendente','enviada') AND cancelado_em IS NULL),0)),
    'rejeitada', jsonb_build_object(
      'quantidade', count(*) FILTER (WHERE status IN ('rejeitada','erro','denegada') AND cancelado_em IS NULL),
      'valor',      coalesce(sum(valor) FILTER (WHERE status IN ('rejeitada','erro','denegada') AND cancelado_em IS NULL),0)),
    'cancelada', jsonb_build_object(
      'quantidade', count(*) FILTER (WHERE cancelado_em IS NOT NULL OR status='cancelada'),
      'valor',      coalesce(sum(valor) FILTER (WHERE cancelado_em IS NOT NULL OR status='cancelada'),0))
  ) INTO v_nfe_bloco FROM base;

  -- ───────── NFS-e ─────────
  WITH base AS (
    SELECT n.status, coalesce(n.valor_servicos,0) AS bruto, coalesce(n.valor_retencoes,0) AS ret,
           coalesce(n.valor_iss_retido,0) AS iss, coalesce(n.valor_liquido,0) AS liq, n.cancelado_em,
           (coalesce(n.data_emissao, n.criado_em) AT TIME ZONE 'America/Sao_Paulo')::date AS dia
    FROM erp_nfse_emitidas n
    WHERE n.company_id = p_company_id AND n.ambiente = 'producao'
      AND (coalesce(n.data_emissao, n.criado_em) AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN p_ini AND p_fim
  )
  SELECT jsonb_build_object(
    'fonte_disponivel', true,
    'autorizadas', jsonb_build_object(
      'quantidade', count(*) FILTER (WHERE status='autorizada' AND cancelado_em IS NULL),
      'valor',          coalesce(sum(bruto) FILTER (WHERE status='autorizada' AND cancelado_em IS NULL),0),  -- bruto = total emitido
      'valor_retencoes',coalesce(sum(ret)   FILTER (WHERE status='autorizada' AND cancelado_em IS NULL),0),
      'valor_iss_retido',coalesce(sum(iss)  FILTER (WHERE status='autorizada' AND cancelado_em IS NULL),0),
      'valor_liquido',  coalesce(sum(liq)   FILTER (WHERE status='autorizada' AND cancelado_em IS NULL),0)),
    'processando', jsonb_build_object(
      'quantidade', count(*) FILTER (WHERE status IN ('processando','pendente','enviada') AND cancelado_em IS NULL),
      'valor',      coalesce(sum(bruto) FILTER (WHERE status IN ('processando','pendente','enviada') AND cancelado_em IS NULL),0)),
    'rejeitada', jsonb_build_object(
      'quantidade', count(*) FILTER (WHERE status IN ('rejeitada','erro','denegada') AND cancelado_em IS NULL),
      'valor',      coalesce(sum(bruto) FILTER (WHERE status IN ('rejeitada','erro','denegada') AND cancelado_em IS NULL),0)),
    'cancelada', jsonb_build_object(
      'quantidade', count(*) FILTER (WHERE cancelado_em IS NOT NULL OR status='cancelada'),
      'valor',      coalesce(sum(bruto) FILTER (WHERE cancelado_em IS NOT NULL OR status='cancelada'),0))
  ) INTO v_nfse_bloco FROM base;

  -- ───────── NFC-e (sem fonte de dados ainda) ─────────
  v_nfce_bloco := jsonb_build_object('fonte_disponivel', false,
    'autorizadas', jsonb_build_object('quantidade',0,'valor',0),
    'processando', jsonb_build_object('quantidade',0,'valor',0),
    'rejeitada',   jsonb_build_object('quantidade',0,'valor',0),
    'cancelada',   jsonb_build_object('quantidade',0,'valor',0));

  -- total geral das AUTORIZADAS dos tipos selecionados (NF-e só 'normal'; NFS-e bruto; NFC-e 0)
  IF v_nfe  THEN v_total := v_total + coalesce((v_nfe_bloco->'autorizadas'->>'valor')::numeric, 0); END IF;
  IF v_nfse THEN v_total := v_total + coalesce((v_nfse_bloco->'autorizadas'->>'valor')::numeric, 0); END IF;

  -- detalhe por dia (autorizadas dos tipos selecionados) para conferir com o extrato
  WITH dias AS (
    SELECT dia, sum(valor) AS valor, sum(qtd) AS qtd FROM (
      SELECT (coalesce(n.data_emissao,n.criado_em) AT TIME ZONE 'America/Sao_Paulo')::date AS dia,
             coalesce(n.valor_total,0) AS valor, 1 AS qtd
      FROM erp_nfe_emitidas n
      WHERE v_nfe AND n.company_id=p_company_id AND n.ambiente='producao' AND n.status='autorizada'
        AND n.cancelado_em IS NULL AND coalesce(n.finalidade,'normal')='normal'
        AND (coalesce(n.data_emissao,n.criado_em) AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN p_ini AND p_fim
      UNION ALL
      SELECT (coalesce(n.data_emissao,n.criado_em) AT TIME ZONE 'America/Sao_Paulo')::date,
             coalesce(n.valor_servicos,0), 1
      FROM erp_nfse_emitidas n
      WHERE v_nfse AND n.company_id=p_company_id AND n.ambiente='producao' AND n.status='autorizada'
        AND n.cancelado_em IS NULL
        AND (coalesce(n.data_emissao,n.criado_em) AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN p_ini AND p_fim
    ) u GROUP BY dia
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('dia', dia, 'quantidade', qtd, 'valor', valor) ORDER BY dia), '[]'::jsonb)
    INTO v_por_dia FROM dias;

  RETURN jsonb_build_object(
    'ok', true, 'ini', p_ini, 'fim', p_fim,
    'tipos', jsonb_build_object('nfe', v_nfe, 'nfse', v_nfse, 'nfce', v_nfce),
    'nfe', v_nfe_bloco, 'nfse', v_nfse_bloco, 'nfce', v_nfce_bloco,
    'total_emitido', v_total,
    'por_dia', v_por_dia);
END $function$;

REVOKE ALL ON FUNCTION public.fn_fiscal_total_emitidas(uuid, date, date, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_total_emitidas(uuid, date, date, text[]) TO authenticated, service_role;

-- ───────── tela no MENU (module_catalog) e em system_screens ─────────
-- conserto-main 01/12: o subgrupo 'fiscal_relatorios' foi criado em produção fora de migration; o banco de testes
-- (montado do zero) não o tinha e o INSERT abaixo violava module_catalog_subgrupo_fkey. Seed idempotente — em produção
-- é no-op (a linha já existe; esta migration já está no ledger e não roda de novo).
INSERT INTO public.module_subgrupos (id, grupo, label, descricao, ordem, ativo)
SELECT 'fiscal_relatorios', 'fiscal', 'Relatórios', 'Relatórios fiscais', 30, true
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='module_subgrupos')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.module_catalog (id, nome, rota, ativo, grupo, layer, ordem, subgrupo, dependencies)
SELECT 'fiscal_total_emitidas', 'Total de notas emitidas', '/dashboard/fiscal/total-emitidas', true, 'fiscal', '3_specific', 30, 'fiscal_relatorios', ARRAY['fiscal']::text[]
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='module_catalog')
ON CONFLICT (id) DO NOTHING;

-- conserto-main 01/12 (gilberto-esteira): system_screens.id é text SEM default no banco de testes (montado do zero),
-- então o INSERT sem id abortava "Montar banco de testes" (null em "id", SQLSTATE 23502). Em produção a migration já
-- está no ledger e a tela existe com id='dashboard.fiscal.total_emitidas' e estado_real='pronto' (provado no dado, RD-38).
-- Preenche o id explícito (chave semântica) e alinha estado_real ao que foi aplicado em produção — test bank == produção.
INSERT INTO public.system_screens (id, area, rota, modulo, titulo, rpcs_chamadas, views_consumidas, estado_real, auditavel_robo, prioridade_monitoramento)
SELECT 'dashboard.fiscal.total_emitidas', 'fiscal', '/dashboard/fiscal/total-emitidas', 'fiscal_total_emitidas', 'Total de notas emitidas',
       ARRAY['fn_fiscal_total_emitidas']::text[], ARRAY['erp_nfe_emitidas','erp_nfse_emitidas']::text[], 'pronto', true, 'media'
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='system_screens')
  AND NOT EXISTS (SELECT 1 FROM public.system_screens WHERE rota = '/dashboard/fiscal/total-emitidas');

-- ───────── AJUDA "?" RD-95 ─────────
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, 'Total de notas emitidas', v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/fiscal/total-emitidas', 'fiscal', 'publicado'
FROM (VALUES
 ('fiscal.total.periodo','Período',
  'As datas inicial e final (inclusivas). A data usada é a de emissão, no fuso de Brasília.',
  'Define a janela do fechamento — compare com a entrada na conta bancária do mesmo período.',
  '01/11 a 30/11.', 'Esperar notas de outro fuso/mês — a data é a de emissão (Brasília).', 10),
 ('fiscal.total.tipo','Tipo de nota',
  'Escolha NF-e, NFS-e e/ou NFC-e (padrão: todos). O total soma só os tipos marcados.',
  'Separar produto (NF-e) de serviço (NFS-e) no fechamento.',
  'Marcar só NFS-e para conferir o serviço do mês.', 'Achar que NFC-e tem valor — o ERP ainda não emite NFC-e.', 11),
 ('fiscal.total.total_emitido','Total emitido',
  'A soma do valor das notas AUTORIZADAS dos tipos marcados, no período.',
  'O que entra: só autorizadas, ambiente de produção, NF-e de finalidade normal (devolução fica fora), NFS-e pelo valor bruto. O que NÃO entra: rejeitadas, canceladas, processando, homologação e devoluções.',
  'NF-e R$ 63.502,50 + NFS-e R$ 39.731,20.', 'Somar devolução ou nota cancelada — elas ficam em linhas à parte.', 12),
 ('fiscal.total.devolucoes','Devoluções (NF-e)',
  'NF-e autorizadas de finalidade devolução, mostradas à parte.',
  'Não entram no total emitido; o líquido após devoluções aparece abaixo.',
  '8 devoluções · R$ 966,56.', 'Confundir com venda — devolução reduz o resultado, não soma ao emitido.', 13),
 ('fiscal.total.nfse_liquido','NFS-e: bruto, retenções e líquido',
  'O bruto é o valor dos serviços; o líquido desconta as retenções (ISS retido etc.).',
  'O total emitido usa o bruto; o líquido ajuda a bater com o que cai na conta.',
  'Bruto R$ 39.731,20 · líquido menor conforme as retenções.', 'Comparar o líquido da NFS-e com o bruto da conta.', 14),
 ('fiscal.total.por_dia','Detalhe por dia',
  'Quantidade e valor autorizado por dia, para cruzar com o extrato bancário.',
  'Facilita achar o dia que não bate no fechamento. Dá para exportar em CSV.',
  '05/11 · 3 notas · R$ 1.200,00.', 'Esquecer que só autorizadas entram no detalhe.', 15),
 ('fiscal.total.nao_autorizadas','Situação das não autorizadas',
  'Processando, rejeitadas e canceladas, em linhas separadas (não entram no total).',
  'Mostra o que precisa de atenção (reenviar, corrigir) sem poluir o total.',
  '9 NF-e rejeitadas.', 'Achar que rejeitada foi emitida — ela não vale fiscalmente.', 16)
) AS v(chave, rotulo, o_que, para_que, exemplo, erro, ordem)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
