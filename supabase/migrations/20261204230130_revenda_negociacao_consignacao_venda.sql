-- Revenda · FASE 2b · a VENDA de veículo consignado vincula ao MESMO negócio da consignação (lado saída), em vez
-- de abrir um negócio 'venda' à parte. Estende fn_revenda_negociacao_vincular_nota (já aceita compra/venda/
-- consignacao_entrada/consignacao_retorno) para aceitar também 'consignacao_venda' → negócio tipo 'consignacao',
-- preenchendo veiculo_saida_id (igual ao retorno). Aditivo/idempotente (RD-52), mesma assinatura (4 args). NÃO
-- altera RLS nem perfil fiscal. NÃO muda payload/retorno da SEFAZ.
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
     OR p_tipo NOT IN ('compra','venda','consignacao_entrada','consignacao_retorno','consignacao_venda') THEN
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
  ELSE  -- consignacao_entrada | consignacao_retorno | consignacao_venda → MESMA negociação tipo 'consignacao'
    -- Lado da nota: entrada preenche veiculo_entrada_id; retorno e VENDA preenchem veiculo_saida_id (a saída do
    -- veículo consignado — por devolução ou por venda — é o lado saída do mesmo negócio).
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
              CASE WHEN p_tipo IN ('consignacao_retorno','consignacao_venda') THEN p_veiculo_id END,
              auth.uid())
      RETURNING id INTO v_neg;
    ELSE
      UPDATE public.revenda_negociacao SET
        veiculo_entrada_id = CASE WHEN p_tipo = 'consignacao_entrada' THEN p_veiculo_id ELSE veiculo_entrada_id END,
        veiculo_saida_id   = CASE WHEN p_tipo IN ('consignacao_retorno','consignacao_venda') THEN p_veiculo_id ELSE veiculo_saida_id END,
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
