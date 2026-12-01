-- NFS-e → financeiro pelo LÍQUIDO (pedido Jordana): emitir a nota primeiro; o botão "Gerar financeiro" abre a Nova
-- Receita já preenchida (como a OS) e, após salvar, VINCULA a(s) receita(s) à nota pelo líquido. NÃO altera
-- fn_nfse_gerar_financeiro, fn_nfse_estornar_financeiro nem o fluxo de pedido. ADITIVO/idempotente.

-- ╔═══ (1) líquido gravado na AUTORIZAÇÃO — um lugar p/ todos os provedores (trigger BEFORE UPDATE) ═══╗
-- O emissor já grava as retenções da nota (valor_iss_retido, valor_irrf, ...). Quando o status vira 'autorizada' e o
-- líquido ainda está nulo, grava valor_bruto/valor_retencoes/valor_liquido a partir dos PRÓPRIOS campos da nota
-- (fn_nfse_retencoes_totalizar). Idempotente: só quando valor_liquido IS NULL (não sobrescreve). Não mexe em nota já
-- emitida (só dispara na transição de status desta atualização) — notas antigas mostram o líquido calculado na hora.
CREATE OR REPLACE FUNCTION public.fn_nfse_liquido_na_autorizacao()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE v_bruto numeric; v_tot jsonb;
BEGIN
  IF NEW.status = 'autorizada' AND NEW.valor_liquido IS NULL THEN
    v_bruto := COALESCE(NEW.valor_bruto, NEW.valor_servicos, 0);
    v_tot := public.fn_nfse_retencoes_totalizar(v_bruto,
      COALESCE(NEW.valor_deducoes,0), COALESCE(NEW.valor_desconto_incondicionado,0),
      COALESCE(NEW.valor_iss_retido,0), COALESCE(NEW.valor_irrf,0), COALESCE(NEW.valor_pis_ret,0),
      COALESCE(NEW.valor_cofins_ret,0), COALESCE(NEW.valor_csll_ret,0), COALESCE(NEW.valor_inss_ret,0));
    NEW.valor_bruto := v_bruto;
    NEW.valor_retencoes := (v_tot->>'retencoes_total')::numeric;
    NEW.valor_liquido := (v_tot->>'valor_liquido')::numeric;
  END IF;
  RETURN NEW;
END $function$;

DROP TRIGGER IF EXISTS trg_nfse_liquido_na_autorizacao ON public.erp_nfse_emitidas;
CREATE TRIGGER trg_nfse_liquido_na_autorizacao
  BEFORE UPDATE ON public.erp_nfse_emitidas
  FOR EACH ROW EXECUTE FUNCTION public.fn_nfse_liquido_na_autorizacao();

-- ╔═══ líquido para EXIBIR (lista/modal) — calcula na hora, sem gravar (notas antigas, item 9) ═══╗
CREATE OR REPLACE FUNCTION public.fn_nfse_liquido(p_nfse_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_n record; v_claims text; v_bruto numeric; v_tot jsonb; v_ativo boolean;
BEGIN
  SELECT * INTO v_n FROM erp_nfse_emitidas WHERE id = p_nfse_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'nota_inexistente'); END IF;
  v_claims := current_setting('request.jwt.claims', true);
  IF v_claims IS NOT NULL AND v_claims <> '' THEN
    IF NOT (v_n.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao_empresa'); END IF;
  END IF;
  v_bruto := COALESCE(v_n.valor_bruto, v_n.valor_servicos, 0);
  v_tot := public.fn_nfse_retencoes_totalizar(v_bruto,
    COALESCE(v_n.valor_deducoes,0), COALESCE(v_n.valor_desconto_incondicionado,0),
    COALESCE(v_n.valor_iss_retido,0), COALESCE(v_n.valor_irrf,0), COALESCE(v_n.valor_pis_ret,0),
    COALESCE(v_n.valor_cofins_ret,0), COALESCE(v_n.valor_csll_ret,0), COALESCE(v_n.valor_inss_ret,0));
  -- financeiro "ativo" = marcado E com receita viva (não cancelada/excluída) — p/ o botão voltar após estorno externo
  v_ativo := COALESCE(v_n.financeiro_gerado,false) AND EXISTS (
    SELECT 1 FROM erp_receber r WHERE r.nfse_id = p_nfse_id AND r.company_id = v_n.company_id
       AND r.deleted_at IS NULL AND r.status <> 'cancelado');
  RETURN jsonb_build_object('ok', true, 'numero', v_n.numero, 'status', v_n.status,
    'valor_bruto', v_bruto, 'valor_retencoes', (v_tot->>'retencoes_total')::numeric, 'valor_liquido', (v_tot->>'valor_liquido')::numeric,
    'iss_retido', COALESCE(v_n.valor_iss_retido,0), 'irrf', COALESCE(v_n.valor_irrf,0), 'pis', COALESCE(v_n.valor_pis_ret,0),
    'cofins', COALESCE(v_n.valor_cofins_ret,0), 'csll', COALESCE(v_n.valor_csll_ret,0), 'inss', COALESCE(v_n.valor_inss_ret,0),
    'deducoes', COALESCE(v_n.valor_deducoes,0), 'desconto', COALESCE(v_n.valor_desconto_incondicionado,0),
    'financeiro_gerado', v_ativo, 'erp_receber_id', v_n.erp_receber_id,
    -- aviso (item 2): ISS marcado como retido mas a retenção está em R$ 0,00
    'aviso_iss_retido_zero', COALESCE(v_n.retem_iss,false) AND COALESCE(v_n.valor_iss_retido,0) = 0);
END $function$;
REVOKE ALL ON FUNCTION public.fn_nfse_liquido(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_nfse_liquido(uuid) TO authenticated, service_role;

-- ╔═══ (3) ajustar retenções da nota (antes de gerar o financeiro) ═══╗
CREATE OR REPLACE FUNCTION public.fn_nfse_retencoes_ajustar(
  p_nfse_id uuid, p_iss numeric DEFAULT 0, p_irrf numeric DEFAULT 0, p_pis numeric DEFAULT 0,
  p_cofins numeric DEFAULT 0, p_csll numeric DEFAULT 0, p_inss numeric DEFAULT 0,
  p_deducoes numeric DEFAULT 0, p_desconto numeric DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_n record; v_bruto numeric; v_tot jsonb;
BEGIN
  SELECT * INTO v_n FROM erp_nfse_emitidas WHERE id = p_nfse_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'nota_inexistente'); END IF;
  IF NOT (v_n.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao_empresa'); END IF;
  IF v_n.status <> 'autorizada' THEN RETURN jsonb_build_object('ok', false, 'erro', 'nota_nao_autorizada'); END IF;
  IF v_n.financeiro_gerado THEN RETURN jsonb_build_object('ok', false, 'erro', 'financeiro_ja_gerado'); END IF;

  v_bruto := COALESCE(v_n.valor_bruto, v_n.valor_servicos, 0);
  v_tot := public.fn_nfse_retencoes_totalizar(v_bruto, COALESCE(p_deducoes,0), COALESCE(p_desconto,0),
    COALESCE(p_iss,0), COALESCE(p_irrf,0), COALESCE(p_pis,0), COALESCE(p_cofins,0), COALESCE(p_csll,0), COALESCE(p_inss,0));
  UPDATE erp_nfse_emitidas SET
    valor_bruto=v_bruto, valor_iss_retido=COALESCE(p_iss,0), valor_irrf=COALESCE(p_irrf,0), valor_pis_ret=COALESCE(p_pis,0),
    valor_cofins_ret=COALESCE(p_cofins,0), valor_csll_ret=COALESCE(p_csll,0), valor_inss_ret=COALESCE(p_inss,0),
    valor_deducoes=COALESCE(p_deducoes,0), valor_desconto_incondicionado=COALESCE(p_desconto,0),
    valor_retencoes=(v_tot->>'retencoes_total')::numeric, valor_liquido=(v_tot->>'valor_liquido')::numeric, atualizado_em=now()
  WHERE id=p_nfse_id;
  RETURN jsonb_build_object('ok', true, 'valor_bruto', v_bruto,
    'valor_retencoes', (v_tot->>'retencoes_total')::numeric, 'valor_liquido', (v_tot->>'valor_liquido')::numeric);
END $function$;
REVOKE ALL ON FUNCTION public.fn_nfse_retencoes_ajustar(uuid, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_nfse_retencoes_ajustar(uuid, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric) TO authenticated, service_role;

-- ╔═══ (6) vincular a(s) receita(s) à nota pelo LÍQUIDO (espelho de fn_os_vincular_financeiro) ═══╗
CREATE OR REPLACE FUNCTION public.fn_nfse_vincular_financeiro(
  p_nfse_id uuid, p_receber_ids uuid[], p_aceitar_diferenca boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_n record; v_bruto numeric; v_tot jsonb; v_liq numeric; v_ret numeric;
  v_soma numeric; v_n_rec int; v_ativo boolean; r record;
BEGIN
  SELECT * INTO v_n FROM erp_nfse_emitidas WHERE id = p_nfse_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'nota_inexistente'); END IF;
  IF NOT (v_n.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao_empresa'); END IF;
  IF v_n.status <> 'autorizada' THEN RETURN jsonb_build_object('ok', false, 'erro', 'nota_nao_autorizada', 'status', v_n.status); END IF;

  -- idempotência: já gerado E com receita VIVA (não cancelada/excluída). Se a receita foi cancelada/excluída
  -- por fora, permite novo vínculo (o botão volta a aparecer).
  v_ativo := COALESCE(v_n.financeiro_gerado,false) AND EXISTS (
    SELECT 1 FROM erp_receber x WHERE x.nfse_id = p_nfse_id AND x.company_id = v_n.company_id
       AND x.deleted_at IS NULL AND x.status <> 'cancelado');
  IF v_ativo THEN RETURN jsonb_build_object('ok', false, 'erro', 'financeiro_ja_gerado', 'receber_id', v_n.erp_receber_id); END IF;

  -- anti-duplicata: nota de PEDIDO já faturado pelo bruto (fluxo OTC) tem título próprio → re-precificar pelo
  -- líquido é com a fn_nfse_gerar_financeiro (CASO A), não criar receita nova aqui. Protege o caminho do pedido.
  IF v_n.pedido_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM erp_receber x WHERE x.pedido_id = v_n.pedido_id AND x.deleted_at IS NULL
        AND NOT (x.id = ANY(p_receber_ids))) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'titulo_do_pedido_existente',
      'aviso', 'Este pedido já tem financeiro. Ajuste pelo líquido na própria nota (Gerar financeiro na emissão), não crie uma receita nova.'); END IF;

  IF p_receber_ids IS NULL OR array_length(p_receber_ids,1) IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_receitas'); END IF;

  -- todas as receitas existem, são da MESMA empresa e não excluídas
  SELECT count(*), COALESCE(sum(valor),0) INTO v_n_rec, v_soma FROM erp_receber
    WHERE id = ANY(p_receber_ids) AND company_id = v_n.company_id AND deleted_at IS NULL;
  IF v_n_rec <> array_length(p_receber_ids,1) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'receita_invalida', 'aviso', 'Alguma receita não existe nesta empresa.'); END IF;

  v_bruto := COALESCE(v_n.valor_bruto, v_n.valor_servicos, 0);
  v_tot := public.fn_nfse_retencoes_totalizar(v_bruto, COALESCE(v_n.valor_deducoes,0), COALESCE(v_n.valor_desconto_incondicionado,0),
    COALESCE(v_n.valor_iss_retido,0), COALESCE(v_n.valor_irrf,0), COALESCE(v_n.valor_pis_ret,0),
    COALESCE(v_n.valor_cofins_ret,0), COALESCE(v_n.valor_csll_ret,0), COALESCE(v_n.valor_inss_ret,0));
  v_ret := (v_tot->>'retencoes_total')::numeric; v_liq := (v_tot->>'valor_liquido')::numeric;

  -- a soma das receitas deve bater com o líquido (tolerância 1 centavo) — senão, só com aceite explícito
  IF abs(v_soma - v_liq) > 0.01 AND NOT p_aceitar_diferenca THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'soma_diferente_liquido',
      'soma_receitas', v_soma, 'valor_liquido', v_liq, 'aviso', 'A soma das receitas está diferente do líquido da nota.'); END IF;

  -- grava NF em cada receita (proporcional ao valor da receita) + vínculo sem sobrescrever
  FOR r IN SELECT * FROM erp_receber WHERE id = ANY(p_receber_ids) AND company_id = v_n.company_id AND deleted_at IS NULL LOOP
    UPDATE erp_receber SET
      nfse_id = p_nfse_id, numero_nf = COALESCE(numero_nf, v_n.numero), serie_nf = COALESCE(serie_nf, v_n.serie),
      valor_bruto_nf    = CASE WHEN v_soma > 0 THEN round(v_bruto * (r.valor / v_soma), 2) ELSE v_bruto END,
      valor_retencoes_nf= CASE WHEN v_soma > 0 THEN round(v_ret   * (r.valor / v_soma), 2) ELSE v_ret END,
      retencoes_nf = v_tot, valor_liquido = COALESCE(valor_liquido, r.valor),
      ref_externa_id = CASE WHEN COALESCE(ref_externa_id,'') = '' THEN p_nfse_id::text ELSE ref_externa_id END,
      ref_externa_sistema = CASE WHEN COALESCE(ref_externa_id,'') = '' THEN 'nfse' ELSE ref_externa_sistema END,
      observacoes = CASE WHEN p_aceitar_diferenca AND abs(v_soma - v_liq) > 0.01
                      THEN left(COALESCE(observacoes,'') || ' [diferença aceita: soma ' || v_soma || ' × líquido ' || v_liq || ']', 1000)
                      ELSE observacoes END,
      updated_at = now()
    WHERE id = r.id;
  END LOOP;

  UPDATE erp_nfse_emitidas SET financeiro_gerado = true, erp_receber_id = p_receber_ids[1], atualizado_em = now() WHERE id = p_nfse_id;

  RETURN jsonb_build_object('ok', true, 'modo', 'vinculado', 'receber_ids', to_jsonb(p_receber_ids),
    'valor_bruto', v_bruto, 'valor_retencoes', v_ret, 'valor_liquido', v_liq, 'soma_receitas', v_soma,
    'diferenca_aceita', (abs(v_soma - v_liq) > 0.01));
END $function$;
REVOKE ALL ON FUNCTION public.fn_nfse_vincular_financeiro(uuid, uuid[], boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_nfse_vincular_financeiro(uuid, uuid[], boolean) TO authenticated, service_role;

-- ╔═══ AJUDA "?" RD-95 ═══╗
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, 'NFS-e Emitidas', v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/fiscal/nfse', 'fiscal', 'publicado'
FROM (VALUES
 ('fiscal.nfse.liquido.bruto','Valor da nota (bruto)',
  'O valor dos serviços da nota, antes das retenções.', 'Base do cálculo do líquido.', 'R$ 10.500,00.',
  'Confundir bruto com o que entra na conta — quem entra é o líquido.', 40),
 ('fiscal.nfse.liquido.retencoes','Retenções',
  'ISS retido, IRRF, PIS, COFINS, CSLL e INSS retidos na nota.', 'O quanto é descontado do bruto pelo tomador.',
  'ISS 315 + INSS 1.155 = R$ 1.470,00.', 'Esquecer o INSS/ISS retido que o tomador segura.', 41),
 ('fiscal.nfse.liquido.valor','Valor líquido',
  'Bruto − deduções − desconto − retenções. É a base da receita.', 'O que realmente entra na conta — vira a receita.',
  'R$ 9.030,00.', 'Lançar a receita pelo bruto quando há retenção.', 42),
 ('fiscal.nfse.gerar_financeiro','Gerar financeiro',
  'Abre a Nova Receita já preenchida com o líquido da nota.', 'Primeiro a nota, depois o financeiro pelo líquido (como na OS).',
  'Clique e confira o vencimento.', 'Gerar antes de a nota autorizar — só autorizada gera.', 43),
 ('fiscal.nfse.receita_quadro','Receita da NFS-e',
  'Resumo da nota (bruto, retenções, líquido) no topo da Nova Receita.', 'Confere o valor da receita contra a nota sem trocar de tela.',
  'NFS-e 448 · líquido R$ 9.030,00.', 'Mudar o valor sem querer — ele vem do líquido, mas é editável.', 44),
 ('fiscal.nfse.receita_vencimento','Vencimento (NFS-e)',
  'Informe o vencimento combinado no fechamento desta venda.', 'Cada venda tem o seu prazo — não há padrão.',
  '30 dias após a entrega.', 'Deixar vazio — o vencimento é obrigatório.', 45),
 ('fiscal.nfse.ajustar_retencoes','Ajustar retenções',
  'Edite ISS retido, IRRF, PIS, COFINS, CSLL, INSS, deduções e desconto antes de gerar o financeiro.',
  'Corrige o líquido quando a retenção da nota precisa de ajuste.', 'Informar o IRRF que faltou.',
  'Ajustar depois de gerar o financeiro — só antes.', 46)
) AS v(chave, rotulo, o_que, para_que, exemplo, erro, ordem)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
