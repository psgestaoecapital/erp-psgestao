-- Revenda · FASE 3 · capturar o REMETENTE da nota de entrada também para compra PJ e troca (hoje só compra PF tinha
-- os dados, em veic_veiculo.vendedor_pf). Reusa o MESMO jsonb vendedor_pf nas 3 origens (o builder deriva PF/PJ pelo
-- tamanho do documento). Aditivo/idempotente (RD-52). NÃO altera RLS nem perfil fiscal. NÃO muda payload da SEFAZ.
-- Esta função é o "salvar" da ficha (veículos já criados sem o remetente, como os de teste); o modal "Novo veículo"
-- grava o mesmo vendedor_pf via fn_veic_criar.

CREATE OR REPLACE FUNCTION public.fn_veic_remetente_salvar(
  p_veiculo_id uuid, p_remetente jsonb, p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_company uuid; v_autor uuid := auth.uid(); v_doc text; v_nome text; v_jsonb jsonb;
BEGIN
  SELECT company_id INTO v_company FROM veic_veiculo WHERE id = p_veiculo_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'veiculo_nao_encontrado'); END IF;
  -- Guarda de empresa (SECURITY DEFINER grava): chamador sem acesso é barrado; sem sessão/admin passam.
  PERFORM public.fn__guarda_empresa(v_company);

  v_nome := NULLIF(btrim(coalesce(p_remetente->>'nome', '')), '');
  v_doc  := NULLIF(regexp_replace(coalesce(p_remetente->>'documento', p_remetente->>'cpf', ''), '\D', '', 'g'), '');
  IF v_doc IS NOT NULL AND length(v_doc) NOT IN (11, 14) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'documento_invalido', 'campo', 'remetente_documento'); END IF;

  -- Monta o vendedor_pf (mesma forma que o modal grava): NULL quando tudo vazio (limpa o remetente).
  IF v_nome IS NULL AND v_doc IS NULL THEN
    v_jsonb := NULL;
  ELSE
    v_jsonb := jsonb_strip_nulls(jsonb_build_object(
      'nome', v_nome,
      'documento', v_doc,
      'cep', NULLIF(regexp_replace(coalesce(p_remetente->>'cep',''), '\D', '', 'g'), ''),
      'logradouro', NULLIF(btrim(coalesce(p_remetente->>'logradouro','')), ''),
      'numero', NULLIF(btrim(coalesce(p_remetente->>'numero','')), ''),
      'bairro', NULLIF(btrim(coalesce(p_remetente->>'bairro','')), ''),
      'municipio', NULLIF(btrim(coalesce(p_remetente->>'municipio','')), ''),
      'uf', NULLIF(upper(btrim(coalesce(p_remetente->>'uf',''))), '')
    ));
  END IF;

  UPDATE veic_veiculo SET vendedor_pf = v_jsonb, updated_by = v_autor, updated_at = now()
  WHERE id = p_veiculo_id;

  INSERT INTO veic_veiculo_evento(company_id, veiculo_id, tipo, descricao, usuario_id, payload)
  VALUES (v_company, p_veiculo_id, 'edicao',
          CASE WHEN v_jsonb IS NULL THEN 'Remetente da entrada removido' ELSE 'Remetente da entrada salvo' END,
          v_autor, jsonb_build_object('tem_remetente', v_jsonb IS NOT NULL));

  RETURN jsonb_build_object('ok', true, 'tem_remetente', v_jsonb IS NOT NULL);
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('ok', false, 'erro', 'falha_ao_salvar', 'sqlstate', SQLSTATE, 'mensagem', SQLERRM);
END $function$;

REVOKE EXECUTE ON FUNCTION public.fn_veic_remetente_salvar(uuid, jsonb, uuid) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_veic_remetente_salvar(uuid, jsonb, uuid) TO authenticated, service_role;

-- Ajuda (RD-95) do campo novo (remetente da entrada na ficha). Uma chave cobre o grupo.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, status)
VALUES
 ('revenda.veiculo.remetente_entrada', '/dashboard/revenda/veiculo', 'Entrada', 'Remetente da entrada (quem vendeu/entregou o veículo)',
  'Quem entregou o veículo à loja: na compra PF o vendedor (nome + CPF), na compra PJ o fornecedor (razão social + CNPJ), na troca quem deu o carro (nome + CPF/CNPJ). Em todos, o endereço (logradouro, número, bairro, município, UF, CEP).',
  'É o destinatário/remetente da NF-e de entrada do veículo — a nota não emite sem esses dados.',
  'Compra PJ: AUTO PEÇAS CENTRO LTDA, CNPJ 12.345.678/0001-90, Rua das Flores 100, Centro, Criciúma/SC, 88800-000.',
  'Deixar o remetente em branco: a NF-e de entrada fica incompleta e a SEFAZ rejeita por falta do destinatário.',
  'revenda_veiculos', 'publicado')
ON CONFLICT DO NOTHING;
