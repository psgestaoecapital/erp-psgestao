-- Comparativo da OS (rentabilidade) — módulo oficina
-- Origem: Jordana, a partir da planilha de controle da Mecânica Gean. Serve a toda empresa com oficina.
-- Natureza: tela nova + funções de LEITURA. NÃO toca fn_os_snapshot_custo_lucro nem cálculos existentes.
-- Dado sensível (custo/margem): só quem a fn_oficina_pode_ver_custo libera (dono, Master, financeiro).
--
-- Conteúdo (aditivo, idempotente):
--  (1) parâmetros: imposto de PRODUTOS %, imposto de SERVIÇOS %, reserva de taxa de cartão % (fallback).
--      imposto_venda_pct e pis_cofins_venda_pct ficam intactos (compatibilidade).
--  (2) erp_os_comparativo_mo: modo de mão de obra por OS/serviço (pátio | manual | em_branco) + horas manuais.
--  (3) módulo oficina_comparativo + system_screens (rota própria).
--  (4) RPCs de leitura: fn_oficina_comparativo_os, fn_oficina_comparativo_geral.
--  (5) RPCs de escrita: fn_oficina_comparativo_mo_set/_excluir, fn_oficina_comparativo_params_set.
--  (6) ajuda RD-95.
-- Guardas RD-97/check_fn_guards: todo UPDATE/INSERT de domínio vive em corpo de função; funções que gravam
-- chamam fn__guarda_empresa; todas com REVOKE anon.

BEGIN;

-- (1) parâmetros aditivos
ALTER TABLE public.erp_oficina_parametros
  ADD COLUMN IF NOT EXISTS imposto_produtos_pct    numeric,
  ADD COLUMN IF NOT EXISTS imposto_servicos_pct    numeric,
  ADD COLUMN IF NOT EXISTS reserva_taxa_cartao_pct numeric;
COMMENT ON COLUMN public.erp_oficina_parametros.imposto_produtos_pct IS 'Comparativo: alíquota de tributos sobre a venda de PEÇAS (%).';
COMMENT ON COLUMN public.erp_oficina_parametros.imposto_servicos_pct IS 'Comparativo: alíquota de tributos sobre a venda de SERVIÇOS (%).';
COMMENT ON COLUMN public.erp_oficina_parametros.reserva_taxa_cartao_pct IS 'Comparativo: taxa de cartão estimada (fallback) quando não há repasse real registrado (%).';

-- (2) mão de obra do comparativo (modo + horas), por OS (item_id NULL) ou por serviço (item_id)
CREATE TABLE IF NOT EXISTS public.erp_os_comparativo_mo (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  os_id uuid NOT NULL,
  item_id uuid,
  modo text NOT NULL DEFAULT 'patio' CHECK (modo IN ('patio','manual','em_branco')),
  horas numeric CHECK (horas IS NULL OR horas >= 0),
  criado_por uuid, criado_em timestamptz NOT NULL DEFAULT now(),
  editado_por uuid, editado_em timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_os_comparativo_mo
  ON public.erp_os_comparativo_mo (company_id, os_id, COALESCE(item_id, '00000000-0000-0000-0000-000000000000'::uuid));
CREATE INDEX IF NOT EXISTS ix_os_comparativo_mo_os ON public.erp_os_comparativo_mo (company_id, os_id);
ALTER TABLE public.erp_os_comparativo_mo ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS p_os_comparativo_mo ON public.erp_os_comparativo_mo;
CREATE POLICY p_os_comparativo_mo ON public.erp_os_comparativo_mo
  USING (company_id IN (SELECT get_user_company_ids()) OR is_admin())
  WITH CHECK (company_id IN (SELECT get_user_company_ids()) OR is_admin());
REVOKE ALL ON TABLE public.erp_os_comparativo_mo FROM PUBLIC;
REVOKE ALL ON TABLE public.erp_os_comparativo_mo FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.erp_os_comparativo_mo TO authenticated;
GRANT ALL ON TABLE public.erp_os_comparativo_mo TO service_role;

-- (3) módulo + tela
INSERT INTO public.module_catalog
  (id, nome, grupo, subgrupo, icone, rota, ordem, ativo, descricao, is_shared, legacy, rbac_isento, so_ps, so_demo)
VALUES
  ('oficina_comparativo', 'Comparativo', 'oficina', 'oficina_operacao', 'BarChart3',
   '/dashboard/oficina/comparativo', 26, true,
   'Rentabilidade por OS: custo, tributos, taxa de cartão e sobra líquida (valor e %).',
   false, false, false, false, false)
ON CONFLICT (id) DO UPDATE SET
  nome=EXCLUDED.nome, grupo=EXCLUDED.grupo, subgrupo=EXCLUDED.subgrupo, icone=EXCLUDED.icone,
  rota=EXCLUDED.rota, ordem=EXCLUDED.ordem, ativo=EXCLUDED.ativo, descricao=EXCLUDED.descricao,
  is_shared=EXCLUDED.is_shared, legacy=EXCLUDED.legacy, rbac_isento=EXCLUDED.rbac_isento,
  so_ps=EXCLUDED.so_ps, so_demo=EXCLUDED.so_demo;

INSERT INTO public.system_screens (id, rota, area, titulo, modulo, estado_real, auditavel_robo)
VALUES ('oficina.comparativo', '/dashboard/oficina/comparativo', 'oficina', 'Comparativo da OS', 'oficina_comparativo', 'parcial', true)
ON CONFLICT (rota) DO UPDATE SET area=EXCLUDED.area, titulo=EXCLUDED.titulo, modulo=EXCLUDED.modulo;

-- ============================================================================
-- (4) LEITURA · análise por OS
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_oficina_comparativo_os(p_company_id uuid, p_os_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE
  v_os record; v_par record; v_ch jsonb; v_custo_hora numeric;
  v_modo text; v_horas numeric; v_imp_prod numeric; v_imp_serv numeric;
  v_linhas jsonb; v_vp numeric; v_vs numeric; v_cp numeric; v_incompleto boolean := false;
  v_desc numeric; v_cav numeric; v_cmo numeric;
  v_venda numeric; v_compra numeric; v_dif numeric; v_trib numeric;
  v_taxa numeric; v_taxa_org text; v_ncard int; v_todos_real boolean; v_sobra numeric; v_margem numeric; v_fat numeric;
  v_avisos text[] := '{}';
BEGIN
  IF NOT public.fn_oficina_pode_ver_custo(p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao_custo');
  END IF;
  SELECT * INTO v_os FROM erp_os WHERE id=p_os_id AND company_id=p_company_id AND NOT COALESCE(excluida,false);
  IF v_os.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'os_nao_encontrada'); END IF;
  SELECT * INTO v_par FROM erp_oficina_parametros WHERE company_id=p_company_id;
  v_imp_prod := v_par.imposto_produtos_pct; v_imp_serv := v_par.imposto_servicos_pct;

  SELECT modo, horas INTO v_modo, v_horas FROM erp_os_comparativo_mo
   WHERE company_id=p_company_id AND os_id=p_os_id AND item_id IS NULL;
  v_modo := COALESCE(v_modo, 'patio');

  v_ch := public.fn_oficina_custo_hora(p_company_id, 12);
  v_custo_hora := COALESCE(v_par.custo_hora_manual, NULLIF(v_ch->>'custo_hora','')::numeric);

  WITH it AS (
    SELECT i.id, i.tipo, i.descricao, i.quantidade, i.produto_id, i.estoque_saida_mov_id, i.custo_unitario, i.preco,
      round(COALESCE(i.preco,0) * COALESCE(i.quantidade,0), 2) AS venda_linha,
      CASE WHEN i.tipo='peca' THEN round(COALESCE(
          (SELECT em.custo_unitario FROM erp_estoque_movimentacoes em WHERE em.id=i.estoque_saida_mov_id) * i.quantidade,
          i.custo_unitario * i.quantidade,
          (SELECT p.preco_custo_medio FROM erp_produtos p WHERE p.id=i.produto_id) * i.quantidade
        ), 2) ELSE 0 END AS compra_linha,
      CASE WHEN i.tipo<>'peca' THEN 'servico'
           WHEN (SELECT em.custo_unitario FROM erp_estoque_movimentacoes em WHERE em.id=i.estoque_saida_mov_id) IS NOT NULL THEN 'estoque_real'
           WHEN i.custo_unitario IS NOT NULL THEN 'item'
           WHEN (SELECT p.preco_custo_medio FROM erp_produtos p WHERE p.id=i.produto_id) IS NOT NULL THEN 'medio'
           ELSE 'sem_custo' END AS origem_custo,
      (SELECT jsonb_build_object('fornecedor', nr.emitente_razao, 'nf', nr.numero, 'codigo', ni.codigo_produto)
         FROM erp_nfe_recebidas_itens ni JOIN erp_nfe_recebidas nr ON nr.id=ni.nfe_recebida_id
        WHERE ni.company_id=p_company_id AND ni.produto_id=i.produto_id
        ORDER BY nr.data_emissao DESC NULLS LAST LIMIT 1) AS nf
    FROM erp_os_diagnostico_item i
    WHERE i.os_id=p_os_id AND i.company_id=p_company_id AND i.aprovado IS TRUE
  )
  SELECT
    jsonb_agg(jsonb_build_object(
      'item_id', id, 'tipo', tipo, 'descricao', descricao, 'quantidade', quantidade,
      'fornecedor', COALESCE(nf->>'fornecedor', CASE WHEN tipo='servico' THEN 'serviço próprio' END),
      'codigo', nf->>'codigo', 'nf_entrada', nf->>'nf',
      'compra', compra_linha, 'venda', venda_linha, 'diferenca', round(venda_linha - compra_linha, 2),
      'pct_planilha', CASE WHEN (compra_linha+venda_linha)>0 THEN round((venda_linha-compra_linha)/((compra_linha+venda_linha)/2.0)*100,1) END,
      'pct_previsto', CASE WHEN tipo='peca' THEN
          CASE WHEN v_par.usar_matriz_peca THEN
            (SELECT (e->>'markup')::numeric FROM jsonb_array_elements(v_par.matriz_margem_peca) e
              WHERE (e->>'ate') IS NULL OR compra_linha <= (e->>'ate')::numeric
              ORDER BY ((e->>'ate') IS NULL), NULLIF(e->>'ate','')::numeric NULLS LAST LIMIT 1)
          ELSE v_par.margem_alvo_peca_pct END END,
      'margem_venda_pct', CASE WHEN venda_linha>0 THEN round((venda_linha-compra_linha)/venda_linha*100,1) END,
      'markup_compra_pct', CASE WHEN compra_linha>0 THEN round((venda_linha-compra_linha)/compra_linha*100,1) END,
      'origem_custo', origem_custo
    ) ORDER BY tipo, descricao),
    COALESCE(sum(venda_linha) FILTER (WHERE tipo='peca'),0),
    COALESCE(sum(venda_linha) FILTER (WHERE tipo='servico'),0),
    COALESCE(sum(compra_linha),0),
    COALESCE(bool_or(origem_custo='sem_custo'),false)
  INTO v_linhas, v_vp, v_vs, v_cp, v_incompleto FROM it;

  v_desc := COALESCE(v_os.desconto_valor,0);
  v_cav := COALESCE((SELECT sum(valor) FROM erp_os_custo_avulso WHERE os_id=p_os_id AND company_id=p_company_id),0);

  IF v_modo='em_branco' THEN v_cmo := 0; v_horas := 0;
  ELSIF v_modo='manual' THEN
    v_cmo := round(COALESCE(v_horas,0) * COALESCE(v_custo_hora,0),2);
    IF COALESCE(v_horas,0)>0 AND v_custo_hora IS NULL THEN v_avisos := array_append(v_avisos,'custo_hora_nao_configurado'); END IF;
  ELSE
    SELECT COALESCE(sum(COALESCE(NULLIF(tempo_real_h,0), tempo_cronometro_h, 0)),0) INTO v_horas
      FROM erp_os_apontamento WHERE os_id=p_os_id AND company_id=p_company_id;
    v_cmo := round(v_horas * COALESCE(v_custo_hora,0),2);
    IF v_horas>0 AND v_custo_hora IS NULL THEN v_avisos := array_append(v_avisos,'custo_hora_nao_configurado'); END IF;
  END IF;

  v_venda := round(v_vp + v_vs - v_desc, 2);
  v_compra := round(v_cp + v_cav + v_cmo, 2);
  v_dif := round(v_venda - v_compra, 2);

  IF v_imp_prod IS NULL OR v_imp_serv IS NULL THEN v_avisos := array_append(v_avisos,'configure_aliquota_tributos'); v_incompleto := true; END IF;
  v_trib := round(v_vp * COALESCE(v_imp_prod,0)/100 + v_vs * COALESCE(v_imp_serv,0)/100, 2);

  WITH cr AS (
    SELECT rc.id, rc.valor, rc.bandeira, rc.cartao_parcelas,
      (SELECT COALESCE(sum(rp.valor_taxa),0) FROM erp_receber rp
        WHERE rp.company_id=p_company_id AND COALESCE(rp.eh_repasse_cartao,false)=true AND rp.origem_recebivel_id=rc.id) AS repasse
    FROM erp_receber rc
    WHERE rc.company_id=p_company_id AND rc.ref_externa_sistema IN ('os','oficina_os') AND rc.ref_externa_id=p_os_id::text
      AND COALESCE(rc.eh_repasse_cartao,false)=false AND rc.deleted_at IS NULL
      AND lower(COALESCE(rc.forma_pagamento,'')) LIKE '%cart%'
  ), est AS (
    SELECT (cr.repasse>0) AS eh_real,
      CASE WHEN cr.repasse>0 THEN cr.repasse
           ELSE round(cr.valor * COALESCE(
                  (SELECT ct.taxa_percentual FROM erp_cartao_taxa ct
                    WHERE ct.company_id=p_company_id AND COALESCE(ct.ativo,true)=true AND ct.deleted_at IS NULL
                      AND (ct.bandeira IS NULL OR cr.bandeira IS NULL OR lower(ct.bandeira)=lower(cr.bandeira))
                      AND (COALESCE(cr.cartao_parcelas,1) BETWEEN COALESCE(ct.parcelas_de,1) AND COALESCE(ct.parcelas_ate,99))
                    ORDER BY ct.parcelas_de DESC NULLS LAST LIMIT 1),
                  v_par.reserva_taxa_cartao_pct, 0)/100, 2) END AS taxa_val
    FROM cr
  )
  SELECT COALESCE(sum(taxa_val),0), count(*), COALESCE(bool_and(eh_real),false)
    INTO v_taxa, v_ncard, v_todos_real FROM est;
  v_taxa_org := CASE WHEN v_ncard=0 THEN 'sem_cartao' WHEN v_todos_real THEN 'real' ELSE 'estimada' END;
  IF v_taxa_org='estimada' AND v_par.reserva_taxa_cartao_pct IS NULL
     AND NOT EXISTS (SELECT 1 FROM erp_cartao_taxa ct WHERE ct.company_id=p_company_id AND COALESCE(ct.ativo,true) AND ct.deleted_at IS NULL)
  THEN v_avisos := array_append(v_avisos,'taxa_cartao_sem_parametro'); END IF;

  v_sobra := round(v_dif - v_trib - v_taxa, 2);
  v_margem := CASE WHEN v_venda>0 THEN round(v_sobra/v_venda*100,1) END;

  v_fat := COALESCE((SELECT sum(valor) FROM erp_receber WHERE company_id=p_company_id AND ref_externa_sistema IN ('os','oficina_os') AND ref_externa_id=p_os_id::text AND COALESCE(eh_repasse_cartao,false)=false AND deleted_at IS NULL),0);
  IF v_fat>0 AND abs(v_fat - v_venda) > 0.01 THEN v_avisos := array_append(v_avisos,'divergencia_faturado'); END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'cabecalho', jsonb_build_object('os_id',v_os.id,'numero',v_os.numero,'cliente',v_os.cliente_nome,
      'veiculo', NULLIF(btrim(concat_ws(' ', v_os.marca, v_os.modelo)),''), 'placa', v_os.placa,
      'data', COALESCE(v_os.entregue_em::date, v_os.data_execucao, v_os.data_conclusao, v_os.data_abertura),
      'status', v_os.status, 'total', v_os.total),
    'mao_obra', jsonb_build_object('modo', v_modo, 'horas', v_horas, 'custo_hora', v_custo_hora, 'custo', v_cmo, 'custo_hora_alerta', v_ch->>'alerta'),
    'linhas', COALESCE(v_linhas, '[]'::jsonb),
    'rodape', jsonb_build_object('venda_pecas',v_vp,'venda_servicos',v_vs,'desconto',v_desc,'venda',v_venda,
      'compra_pecas',v_cp,'compra_avulsos',v_cav,'compra_mao_obra',v_cmo,'compra',v_compra,'diferenca',v_dif,
      'imposto_produtos_pct',v_imp_prod,'imposto_servicos_pct',v_imp_serv,'tributos',v_trib,
      'taxa_cartao',v_taxa,'taxa_origem',v_taxa_org,'sobra_liquida',v_sobra,'margem_liquida_pct',v_margem),
    'avisos', to_jsonb(v_avisos), 'incompleto', COALESCE(v_incompleto,false)
  );
END $fn$;
REVOKE ALL ON FUNCTION public.fn_oficina_comparativo_os(uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_oficina_comparativo_os(uuid,uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_oficina_comparativo_os(uuid,uuid) TO authenticated, service_role;

-- ============================================================================
-- (4b) LEITURA · análise geral (paginada, set-based — nunca função por linha)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_oficina_comparativo_geral(
  p_company_id uuid, p_data_ini date DEFAULT NULL, p_data_fim date DEFAULT NULL,
  p_cliente text DEFAULT NULL, p_status text DEFAULT NULL, p_forma text DEFAULT NULL,
  p_mecanico uuid DEFAULT NULL, p_limite int DEFAULT 50, p_offset int DEFAULT 0)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE
  v_par record; v_custo_hora numeric; v_imp_prod numeric; v_imp_serv numeric; v_reserva numeric;
  v_lim int := LEAST(GREATEST(COALESCE(p_limite,50),1),200); v_off int := GREATEST(COALESCE(p_offset,0),0);
  v_cards jsonb; v_rows jsonb; v_total int;
BEGIN
  IF NOT public.fn_oficina_pode_ver_custo(p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao_custo');
  END IF;
  SELECT * INTO v_par FROM erp_oficina_parametros WHERE company_id=p_company_id;
  v_imp_prod := COALESCE(v_par.imposto_produtos_pct,0); v_imp_serv := COALESCE(v_par.imposto_servicos_pct,0);
  v_reserva := COALESCE(v_par.reserva_taxa_cartao_pct,0);
  v_custo_hora := COALESCE(v_par.custo_hora_manual, NULLIF(public.fn_oficina_custo_hora(p_company_id,12)->>'custo_hora','')::numeric, 0);

  CREATE TEMP TABLE _g ON COMMIT DROP AS
  SELECT o.id, o.numero, o.cliente_nome, o.status, o.placa, o.modelo,
    COALESCE(o.entregue_em::date,o.data_execucao,o.data_conclusao,o.data_abertura) AS data_os,
    COALESCE(o.desconto_valor,0) AS desconto,
    (SELECT COALESCE(sum(i.preco*i.quantidade) FILTER (WHERE i.tipo='peca'),0) FROM erp_os_diagnostico_item i WHERE i.os_id=o.id AND i.company_id=p_company_id AND i.aprovado) AS vp,
    (SELECT COALESCE(sum(i.preco*i.quantidade) FILTER (WHERE i.tipo='servico'),0) FROM erp_os_diagnostico_item i WHERE i.os_id=o.id AND i.company_id=p_company_id AND i.aprovado) AS vs,
    (SELECT COALESCE(sum(COALESCE((SELECT em.custo_unitario FROM erp_estoque_movimentacoes em WHERE em.id=i.estoque_saida_mov_id)*i.quantidade, i.custo_unitario*i.quantidade, (SELECT p.preco_custo_medio FROM erp_produtos p WHERE p.id=i.produto_id)*i.quantidade, 0)),0)
       FROM erp_os_diagnostico_item i WHERE i.os_id=o.id AND i.company_id=p_company_id AND i.aprovado AND i.tipo='peca') AS cp,
    (SELECT COALESCE(bool_or((SELECT em.custo_unitario FROM erp_estoque_movimentacoes em WHERE em.id=i.estoque_saida_mov_id) IS NULL AND i.custo_unitario IS NULL AND (SELECT p.preco_custo_medio FROM erp_produtos p WHERE p.id=i.produto_id) IS NULL),false)
       FROM erp_os_diagnostico_item i WHERE i.os_id=o.id AND i.company_id=p_company_id AND i.aprovado AND i.tipo='peca') AS sem_custo,
    (SELECT COALESCE(sum(valor),0) FROM erp_os_custo_avulso WHERE os_id=o.id AND company_id=p_company_id) AS cav,
    (SELECT modo FROM erp_os_comparativo_mo WHERE company_id=p_company_id AND os_id=o.id AND item_id IS NULL) AS modo,
    (SELECT horas FROM erp_os_comparativo_mo WHERE company_id=p_company_id AND os_id=o.id AND item_id IS NULL) AS horas_man,
    (SELECT COALESCE(sum(COALESCE(NULLIF(a.tempo_real_h,0),a.tempo_cronometro_h,0)),0) FROM erp_os_apontamento a WHERE a.os_id=o.id AND a.company_id=p_company_id) AS horas_patio,
    (SELECT COALESCE(sum(rc.valor),0) FROM erp_receber rc WHERE rc.company_id=p_company_id AND rc.ref_externa_sistema IN ('os','oficina_os') AND rc.ref_externa_id=o.id::text AND COALESCE(rc.eh_repasse_cartao,false)=false AND rc.deleted_at IS NULL AND lower(COALESCE(rc.forma_pagamento,'')) LIKE '%cart%') AS card_pago,
    (SELECT COALESCE(sum(rp.valor_taxa),0) FROM erp_receber rp JOIN erp_receber rc2 ON rc2.id=rp.origem_recebivel_id WHERE rp.company_id=p_company_id AND COALESCE(rp.eh_repasse_cartao,false)=true AND rc2.ref_externa_sistema IN ('os','oficina_os') AND rc2.ref_externa_id=o.id::text) AS taxa_real
  FROM erp_os o
  WHERE o.company_id=p_company_id AND NOT COALESCE(o.excluida,false)
    AND (p_status IS NULL OR o.status=p_status)
    AND (p_cliente IS NULL OR o.cliente_nome ILIKE '%'||p_cliente||'%')
    AND (p_data_ini IS NULL OR COALESCE(o.entregue_em::date,o.data_execucao,o.data_conclusao,o.data_abertura) >= p_data_ini)
    AND (p_data_fim IS NULL OR COALESCE(o.entregue_em::date,o.data_execucao,o.data_conclusao,o.data_abertura) <= p_data_fim)
    AND (p_mecanico IS NULL OR EXISTS (SELECT 1 FROM erp_os_mecanico m WHERE m.os_id=o.id AND m.company_id=p_company_id AND m.mecanico_id=p_mecanico))
    AND (p_forma IS NULL OR EXISTS (SELECT 1 FROM erp_receber rc WHERE rc.company_id=p_company_id AND rc.ref_externa_sistema IN ('os','oficina_os') AND rc.ref_externa_id=o.id::text AND COALESCE(rc.eh_repasse_cartao,false)=false AND rc.deleted_at IS NULL AND lower(COALESCE(rc.forma_pagamento,'')) LIKE '%'||lower(p_forma)||'%'));

  SELECT count(*) INTO v_total FROM _g;

  SELECT jsonb_build_object(
    'venda', round(COALESCE(sum(vp+vs-desconto),0),2),
    'compra', round(COALESCE(sum(cp+cav+(CASE modo WHEN 'em_branco' THEN 0 WHEN 'manual' THEN COALESCE(horas_man,0)*v_custo_hora ELSE horas_patio*v_custo_hora END)),0),2),
    'tributos', round(COALESCE(sum(vp*v_imp_prod/100+vs*v_imp_serv/100),0),2),
    'taxa_cartao', round(COALESCE(sum(CASE WHEN taxa_real>0 THEN taxa_real WHEN card_pago>0 THEN card_pago*v_reserva/100 ELSE 0 END),0),2),
    'qtd_os', count(*), 'qtd_incompletas', count(*) FILTER (WHERE sem_custo)
  ) INTO v_cards FROM _g;
  v_cards := v_cards
    || jsonb_build_object('diferenca', round((v_cards->>'venda')::numeric-(v_cards->>'compra')::numeric,2))
    || jsonb_build_object('sobra_liquida', round((v_cards->>'venda')::numeric-(v_cards->>'compra')::numeric-(v_cards->>'tributos')::numeric-(v_cards->>'taxa_cartao')::numeric,2));
  v_cards := v_cards || jsonb_build_object('margem_liquida_pct',
    CASE WHEN (v_cards->>'venda')::numeric>0 THEN round((v_cards->>'sobra_liquida')::numeric/(v_cards->>'venda')::numeric*100,1) END);

  SELECT jsonb_agg(to_jsonb(x)) INTO v_rows FROM (
    SELECT id AS os_id, numero, cliente_nome AS cliente, status, placa, modelo, data_os AS data,
      round(vp+vs-desconto,2) AS venda,
      round(cp+cav+(CASE modo WHEN 'em_branco' THEN 0 WHEN 'manual' THEN COALESCE(horas_man,0)*v_custo_hora ELSE horas_patio*v_custo_hora END),2) AS compra,
      round((vp+vs-desconto)-(cp+cav+(CASE modo WHEN 'em_branco' THEN 0 WHEN 'manual' THEN COALESCE(horas_man,0)*v_custo_hora ELSE horas_patio*v_custo_hora END)),2) AS diferenca,
      round(vp*v_imp_prod/100+vs*v_imp_serv/100,2) AS tributos,
      round(CASE WHEN taxa_real>0 THEN taxa_real WHEN card_pago>0 THEN card_pago*v_reserva/100 ELSE 0 END,2) AS taxa_cartao,
      CASE WHEN taxa_real>0 THEN 'real' WHEN card_pago>0 THEN 'estimada' ELSE 'sem_cartao' END AS taxa_origem,
      round((vp+vs-desconto)-(cp+cav+(CASE modo WHEN 'em_branco' THEN 0 WHEN 'manual' THEN COALESCE(horas_man,0)*v_custo_hora ELSE horas_patio*v_custo_hora END))
            -(vp*v_imp_prod/100+vs*v_imp_serv/100)-(CASE WHEN taxa_real>0 THEN taxa_real WHEN card_pago>0 THEN card_pago*v_reserva/100 ELSE 0 END),2) AS sobra_liquida,
      COALESCE(sem_custo,false) AS incompleto
    FROM _g ORDER BY data_os DESC NULLS LAST, numero DESC LIMIT v_lim OFFSET v_off
  ) x;

  RETURN jsonb_build_object('ok',true,'cards',v_cards,'rows',COALESCE(v_rows,'[]'::jsonb),
    'total',v_total,'limite',v_lim,'offset',v_off,'custo_hora',v_custo_hora,
    'tributos_configurados',(v_par.imposto_produtos_pct IS NOT NULL AND v_par.imposto_servicos_pct IS NOT NULL));
END $fn$;
REVOKE ALL ON FUNCTION public.fn_oficina_comparativo_geral(uuid,date,date,text,text,text,uuid,int,int) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_oficina_comparativo_geral(uuid,date,date,text,text,text,uuid,int,int) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_oficina_comparativo_geral(uuid,date,date,text,text,text,uuid,int,int) TO authenticated, service_role;

-- ============================================================================
-- (5) ESCRITA · modo/horas de mão de obra (RD-98) e parâmetros
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_oficina_comparativo_mo_set(
  p_company_id uuid, p_os_id uuid, p_item_id uuid, p_modo text, p_horas numeric)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
BEGIN
  IF NOT public.fn_oficina_pode_ver_custo(p_company_id) THEN RETURN jsonb_build_object('ok',false,'erro','sem_permissao_custo'); END IF;
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF p_modo NOT IN ('patio','manual','em_branco') THEN RETURN jsonb_build_object('ok',false,'erro','modo_invalido'); END IF;
  IF p_modo='manual' AND (p_horas IS NULL OR p_horas < 0) THEN RETURN jsonb_build_object('ok',false,'erro','informe as horas (modo manual)'); END IF;
  INSERT INTO public.erp_os_comparativo_mo (company_id, os_id, item_id, modo, horas, criado_por)
  VALUES (p_company_id, p_os_id, p_item_id, p_modo, CASE WHEN p_modo='manual' THEN p_horas END, auth.uid())
  ON CONFLICT (company_id, os_id, COALESCE(item_id, '00000000-0000-0000-0000-000000000000'::uuid))
  DO UPDATE SET modo=EXCLUDED.modo, horas=EXCLUDED.horas, editado_por=auth.uid(), editado_em=now();
  RETURN jsonb_build_object('ok',true,'os_id',p_os_id,'item_id',p_item_id,'modo',p_modo);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_oficina_comparativo_mo_set(uuid,uuid,uuid,text,numeric) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_oficina_comparativo_mo_set(uuid,uuid,uuid,text,numeric) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_oficina_comparativo_mo_set(uuid,uuid,uuid,text,numeric) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_oficina_comparativo_mo_excluir(p_company_id uuid, p_os_id uuid, p_item_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
BEGIN
  IF NOT public.fn_oficina_pode_ver_custo(p_company_id) THEN RETURN jsonb_build_object('ok',false,'erro','sem_permissao_custo'); END IF;
  PERFORM public.fn__guarda_empresa(p_company_id);
  DELETE FROM public.erp_os_comparativo_mo
   WHERE company_id=p_company_id AND os_id=p_os_id AND item_id IS NOT DISTINCT FROM p_item_id;
  RETURN jsonb_build_object('ok',true,'os_id',p_os_id,'item_id',p_item_id);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_oficina_comparativo_mo_excluir(uuid,uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_oficina_comparativo_mo_excluir(uuid,uuid,uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_oficina_comparativo_mo_excluir(uuid,uuid,uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_oficina_comparativo_params_set(
  p_company_id uuid, p_imposto_produtos numeric, p_imposto_servicos numeric,
  p_reserva_taxa_cartao numeric, p_custo_hora_manual numeric)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
BEGIN
  IF NOT public.fn_oficina_pode_ver_custo(p_company_id) THEN RETURN jsonb_build_object('ok',false,'erro','sem_permissao_custo'); END IF;
  PERFORM public.fn__guarda_empresa(p_company_id);
  INSERT INTO public.erp_oficina_parametros (company_id, imposto_produtos_pct, imposto_servicos_pct, reserva_taxa_cartao_pct, custo_hora_manual, alterado_em)
  VALUES (p_company_id, p_imposto_produtos, p_imposto_servicos, p_reserva_taxa_cartao, p_custo_hora_manual, now())
  ON CONFLICT (company_id) DO UPDATE SET
    imposto_produtos_pct = p_imposto_produtos,
    imposto_servicos_pct = p_imposto_servicos,
    reserva_taxa_cartao_pct = p_reserva_taxa_cartao,
    custo_hora_manual = p_custo_hora_manual,
    alterado_em = now();
  RETURN jsonb_build_object('ok',true,'company_id',p_company_id);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_oficina_comparativo_params_set(uuid,numeric,numeric,numeric,numeric) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_oficina_comparativo_params_set(uuid,numeric,numeric,numeric,numeric) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_oficina_comparativo_params_set(uuid,numeric,numeric,numeric,numeric) TO authenticated, service_role;

-- ============================================================================
-- (6) ajuda RD-95
-- ============================================================================
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, status)
VALUES
 ('oficina.comparativo.modo_mo','/dashboard/oficina/comparativo','Oficina','oficina','Mão de obra',
  'Como contar o custo de mão de obra desta OS: Pátio (horas do apontamento), Manual (você digita as horas) ou Em branco (sem custo de mão de obra).',
  'Define o custo de serviço no comparativo; Em branco reproduz a planilha (serviço próprio com custo 0).',
  'Pátio: 2h apontadas × custo-hora. Manual: digite 1,5h. Em branco: custo 0.',
  'Escolher Manual e não informar as horas.',1,'publicado'),
 ('oficina.comparativo.horas_mo','/dashboard/oficina/comparativo','Oficina','oficina','Horas (manual)',
  'As horas gastas no serviço, quando o modo é Manual.','Multiplicadas pelo custo-hora da empresa viram o custo de mão de obra.',
  '1,5 (uma hora e meia).','Deixar vazio no modo Manual.',2,'publicado'),
 ('oficina.comparativo.imposto_produtos','/dashboard/oficina/comparativo','Oficina','oficina','Imposto de produtos (%)',
  'Alíquota de tributos sobre a venda de peças.','Entra no cálculo de Tributos (peças × %).','8,5','Deixar vazio: o comparativo marca "configure a alíquota".',3,'publicado'),
 ('oficina.comparativo.imposto_servicos','/dashboard/oficina/comparativo','Oficina','oficina','Imposto de serviços (%)',
  'Alíquota de tributos sobre a venda de serviços.','Entra no cálculo de Tributos (serviços × %).','5','Deixar vazio: o comparativo marca "configure a alíquota".',4,'publicado'),
 ('oficina.comparativo.reserva_taxa_cartao','/dashboard/oficina/comparativo','Oficina','oficina','Reserva de taxa de cartão (%)',
  'Taxa estimada de cartão usada quando ainda não há o repasse real registrado.','Só vale como estimativa; quando o repasse chega, o comparativo usa a taxa real.','3,2','Confundir com a taxa real: a real vem do repasse, não daqui.',5,'publicado'),
 ('oficina.comparativo.custo_hora','/dashboard/oficina/comparativo','Oficina','oficina','Custo-hora manual (R$)',
  'Custo de uma hora de mão de obra. Vazio = o sistema calcula dos custos reais de GE.','Base do custo de serviço no modo Pátio/Manual.','60,00','Esquecer e ver o custo de mão de obra sair zerado.',6,'publicado'),
 ('oficina.comparativo.filtro_periodo','/dashboard/oficina/comparativo','Oficina','oficina','Período',
  'Intervalo de datas das OS na análise geral.','Limita a análise ao período escolhido.','01/11/2026 a 30/11/2026.','Inverter início e fim.',7,'publicado'),
 ('oficina.comparativo.filtro_cliente','/dashboard/oficina/comparativo','Oficina','oficina','Cliente',
  'Parte do nome do cliente para filtrar.','Mostra só as OS daquele cliente.','"Silva".','—',8,'publicado'),
 ('oficina.comparativo.filtro_status','/dashboard/oficina/comparativo','Oficina','oficina','Status',
  'Status da OS (entregue, pronta, etc.).','Filtra as OS pelo estado.','entregue','—',9,'publicado'),
 ('oficina.comparativo.filtro_forma','/dashboard/oficina/comparativo','Oficina','oficina','Forma de pagamento',
  'Forma de pagamento da OS (cartão, pix, dinheiro…).','Filtra as OS pela forma de recebimento.','cartao','—',10,'publicado'),
 ('oficina.comparativo.col_sobra','/dashboard/oficina/comparativo','Oficina','oficina','Sobra líquida',
  'Diferença menos tributos e taxa de cartão.','É o que realmente sobra da OS, em valor e %.','R$ 853,39 (53,5%).','Confundir com a Diferença (antes de tributos/taxa).',11,'publicado'),
 ('oficina.comparativo.col_pct_previsto','/dashboard/oficina/comparativo','Oficina','oficina','% previsto',
  'Percentual previsto para a peça (matriz ou margem-alvo da empresa).','Compara o aplicado com o previsto (abaixo/dentro/acima).','40%','—',12,'publicado')
ON CONFLICT (chave) DO NOTHING;

COMMIT;
