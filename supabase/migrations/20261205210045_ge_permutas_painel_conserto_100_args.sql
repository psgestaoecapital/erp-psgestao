-- CONSERTO (P0, Code: code-desenvolvedor-3) — a #7601 (20261205191045) deixou o jsonb_build_object de cada unidade do
-- fn_permuta_painel com mais de 50 pares chave/valor (>100 argumentos) e o Postgres recusa:
-- "cannot pass more than 100 arguments to a function" → a tela de Permutas mostra "Algo não carregou agora" para todos.
-- Conserto: o MESMO objeto, partido em dois jsonb_build_object unidos por || (mesmas chaves, mesmos valores, mesma ordem).
-- Nenhuma regra de cálculo muda. Sem dado de cliente.
CREATE OR REPLACE FUNCTION public.fn_permuta_painel(p_company_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_allowed uuid[]; v_out jsonb;
BEGIN
  SELECT array_agg(c) INTO v_allowed FROM unnest(COALESCE(p_company_ids, '{}')) c
   WHERE public.is_admin() OR c IN (SELECT public.get_user_company_ids());
  IF v_allowed IS NULL OR cardinality(v_allowed) = 0 THEN
    RETURN public.fn__permuta_erro('sem_acesso_empresa', 'Você não tem acesso às empresas escolhidas.',
      'Escolha outra empresa no topo da tela ou peça acesso ao responsável.');
  END IF;

  WITH h AS (
    SELECT pm.*, coalesce(ce.nome_fantasia, ce.razao_social) emp_nome,
           public.fn__permuta_unidade_rotulo(pm.id) unidade
      FROM public.hub_permuta pm JOIN public.companies ce ON ce.id = pm.company_id
     WHERE pm.company_id = ANY (v_allowed) AND pm.deleted_at IS NULL
  ), cot AS (   -- cotação de hoje e da data-base do índice do contrato: número, competência e fonte da série
    SELECT h.id, s.numero_indice num_vig, s.competencia comp_vig, s.fonte fonte_vig, b.numero_indice num_base, b.competencia comp_base
      FROM h
      LEFT JOIN LATERAL (SELECT numero_indice, competencia, fonte FROM public.indice_economico_serie
                          WHERE company_id = h.company_id AND upper(btrim(indice)) = upper(btrim(h.indice_reajuste))
                            AND competencia <= date_trunc('month', current_date)::date AND deleted_at IS NULL
                          ORDER BY competencia DESC LIMIT 1) s ON h.indice_reajuste IS NOT NULL
      LEFT JOIN LATERAL (SELECT numero_indice, competencia FROM public.indice_economico_serie
                          WHERE company_id = h.company_id AND upper(btrim(indice)) = upper(btrim(h.indice_reajuste))
                            AND competencia <= date_trunc('month', h.data_base)::date AND deleted_at IS NULL
                          ORDER BY competencia DESC LIMIT 1) b ON h.indice_reajuste IS NOT NULL AND h.data_base IS NOT NULL
  ), adi AS (
    SELECT a.permuta_id,
           sum(CASE WHEN a.tipo = 'indexado' THEN a.valor / NULLIF(public.fn__permuta_indice_num(a.company_id,
                 COALESCE(a.indice, hh.indice_reajuste), a.data_base), 0) END) un_idx,
           sum(CASE WHEN a.tipo = 'indexado' THEN a.valor END) rs_idx,
           sum(CASE WHEN a.tipo = 'fixo' THEN a.valor END) rs_fixo,
           count(*) n
      FROM public.hub_permuta_aditivo a JOIN h hh ON hh.id = a.permuta_id
     WHERE a.deleted_at IS NULL GROUP BY a.permuta_id
  ), mov AS (
    SELECT mv.permuta_id,
           sum(CASE WHEN ad.tipo = 'fixo' THEN NULL ELSE mv.valor END) pago_principal,
           sum(CASE WHEN ad.tipo = 'fixo' THEN mv.valor END) pago_fixo,
           sum(CASE WHEN ad.tipo = 'fixo' OR hh.indice_reajuste IS NULL THEN NULL ELSE
                 mv.valor / NULLIF(public.fn__permuta_indice_num(mv.company_id, hh.indice_reajuste,
                   CASE WHEN hh.regra_cotacao = 'mes_anterior' THEN (date_trunc('month', mv.data) - interval '1 month')::date
                        ELSE mv.data END), 0) END) un_pagas,
           max(mv.data) ultimo_pgto
      FROM public.hub_permuta_movimento mv JOIN h hh ON hh.id = mv.permuta_id
      LEFT JOIN public.hub_permuta_aditivo ad ON ad.id = mv.aditivo_id AND ad.deleted_at IS NULL
     WHERE mv.deleted_at IS NULL GROUP BY mv.permuta_id
  ), par AS (
    SELECT p.permuta_id,
           count(*) FILTER (WHERE NOT p.baixada AND p.vencimento < current_date) n_vencidas,
           sum(p.valor) FILTER (WHERE NOT p.baixada AND p.vencimento < current_date) v_vencidas,
           min(p.vencimento) FILTER (WHERE NOT p.baixada AND p.vencimento < current_date) venc_mais_antiga,
           count(*) FILTER (WHERE p.aditivo_id IS NULL) n_princ,
           COALESCE(sum(p.valor) FILTER (WHERE NOT p.baixada AND p.aditivo_id IS NULL), 0) princ_aberto,
           COALESCE(sum(p.valor) FILTER (WHERE p.baixada AND p.aditivo_id IS NULL), 0) princ_baixado,
           COALESCE(sum(p.valor) FILTER (WHERE NOT p.baixada AND p.aditivo_id IS NOT NULL), 0) adi_aberto
      FROM public.hub_permuta_parcela p JOIN h ON h.id = p.permuta_id
     WHERE p.deleted_at IS NULL GROUP BY p.permuta_id
  ), vin AS (
    SELECT v.permuta_id, count(*) FILTER (WHERE v.decisao = 'pendente') n_pend,
           sum(CASE WHEN v.item_tipo = 'chaves' THEN (SELECT sc.saldo_reais FROM public.fn__permuta_saldo_chaves(v.permuta_id) sc LIMIT 1)
                    ELSE v.valor END) FILTER (WHERE v.decisao = 'pendente') v_pend
      FROM public.hub_permuta_vinculo_fin v JOIN h ON h.id = v.permuta_id GROUP BY v.permuta_id
  ), calc AS (
    SELECT h.*, cot.num_vig, cot.comp_vig, cot.fonte_vig, cot.num_base, cot.comp_base,
           COALESCE(adi.n, 0) n_aditivos,
           CASE WHEN h.indice_reajuste IS NOT NULL AND COALESCE(cot.num_base, 0) > 0
                THEN round(h.valor_permuta / cot.num_base, 6) END un_principal,
           COALESCE(adi.un_idx, 0) un_aditivos, COALESCE(adi.rs_idx, 0) rs_aditivos_idx, COALESCE(adi.rs_fixo, 0) rs_fixo,
           COALESCE(mov.pago_principal, 0) pago_principal, COALESCE(mov.pago_fixo, 0) pago_fixo,
           COALESCE(mov.un_pagas, 0) un_pagas, mov.ultimo_pgto,
           COALESCE(par.n_vencidas, 0) n_vencidas, COALESCE(par.v_vencidas, 0) v_vencidas, par.venc_mais_antiga,
           COALESCE(par.n_princ, 0) n_princ, COALESCE(par.princ_aberto, 0) princ_aberto,
           COALESCE(par.princ_baixado, 0) princ_baixado, COALESCE(par.adi_aberto, 0) adi_aberto,
           COALESCE(h.valor_dinheiro, 0) > 0.005 tem_dinheiro,   -- contrato com parte em dinheiro: parcelas do principal = dinheiro
           COALESCE(vin.n_pend, 0) n_pend, COALESCE(vin.v_pend, 0) v_pend
      FROM h LEFT JOIN cot ON cot.id = h.id LEFT JOIN adi ON adi.permuta_id = h.id LEFT JOIN mov ON mov.permuta_id = h.id
      LEFT JOIN par ON par.permuta_id = h.id LEFT JOIN vin ON vin.permuta_id = h.id
  ), un AS (
    SELECT c.*,
           CASE WHEN c.un_principal IS NOT NULL THEN round(c.un_principal + c.un_aditivos, 6) END un_contrato,
           CASE WHEN c.un_principal IS NOT NULL THEN round(c.un_principal + c.un_aditivos - c.un_pagas, 6) END saldo_un,
           round(c.rs_fixo - c.pago_fixo, 2) saldo_fixo,
           -- dinheiro do principal ainda a receber: o contratado menos o baixado (nunca menos que as parcelas em aberto)
           CASE WHEN c.tem_dinheiro THEN round(GREATEST(c.valor_dinheiro - c.princ_baixado, c.princ_aberto, 0), 2) ELSE 0 END saldo_din_princ,
           c.indice_reajuste IS NOT NULL AND c.data_base IS NOT NULL
             AND (c.comp_base IS NULL OR c.comp_base <> date_trunc('month', c.data_base)::date) base_falta
      FROM calc c
  ), fin AS (
    SELECT u.*,
           CASE WHEN u.saldo_un IS NOT NULL AND COALESCE(u.num_vig, 0) > 0 THEN round(u.saldo_un * u.num_vig, 2)
                WHEN u.indice_reajuste IS NULL THEN round(u.valor_permuta - u.pago_principal, 2) END saldo_rs,
           CASE WHEN u.un_contrato IS NOT NULL AND COALESCE(u.num_vig, 0) > 0 THEN round(u.un_contrato * u.num_vig, 2)
                WHEN u.indice_reajuste IS NULL THEN round(u.valor_permuta, 2) END contrato_hoje_rs,
           round(u.saldo_din_princ + GREATEST(u.saldo_fixo, 0), 2) saldo_dinheiro
      FROM un u
  ), anos AS (   -- a receber por ano, separado em imóvel e dinheiro; a soma dos anos = saldo a receber
    SELECT x.permuta_id, x.ano, round(sum(x.valor) FILTER (WHERE x.forma = 'imovel'), 2) imovel,
           round(sum(x.valor) FILTER (WHERE x.forma = 'dinheiro'), 2) dinheiro, round(sum(x.valor), 2) valor
      FROM (
      -- parcelas do principal em aberto, pelo vencimento: dinheiro (contrato com parte em dinheiro) ou imóvel
      SELECT p.permuta_id, extract(year FROM p.vencimento)::int::text ano, p.valor,
             CASE WHEN fin.tem_dinheiro THEN 'dinheiro' ELSE 'imovel' END forma
        FROM public.hub_permuta_parcela p JOIN fin ON fin.id = p.permuta_id
       WHERE p.deleted_at IS NULL AND NOT p.baixada AND p.aditivo_id IS NULL
      UNION ALL   -- parcelas de aditivo em aberto, pelo vencimento: dinheiro
      SELECT p.permuta_id, extract(year FROM p.vencimento)::int::text, p.valor, 'dinheiro'
        FROM public.hub_permuta_parcela p JOIN fin ON fin.id = p.permuta_id
       WHERE p.deleted_at IS NULL AND NOT p.baixada AND p.aditivo_id IS NOT NULL
      UNION ALL   -- imóvel: o saldo (ou o que as parcelas não cobrem) entra no ano das chaves
      SELECT fin.id, COALESCE(extract(year FROM fin.data_prevista_chaves)::int::text, 'sem_data'),
             COALESCE(fin.saldo_rs, 0) - CASE WHEN fin.tem_dinheiro THEN 0 ELSE fin.princ_aberto END, 'imovel'
        FROM fin WHERE COALESCE(fin.saldo_rs, 0) - CASE WHEN fin.tem_dinheiro THEN 0 ELSE fin.princ_aberto END > 0.005
      UNION ALL   -- dinheiro do principal sem parcela lançada: entra no ano das chaves
      SELECT fin.id, COALESCE(extract(year FROM fin.data_prevista_chaves)::int::text, 'sem_data'),
             fin.saldo_din_princ - fin.princ_aberto, 'dinheiro'
        FROM fin WHERE fin.tem_dinheiro AND fin.saldo_din_princ - fin.princ_aberto > 0.005
      UNION ALL   -- aditivo fixo em aberto sem parcela lançada: entra no ano das chaves
      SELECT fin.id, COALESCE(extract(year FROM fin.data_prevista_chaves)::int::text, 'sem_data'),
             fin.saldo_fixo - fin.adi_aberto, 'dinheiro'
        FROM fin WHERE fin.saldo_fixo - fin.adi_aberto > 0.005
    ) x GROUP BY x.permuta_id, x.ano
  ), cards AS (
    SELECT f.*, round(COALESCE(f.saldo_rs, 0) + f.saldo_dinheiro, 2) saldo_total,
           (SELECT jsonb_object_agg(a.ano, a.valor ORDER BY a.ano) FROM anos a WHERE a.permuta_id = f.id) por_ano,
           (SELECT jsonb_object_agg(a.ano, jsonb_build_object('imovel', COALESCE(a.imovel, 0), 'dinheiro', COALESCE(a.dinheiro, 0)) ORDER BY a.ano)
              FROM anos a WHERE a.permuta_id = f.id) por_ano_det,
           (SELECT jsonb_agg(jsonb_build_object('papel', pt.papel, 'nome', pt.nome, 'documento', pt.documento, 'contato', pt.contato)
                              ORDER BY pt.criado_em)
              FROM public.hub_permuta_parte pt WHERE pt.permuta_id = f.id AND pt.deleted_at IS NULL) partes
      FROM fin f
  )
  SELECT jsonb_build_object('ok', true, 'hoje', current_date,
    'kpis', jsonb_build_object(
      'contratos_ativos',   count(*) FILTER (WHERE saldo_total > 0.005),
      'contratos',          count(*),
      'valor_contratado_hoje', round(COALESCE(sum(COALESCE(contrato_hoje_rs, 0) + rs_fixo + CASE WHEN tem_dinheiro THEN valor_dinheiro ELSE 0 END), 0), 2),
      'recebido',           round(COALESCE(sum(pago_principal + pago_fixo + CASE WHEN tem_dinheiro THEN princ_baixado ELSE 0 END), 0), 2),
      'saldo_a_receber',    round(COALESCE(sum(saldo_total), 0), 2),
      'saldo_imovel',       round(COALESCE(sum(COALESCE(saldo_rs, 0)), 0), 2),
      'saldo_dinheiro',     round(COALESCE(sum(saldo_dinheiro), 0), 2),
      'aguardando_financeiro', COALESCE(sum(n_pend), 0),
      'aguardando_financeiro_valor', round(COALESCE(sum(v_pend), 0), 2),
      'parcelas_vencidas',  COALESCE(sum(n_vencidas), 0),
      'parcelas_vencidas_valor', round(COALESCE(sum(v_vencidas), 0), 2),
      'a_receber_por_ano',  COALESCE((SELECT jsonb_object_agg(z.ano, z.valor ORDER BY z.ano) FROM
                              (SELECT a.ano, round(sum(a.valor), 2) valor FROM anos a GROUP BY a.ano) z), '{}'::jsonb),
      'a_receber_por_ano_detalhe', COALESCE((SELECT jsonb_object_agg(z.ano, jsonb_build_object('imovel', z.imovel, 'dinheiro', z.dinheiro) ORDER BY z.ano) FROM
                              (SELECT a.ano, round(COALESCE(sum(a.imovel), 0), 2) imovel, round(COALESCE(sum(a.dinheiro), 0), 2) dinheiro
                                 FROM anos a GROUP BY a.ano) z), '{}'::jsonb),
      'indices_faltando',   COALESCE((SELECT jsonb_agg(jsonb_build_object('indice', z.indice, 'competencia', z.comp, 'unidades', z.n) ORDER BY z.indice, z.comp)
                              FROM (SELECT c2.indice_reajuste indice, date_trunc('month', c2.data_base)::date comp, count(*) n
                                      FROM cards c2 WHERE c2.base_falta GROUP BY 1, 2) z), '[]'::jsonb)),
    'unidades', COALESCE(jsonb_agg(jsonb_build_object(
      'id', id, 'company_id', company_id, 'empresa', emp_nome, 'unidade', unidade, 'ativo_descr', ativo_descr,
      'edificio', unidade_edificio, 'tipo', unidade_tipo, 'numero', unidade_numero, 'box', unidade_box,
      'contratante', contratante, 'partes', COALESCE(partes, '[]'::jsonb), 'tipo_contrato', tipo_contrato,
      'indice', indice_reajuste, 'data_base', data_base, 'regra_cotacao', regra_cotacao,
      'cotacao_base', num_base, 'cotacao_hoje', num_vig, 'cotacao_competencia', comp_vig, 'cotacao_fonte', fonte_vig,
      'indice_base_competencia', comp_base, 'indice_base_falta', base_falta,
      'contrato_unidades', un_contrato, 'contrato_principal_unidades', un_principal,
      'contrato_base_rs', round(valor_permuta + rs_aditivos_idx, 2), 'contrato_hoje_rs', contrato_hoje_rs,
      'valor_imovel', round(valor_permuta + rs_aditivos_idx, 2),
      'valor_dinheiro', CASE WHEN tem_dinheiro THEN round(valor_dinheiro, 2) ELSE 0 END,
      'valor_contrato_total', round(valor_permuta + rs_aditivos_idx + CASE WHEN tem_dinheiro THEN valor_dinheiro ELSE 0 END, 2),
      'parcelas_dinheiro', CASE WHEN tem_dinheiro THEN n_princ ELSE 0 END,
      'dinheiro_recebido', CASE WHEN tem_dinheiro THEN round(princ_baixado, 2) ELSE 0 END,
      'pago_rs', round(pago_principal, 2), 'pago_unidades', round(un_pagas, 6), 'ultimo_pagamento', ultimo_pgto,
      'saldo_unidades', saldo_un, 'saldo_rs', saldo_rs,
      'saldo_imovel', COALESCE(saldo_rs, 0), 'saldo_dinheiro', saldo_dinheiro, 'saldo_total', saldo_total
      ) || jsonb_build_object(
      'aditivos', n_aditivos, 'aditivos_fixos_rs', round(rs_fixo, 2), 'aditivos_fixos_pagos', round(pago_fixo, 2),
      'aditivos_fixos_saldo', saldo_fixo,
      'pct_pago', CASE WHEN COALESCE(un_contrato, 0) > 0 THEN least(100, round(100 * un_pagas / un_contrato, 1))
                       WHEN indice_reajuste IS NULL AND valor_permuta > 0 THEN least(100, round(100 * pago_principal / valor_permuta, 1))
                       ELSE 0 END,
      'a_receber_por_ano', COALESCE(por_ano, '{}'::jsonb),
      'a_receber_por_ano_detalhe', COALESCE(por_ano_det, '{}'::jsonb),
      'parcelas_vencidas', n_vencidas, 'parcelas_vencidas_valor', round(v_vencidas, 2), 'vencida_desde', venc_mais_antiga,
      'aguardando_financeiro', n_pend, 'aguardando_financeiro_valor', round(v_pend, 2),
      'data_prevista_chaves', data_prevista_chaves,
      'dias_para_chaves', CASE WHEN data_prevista_chaves IS NOT NULL THEN data_prevista_chaves - current_date END,
      'lado_chaves', lado_chaves,
      'quitado', saldo_total <= 0.005)
      ORDER BY emp_nome, unidade_edificio NULLS LAST, unidade_numero NULLS LAST, ativo_descr), '[]'::jsonb))
    INTO v_out
  FROM cards;
  RETURN v_out;
END $function$;

REVOKE ALL ON FUNCTION public.fn_permuta_painel(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_painel(uuid[]) TO authenticated, service_role;
