-- ============================================================================
-- feat(financeiro · mútuo V2.1): despesa paga por conta de outra empresa do grupo
-- Decisões do CEO / Eng. Chefe (09/12): "despesa paga por conta vira mútuo e o caixa não muda" — opção 🅱️:
-- a forma contábil correta é "A empresta, B paga".
--   • Em A (quem pagou): o título pago SÓ troca a categoria para MUT.REC (e passa a apontar para o mútuo).
--     Valor, status, datas, conta, baixas e conciliação ficam iguais.
--   • Em B (dona da despesa): nasce um PAR que se anula, no dia em que A pagou, sem conta bancária:
--       - a despesa paga, na categoria escolhida de B, competência = a do título original (entra na DRE de B);
--       - a entrada "empréstimo recebido de <A>" (MUT.PAG, ligada ao mútuo, fora da DRE).
--     Os dois têm a mesma marca (mutuo_compensacao_id = id da liberação): nascem juntos e se desfazem juntos;
--     um nunca existe sem o outro (gatilho adiado confere no fim da transação).
--   • O saldo a devolver de B para A sobe pelo valor (fn__mutuo_pendencia_ajustar, o mesmo da V2.2).
--   • Caixa: nenhuma conta bancária é tocada; em B a saída e a entrada do par se anulam no mesmo dia.
--   • Conciliação: o par não aparece como sugestão nem conta como candidato (mesmo remendo da pendência, V2.2).
--   • Pagamento a pessoa física (sócio) — pró-labore, retirada, vale, distribuição de lucro, conta pessoal —
--     fica na empresa que pagou e não entra no mútuo (CEO).
--   • Mês fechado (fechamento do período ou fechamento mensal já enviado ao cliente), em A ou em B: recusa com o
--     porquê e o caminho; nunca altera mês fechado.
--   • Desfazer devolve tudo ao estado anterior (categoria original de A, par de B excluído, saldo a devolver).
-- NENHUM dado de cliente é gravado por esta migration: quem marca as despesas é o usuário, pela tela.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- A) ESTRUTURA (aditiva)
-- ----------------------------------------------------------------------------
ALTER TABLE public.erp_pagar   ADD COLUMN IF NOT EXISTS mutuo_compensacao_id uuid;
ALTER TABLE public.erp_receber ADD COLUMN IF NOT EXISTS mutuo_compensacao_id uuid;
CREATE INDEX IF NOT EXISTS erp_pagar_mutuo_compensacao_idx   ON public.erp_pagar (mutuo_compensacao_id)   WHERE mutuo_compensacao_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS erp_receber_mutuo_compensacao_idx ON public.erp_receber (mutuo_compensacao_id) WHERE mutuo_compensacao_id IS NOT NULL;
COMMENT ON COLUMN public.erp_pagar.mutuo_compensacao_id IS 'Mútuo V2.1: despesa desta empresa paga por outra empresa do grupo. Faz PAR com o erp_receber de mesma marca (entrada "empréstimo recebido", MUT.PAG): mesma data, mesmo valor, sem conta bancária; nascem e se desfazem juntos. Valor = id da liberação (erp_mutuo_liberacao).';
COMMENT ON COLUMN public.erp_receber.mutuo_compensacao_id IS 'Mútuo V2.1: entrada "empréstimo recebido de <empresa que pagou>" que faz PAR com a despesa (erp_pagar de mesma marca). Ver erp_pagar.mutuo_compensacao_id.';

ALTER TABLE public.erp_mutuo_liberacao ADD COLUMN IF NOT EXISTS despesa_pagar_id uuid REFERENCES public.erp_pagar(id);
ALTER TABLE public.erp_mutuo_liberacao ADD COLUMN IF NOT EXISTS categoria_antes text;
ALTER TABLE public.erp_mutuo_liberacao ADD COLUMN IF NOT EXISTS categoria_despesa text;
ALTER TABLE public.erp_mutuo_liberacao ADD COLUMN IF NOT EXISTS desfeita_em timestamptz;
ALTER TABLE public.erp_mutuo_liberacao ADD COLUMN IF NOT EXISTS desfeita_por uuid;
ALTER TABLE public.erp_mutuo_liberacao ADD COLUMN IF NOT EXISTS desfeita_motivo text;
ALTER TABLE public.erp_mutuo_liberacao DROP CONSTRAINT IF EXISTS erp_mutuo_liberacao_origem_evento_check;
ALTER TABLE public.erp_mutuo_liberacao ADD CONSTRAINT erp_mutuo_liberacao_origem_evento_check
  CHECK (origem_evento = ANY (ARRAY['reclassificado','transferencia','despesa_por_conta']));
COMMENT ON COLUMN public.erp_mutuo_liberacao.despesa_pagar_id IS 'despesa_por_conta: a despesa criada na empresa dona (B). pagar_id = o título pago por A (só trocou de categoria); receber_id = a entrada "empréstimo recebido" em B.';
COMMENT ON COLUMN public.erp_mutuo_liberacao.categoria_antes IS 'despesa_por_conta: categoria original do título de A (o desfazer devolve para ela).';

ALTER TABLE public.erp_mutuo DROP CONSTRAINT IF EXISTS erp_mutuo_origem_check;
ALTER TABLE public.erp_mutuo ADD CONSTRAINT erp_mutuo_origem_check
  CHECK (origem = ANY (ARRAY['registrado','convertido','reclassificado','contrato','despesa_por_conta']));

-- ----------------------------------------------------------------------------
-- B) O PAR NUNCA FICA SOZINHO. Gatilho ADIADO (fim da transação) nas duas tabelas: para cada marca tocada,
--    ou não há nenhum título vivo, ou há exatamente 1 despesa e 1 entrada, mesma empresa, mesmo valor, mesma
--    data de pagamento, os dois pagos e sem conta bancária. Qualquer outra situação (apagar/alterar só um lado
--    por outra tela) é recusada com o caminho certo.
-- ----------------------------------------------------------------------------
-- ci-sem-guarda: fn__mutuo_compensacao_conferir — função de gatilho (não é chamada pela API); só confere e recusa.
CREATE OR REPLACE FUNCTION public.fn__mutuo_compensacao_conferir()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fcc$
DECLARE v_k uuid; v_p RECORD; v_r RECORD; v_np int; v_nr int;
BEGIN
  v_k := COALESCE(CASE WHEN TG_OP <> 'DELETE' THEN NEW.mutuo_compensacao_id END, CASE WHEN TG_OP <> 'INSERT' THEN OLD.mutuo_compensacao_id END);
  IF v_k IS NULL THEN RETURN NULL; END IF;
  SELECT count(*) INTO v_np FROM erp_pagar   WHERE mutuo_compensacao_id = v_k AND deleted_at IS NULL;
  SELECT count(*) INTO v_nr FROM erp_receber WHERE mutuo_compensacao_id = v_k AND deleted_at IS NULL;
  IF v_np = 0 AND v_nr = 0 THEN RETURN NULL; END IF;
  IF v_np = 1 AND v_nr = 1 THEN
    SELECT * INTO v_p FROM erp_pagar   WHERE mutuo_compensacao_id = v_k AND deleted_at IS NULL;
    SELECT * INTO v_r FROM erp_receber WHERE mutuo_compensacao_id = v_k AND deleted_at IS NULL;
    IF v_p.company_id = v_r.company_id AND v_p.valor = v_r.valor
       AND v_p.data_pagamento IS NOT DISTINCT FROM v_r.data_pagamento
       AND v_p.status = 'pago' AND v_r.status = 'pago'
       AND NULLIF(btrim(COALESCE(v_p.conta_bancaria,'')),'') IS NULL AND v_r.conta_bancaria_id IS NULL THEN
      RETURN NULL;
    END IF;
  END IF;
  RAISE EXCEPTION 'Este lançamento faz par com outro (despesa paga por outra empresa do grupo + empréstimo recebido): os dois têm de ficar iguais e só saem juntos. Para corrigir, use "Desfazer" em Financeiro › Empréstimos entre empresas do grupo › Despesas pagas por outra empresa.'
    USING ERRCODE = 'P0001';
END; $fcc$;
REVOKE ALL ON FUNCTION public.fn__mutuo_compensacao_conferir() FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn__mutuo_compensacao_conferir() FROM authenticated;

DO $tg$
DECLARE t text; e text;
BEGIN
  FOREACH t IN ARRAY ARRAY['erp_pagar','erp_receber'] LOOP
    FOREACH e IN ARRAY ARRAY['ins','upd','del'] LOOP
      IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_mutuo_compensacao_'||e AND tgrelid = ('public.'||t)::regclass) THEN
        EXECUTE format('CREATE CONSTRAINT TRIGGER %I AFTER %s ON public.%I DEFERRABLE INITIALLY DEFERRED FOR EACH ROW %s EXECUTE FUNCTION public.fn__mutuo_compensacao_conferir()',
          'trg_mutuo_compensacao_'||e,
          CASE e WHEN 'ins' THEN 'INSERT' WHEN 'upd' THEN 'UPDATE' ELSE 'DELETE' END, t,
          CASE e WHEN 'ins' THEN 'WHEN (NEW.mutuo_compensacao_id IS NOT NULL)'
                 WHEN 'upd' THEN 'WHEN (OLD.mutuo_compensacao_id IS NOT NULL OR NEW.mutuo_compensacao_id IS NOT NULL)'
                 ELSE 'WHEN (OLD.mutuo_compensacao_id IS NOT NULL)' END);
      END IF;
    END LOOP;
  END LOOP;
END $tg$;

-- ----------------------------------------------------------------------------
-- C) CONCILIAÇÃO não sugere o par nem o conta como candidato (mesma técnica e mesmo gate da pendência, V2.2):
--    acrescenta "AND <t>.mutuo_compensacao_id IS NULL" logo depois do filtro da pendência, na definição VIVA.
--    Idempotente; se o filtro da pendência não estiver lá, PARA (não aplica às cegas).
-- ----------------------------------------------------------------------------
DO $sg2$
DECLARE v_def text; v_novo text; f text;
  v_ap text := 'AND NOT (p.mutuo_parcela_id IS NOT NULL AND COALESCE(p.valor_pago,0) = 0)';
  v_ar text := 'AND NOT (r.mutuo_parcela_id IS NOT NULL AND COALESCE(r.valor_pago,0) = 0)';
BEGIN
  FOREACH f IN ARRAY ARRAY['public.fn_conciliacao_sugerir_match_lote(uuid[],integer)', 'public.fn_conciliacao_qtd_candidatos_lote(uuid[])'] LOOP
    IF to_regprocedure(f) IS NULL THEN RAISE NOTICE '% não existe: nada a filtrar', f; CONTINUE; END IF;
    v_def := pg_get_functiondef(to_regprocedure(f));
    IF v_def LIKE '%mutuo_compensacao_id%' THEN CONTINUE; END IF;
    IF position(v_ap IN v_def) = 0 OR position(v_ar IN v_def) = 0 THEN
      RAISE EXCEPTION 'Mútuo V2.1: o filtro da pendência (V2.2) não está em %. Aplique a V2.2 antes ou refaça o filtro sobre a definição nova.', f;
    END IF;
    v_novo := replace(v_def, v_ap, v_ap || ' AND p.mutuo_compensacao_id IS NULL');
    v_novo := replace(v_novo, v_ar, v_ar || ' AND r.mutuo_compensacao_id IS NULL');
    EXECUTE v_novo;
  END LOOP;
END $sg2$;

-- ----------------------------------------------------------------------------
-- D) Helpers internos
-- ----------------------------------------------------------------------------
-- Mês fechado? Devolve o PORQUÊ com o caminho (ou NULL). Fechamento guardado em produção:
--   • erp_fechamento_periodo (fn_contador_fechar_periodo): status 'fechado' ou 'em_fechamento' no mês;
--   • bpo_fechamento_mensal: status 'enviado' = relatório do mês já entregue ao cliente.
-- ci-sem-guarda: fn__mutuo_mes_fechado — interna (sem GRANT a authenticated), só leitura; chamada por RPCs que já conferem o acesso.
CREATE OR REPLACE FUNCTION public.fn__mutuo_mes_fechado(p_company_id uuid, p_data date)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fmf$
  SELECT CASE
    WHEN p_data IS NULL THEN NULL
    WHEN EXISTS (SELECT 1 FROM erp_fechamento_periodo f WHERE f.company_id = p_company_id
                   AND date_trunc('month', f.mes_competencia) = date_trunc('month', p_data) AND f.status IN ('fechado','em_fechamento'))
    THEN 'O mês '||to_char(p_data,'MM/YYYY')||' de '||(SELECT COALESCE(nome_fantasia, razao_social, 'empresa') FROM companies WHERE id = p_company_id)
         ||' está fechado (fechamento do período). Para lançar, quem fechou precisa reabrir o período; depois tente de novo.'
    WHEN EXISTS (SELECT 1 FROM bpo_fechamento_mensal b WHERE b.company_id = p_company_id
                   AND date_trunc('month', b.mes_referencia) = date_trunc('month', p_data) AND b.status = 'enviado')
    THEN 'O fechamento mensal de '||to_char(p_data,'MM/YYYY')||' de '||(SELECT COALESCE(nome_fantasia, razao_social, 'empresa') FROM companies WHERE id = p_company_id)
         ||' já foi enviado ao cliente. Mudar esse mês muda um relatório entregue: fale com o BPO para reabrir e reenviar o fechamento; depois tente de novo.'
  END
$fmf$;
REVOKE ALL ON FUNCTION public.fn__mutuo_mes_fechado(uuid,date) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn__mutuo_mes_fechado(uuid,date) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.fn__mutuo_mes_fechado(uuid,date) TO service_role;

-- Pagamento a pessoa física (sócio)? Pró-labore, retirada, distribuição de lucro e "sócio" valem sempre;
-- vale, adiantamento e "pessoal" só quando quem recebeu é pessoa física (vale-transporte pago a empresa passa).
-- ci-sem-guarda: fn__mutuo_pagamento_socio — pura (texto), sem acesso a tabela.
CREATE OR REPLACE FUNCTION public.fn__mutuo_pagamento_socio(p_fornecedor text, p_descricao text, p_categoria_nome text)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'public' AS $fps$
  SELECT public.fn__mutuo_txt(COALESCE(p_fornecedor,'')||' '||COALESCE(p_descricao,'')||' '||COALESCE(p_categoria_nome,''))
           ~ ' (PRO ?LABORE|PROLABORE|RETIRADAS?( DE| DO| DOS)? SOCIOS?|RETIRADA|DISTRIBUICAO( DE)? LUCROS?|LUCROS DISTRIBUIDOS|SOCIOS?) '
      OR (NULLIF(btrim(COALESCE(p_fornecedor,'')),'') IS NOT NULL AND public.fn__mutuo_nome_pf(p_fornecedor)
          AND public.fn__mutuo_txt(COALESCE(p_descricao,'')||' '||COALESCE(p_categoria_nome,'')) ~ ' (VALES?|ADIANTAMENTOS?|PESSOAL|PESSOAIS|PARTICULAR) ')
$fps$;
REVOKE ALL ON FUNCTION public.fn__mutuo_pagamento_socio(text,text,text) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn__mutuo_pagamento_socio(text,text,text) TO authenticated, service_role;

-- Recalcula a DRE dos meses tocados (as duas empresas; competência e caixa). Falha não desfaz nada: volta para a tela.
-- ci-sem-guarda: fn__mutuo_dre_meses — interna (sem GRANT a authenticated); chamada por RPCs que já conferem o acesso.
CREATE OR REPLACE FUNCTION public.fn__mutuo_dre_meses(p_meses jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fdm$
DECLARE v_m RECORD; v_ok jsonb := '[]'::jsonb; v_falhas jsonb := '[]'::jsonb;
BEGIN
  FOR v_m IN SELECT DISTINCT (x->>'company_id')::uuid AS cid, EXTRACT(YEAR FROM (x->>'data')::date)::int AS ano, EXTRACT(MONTH FROM (x->>'data')::date)::int AS mes
               FROM jsonb_array_elements(p_meses) x WHERE x->>'data' IS NOT NULL ORDER BY 1,2,3 LOOP
    BEGIN
      PERFORM fn_psgc_recalcular_dre_mes(v_m.cid, v_m.ano, v_m.mes);
      v_ok := v_ok || jsonb_build_object('company_id', v_m.cid, 'ano', v_m.ano, 'mes', v_m.mes);
    EXCEPTION WHEN OTHERS THEN
      v_falhas := v_falhas || jsonb_build_object('company_id', v_m.cid, 'ano', v_m.ano, 'mes', v_m.mes, 'erro', SQLERRM);
    END;
  END LOOP;
  RETURN jsonb_build_object('meses', v_ok, 'falhas', v_falhas);
END; $fdm$;
REVOKE ALL ON FUNCTION public.fn__mutuo_dre_meses(jsonb) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn__mutuo_dre_meses(jsonb) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.fn__mutuo_dre_meses(jsonb) TO service_role;

-- ----------------------------------------------------------------------------
-- E) CATEGORIAS de B para a despesa: as de despesa/custo/investimento/financeiro ativas (sem totalizador e sem
--    as do mútuo), com a sugerida pelo nome da categoria original em A.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_mutuo_despesa_categorias(p_empresa_dona uuid, p_categoria_nome text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fdc$
BEGIN
  IF auth.uid() IS NULL OR NOT (is_admin() OR p_empresa_dona IN (SELECT get_user_company_ids())) THEN
    RETURN jsonb_build_object('ok',false,'erro','sem_acesso','mensagem','Você não tem acesso a esta empresa.');
  END IF;
  RETURN jsonb_build_object('ok',true,'itens', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('codigo',pc.codigo,'descricao',pc.descricao,'tipo',pc.tipo,
             'sugerida', p_categoria_nome IS NOT NULL AND fn__mutuo_chave(pc.descricao) = fn__mutuo_chave(p_categoria_nome))
           ORDER BY (p_categoria_nome IS NOT NULL AND fn__mutuo_chave(pc.descricao) = fn__mutuo_chave(p_categoria_nome)) DESC, pc.codigo)
      FROM erp_plano_contas pc
     WHERE pc.company_id = p_empresa_dona AND COALESCE(pc.ativo,true) AND NOT COALESCE(pc.is_totalizador,false)
       AND pc.tipo IN ('despesa','custo','investimento','financeiro') AND pc.codigo NOT IN ('MUT.REC','MUT.PAG')), '[]'::jsonb));
END; $fdc$;
REVOKE ALL ON FUNCTION public.fn_mutuo_despesa_categorias(uuid,text) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_mutuo_despesa_categorias(uuid,text) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- F) PASSAR DESPESAS para a empresa dona (com prévia). p_input = {
--      empresa_dona_id (B), itens:[{pagar_id (título PAGO de A), categoria (código no plano de B)}],
--      sem_juros | juros_percent_mes (só se precisar criar o empréstimo), ciencia:{texto_legal_versao, texto_legal_hash},
--      simular: true → só confere e mostra o efeito (nada é gravado) }
--    Todos os itens precisam ser da MESMA empresa que pagou (A). Itens recusados vêm com o porquê; com
--    simular=false, qualquer recusa impede tudo (nada é gravado).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_mutuo_despesa_por_conta(p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fdp$
DECLARE
  v_uid uuid := auth.uid(); v_email text;
  v_b uuid := NULLIF(p_input->>'empresa_dona_id','')::uuid;
  v_simular boolean := COALESCE((NULLIF(p_input->>'simular',''))::boolean, false);
  v_sem_juros boolean := COALESCE((NULLIF(p_input->>'sem_juros',''))::boolean, true);
  v_juros numeric := NULLIF(p_input->>'juros_percent_mes','')::numeric;
  v_versao int := NULLIF(p_input->'ciencia'->>'texto_legal_versao','')::int;
  v_hash text := p_input->'ciencia'->>'texto_legal_hash';
  v_a uuid; v_ga uuid; v_gb uuid; v_nome_a text; v_nome_b text; v_bloq text;
  v_it jsonb; v_t RECORD; v_cat_nome text; v_dpag date; v_dcomp date; v_motivo text; v_cat text;
  v_res jsonb := '[]'::jsonb; v_recusados int := 0; v_total numeric := 0; v_ids uuid[] := '{}';
  v_mid uuid; v_novo boolean := false; v_lid uuid; v_num int; v_pb uuid; v_rb uuid; v_r jsonb; v_com uuid;
  v_cat_rec_a text; v_cat_pag_b text; v_meses jsonb := '[]'::jsonb; v_dre jsonb; v_saldo numeric;
  v_estado text; v_detalhe text;
BEGIN
  IF v_uid IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','sem_usuario','mensagem','Sessão expirada. Entre novamente.'); END IF;
  IF jsonb_typeof(p_input->'itens') <> 'array' OR jsonb_array_length(p_input->'itens') = 0 THEN
    RETURN jsonb_build_object('ok',false,'erro','sem_itens','mensagem','Marque pelo menos uma despesa paga.');
  END IF;
  SELECT company_id INTO v_a FROM erp_pagar WHERE id = NULLIF(p_input->'itens'->0->>'pagar_id','')::uuid;
  IF v_a IS NULL OR v_b IS NULL OR v_a = v_b THEN
    RETURN jsonb_build_object('ok',false,'erro','empresas_obrigatorias','mensagem','Escolha a empresa dona da despesa (diferente da que pagou).');
  END IF;
  SELECT group_id, COALESCE(nome_fantasia, razao_social, 'empresa') INTO v_ga, v_nome_a FROM companies WHERE id = v_a;
  SELECT group_id, COALESCE(nome_fantasia, razao_social, 'empresa') INTO v_gb, v_nome_b FROM companies WHERE id = v_b;
  IF v_ga IS NULL OR v_gb IS NULL OR v_ga <> v_gb THEN
    RETURN jsonb_build_object('ok',false,'erro','empresas_de_grupos_diferentes','mensagem','As duas empresas precisam ser do mesmo grupo.');
  END IF;
  IF NOT (is_admin() OR ((v_a IN (SELECT get_user_company_ids())) AND (v_b IN (SELECT get_user_company_ids())))) THEN
    RETURN jsonb_build_object('ok',false,'erro','sem_acesso_dois_lados',
      'mensagem','Para passar a despesa você precisa ter acesso às duas empresas: o sistema muda a categoria em quem pagou e lança a despesa na dona. Nada foi alterado.');
  END IF;
  v_bloq := COALESCE(fn__mutuo_bloqueio_empresa(v_a), fn__mutuo_bloqueio_empresa(v_b));
  IF v_bloq IS NOT NULL THEN RETURN jsonb_build_object('ok',false,'erro','empresa_com_integracao','mensagem',v_bloq||' Nada foi alterado.'); END IF;

  -- trava por par (mesma chave da V2.2): duas telas ao mesmo tempo não passam o mesmo título 2×
  PERFORM pg_advisory_xact_lock(hashtextextended('mutuo_par:' || v_a::text || ':' || v_b::text, 0));

  -- 1) confere cada item (prévia)
  FOR v_it IN SELECT x FROM jsonb_array_elements(p_input->'itens') x LOOP
    v_motivo := NULL;
    SELECT p.*, (SELECT max(b.data) FROM erp_pagar_baixa b WHERE b.pagar_id = p.id AND b.deleted_at IS NULL) AS data_baixa
      INTO v_t FROM erp_pagar p WHERE p.id = NULLIF(v_it->>'pagar_id','')::uuid;
    v_cat := NULLIF(btrim(COALESCE(v_it->>'categoria','')),'');
    SELECT pc.descricao INTO v_cat_nome FROM erp_plano_contas pc WHERE pc.company_id = v_a AND pc.codigo = v_t.categoria LIMIT 1;
    v_dpag := COALESCE(v_t.data_baixa, v_t.data_pagamento);
    v_dcomp := COALESCE(v_t.data_competencia, v_t.data_emissao, v_t.data_vencimento);
    IF v_t.id IS NULL OR v_t.company_id <> v_a THEN
      v_motivo := 'Lançamento não encontrado em '||v_nome_a||' (todas as despesas marcadas precisam ser da mesma empresa que pagou).';
    ELSIF v_t.deleted_at IS NOT NULL THEN v_motivo := 'Este lançamento foi excluído.';
    ELSIF v_t.id = ANY (v_ids) THEN v_motivo := 'Marcado duas vezes.';
    ELSIF lower(COALESCE(v_t.status,'')) <> 'pago' OR v_dpag IS NULL THEN
      v_motivo := 'Só despesa já PAGA por '||v_nome_a||' pode ser passada (esta está '||COALESCE(v_t.status,'sem situação')||').';
    ELSIF v_t.mutuo_id IS NOT NULL OR v_t.mutuo_compensacao_id IS NOT NULL OR v_t.categoria IN ('MUT.REC','MUT.PAG') THEN
      v_motivo := 'Este lançamento já é de empréstimo entre empresas do grupo.';
    ELSIF fn__mutuo_pagamento_socio(v_t.fornecedor_nome, v_t.descricao, v_cat_nome) THEN
      v_motivo := 'pagamento a pessoa física (sócio) — fica na empresa que pagou, não entra no mútuo';
    ELSIF v_cat IS NULL OR NOT EXISTS (SELECT 1 FROM erp_plano_contas pc WHERE pc.company_id = v_b AND pc.codigo = v_cat
                                          AND COALESCE(pc.ativo,true) AND NOT COALESCE(pc.is_totalizador,false)
                                          AND pc.tipo IN ('despesa','custo','investimento','financeiro') AND pc.codigo NOT IN ('MUT.REC','MUT.PAG')) THEN
      v_motivo := 'Escolha a categoria da despesa no plano de contas de '||v_nome_b||'.';
    ELSE
      v_motivo := COALESCE(fn__mutuo_mes_fechado(v_a, v_dcomp), fn__mutuo_mes_fechado(v_a, v_dpag),
                           fn__mutuo_mes_fechado(v_b, v_dcomp), fn__mutuo_mes_fechado(v_b, v_dpag));
    END IF;
    IF v_t.id IS NOT NULL THEN v_ids := v_ids || v_t.id; END IF;
    IF v_motivo IS NOT NULL THEN v_recusados := v_recusados + 1; ELSE v_total := v_total + COALESCE(v_t.valor_pago, v_t.valor); END IF;
    v_res := v_res || jsonb_build_object('pagar_id', v_it->>'pagar_id', 'ok', v_motivo IS NULL, 'motivo', v_motivo,
      'descricao', v_t.descricao, 'fornecedor', v_t.fornecedor_nome, 'valor', COALESCE(v_t.valor_pago, v_t.valor),
      'data_pagamento', v_dpag, 'competencia', v_dcomp, 'categoria_antes', v_t.categoria, 'categoria_antes_nome', v_cat_nome,
      'categoria_destino', v_cat,
      'efeito', CASE WHEN v_motivo IS NULL THEN jsonb_build_object(
         'competencia', 'Na DRE por competência, a despesa sai de '||v_nome_a||' e entra em '||v_nome_b||' em '||to_char(v_dcomp,'MM/YYYY')||'.',
         'caixa', 'Na DRE por caixa, '||v_nome_b||' reconhece a despesa em '||to_char(v_dpag,'DD/MM/YYYY')||' como "paga por '||v_nome_a||' (mútuo)"; '||v_nome_a||' deixa de ter a despesa.',
         'banco', 'Nenhuma conta bancária muda: em '||v_nome_a||' o pagamento continua igual (agora como empréstimo); em '||v_nome_b||' a despesa e o empréstimo recebido se anulam no mesmo dia.',
         'saldo', v_nome_b||' passa a dever '||translate(to_char(COALESCE(v_t.valor_pago, v_t.valor),'FM999,999,990.00'),',.','.,')||' a '||v_nome_a||'.') END);
  END LOOP;

  IF v_simular THEN
    RETURN jsonb_build_object('ok', true, 'simulado', true, 'itens', v_res, 'recusados', v_recusados, 'total', v_total,
      'empresa_pagou', v_nome_a, 'empresa_dona', v_nome_b);
  END IF;
  IF v_recusados > 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'itens_recusados', 'itens', v_res, 'recusados', v_recusados,
      'mensagem', v_recusados||' despesa(s) não podem ser passadas (veja o porquê em cada uma). Desmarque-as e confirme de novo. Nada foi alterado.');
  END IF;

  -- 2) grava (tudo ou nada)
  SELECT email INTO v_email FROM auth.users WHERE id = v_uid;
  BEGIN
    SELECT id INTO v_mid FROM erp_mutuo
     WHERE empresa_mutuante_id = v_a AND empresa_mutuaria_id = v_b AND status = 'ativo' AND desfeito_em IS NULL
       AND COALESCE(origem,'registrado') <> 'reclassificado'
     ORDER BY (origem = 'contrato') DESC, (origem = 'despesa_por_conta') DESC, created_at LIMIT 1;
    IF v_mid IS NULL THEN
      IF v_versao IS NULL OR v_hash IS NULL OR NOT EXISTS (SELECT 1 FROM erp_mutuo_texto_legal WHERE versao = v_versao AND hash = v_hash AND vigente) THEN
        RETURN jsonb_build_object('ok',false,'erro','ciencia_obrigatoria','mensagem','É preciso marcar a ciência do aviso legal (recarregue a página se ele mudou).');
      END IF;
      IF NOT v_sem_juros AND (v_juros IS NULL OR v_juros <= 0) THEN
        RETURN jsonb_build_object('ok',false,'erro','juros_obrigatorio','mensagem','Diga se o empréstimo tem juros: marque "sem juros" ou informe o % ao mês (Código Civil, art. 591).');
      END IF;
      INSERT INTO erp_mutuo (group_id, empresa_mutuante_id, empresa_mutuaria_id, valor, data_contrato, juros_percent_mes, sem_juros,
          status, texto_legal_versao, iof_a_confirmar, criado_por, origem, observacoes)
      VALUES (v_ga, v_a, v_b, NULL, (SELECT min(COALESCE((x->>'data_pagamento')::date, CURRENT_DATE)) FROM jsonb_array_elements(v_res) x),
          CASE WHEN v_sem_juros THEN 0 ELSE v_juros END, v_sem_juros, 'ativo', v_versao, true, v_uid, 'despesa_por_conta',
          'Empréstimo criado ao passar despesas pagas por '||v_nome_a||' para '||v_nome_b||'.')
      RETURNING id INTO v_mid;
      INSERT INTO erp_mutuo_ciencia (mutuo_id, empresa_mutuante_id, empresa_mutuaria_id, valor, usuario_id, usuario_email, ip, user_agent,
          texto_legal_versao, texto_legal_hash, opcao)
      VALUES (v_mid, v_a, v_b, v_total, v_uid, v_email, p_input->'ciencia'->>'ip', p_input->'ciencia'->>'user_agent',
          v_versao, v_hash, COALESCE(p_input->'ciencia'->>'opcao','ciente_e_prosseguir'));
      v_novo := true;
    END IF;
    v_cat_rec_a := fn_mutuo_categoria(v_a, 'receber');
    v_cat_pag_b := fn_mutuo_categoria(v_b, 'pagar');

    FOR v_it IN SELECT x FROM jsonb_array_elements(v_res) x LOOP
      SELECT * INTO v_t FROM erp_pagar WHERE id = (v_it->>'pagar_id')::uuid FOR UPDATE;
      v_dpag := (v_it->>'data_pagamento')::date; v_dcomp := (v_it->>'competencia')::date;
      SELECT COALESCE(max(numero),0) + 1 INTO v_num FROM erp_mutuo_liberacao WHERE mutuo_id = v_mid;
      v_lid := gen_random_uuid();

      -- A: só a categoria (e o vínculo ao empréstimo). Banco, datas, baixas e conciliação ficam como estão.
      UPDATE erp_pagar SET categoria = v_cat_rec_a, mutuo_id = v_mid, updated_at = now(),
             observacoes = COALESCE(observacoes,'')||' [despesa de '||v_nome_b||' paga por esta empresa: virou empréstimo (mútuo) nº '||v_num||']'
       WHERE id = v_t.id;

      -- B: o PAR que se anula — despesa paga + empréstimo recebido, mesmo dia, mesmo valor, sem conta
      INSERT INTO erp_pagar (company_id, descricao, categoria, valor, data_emissao, data_competencia, data_vencimento, status,
          fornecedor_nome, forma_pagamento, mutuo_compensacao_id, observacoes)
      VALUES (v_b, COALESCE(NULLIF(btrim(v_t.descricao),''),'Despesa')||' — paga por '||v_nome_a||' (mútuo) • nº '||v_num,
          v_it->>'categoria_destino', (v_it->>'valor')::numeric, COALESCE(v_t.data_emissao, v_dcomp), v_dcomp, v_dpag, 'aberto',
          v_t.fornecedor_nome, 'MUTUO', v_lid, 'Paga por '||v_nome_a||' em '||to_char(v_dpag,'DD/MM/YYYY')||'. Sem saída do banco desta empresa: o valor virou empréstimo de '||v_nome_a||'.')
      RETURNING id INTO v_pb;
      v_r := fn_pagar_baixar_pagamento(v_pb, v_dpag, NULL, 'MUTUO', (v_it->>'valor')::numeric, 'mutuo');
      IF NOT COALESCE((v_r->>'sucesso')::boolean, false) THEN RAISE EXCEPTION 'baixa da despesa: %', v_r->>'erro' USING ERRCODE = 'P0001'; END IF;

      INSERT INTO erp_receber (company_id, descricao, categoria, valor, data_emissao, data_competencia, data_vencimento, status,
          cliente_nome, forma_pagamento, mutuo_id, mutuo_compensacao_id, observacoes)
      VALUES (v_b, 'Empréstimo recebido de '||v_nome_a||' (mútuo) — pagou "'||left(COALESCE(v_t.descricao,'despesa'),80)||'" • nº '||v_num,
          v_cat_pag_b, (v_it->>'valor')::numeric, v_dpag, v_dpag, v_dpag, 'aberto', v_nome_a, 'MUTUO', v_mid, v_lid,
          'Faz par com a despesa paga por '||v_nome_a||': os dois se anulam no caixa.')
      RETURNING id INTO v_rb;
      v_r := fn_receber_baixar_pagamento(v_rb, v_dpag, NULL, 'MUTUO', (v_it->>'valor')::numeric, 'mutuo');
      IF NOT COALESCE((v_r->>'sucesso')::boolean, false) THEN RAISE EXCEPTION 'baixa do empréstimo recebido: %', v_r->>'erro' USING ERRCODE = 'P0001'; END IF;

      INSERT INTO erp_mutuo_liberacao (id, mutuo_id, numero, data, valor, empresa_mutuante_id, empresa_mutuaria_id, pagar_id, receber_id,
          tipo, origem_evento, despesa_pagar_id, categoria_antes, categoria_despesa, criado_por)
      VALUES (v_lid, v_mid, v_num, v_dpag, (v_it->>'valor')::numeric, v_a, v_b, v_t.id, v_rb,
          'liberacao', 'despesa_por_conta', v_pb, v_t.categoria, v_it->>'categoria_destino', v_uid);

      v_saldo := fn__mutuo_pendencia_ajustar(v_mid, (v_it->>'valor')::numeric, v_dpag);
      v_com := fn__mutuo_comunicado_gerar(v_mid, 'liberacao', v_lid);

      INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
      SELECT e.cid, v_uid, v_email, 'erp_mutuo', v_mid::text, 'despesa_por_conta',
             jsonb_build_object('pagar_id', v_t.id, 'categoria', v_t.categoria),
             jsonb_build_object('liberacao_id', v_lid, 'numero', v_num, 'valor', v_it->'valor', 'data_pagamento', v_dpag, 'competencia', v_dcomp,
               'categoria_a', v_cat_rec_a, 'despesa_b', v_pb, 'categoria_b', v_it->>'categoria_destino', 'entrada_b', v_rb)
        FROM (VALUES (v_a), (v_b)) e(cid);
      v_meses := v_meses || jsonb_build_array(
        jsonb_build_object('company_id', v_a, 'data', v_dcomp), jsonb_build_object('company_id', v_a, 'data', v_dpag),
        jsonb_build_object('company_id', v_b, 'data', v_dcomp), jsonb_build_object('company_id', v_b, 'data', v_dpag));
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_estado = RETURNED_SQLSTATE, v_detalhe = MESSAGE_TEXT;
    RAISE LOG 'fn_mutuo_despesa_por_conta: nao_registrado a=% b=% sqlstate=% detalhe=%', v_a, v_b, v_estado, v_detalhe;
    INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_novo)
    VALUES (v_a, v_uid, v_email, 'erp_mutuo', COALESCE(v_mid::text,''), 'despesa_por_conta_nao_registrada',
            jsonb_build_object('empresa_dona', v_b, 'sqlstate', v_estado, 'detalhe', v_detalhe));
    RETURN jsonb_build_object('ok',false,'erro','nao_registrado',
      'mensagem','Não foi possível passar as despesas: '||CASE
        WHEN v_estado = '23505' THEN 'já existe um lançamento igual (mesma descrição, valor e data) na empresa dona.'
        WHEN v_detalhe ILIKE '%bloquead%' THEN 'um dos lançamentos está bloqueado para pagamento.'
        ELSE 'o financeiro recusou um dos lançamentos.' END
        ||' Nada foi alterado. O detalhe técnico ficou registrado para o suporte.');
  END;

  v_meses := v_meses || jsonb_build_array(jsonb_build_object('company_id', v_a, 'data', CURRENT_DATE));
  v_dre := fn__mutuo_dre_meses(v_meses);
  PERFORM fn__mutuo_reclass_dre(ARRAY[v_mid]);
  RETURN jsonb_build_object('ok', true, 'mutuo_id', v_mid, 'mutuo_novo', v_novo, 'itens', v_res, 'total', v_total,
    'saldo_a_devolver', (SELECT COALESCE(sum(valor),0) FROM erp_mutuo_parcela WHERE mutuo_id = v_mid AND NOT quitada),
    'dre_falhas', v_dre->'falhas');
END; $fdp$;
REVOKE ALL ON FUNCTION public.fn_mutuo_despesa_por_conta(jsonb) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_mutuo_despesa_por_conta(jsonb) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- G) LISTAR as despesas já passadas de um par (para a tela e para o desfazer)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_mutuo_despesa_por_conta_listar(p_empresa_pagou uuid, p_empresa_dona uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fdl$
BEGIN
  IF auth.uid() IS NULL OR NOT (is_admin() OR ((p_empresa_pagou IN (SELECT get_user_company_ids())) AND (p_empresa_dona IN (SELECT get_user_company_ids())))) THEN
    RETURN jsonb_build_object('ok',false,'erro','sem_acesso_dois_lados','mensagem','Para ver as despesas passadas você precisa ter acesso às duas empresas.');
  END IF;
  RETURN jsonb_build_object('ok',true,'itens', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('liberacao_id',l.id,'mutuo_id',l.mutuo_id,'numero',l.numero,'data',l.data,'valor',l.valor,
             'ativa',l.ativa,'desfeita_em',l.desfeita_em,'descricao',p.descricao,'fornecedor',p.fornecedor_nome,
             'categoria_antes',l.categoria_antes,'categoria_despesa',l.categoria_despesa,
             'categoria_despesa_nome',(SELECT pc.descricao FROM erp_plano_contas pc WHERE pc.company_id = l.empresa_mutuaria_id AND pc.codigo = l.categoria_despesa LIMIT 1))
           ORDER BY l.ativa DESC, l.data DESC, l.numero DESC)
      FROM erp_mutuo_liberacao l JOIN erp_pagar p ON p.id = l.pagar_id
     WHERE l.origem_evento = 'despesa_por_conta' AND l.empresa_mutuante_id = p_empresa_pagou AND l.empresa_mutuaria_id = p_empresa_dona), '[]'::jsonb));
END; $fdl$;
REVOKE ALL ON FUNCTION public.fn_mutuo_despesa_por_conta_listar(uuid,uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_mutuo_despesa_por_conta_listar(uuid,uuid) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- H) DESFAZER: A volta à categoria original (e sai do empréstimo); o par de B é excluído junto (títulos e
--    baixas, exclusão lógica); o saldo a devolver desce; a liberação fica inativa com quem/quando/motivo.
--    Recusa: mês fechado; devolução já registrada no empréstimo (o saldo já foi acertado).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_mutuo_despesa_por_conta_desfazer(p_liberacao_id uuid, p_motivo text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fdd$
DECLARE v_uid uuid := auth.uid(); v_email text; v_l RECORD; v_m RECORD; v_a RECORD; v_dcomp date; v_motivo text; v_bloq text;
        v_dre jsonb; v_estado text; v_detalhe text;
BEGIN
  IF v_uid IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','sem_usuario','mensagem','Sessão expirada. Entre novamente.'); END IF;
  SELECT * INTO v_l FROM erp_mutuo_liberacao WHERE id = p_liberacao_id;
  IF v_l.id IS NULL OR v_l.origem_evento <> 'despesa_por_conta' THEN
    RETURN jsonb_build_object('ok',false,'erro','nao_encontrado','mensagem','Despesa passada não encontrada. Atualize a lista.');
  END IF;
  IF NOT (is_admin() OR ((v_l.empresa_mutuante_id IN (SELECT get_user_company_ids())) AND (v_l.empresa_mutuaria_id IN (SELECT get_user_company_ids())))) THEN
    RETURN jsonb_build_object('ok',false,'erro','sem_acesso_dois_lados','mensagem','Para desfazer você precisa ter acesso às duas empresas. Nada foi alterado.');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('mutuo_par:' || v_l.empresa_mutuante_id::text || ':' || v_l.empresa_mutuaria_id::text, 0));
  SELECT * INTO v_l FROM erp_mutuo_liberacao WHERE id = p_liberacao_id FOR UPDATE;
  IF NOT v_l.ativa THEN RETURN jsonb_build_object('ok',true,'ja_desfeito',true); END IF;
  v_bloq := COALESCE(fn__mutuo_bloqueio_empresa(v_l.empresa_mutuante_id), fn__mutuo_bloqueio_empresa(v_l.empresa_mutuaria_id));
  IF v_bloq IS NOT NULL THEN RETURN jsonb_build_object('ok',false,'erro','empresa_com_integracao','mensagem',v_bloq||' Nada foi alterado.'); END IF;
  SELECT * INTO v_m FROM erp_mutuo WHERE id = v_l.mutuo_id;
  SELECT * INTO v_a FROM erp_pagar WHERE id = v_l.pagar_id;
  v_dcomp := COALESCE(v_a.data_competencia, v_a.data_emissao, v_a.data_vencimento);
  v_motivo := COALESCE(fn__mutuo_mes_fechado(v_l.empresa_mutuante_id, v_dcomp), fn__mutuo_mes_fechado(v_l.empresa_mutuante_id, v_l.data),
                       fn__mutuo_mes_fechado(v_l.empresa_mutuaria_id, v_dcomp), fn__mutuo_mes_fechado(v_l.empresa_mutuaria_id, v_l.data));
  IF v_motivo IS NOT NULL THEN RETURN jsonb_build_object('ok',false,'erro','mes_fechado','mensagem',v_motivo||' Nada foi alterado.'); END IF;
  IF EXISTS (SELECT 1 FROM erp_mutuo_liberacao x WHERE x.mutuo_id = v_l.mutuo_id AND x.ativa AND x.tipo = 'devolucao')
     OR EXISTS (SELECT 1 FROM erp_receber_baixa b JOIN erp_receber r ON r.id = b.receber_id
                 WHERE r.mutuo_id = v_l.mutuo_id AND r.mutuo_parcela_id IS NOT NULL AND b.deleted_at IS NULL AND b.origem = 'mutuo_devolucao') THEN
    RETURN jsonb_build_object('ok',false,'erro','devolucao_registrada',
      'mensagem','Este empréstimo já teve devolução registrada: o saldo entre as empresas já foi acertado contando esta despesa. Fale com o BPO para corrigir. Nada foi alterado.');
  END IF;
  SELECT email INTO v_email FROM auth.users WHERE id = v_uid;

  BEGIN
    -- A: volta à categoria original e sai do empréstimo
    UPDATE erp_pagar SET categoria = v_l.categoria_antes, mutuo_id = NULL, updated_at = now(),
           observacoes = COALESCE(observacoes,'')||' [desfeito em '||to_char(now(),'DD/MM/YYYY')||': voltou a ser despesa desta empresa]'
     WHERE id = v_l.pagar_id;
    -- B: o par sai junto (baixas e títulos, exclusão lógica)
    UPDATE erp_pagar_baixa   SET deleted_at = now(), deleted_by = v_uid WHERE pagar_id   = v_l.despesa_pagar_id AND deleted_at IS NULL;
    UPDATE erp_receber_baixa SET deleted_at = now(), deleted_by = v_uid WHERE receber_id = v_l.receber_id      AND deleted_at IS NULL;
    UPDATE erp_pagar   SET deleted_at = now(), deleted_by = v_uid, updated_at = now() WHERE id = v_l.despesa_pagar_id;
    UPDATE erp_receber SET deleted_at = now(), deleted_by = v_uid, updated_at = now() WHERE id = v_l.receber_id;
    -- saldo a devolver
    PERFORM fn__mutuo_pendencia_ajustar(v_l.mutuo_id, -v_l.valor, v_l.data);
    UPDATE erp_mutuo_liberacao SET ativa = false, desfeita_em = now(), desfeita_por = v_uid, desfeita_motivo = NULLIF(btrim(COALESCE(p_motivo,'')),'')
     WHERE id = v_l.id;
    -- empréstimo criado só por estas despesas e sem mais nada ativo: fica como desfeito
    IF v_m.origem = 'despesa_por_conta' AND NOT EXISTS (SELECT 1 FROM erp_mutuo_liberacao x WHERE x.mutuo_id = v_m.id AND x.ativa) THEN
      UPDATE erp_mutuo SET status = 'cancelado', desfeito_em = now(), desfeito_por = v_uid,
             desfeito_motivo = COALESCE(NULLIF(btrim(COALESCE(p_motivo,'')),''), 'despesas pagas por conta desfeitas'), updated_at = now()
       WHERE id = v_m.id;
    END IF;
    INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
    SELECT e.cid, v_uid, v_email, 'erp_mutuo', v_l.mutuo_id::text, 'despesa_por_conta_desfazer',
           jsonb_build_object('liberacao_id', v_l.id, 'valor', v_l.valor, 'pagar_id', v_l.pagar_id, 'despesa_b', v_l.despesa_pagar_id, 'entrada_b', v_l.receber_id),
           jsonb_build_object('categoria_a', v_l.categoria_antes, 'motivo', p_motivo)
      FROM (VALUES (v_l.empresa_mutuante_id), (v_l.empresa_mutuaria_id)) e(cid);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_estado = RETURNED_SQLSTATE, v_detalhe = MESSAGE_TEXT;
    RAISE LOG 'fn_mutuo_despesa_por_conta_desfazer: liberacao=% sqlstate=% detalhe=%', v_l.id, v_estado, v_detalhe;
    INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_novo)
    VALUES (v_l.empresa_mutuante_id, v_uid, v_email, 'erp_mutuo', v_l.mutuo_id::text, 'despesa_por_conta_desfazer_falhou',
            jsonb_build_object('liberacao_id', v_l.id, 'sqlstate', v_estado, 'detalhe', v_detalhe));
    RETURN jsonb_build_object('ok',false,'erro','nao_desfeito','mensagem',
      CASE WHEN v_detalhe ILIKE '%maior que o saldo%' THEN 'O saldo a devolver deste empréstimo já é menor que esta despesa (houve acerto entre as empresas). Fale com o BPO.'
           ELSE 'O financeiro recusou a alteração.' END||' Nada foi alterado. O detalhe técnico ficou registrado para o suporte.');
  END;

  v_dre := fn__mutuo_dre_meses(jsonb_build_array(
    jsonb_build_object('company_id', v_l.empresa_mutuante_id, 'data', v_dcomp), jsonb_build_object('company_id', v_l.empresa_mutuante_id, 'data', v_l.data),
    jsonb_build_object('company_id', v_l.empresa_mutuaria_id, 'data', v_dcomp), jsonb_build_object('company_id', v_l.empresa_mutuaria_id, 'data', v_l.data)));
  PERFORM fn__mutuo_reclass_dre(ARRAY[v_l.mutuo_id]);
  RETURN jsonb_build_object('ok', true, 'categoria_restaurada', v_l.categoria_antes,
    'saldo_a_devolver', (SELECT COALESCE(sum(valor),0) FROM erp_mutuo_parcela WHERE mutuo_id = v_l.mutuo_id AND NOT quitada),
    'dre_falhas', v_dre->'falhas');
END; $fdd$;
REVOKE ALL ON FUNCTION public.fn_mutuo_despesa_por_conta_desfazer(uuid,text) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_mutuo_despesa_por_conta_desfazer(uuid,text) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- I) Ajuda "?" (RD-95)
-- ----------------------------------------------------------------------------
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/financeiro/mutuo', 'financeiro', 'publicado'
FROM (VALUES
 ('mutuo.despesa_por_conta','Despesa paga por outra empresa','Despesa paga por outra empresa','Toque quando uma empresa do grupo pagou uma conta que é de outra (aluguel, luz, seguro, reforma, equipamento).','A despesa passa para a empresa dona e o valor vira empréstimo entre as duas. O banco de nenhuma das duas muda.','a holding pagou o aluguel da loja','Usar para pró-labore ou conta pessoal de sócio — isso fica na empresa que pagou.',60),
 ('mutuo.despesa_por_conta.empresas','Despesa paga por outra empresa','Quem pagou e quem é a dona','Escolha a empresa que pagou e a empresa dona da despesa (do mesmo grupo).','Define de onde a despesa sai e para onde vai, e quem fica devendo a quem.','pagou: holding · dona: loja','Inverter as duas.',61),
 ('mutuo.despesa_por_conta.lista','Despesa paga por outra empresa','Despesas para marcar','Marque só as despesas que são da empresa dona. Nada é marcado sozinho.','Cada despesa marcada passa para a dona e vira empréstimo.','conta de luz da loja paga pela holding','Marcar pagamento de verdade da empresa que pagou.',62),
 ('mutuo.despesa_por_conta.categoria','Despesa paga por outra empresa','Categoria na empresa dona','A categoria em que a despesa entra na empresa dona. Já vem sugerida pelo nome da categoria de origem.','É onde a despesa aparece no resultado (DRE) da empresa dona; pode ser despesa, custo ou investimento (equipamento).','Aluguel','Deixar a sugestão sem conferir.',63),
 ('mutuo.despesa_por_conta.previa','Despesa paga por outra empresa','Ver o efeito','Toque para ver, antes de confirmar, o que muda na DRE (competência e caixa) e no saldo entre as empresas.','Nada é gravado na prévia. Despesa que não pode ser passada aparece com o porquê.','—','Confirmar sem olhar as recusadas.',64),
 ('mutuo.despesa_por_conta.desfazer','Despesa paga por outra empresa','Desfazer','Toque para devolver a despesa à empresa que pagou.','A categoria original volta, a despesa e o empréstimo recebido saem da empresa dona e o saldo a devolver desce.','passou a conta errada','Desfazer depois de já ter devolução registrada — aí o BPO corrige.',65)
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='erp_ajuda_campo')
ON CONFLICT (chave) DO UPDATE SET
  grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo, o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve = EXCLUDED.para_que_serve, exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum,
  ordem = EXCLUDED.ordem, rota = EXCLUDED.rota, vertical = EXCLUDED.vertical, status = EXCLUDED.status;
