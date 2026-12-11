-- NF-e de devolução de compra · NÚCLEO COMPARTILHADO (todas as empresas)
-- Problema (campo, KGF AUTOCENTER / Auto Mecânica Gean): ao devolver pelo botão "Devolver" dos Documentos
-- Recebidos, a tela de devolução abre SEM o fornecedor (destinatário) preenchido quando a nota de entrada
-- não tem fornecedor_id vinculado (o XML veio da Distribuição DF-e e o casamento com o cadastro não ocorreu).
-- Prova RD-38 (produção, leitura): a nota 1818330 da KGF tem erp_nfe_recebidas.fornecedor_id = NULL, mas EXISTE
-- um fornecedor ATIVO com o MESMO CNPJ do emitente (84586205001081 · SCHERER S A COMERCIO DE AUTOPECAS) na empresa.
-- Logo o preenchimento NÃO pode depender de fornecedor_id: tem de resolver pelo EMITENTE da nota.
--
-- Esta migration ESTENDE a função já existente fn_nfe_devolucao_tributos (reaproveitamento pedido na spec, em vez
-- de criar função nova) com um bloco `emitente` SOMENTE LEITURA — cnpj/razão/IE/UF + número/série/data/chave da nota
-- de origem, e o fornecedor cadastrado de mesmo CNPJ (fornecedor_id_match), se houver. Mantém a mesma assinatura
-- (uuid, text), a mesma guarda de empresa (get_user_company_ids/is_admin), STABLE SECURITY DEFINER e search_path fixo.
-- Aditiva: o retorno `itens` é idêntico ao de hoje; só acrescenta a chave `emitente`.
--
-- RD-100: nenhum nome de sistema de terceiros. RD-52: provada em Postgres local antes do PR.

BEGIN;

CREATE OR REPLACE FUNCTION public.fn_nfe_devolucao_tributos(p_company_id uuid, p_chave text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_nota uuid;
  v_out jsonb;
  v_emitente jsonb;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Sem acesso a esta empresa');
  END IF;

  SELECT id INTO v_nota
  FROM erp_nfe_recebidas
  WHERE company_id = p_company_id
    AND regexp_replace(COALESCE(chave_acesso,''),'\D','','g') = regexp_replace(COALESCE(p_chave,''),'\D','','g')
  LIMIT 1;

  IF v_nota IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Nota de compra nao encontrada nas recebidas');
  END IF;

  -- Bloco EMITENTE (somente leitura): dados do emitente da nota de entrada + fornecedor cadastrado de mesmo CNPJ.
  -- Serve para a tela de devolução preencher o destinatário mesmo quando a nota recebida não tem fornecedor_id.
  SELECT jsonb_build_object(
           'cnpj',                regexp_replace(COALESCE(r.emitente_cnpj,''),'\D','','g'),
           'razao',               r.emitente_razao,
           'ie',                  regexp_replace(COALESCE(r.emitente_ie,''),'\D','','g'),
           'uf',                  r.emitente_uf,
           'numero',              r.numero,
           'serie',               r.serie,
           'data_emissao',        r.data_emissao,
           'chave',               regexp_replace(COALESCE(r.chave_acesso,''),'\D','','g'),
           'fornecedor_id_nota',  r.fornecedor_id,
           -- fornecedor ATIVO da empresa com o MESMO CNPJ do emitente (quando a nota não trouxe fornecedor_id)
           'fornecedor_id_match', (
             SELECT f.id
             FROM erp_fornecedores f
             WHERE f.company_id = p_company_id
               AND f.ativo = true
               AND length(regexp_replace(COALESCE(r.emitente_cnpj,''),'\D','','g')) IN (11, 14)
               AND regexp_replace(COALESCE(f.cnpj_cpf, f.cpf_cnpj, ''),'\D','','g')
                   = regexp_replace(COALESCE(r.emitente_cnpj,''),'\D','','g')
             ORDER BY f.created_at NULLS LAST, f.id
             LIMIT 1
           )
         )
    INTO v_emitente
  FROM erp_nfe_recebidas r
  WHERE r.id = v_nota;

  SELECT jsonb_build_object('ok', true, 'itens', COALESCE(jsonb_agg(jsonb_build_object(
      'numero_item',   it.numero_item,
      'produto_id',    it.produto_id,
      'codigo_produto', it.codigo_produto,
      'descricao',     it.descricao,
      'cfop',          it.cfop,
      'quantidade',    it.quantidade,
      'valor_total',   it.valor_total,
      'icms', (SELECT jsonb_build_object('cst', t.cst, 'base', t.base_calculo, 'aliquota', t.aliquota_pct,
                                          'valor', t.valor, 'modbc', t.modalidade_bc)
                 FROM erp_nfe_recebidas_itens_tributo t
                WHERE t.item_id = it.id AND lower(t.tributo) = 'icms' LIMIT 1),
      'ipi', (SELECT jsonb_build_object('cst', t.cst, 'aliquota', t.aliquota_pct, 'valor', t.valor)
                 FROM erp_nfe_recebidas_itens_tributo t
                WHERE t.item_id = it.id AND lower(t.tributo) = 'ipi' LIMIT 1),
      'pis_cst',    (SELECT t.cst FROM erp_nfe_recebidas_itens_tributo t WHERE t.item_id = it.id AND lower(t.tributo) = 'pis' LIMIT 1),
      'cofins_cst', (SELECT t.cst FROM erp_nfe_recebidas_itens_tributo t WHERE t.item_id = it.id AND lower(t.tributo) = 'cofins' LIMIT 1)
    ) ORDER BY it.numero_item), '[]'::jsonb))
    INTO v_out
  FROM erp_nfe_recebidas_itens it
  WHERE it.nfe_recebida_id = v_nota;

  -- aditivo: acrescenta o bloco emitente ao retorno de hoje (itens inalterado).
  RETURN v_out || jsonb_build_object('emitente', v_emitente);
END $function$;

-- check_fn_guards: função SECURITY DEFINER → REVOKE anon ancorado + GRANT a quem a tela chama.
-- Leitura pura (STABLE, sem INSERT/UPDATE/DELETE) → sem fn__guarda_empresa (regra de guarda vale p/ gravação).
REVOKE ALL ON FUNCTION public.fn_nfe_devolucao_tributos(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_nfe_devolucao_tributos(uuid, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_nfe_devolucao_tributos(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_nfe_devolucao_tributos(uuid, text) TO service_role;

-- RD-95 · ajuda ("?") dos campos novos da tela de devolução (modelo de erp_ajuda_campo: rotulo/o_que_preencher/...).
INSERT INTO public.erp_ajuda_campo
  (rota, chave, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, grupo, ordem, status, versao, vertical)
VALUES
  ('/dashboard/fiscal/nfe/devolucao', 'fiscal.nfe.devolucao.observacoes',
   'Informações complementares (observações)',
   'Texto livre que você quer que apareça nas Informações Complementares da DANFE. Deixe em branco para sair só a '
   || 'referência automática à nota de origem.',
   'O que você digita é preservado e a linha da nota de origem (número, série, data e chave) é acrescentada sem '
   || 'repetir; os avisos fiscais obrigatórios continuam saindo. É o que o fornecedor lê na DANFE da devolução.',
   'Motivo da devolução: mercadoria avariada no transporte.',
   'Passar de 5000 caracteres: a nota não é emitida acima disso — encurte o texto (nada é cortado sozinho).',
   'Devolução de compra', 60, 'publicado', 1, 'fiscal'),
  ('/dashboard/fiscal/nfe/devolucao', 'fiscal.nfe.devolucao.destinatario_emitente',
   'Destinatário pelo emitente da nota',
   'Nada a digitar: quando a nota de entrada não está vinculada a um fornecedor cadastrado, a devolução usa os dados '
   || 'do emitente da própria nota (CNPJ, razão social, IE e UF) como destinatário.',
   'Deixa a devolução sair mesmo sem o fornecedor cadastrado. Se existir um fornecedor com o mesmo CNPJ, ele é '
   || 'selecionado automaticamente; nenhum cadastro é criado sozinho.',
   'Nota do emitente Distribuidora de Autopeças Ltda., CNPJ 00.000.000/0001-00, IE 000000000, UF SC.',
   'Esperar o fornecedor aparecer sozinho no seletor: se ele não está cadastrado, a nota usa os dados do emitente — '
   || 'cadastre-o depois, se quiser.',
   'Devolução de compra', 61, 'publicado', 1, 'fiscal')
ON CONFLICT (chave) DO NOTHING;

COMMIT;
