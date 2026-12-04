-- Consultor IA · NOTAS FISCAIS na camada semântica (P0 · FC Pisos · CEO 01/12 15:58).
-- ADITIVA: cria 2 VIEWS de leitura no schema consultor (notas_emitidas, notas_recebidas), no mesmo molde de
-- consultor.contratos/parceiros (filtro por consultor.empresa_atual(), security_barrier, GRANT só ao consultor_leitor),
-- + dicionário das colunas novas + alias "tabela" em consultor.dicionario_view (conserta o bug do analista que
-- consultava a coluna "tabela", que não existia — a coluna é "relacao"). NÃO altera nenhuma erp_nfe_*/erp_nfse_*.
-- LGPD/segurança: documento mascarado por consultor.mask_doc (CPF -> ***.***.***-NN; CNPJ mantém); as visões NUNCA
-- expõem xml_raw/xml_url/provider_raw/payload_enviado/resumo_raw, e-mail nem endereço do destinatário/tomador/emitente.

-- ============================ NOTAS EMITIDAS ============================
-- NF-e (modelo 55) + NFC-e (modelo 65), ambas em erp_nfe_emitidas; e NFS-e (erp_nfse_emitidas).
CREATE OR REPLACE VIEW consultor.notas_emitidas WITH (security_barrier = true) AS
 SELECT
    n.id,
    n.company_id,
    CASE WHEN n.modelo = '65' THEN 'nfce' ELSE 'nfe' END AS tipo,
    n.numero,
    n.serie,
    n.data_emissao,
    NULL::date                                    AS competencia,
    n.status,
    n.destinatario_razao_social                   AS cliente,
    consultor.mask_doc(
      COALESCE(NULLIF(n.destinatario_cnpj, ''), n.destinatario_cpf),
      CASE WHEN COALESCE(NULLIF(n.destinatario_cnpj, ''), '') = '' THEN 'fisica' ELSE 'juridica' END
    )                                             AS cliente_documento,
    n.valor_total                                 AS valor_total,
    n.valor_total                                 AS valor_liquido,   -- NF-e/NFC-e: líquido = total
    NULL::numeric                                 AS valor_iss,
    n.valor_icms                                  AS valor_icms,
    NULL::numeric                                 AS valor_retencoes,
    NULL::uuid                                    AS obra_id,
    n.pedido_id,
    n.erp_receber_id                              AS titulo_receber_id,
    n.motivo_rejeicao,
    ('/dashboard/fiscal/nfe?id=' || n.id)         AS link
   FROM public.erp_nfe_emitidas n
  WHERE n.company_id = consultor.empresa_atual()
UNION ALL
 SELECT
    s.id,
    s.company_id,
    'nfse'                                        AS tipo,
    s.numero,
    s.serie,
    s.data_emissao,
    s.data_competencia                            AS competencia,
    s.status,
    s.tomador_razao_social                        AS cliente,
    consultor.mask_doc(
      COALESCE(NULLIF(s.tomador_cnpj, ''), s.tomador_cpf),
      CASE WHEN COALESCE(NULLIF(s.tomador_cnpj, ''), '') = '' THEN 'fisica' ELSE 'juridica' END
    )                                             AS cliente_documento,
    s.valor_servicos                              AS valor_total,
    s.valor_liquido                               AS valor_liquido,
    s.valor_iss                                   AS valor_iss,
    NULL::numeric                                 AS valor_icms,
    s.valor_retencoes                             AS valor_retencoes,
    s.obra_id,
    s.pedido_id,
    s.erp_receber_id                              AS titulo_receber_id,
    s.motivo_rejeicao,
    ('/dashboard/fiscal/nfse?id=' || s.id)        AS link
   FROM public.erp_nfse_emitidas s
  WHERE s.company_id = consultor.empresa_atual();

-- ============================ NOTAS RECEBIDAS ============================
-- NF-e recebidas (erp_nfe_recebidas) + NFS-e tomadas (erp_nfse_recebidas).
CREATE OR REPLACE VIEW consultor.notas_recebidas WITH (security_barrier = true) AS
 SELECT
    r.id,
    r.company_id,
    CASE WHEN r.modelo = '65' THEN 'nfce' ELSE 'nfe' END AS tipo,
    r.numero,
    r.serie,
    r.data_emissao,
    r.emitente_razao                              AS fornecedor,
    consultor.mask_doc(r.emitente_cnpj, 'juridica') AS fornecedor_documento,
    r.valor_total,
    r.status,
    r.status_manifestacao                         AS manifestacao,
    r.lancado_pagar,
    r.pedido_compra_id                            AS vinculado_pagar_id,
    ('/dashboard/fiscal/nfe-recebidas?id=' || r.id) AS link
   FROM public.erp_nfe_recebidas r
  WHERE r.company_id = consultor.empresa_atual()
UNION ALL
 SELECT
    t.id,
    t.company_id,
    'nfse'                                        AS tipo,
    t.numero,
    t.serie,
    t.data_emissao::timestamptz                   AS data_emissao,
    t.prestador_razao                             AS fornecedor,
    consultor.mask_doc(t.prestador_cnpj, 'juridica') AS fornecedor_documento,
    t.valor_total,
    t.status,
    NULL::text                                    AS manifestacao,
    (t.vinculado_pagar_id IS NOT NULL)            AS lancado_pagar,
    t.vinculado_pagar_id,
    ('/dashboard/fiscal/nfe-recebidas?id=' || t.id) AS link
   FROM public.erp_nfse_recebidas t
  WHERE t.company_id = consultor.empresa_atual();

-- GRANT: só o papel de leitura do consultor (como as demais visões).
REVOKE ALL ON consultor.notas_emitidas  FROM PUBLIC;
REVOKE ALL ON consultor.notas_recebidas FROM PUBLIC;
GRANT SELECT ON consultor.notas_emitidas  TO consultor_leitor;
GRANT SELECT ON consultor.notas_recebidas TO consultor_leitor;

-- ============================ DICIONÁRIO ============================
INSERT INTO consultor.dicionario (relacao, coluna, descricao) VALUES
 ('notas_emitidas','tipo','tipo da nota: nfe = NF-e (produto, modelo 55); nfce = NFC-e (consumidor, modelo 65); nfse = NFS-e (serviço)'),
 ('notas_emitidas','numero','número da nota fiscal'),
 ('notas_emitidas','serie','série da nota'),
 ('notas_emitidas','data_emissao','quando a nota foi emitida'),
 ('notas_emitidas','competencia','mês de competência (só NFS-e); na NF-e/NFC-e fica em branco'),
 ('notas_emitidas','status','autorizada = nota válida; rejeitada = a prefeitura/SEFAZ recusou, não vale; cancelada = anulada depois de autorizada; processando = ainda em análise'),
 ('notas_emitidas','cliente','nome do cliente/destinatário (NF-e) ou do tomador do serviço (NFS-e)'),
 ('notas_emitidas','cliente_documento','CNPJ/CPF do cliente (CPF aparece mascarado por LGPD)'),
 ('notas_emitidas','valor_total','valor total da nota'),
 ('notas_emitidas','valor_liquido','o que o cliente paga depois das retenções (NFS-e); na NF-e/NFC-e é igual ao valor_total'),
 ('notas_emitidas','valor_iss','ISS da nota de serviço (só NFS-e)'),
 ('notas_emitidas','valor_icms','ICMS da nota de produto (só NF-e/NFC-e)'),
 ('notas_emitidas','valor_retencoes','total de retenções da NFS-e (IRRF, PIS, COFINS, CSLL, INSS, ISS retido)'),
 ('notas_emitidas','obra_id','obra ligada à nota de serviço (só NFS-e)'),
 ('notas_emitidas','pedido_id','pedido/venda que originou a nota'),
 ('notas_emitidas','titulo_receber_id','título a receber gerado por esta nota (ligação com o financeiro)'),
 ('notas_emitidas','motivo_rejeicao','por que a SEFAZ/prefeitura rejeitou a nota (quando status = rejeitada)'),
 ('notas_emitidas','link','caminho da tela para abrir a nota emitida'),
 ('notas_recebidas','tipo','tipo da nota recebida: nfe = NF-e de fornecedor; nfse = NFS-e tomada (serviço contratado)'),
 ('notas_recebidas','numero','número da nota do fornecedor'),
 ('notas_recebidas','serie','série da nota do fornecedor'),
 ('notas_recebidas','data_emissao','quando o fornecedor emitiu a nota'),
 ('notas_recebidas','fornecedor','nome/razão social de quem emitiu a nota'),
 ('notas_recebidas','fornecedor_documento','CNPJ do fornecedor'),
 ('notas_recebidas','valor_total','valor total da nota recebida'),
 ('notas_recebidas','status','situação do processamento da nota recebida (ex.: aguardando_xml, resumo, completa, lancada)'),
 ('notas_recebidas','manifestacao','manifestação do destinatário na NF-e (ciência, confirmação, desconhecimento; só NF-e)'),
 ('notas_recebidas','lancado_pagar','verdadeiro quando a nota já virou um título no contas a pagar'),
 ('notas_recebidas','vinculado_pagar_id','pedido de compra / título a pagar vinculado à nota'),
 ('notas_recebidas','link','caminho da tela para abrir a nota recebida')
ON CONFLICT (relacao, coluna) DO UPDATE SET descricao = EXCLUDED.descricao;

-- Conserta o bug do analista que consultava consultor.dicionario_view pela coluna "tabela" (a coluna é "relacao").
-- ESCOLHA (explicada na PR): alias aditivo "tabela" (defensivo) — qualquer consulta do modelo com "tabela" ou "relacao"
-- passa a funcionar. Mantém as 3 colunas originais na mesma ordem (regra do CREATE OR REPLACE) e adiciona "tabela" ao
-- FIM. O prompt do analista também passa a dizer que o dicionário já vem no contexto (ver src/lib/consultor/agente.ts).
CREATE OR REPLACE VIEW consultor.dicionario_view WITH (security_barrier = true) AS
 SELECT relacao, coluna, descricao, relacao AS tabela FROM consultor.dicionario;
GRANT SELECT ON consultor.dicionario_view TO consultor_leitor;
