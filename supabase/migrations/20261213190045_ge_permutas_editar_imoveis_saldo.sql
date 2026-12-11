-- Permutas · pedidos da Tryo (Eduarda, CEO 11/12 17:28):
--  1) "só o saldo que não está aparecendo": contrato com índice (CUB-SC) sem a série lançada mostrava saldo vazio e
--     "quitado". Agora o painel cai no saldo NOMINAL em R$ (contrato + aditivos indexados − pago) e marca
--     saldo_sem_indice = true, para a tela avisar "sem correção pelo índice". Nunca mais 0 / quitado por falta de índice.
--  2) "errei um lançamento de abatimento, botão para edição": fn_permuta_movimento_editar.
--  3) "aqui tem a opção apenas de excluir as parcelas, adicionar um botão para editar": fn_permuta_parcela_editar.
--  4) "adicionar mais [imóveis] dentro do mesmo controle": fn_permuta_imovel_salvar / fn_permuta_imovel_excluir sobre a
--     hub_permuta_unidade (N imóveis por contrato, a tabela já existe). Opcional "somar ao valor do contrato": soma o
--     valor do imóvel ao valor da permuta e guarda quanto somou (valor_somado_contrato) para editar/excluir desfazer
--     exatamente. Os abatimentos continuam no MESMO saldo do contrato (a Tryo não abate por apartamento).
-- Edição só enquanto o item NÃO foi decidido no financeiro (vínculo pendente); decidido → desfazer a decisão antes.
-- Toda edição fica em audit_log_global (antes × depois). Aditiva + CREATE OR REPLACE do painel (corpo vivo conferido
-- por md5 = 20261207120000, só 3 trechos mudam).

ALTER TABLE public.hub_permuta_unidade ADD COLUMN IF NOT EXISTS valor_somado_contrato numeric(15,2) NOT NULL DEFAULT 0;
COMMENT ON COLUMN public.hub_permuta_unidade.valor_somado_contrato IS
  'Quanto deste imóvel foi somado ao valor da permuta (hub_permuta.valor_permuta) ao incluir/editar; editar/excluir desfaz exatamente.';

-- ── editar movimento (abatimento) ───────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_permuta_movimento_editar(
  p_id uuid, p_tipo text, p_data date, p_valor numeric, p_num_nota text DEFAULT NULL, p_historico text DEFAULT NULL,
  p_competencia date DEFAULT NULL, p_obs text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $fn$
DECLARE m public.hub_permuta_movimento%ROWTYPE; v_dec text; v_antes jsonb; v_depois jsonb;
BEGIN
  SELECT * INTO m FROM public.hub_permuta_movimento WHERE id = p_id AND deleted_at IS NULL;
  IF m.id IS NULL THEN
    RETURN public.fn__permuta_erro('movimento_nao_encontrado', 'Este lançamento não existe mais (foi excluído).', 'Atualize a tela.');
  END IF;
  PERFORM public.fn__guarda_empresa(m.company_id);
  IF p_tipo IS NULL OR p_tipo NOT IN ('material','servico','dinheiro','imovel') THEN
    RETURN public.fn__permuta_erro('tipo_invalido', 'Tipo de lançamento inválido.', 'Escolha material, serviço, dinheiro ou imóvel.');
  END IF;
  IF p_valor IS NULL OR p_valor <= 0 THEN
    RETURN public.fn__permuta_erro('valor_invalido', 'O valor precisa ser maior que zero.', 'Corrija o valor. Para tirar o lançamento, use Excluir.');
  END IF;
  IF p_data IS NULL THEN
    RETURN public.fn__permuta_erro('data_obrigatoria', 'Falta a data do lançamento.', 'Informe a data.');
  END IF;
  SELECT decisao INTO v_dec FROM public.hub_permuta_vinculo_fin WHERE item_tipo = 'movimento' AND item_id = m.id;
  IF v_dec IS NOT NULL AND v_dec <> 'pendente' THEN
    RETURN public.fn__permuta_erro('ja_decidido_financeiro', 'Este lançamento já foi decidido no financeiro.',
      'Na coluna Financeiro da ficha, use Desfazer e depois edite.');
  END IF;
  IF NULLIF(btrim(p_num_nota),'') IS NOT NULL AND EXISTS (SELECT 1 FROM public.hub_permuta_movimento
       WHERE permuta_id = m.permuta_id AND id <> m.id AND deleted_at IS NULL
         AND lower(btrim(num_nota)) = lower(btrim(p_num_nota))
         AND COALESCE(lower(btrim(cnpj_emissor)),'') = COALESCE(lower(btrim(m.cnpj_emissor)),'')) THEN
    RETURN public.fn__permuta_erro('nota_ja_lancada', 'Essa nota já está lançada em outro movimento deste contrato.',
      'Confira o número da nota: a mesma nota não abate duas vezes.');
  END IF;
  v_antes := jsonb_build_object('tipo', m.tipo, 'data', m.data, 'valor', m.valor, 'num_nota', m.num_nota,
                                'historico', m.historico, 'competencia', m.competencia, 'obs', m.obs);
  UPDATE public.hub_permuta_movimento
     SET tipo = p_tipo, data = p_data, valor = round(p_valor, 2),
         num_nota = NULLIF(btrim(p_num_nota),''), historico = NULLIF(btrim(p_historico),''),
         competencia = COALESCE(p_competencia, competencia), obs = COALESCE(NULLIF(btrim(p_obs),''), obs)
   WHERE id = m.id;
  UPDATE public.hub_permuta_vinculo_fin SET valor = round(p_valor, 2)
   WHERE item_tipo = 'movimento' AND item_id = m.id AND decisao = 'pendente';
  v_depois := jsonb_build_object('tipo', p_tipo, 'data', p_data, 'valor', round(p_valor, 2), 'num_nota', NULLIF(btrim(p_num_nota),''),
                                 'historico', NULLIF(btrim(p_historico),''), 'competencia', COALESCE(p_competencia, m.competencia));
  INSERT INTO public.audit_log_global (company_id, user_id, tabela, registro_id, acao, valor_anterior, valor_novo)
  VALUES (m.company_id, auth.uid(), 'hub_permuta_movimento', m.id::text, 'editar', v_antes, v_depois);
  RETURN jsonb_build_object('ok', true, 'id', m.id, 'permuta_id', m.permuta_id);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_permuta_movimento_editar(uuid, text, date, numeric, text, text, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_movimento_editar(uuid, text, date, numeric, text, text, date, text) TO authenticated, service_role;

-- ── editar parcela do cronograma ────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_permuta_parcela_editar(
  p_id uuid, p_tipo text, p_vencimento date, p_valor numeric, p_numero integer DEFAULT NULL, p_descricao text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $fn$
DECLARE p public.hub_permuta_parcela%ROWTYPE; v_dec text; v_tipo text;
BEGIN
  SELECT * INTO p FROM public.hub_permuta_parcela WHERE id = p_id AND deleted_at IS NULL;
  IF p.id IS NULL THEN
    RETURN public.fn__permuta_erro('parcela_nao_encontrada', 'Esta parcela não existe mais (foi excluída).', 'Atualize a tela.');
  END IF;
  PERFORM public.fn__guarda_empresa(p.company_id);
  IF p_vencimento IS NULL THEN
    RETURN public.fn__permuta_erro('vencimento_obrigatorio', 'Falta o vencimento da parcela.', 'Informe a data de vencimento.');
  END IF;
  IF p_valor IS NULL OR p_valor < 0 THEN
    RETURN public.fn__permuta_erro('valor_invalido', 'O valor da parcela não pode ser negativo nem vazio.', 'Corrija o valor.');
  END IF;
  v_tipo := lower(btrim(COALESCE(p_tipo, p.tipo)));
  IF v_tipo NOT IN ('entrada','mensal','balao','chaves','outro') THEN v_tipo := 'outro'; END IF;
  SELECT decisao INTO v_dec FROM public.hub_permuta_vinculo_fin WHERE item_tipo = 'parcela' AND item_id = p.id;
  IF v_dec IS NOT NULL AND v_dec <> 'pendente' AND (round(p_valor, 2) <> p.valor OR p_vencimento <> p.vencimento) THEN
    RETURN public.fn__permuta_erro('ja_decidido_financeiro', 'Esta parcela já foi decidida no financeiro: valor e vencimento ficam travados.',
      'Na coluna Financeiro da ficha, use Desfazer e depois edite. Tipo e descrição podem ser editados já.');
  END IF;
  UPDATE public.hub_permuta_parcela
     SET tipo = v_tipo, numero = p_numero, descricao = NULLIF(btrim(p_descricao),''),
         vencimento = p_vencimento, valor = round(p_valor, 2), atualizado_em = now()
   WHERE id = p.id;
  UPDATE public.hub_permuta_vinculo_fin SET valor = round(p_valor, 2)
   WHERE item_tipo = 'parcela' AND item_id = p.id AND decisao = 'pendente';
  INSERT INTO public.audit_log_global (company_id, user_id, tabela, registro_id, acao, valor_anterior, valor_novo)
  VALUES (p.company_id, auth.uid(), 'hub_permuta_parcela', p.id::text, 'editar',
    jsonb_build_object('tipo', p.tipo, 'numero', p.numero, 'descricao', p.descricao, 'vencimento', p.vencimento, 'valor', p.valor),
    jsonb_build_object('tipo', v_tipo, 'numero', p_numero, 'descricao', NULLIF(btrim(p_descricao),''), 'vencimento', p_vencimento, 'valor', round(p_valor, 2)));
  RETURN jsonb_build_object('ok', true, 'id', p.id, 'permuta_id', p.permuta_id);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_permuta_parcela_editar(uuid, text, date, numeric, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_parcela_editar(uuid, text, date, numeric, integer, text) TO authenticated, service_role;

-- ── imóveis do contrato (N por permuta) ─────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_permuta_imovel_salvar(
  p_permuta_id uuid, p_id uuid, p_edificio text, p_unidade text, p_vagas text DEFAULT NULL, p_area numeric DEFAULT NULL,
  p_valor numeric DEFAULT NULL, p_entrega date DEFAULT NULL, p_observacao text DEFAULT NULL, p_somar boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $fn$
DECLARE h public.hub_permuta%ROWTYPE; u public.hub_permuta_unidade%ROWTYPE; v_somar numeric; v_delta numeric; v_id uuid;
BEGIN
  SELECT * INTO h FROM public.hub_permuta WHERE id = p_permuta_id AND deleted_at IS NULL;
  IF h.id IS NULL THEN
    RETURN public.fn__permuta_erro('permuta_nao_encontrada', 'Esta permuta não existe mais (foi excluída).', 'Volte para a lista e atualize a tela.');
  END IF;
  PERFORM public.fn__guarda_empresa(h.company_id);
  IF COALESCE(btrim(p_unidade),'') = '' AND COALESCE(btrim(p_edificio),'') = '' THEN
    RETURN public.fn__permuta_erro('imovel_vazio', 'Falta dizer qual é o imóvel.', 'Preencha o edifício ou a unidade (ex.: Apto 1102).');
  END IF;
  IF p_valor IS NOT NULL AND p_valor < 0 THEN
    RETURN public.fn__permuta_erro('valor_invalido', 'O valor do imóvel não pode ser negativo.', 'Corrija o valor.');
  END IF;
  IF p_area IS NOT NULL AND p_area < 0 THEN
    RETURN public.fn__permuta_erro('area_invalida', 'A área não pode ser negativa.', 'Corrija a área.');
  END IF;
  v_somar := CASE WHEN COALESCE(p_somar, false) THEN round(COALESCE(p_valor, 0), 2) ELSE 0 END;
  IF p_id IS NOT NULL THEN
    SELECT * INTO u FROM public.hub_permuta_unidade WHERE id = p_id AND permuta_id = h.id AND deleted_at IS NULL;
    IF u.id IS NULL THEN
      RETURN public.fn__permuta_erro('imovel_nao_encontrado', 'Este imóvel não está mais no contrato.', 'Atualize a tela.');
    END IF;
  END IF;
  v_delta := v_somar - COALESCE(u.valor_somado_contrato, 0);
  IF COALESCE(h.valor_permuta, 0) + v_delta < 0 THEN
    RETURN public.fn__permuta_erro('valor_contrato_negativo', 'O valor do contrato ficaria negativo.', 'Confira o valor do imóvel e o valor da permuta.');
  END IF;
  IF u.id IS NULL THEN
    INSERT INTO public.hub_permuta_unidade (company_id, permuta_id, edificio, unidade, vagas, area_privativa_m2, valor,
      entrega_prevista, observacao, valor_somado_contrato, criado_por)
    VALUES (h.company_id, h.id, NULLIF(btrim(p_edificio),''), NULLIF(btrim(p_unidade),''), NULLIF(btrim(p_vagas),''), p_area,
      p_valor, p_entrega, NULLIF(btrim(p_observacao),''), v_somar, auth.uid())
    RETURNING id INTO v_id;
  ELSE
    v_id := u.id;
    UPDATE public.hub_permuta_unidade
       SET edificio = NULLIF(btrim(p_edificio),''), unidade = NULLIF(btrim(p_unidade),''), vagas = NULLIF(btrim(p_vagas),''),
           area_privativa_m2 = p_area, valor = p_valor, entrega_prevista = p_entrega, observacao = NULLIF(btrim(p_observacao),''),
           valor_somado_contrato = v_somar, atualizado_em = now()
     WHERE id = u.id;
  END IF;
  IF v_delta <> 0 THEN
    UPDATE public.hub_permuta SET valor_permuta = round(COALESCE(valor_permuta, 0) + v_delta, 2), atualizado_em = now() WHERE id = h.id;
  END IF;
  INSERT INTO public.audit_log_global (company_id, user_id, tabela, registro_id, acao, valor_anterior, valor_novo)
  VALUES (h.company_id, auth.uid(), 'hub_permuta_unidade', v_id::text, CASE WHEN u.id IS NULL THEN 'incluir' ELSE 'editar' END,
    CASE WHEN u.id IS NOT NULL THEN jsonb_build_object('edificio', u.edificio, 'unidade', u.unidade, 'valor', u.valor,
      'valor_somado_contrato', u.valor_somado_contrato, 'valor_permuta', h.valor_permuta) END,
    jsonb_build_object('edificio', NULLIF(btrim(p_edificio),''), 'unidade', NULLIF(btrim(p_unidade),''), 'valor', p_valor,
      'valor_somado_contrato', v_somar, 'valor_permuta', round(COALESCE(h.valor_permuta, 0) + v_delta, 2)));
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'valor_permuta', round(COALESCE(h.valor_permuta, 0) + v_delta, 2), 'delta_contrato', v_delta);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_permuta_imovel_salvar(uuid, uuid, text, text, text, numeric, numeric, date, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_imovel_salvar(uuid, uuid, text, text, text, numeric, numeric, date, text, boolean) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_permuta_imovel_excluir(p_id uuid, p_motivo text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $fn$
DECLARE u public.hub_permuta_unidade%ROWTYPE; v_vp numeric;
BEGIN
  SELECT * INTO u FROM public.hub_permuta_unidade WHERE id = p_id AND deleted_at IS NULL;
  IF u.id IS NULL THEN
    RETURN public.fn__permuta_erro('imovel_nao_encontrado', 'Este imóvel não está mais no contrato.', 'Atualize a tela.');
  END IF;
  PERFORM public.fn__guarda_empresa(u.company_id);
  UPDATE public.hub_permuta_unidade SET deleted_at = now(), deleted_by = auth.uid(), delete_motivo = NULLIF(btrim(p_motivo),'')
   WHERE id = u.id;
  IF u.valor_somado_contrato <> 0 THEN
    UPDATE public.hub_permuta SET valor_permuta = round(GREATEST(COALESCE(valor_permuta, 0) - u.valor_somado_contrato, 0), 2), atualizado_em = now()
     WHERE id = u.permuta_id RETURNING valor_permuta INTO v_vp;
  END IF;
  INSERT INTO public.audit_log_global (company_id, user_id, tabela, registro_id, acao, valor_anterior, valor_novo)
  VALUES (u.company_id, auth.uid(), 'hub_permuta_unidade', u.id::text, 'excluir',
    jsonb_build_object('edificio', u.edificio, 'unidade', u.unidade, 'valor', u.valor, 'valor_somado_contrato', u.valor_somado_contrato),
    jsonb_build_object('motivo', NULLIF(btrim(p_motivo),''), 'valor_permuta', v_vp));
  RETURN jsonb_build_object('ok', true, 'permuta_id', u.permuta_id);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_permuta_imovel_excluir(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_imovel_excluir(uuid, text) TO authenticated, service_role;

-- ── painel: saldo nominal quando falta a série do índice (corpo vivo + 3 trechos) ─────────────────────────────────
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
                WHEN u.indice_reajuste IS NULL THEN round(u.valor_permuta - u.pago_principal, 2)
                -- sem a série do índice (base ou vigente): saldo nominal em R$, marcado "sem correção" (nunca 0 / "quitado")
                ELSE round(u.valor_permuta + u.rs_aditivos_idx - u.pago_principal, 2) END saldo_rs,
           (u.indice_reajuste IS NOT NULL AND NOT (u.saldo_un IS NOT NULL AND COALESCE(u.num_vig, 0) > 0)) saldo_sem_indice,
           CASE WHEN u.un_contrato IS NOT NULL AND COALESCE(u.num_vig, 0) > 0 THEN round(u.un_contrato * u.num_vig, 2)
                WHEN u.indice_reajuste IS NULL THEN round(u.valor_permuta, 2)
                ELSE round(u.valor_permuta + u.rs_aditivos_idx, 2) END contrato_hoje_rs,
           round(u.saldo_din_princ + GREATEST(u.saldo_fixo, 0), 2) saldo_dinheiro
      FROM un u
  ), anos AS (   -- a receber por ano, separado em imóvel e dinheiro; a soma dos anos = saldo a receber
    SELECT x.permuta_id, x.ano, round(sum(x.valor) FILTER (WHERE x.forma = 'imovel'), 2) imovel,
           round(sum(x.valor) FILTER (WHERE x.forma = 'dinheiro'), 2) dinheiro, round(sum(x.valor), 2) valor
      FROM (
      -- parcelas do principal em aberto, pelo vencimento: dinheiro (contrato com parte em dinheiro) ou imóvel
      SELECT p.permuta_id, COALESCE(extract(year FROM p.vencimento)::int::text, 'sem_data') ano, p.valor,
             CASE WHEN fin.tem_dinheiro THEN 'dinheiro' ELSE 'imovel' END forma
        FROM public.hub_permuta_parcela p JOIN fin ON fin.id = p.permuta_id
       WHERE p.deleted_at IS NULL AND NOT p.baixada AND p.aditivo_id IS NULL
      UNION ALL   -- parcelas de aditivo em aberto, pelo vencimento: dinheiro
      SELECT p.permuta_id, COALESCE(extract(year FROM p.vencimento)::int::text, 'sem_data'), p.valor, 'dinheiro'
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
                       WHEN valor_permuta + rs_aditivos_idx > 0 THEN least(100, round(100 * pago_principal / (valor_permuta + rs_aditivos_idx), 1))
                       ELSE 0 END,
      'saldo_sem_indice', saldo_sem_indice,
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

-- ── ajuda RD-95 ("?") dos novos campos e botões ─────────────────────────────────────────────────────────────────
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'gestao_empresarial', 'publicado'
FROM (VALUES
 ('ge.permutas.mov_editar', 'Lançamentos', 'Editar lançamento',
  'Toque no lápis do lançamento, corrija tipo, data, valor, nº da nota ou descrição e salve.',
  'Corrige um abatimento lançado errado sem precisar excluir e lançar de novo. O saldo do contrato é recalculado na hora e a correção fica registrada (antes e depois) no histórico.',
  'Lançou R$ 15.100,00 e era R$ 1.510,00: edite o valor e o saldo volta ao certo.',
  'Tentar editar um lançamento já enviado ao financeiro: primeiro use Desfazer na coluna Financeiro da ficha, depois edite.',
  520, '/dashboard/gestao-empresarial/permutas'),
 ('ge.permutas.cronograma.editar', 'Cronograma', 'Editar parcela',
  'Toque no lápis da parcela, corrija tipo, vencimento, valor ou descrição e salve.',
  'Ajusta uma parcela do cronograma sem excluir. A correção fica registrada no histórico.',
  'A 3ª mensal vence dia 10 e não dia 5: edite o vencimento.',
  'Parcela já decidida no financeiro tem valor e vencimento travados: desfaça a decisão na ficha antes.',
  521, '/dashboard/gestao-empresarial/permutas'),
 ('ge.permutas.imoveis', 'Imóveis do contrato', 'Imóveis do contrato',
  'Use "+ Incluir imóvel" para cada apartamento, sala, box ou lote recebido no mesmo contrato.',
  'Guarda todos os imóveis da mesma permuta num só controle. Os pagamentos e abatimentos continuam abatendo o saldo do contrato inteiro (não por apartamento).',
  'Contrato com a construtora com Apto 1101, Apto 1102 e Box 54: três linhas aqui, um só saldo.',
  'Criar uma permuta nova para cada apartamento quando o abatimento é do contrato todo: o saldo fica partido e não fecha.',
  522, '/dashboard/gestao-empresarial/permutas'),
 ('ge.permutas.imovel.unidade', 'Imóveis do contrato', 'Edifício e unidade',
  'Nome do edifício e a unidade (apto, sala, box, lote). Pelo menos um dos dois.',
  'Identifica o imóvel no fichário, na impressão e no histórico.',
  'Edifício Gaia 53 · Apto 1102',
  'Colocar o valor no nome; o valor tem campo próprio.',
  523, '/dashboard/gestao-empresarial/permutas'),
 ('ge.permutas.imovel.valor', 'Imóveis do contrato', 'Valor do imóvel (R$)',
  'Valor do imóvel neste contrato, em reais.',
  'Mostra quanto cada imóvel representa no contrato e, se marcar "Somar ao valor do contrato", aumenta o valor da permuta.',
  'R$ 612.958,11',
  'Somar um imóvel que já estava dentro do valor do contrato: o saldo dobra. Só some quando o imóvel é novo no controle.',
  524, '/dashboard/gestao-empresarial/permutas'),
 ('ge.permutas.imovel.somar', 'Imóveis do contrato', 'Somar ao valor do contrato',
  'Marque quando este imóvel AUMENTA o valor da permuta (imóvel novo no mesmo controle). Desmarque quando o valor dele já está dentro do valor do contrato.',
  'Ao marcar, o valor do imóvel soma no valor da permuta e no saldo. Ao editar ou excluir, o sistema desfaz exatamente o que somou.',
  'Contrato de R$ 520.000 + novo apto de R$ 300.000 marcado → contrato R$ 820.000.',
  'Em contrato corrigido por índice, o valor somado entra na mesma data-base do contrato; se o imóvel tem data-base própria, lance como aditivo indexado.',
  525, '/dashboard/gestao-empresarial/permutas'),
 ('ge.permutas.imovel.detalhes', 'Imóveis do contrato', 'Vagas, área e entrega',
  'Opcional: vagas/box, área privativa em m² e a entrega prevista deste imóvel.',
  'Completa o fichário do imóvel para conferência com o contrato.',
  '1 vaga · 98,50 m² · entrega 30/08/2027',
  'Deixar a entrega vazia quando o contrato já diz a data.',
  526, '/dashboard/gestao-empresarial/permutas'),
 ('ge.permutas.saldo_sem_indice', 'Ficha', 'Saldo sem correção pelo índice',
  'Lance a série do índice do contrato em Índices (o mês da data-base e os meses seguintes).',
  'Sem a série do índice o sistema mostra o saldo em R$ sem correção (contrato − pago), para você não ver saldo zerado nem "quitado". Com o índice lançado, o saldo passa a ser corrigido sozinho.',
  'Contrato em CUB-SC de dez/2023 sem CUB-SC lançado: saldo R$ 70.875,67 "sem correção".',
  'Tratar o saldo sem correção como o valor final: ele ainda não tem o reajuste do índice.',
  527, '/dashboard/gestao-empresarial/permutas')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
