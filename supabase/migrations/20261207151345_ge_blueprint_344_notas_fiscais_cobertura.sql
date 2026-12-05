-- Reauditoria do Blueprint da Gestao Empresarial (gestao_empresarial) — tela 344
-- "GE-B8 · Notas Fiscais".
-- Placar sem cobertura para 13 requisitos essenciais. Esta migration SO grava blueprint_tela_cobertura
-- (aditiva e idempotente, NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar requisito,
-- sem abrir tela e sem tocar em dado de cliente. RD-100: descricao por termos genericos, sem nome de
-- sistema de terceiro.
--
-- O baseline dos 13 requisitos vinha de um comparativo de mercado (planilha), NAO de auditoria de codigo,
-- marcando tudo como "ausente". A verificacao ao vivo (05/12/2026) mostra um modulo fiscal robusto em
-- EMISSAO (src/app/dashboard/fiscal/nfe, nfse, gov-nfse, total-emitidas; src/components/fiscal/*;
-- src/app/api/fiscal/*), mais fraco em RECEPCAO/MANIFESTACAO, CT-e e algumas configuracoes. Resultado:
-- 4 atendido, 6 parcial, 3 ausente.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== ATENDIDO =====
  ('be484666-659b-4609-a64b-76dd42f0f5eb', 'atendido',
   'Configuracao para Emissao (empresa e serie): src/components/fiscal/ConfigFiscalEditCard.tsx define ambiente (producao/homologacao), serie, proximo numero e certificado por empresa. RD-38 provado no codigo vivo (05/12).'),
  ('3a6c6086-c198-4065-91d0-fad8618014db', 'atendido',
   'Emissao de NF-e: src/app/dashboard/fiscal/nfe (NFeListClient) + subrotas devolucao, devolucao-venda e remessa cobrem venda/devolucao/remessa; eventos geridos (carta de correcao 15-1000 chars, cancelamento com justificativa, timeline de eventos e consulta de protocolo). RD-38 (05/12).'),
  ('8d286237-b44e-4410-b720-bb79a204b35b', 'atendido',
   'Emissao de NFS-e: src/app/dashboard/fiscal/nfse + gov-nfse + src/components/fiscal/NFSeEmitirGovModal.tsx emitem NFS-e (prefeitura ou Ambiente Nacional) e o modal cria o contas a receber (erp_receber) pelo liquido (bruto - deducoes - desconto - retencoes). RD-38 (05/12).'),
  ('224625b9-9269-4f94-8f4a-988d1a697255', 'atendido',
   'Upload de NF-e: src/components/fiscal/UploadXmlRecebidaButton.tsx (um arquivo) e UploadXmlLoteRecebidas.tsx (varios XMLs ou .zip) importam XML de NF-e manualmente via fn_nfe_recebida_upload_xml. RD-38 (05/12).'),
  -- ===== PARCIAIS =====
  ('e7ad197b-6a74-4b32-9a3f-031207639683', 'parcial',
   'Configuracao de Recepcao: ha recepcao por NSU ("Buscar agora" em fiscal/nfe-recebidas) e config de webhook (src/components/fiscal/WebhookConfigCard.tsx). FALTA a tela unica de configuracao de recepcao automatica/manifestacao/importacao por empresa E filial cobrindo NF-e, CT-e e NFS-e. RD-38 (05/12).'),
  ('9fd089d8-8f6a-40de-8758-a047367e062a', 'parcial',
   'Configuracoes para Titulo (NFS-e): a emissao de NFS-e ja gera o contas a receber pelo liquido (NFSeEmitirGovModal -> erp_receber). FALTA a tela de MODELOS de titulo a receber/apropriacao configuraveis para NFS-e sem contrato. RD-38 (05/12).'),
  ('892251fd-1b27-4682-b485-9be26a251020', 'parcial',
   'Exportacao em Lote de Documentos Fiscais: ha download de XML e PDF POR NOTA (NFeListClient baixarNota xml/pdf; remessa baixarEspelhoNFePdf). FALTA a exportacao em LOTE (baixar de uma vez XML/PDF de varios documentos emitidos e recebidos). RD-38 (05/12).'),
  ('70d57a46-5c59-48ec-9e81-77a8458b14e8', 'parcial',
   'Historico da Importacao Automatica: fiscal/nfe-recebidas tem o ciclo NSU da SEFAZ ("Buscar agora"). FALTA a tela de HISTORICO das execucoes automaticas de busca (acompanhar cada execucao agendada, com resultado). RD-38 (05/12).'),
  ('29e7332e-95f1-4493-8324-52f7d790921b', 'parcial',
   'Operacoes de NF-e (natureza da operacao + CFOP + apropriacao): natureza e CFOP sao usados nos fluxos de emissao (NFePreviewModal, remessa, devolucao, devolucao-venda). FALTA o cadastro dedicado de naturezas de operacao (venda/devolucao/outros) com CFOPs e apropriacao de receita como tela propria. RD-38 (05/12).'),
  ('7f76867b-68e7-49af-a0c2-f880f85d9106', 'parcial',
   'Recepcao de NF-e: fiscal/nfe-recebidas consulta/recebe NF-e por NSU/XML contra o CNPJ, gera contas a pagar, entrada de estoque e vincula item->OS. FALTA a manifestacao do destinatario (ciencia/confirmacao/desconhecimento/operacao nao realizada). RD-38 (05/12).'),
  -- ===== AUSENTE =====
  ('341832d7-d7a1-46a6-952e-cafd678f636e', 'ausente',
   'Inutilizacao de NF-e: nao ha rota/feature para inutilizar numeracao de NF-e nao autorizada. O modulo de NF-e tem carta de correcao e cancelamento, mas nao inutilizacao de faixa de numeracao. RD-38 (05/12).'),
  ('1757f58e-e6b9-4783-9b0b-65719927226e', 'ausente',
   'Recepcao de CT-e: nao ha rota de recepcao de CT-e para receber e encaminhar a escrituracao. CT-e aparece so como dado disponivel em src/app/api/connectors/registry.ts, sem tela de recepcao. RD-38 (05/12).'),
  ('8b189ab4-af87-4527-895d-b1ad0d115cb3', 'ausente',
   'Recepcao de NFS-e: o modulo de NFS-e (fiscal/nfse, api/fiscal/nfse/emitir) e de EMISSAO. Nao ha recepcao de NFS-e de terceiros (ADN ou parceiro) com auditoria de retencoes e encaminhamento para contas a pagar ou medicao. RD-38 (05/12).')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
