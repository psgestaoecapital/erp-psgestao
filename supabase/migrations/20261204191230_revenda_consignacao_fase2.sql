-- Revenda · FASE 2 · emitir NF-e de consignação (ENTRADA + RETORNO) pela Negociação. Depende da FASE 1
-- (revenda_negociacao + fn_revenda_negociacao_vincular_nota + erp_nfe_emitidas.negociacao_id, já na main).
-- Aditivo/idempotente (RD-52). NÃO altera RLS de tabela existente, NÃO muda payload/retorno da SEFAZ.
-- Perfis consignacao_entrada (CFOP 1949/2949, CSOSN 041, cBenef SC999999, IBS/CBS 410/410999) e
-- consignacao_retorno (5949/6949, SC820019, 410/410999) já estão prontos em veic_perfil_fiscal_operacao.

-- 1) Endereço do consignante (destinatário/remetente das notas de consignação). Hoje só nome/documento/valor.
ALTER TABLE public.veic_veiculo
  ADD COLUMN IF NOT EXISTS consignante_endereco jsonb;
COMMENT ON COLUMN public.veic_veiculo.consignante_endereco IS 'Endereço do consignante (dono do veículo) para as NF-e de consignação: {logradouro,numero,bairro,cidade,uf,cep}.';

-- 1b) origem_tipo da nota: incluir 'veic_consignacao_entrada' (a rota grava esse vínculo para a ficha listar a
-- nota de ENTRADA em consignação). Sem isto o CHECK erp_nfe_emitidas_origem_tipo_chk recusa o UPDATE (best-effort,
-- só loga) e a nota autoriza mas não aparece na ficha. Preserva TODOS os valores atuais (def viva conferida, RD-38).
ALTER TABLE public.erp_nfe_emitidas DROP CONSTRAINT IF EXISTS erp_nfe_emitidas_origem_tipo_chk;
ALTER TABLE public.erp_nfe_emitidas ADD CONSTRAINT erp_nfe_emitidas_origem_tipo_chk
  CHECK (origem_tipo IS NULL OR origem_tipo = ANY (ARRAY[
    'os','obra','pedido','venda','devolucao_compra','avulsa',
    'veic_entrada','veic_consignacao_retorno','veic_consignacao_entrada'
  ]));

-- 2) fn_veic_consignacao_salvar: passa a gravar também o endereço (p_endereco jsonb). Mesma guarda/rastro.
--    Troca de assinatura (6 → 7 args): DROP da antiga + CREATE da nova (p_endereco DEFAULT NULL → retrocompat).
DROP FUNCTION IF EXISTS public.fn_veic_consignacao_salvar(uuid, boolean, text, text, numeric, uuid);
CREATE OR REPLACE FUNCTION public.fn_veic_consignacao_salvar(
  p_veiculo_id uuid, p_consignado boolean, p_nome text, p_documento text, p_valor numeric, p_user uuid,
  p_endereco jsonb DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_company uuid; v_autor uuid := auth.uid(); v_doc text;
BEGIN
  SELECT company_id INTO v_company FROM veic_veiculo WHERE id = p_veiculo_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'veiculo_nao_encontrado'); END IF;
  IF NOT (v_company IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;

  IF p_consignado AND NULLIF(btrim(coalesce(p_nome, '')), '') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nome_obrigatorio', 'campo', 'consignante_nome'); END IF;
  v_doc := NULLIF(regexp_replace(coalesce(p_documento, ''), '\D', '', 'g'), '');
  IF v_doc IS NOT NULL AND length(v_doc) NOT IN (11, 14) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'documento_invalido', 'campo', 'consignante_documento'); END IF;
  IF p_valor IS NOT NULL AND p_valor < 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'valor_invalido', 'campo', 'consignante_valor_combinado'); END IF;

  UPDATE veic_veiculo SET
    consignado                  = coalesce(p_consignado, false),
    consignante_nome            = CASE WHEN p_consignado THEN NULLIF(btrim(p_nome), '') ELSE NULL END,
    consignante_documento       = CASE WHEN p_consignado THEN v_doc ELSE NULL END,
    consignante_valor_combinado = CASE WHEN p_consignado THEN p_valor ELSE NULL END,
    consignante_endereco        = CASE WHEN p_consignado THEN p_endereco ELSE NULL END,
    updated_by = v_autor, updated_at = now()
  WHERE id = p_veiculo_id;

  INSERT INTO veic_veiculo_evento(company_id, veiculo_id, tipo, descricao, usuario_id, payload)
  VALUES (v_company, p_veiculo_id, 'edicao',
          CASE WHEN p_consignado THEN 'Consignação do veículo salva' ELSE 'Consignação removida' END,
          v_autor, jsonb_build_object('consignado', coalesce(p_consignado, false)));

  RETURN jsonb_build_object('ok', true, 'consignado', coalesce(p_consignado, false));
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('ok', false, 'erro', 'falha_ao_salvar', 'sqlstate', SQLSTATE, 'mensagem', SQLERRM);
END $function$;

REVOKE EXECUTE ON FUNCTION public.fn_veic_consignacao_salvar(uuid, boolean, text, text, numeric, uuid, jsonb) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_veic_consignacao_salvar(uuid, boolean, text, text, numeric, uuid, jsonb) TO authenticated, service_role;

-- 3) fn_revenda_negociacao_vincular_nota: aceitar consignação (entrada + retorno). ENTRADA e RETORNO pertencem
--    à MESMA negociação tipo 'consignacao' (um fluxo só): entrada preenche o lado entrada, retorno o lado saída.
--    Mesma assinatura (4 args); p_tipo passa a aceitar 'consignacao_entrada'/'consignacao_retorno'.
CREATE OR REPLACE FUNCTION public.fn_revenda_negociacao_vincular_nota(
  p_company_id uuid, p_nota_id uuid, p_tipo text, p_veiculo_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_neg uuid;
BEGIN
  IF p_company_id IS NULL OR p_nota_id IS NULL
     OR p_tipo NOT IN ('compra','venda','consignacao_entrada','consignacao_retorno') THEN
    RETURN NULL;
  END IF;

  -- Guarda de empresa (SECURITY DEFINER grava): chamador sem acesso à empresa do registro é barrado;
  -- sem sessão (service_role, o caminho da emissão) e admin passam (fn__guarda_empresa).
  PERFORM public.fn__guarda_empresa(p_company_id);

  IF p_tipo = 'venda' THEN
    SELECT id INTO v_neg FROM public.revenda_negociacao
      WHERE company_id = p_company_id AND tipo = 'venda'
        AND veiculo_saida_id IS NOT DISTINCT FROM p_veiculo_id
        AND status IN ('aberta','faturando')
      ORDER BY criado_em DESC LIMIT 1;
    IF v_neg IS NULL THEN
      INSERT INTO public.revenda_negociacao (company_id, tipo, status, veiculo_saida_id, created_by)
      VALUES (p_company_id, 'venda', 'aberta', p_veiculo_id, auth.uid())
      RETURNING id INTO v_neg;
    END IF;
  ELSIF p_tipo = 'compra' THEN
    SELECT id INTO v_neg FROM public.revenda_negociacao
      WHERE company_id = p_company_id AND tipo = 'compra'
        AND veiculo_entrada_id IS NOT DISTINCT FROM p_veiculo_id
        AND status IN ('aberta','faturando')
      ORDER BY criado_em DESC LIMIT 1;
    IF v_neg IS NULL THEN
      INSERT INTO public.revenda_negociacao (company_id, tipo, status, veiculo_entrada_id, created_by)
      VALUES (p_company_id, 'compra', 'aberta', p_veiculo_id, auth.uid())
      RETURNING id INTO v_neg;
    END IF;
  ELSE  -- consignacao_entrada | consignacao_retorno → MESMA negociação tipo 'consignacao'
    SELECT id INTO v_neg FROM public.revenda_negociacao
      WHERE company_id = p_company_id AND tipo = 'consignacao'
        AND (veiculo_entrada_id IS NOT DISTINCT FROM p_veiculo_id
             OR veiculo_saida_id IS NOT DISTINCT FROM p_veiculo_id)
        AND status IN ('aberta','faturando')
      ORDER BY criado_em DESC LIMIT 1;
    IF v_neg IS NULL THEN
      INSERT INTO public.revenda_negociacao (company_id, tipo, status, veiculo_entrada_id, veiculo_saida_id, created_by)
      VALUES (p_company_id, 'consignacao', 'aberta',
              CASE WHEN p_tipo = 'consignacao_entrada' THEN p_veiculo_id END,
              CASE WHEN p_tipo = 'consignacao_retorno' THEN p_veiculo_id END,
              auth.uid())
      RETURNING id INTO v_neg;
    ELSE
      -- preenche só o lado desta nota, sem sobrescrever o outro (entrada ↔ lado entrada; retorno ↔ lado saída).
      UPDATE public.revenda_negociacao SET
        veiculo_entrada_id = CASE WHEN p_tipo = 'consignacao_entrada' THEN p_veiculo_id ELSE veiculo_entrada_id END,
        veiculo_saida_id   = CASE WHEN p_tipo = 'consignacao_retorno' THEN p_veiculo_id ELSE veiculo_saida_id END,
        atualizado_em = now()
      WHERE id = v_neg;
    END IF;
  END IF;

  UPDATE public.erp_nfe_emitidas
    SET negociacao_id = v_neg, atualizado_em = now()
    WHERE id = p_nota_id AND company_id = p_company_id;

  RETURN v_neg;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_revenda_negociacao_vincular_nota(uuid, uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_revenda_negociacao_vincular_nota(uuid, uuid, text, uuid) TO authenticated, service_role;

-- 4) Ajuda (RD-95) do campo novo (endereço do consignante). Uma chave cobre o grupo de endereço.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, status)
VALUES
 ('revenda.veiculo.consignante_endereco', '/dashboard/revenda/veiculo', 'Consignação', 'Endereço do consignante',
  'Endereço do dono do veículo: logradouro, número, bairro, município, UF e CEP.',
  'É o endereço que vai na NF-e de consignação (entrada e retorno) como destinatário/remetente — a nota não autoriza sem ele.',
  'Rua das Palmeiras, 123, Centro, Florianópolis/SC, 88010-000.',
  'Deixar o endereço em branco: a SEFAZ rejeita a nota por falta de endereço do destinatário.',
  'revenda_veiculos', 'publicado')
ON CONFLICT DO NOTHING;
