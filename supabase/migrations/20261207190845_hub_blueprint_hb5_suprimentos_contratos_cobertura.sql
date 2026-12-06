-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — cluster HB5 Suprimentos/Contratos/Medicoes
-- Telas Ref. mercado 178, 181, 182, 183, 184, 185, 186, 188, 189 (1 requisito essencial cada, nunca
-- auditado). Esta migration SO grava blueprint_tela_cobertura (aditiva e idempotente, NOT EXISTS),
-- reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar requisito e sem tocar em dado de cliente.
--
-- Evidencia lida ao vivo (12/2026):
--  erp_cotacoes (numero, data_abertura, data_limite, data_fechamento, status, fornecedor_vencedor_id,
--    compra_gerada_id, os_id, solicitacao_id) + erp_cotacoes_itens + erp_cotacoes_fornecedores +
--    erp_cotacoes_propostas (preco_unitario, desconto_percentual, subtotal, disponivel): concorrencia
--    com planilha de itens, proposta por fornecedor, equalizacao e adjudicacao (vencedor) que GERA
--    compra (compra_gerada_id). Tela: src/app/dashboard/cotacoes/page.tsx (equalizacao/adjudicacao/vencedor).
--  obra_subempreiteiro_contrato (valor_total, retencao_pct, data_inicio, data_fim_prevista, status) +
--    obra_subempreiteiro_contrato_item (planilha de valores/SOV). Tela:
--    src/app/dashboard/projetos/obras/[id]/subempreiteiros/page.tsx.
--  obra_subempreiteiro_medicao (competencia, data_medicao, valor_bruto, retencao_pct, inss_pct, iss_pct,
--    status) + _item: medicao do subempreiteiro por periodo contra o contrato, com retencao e tributos.
--  erp_medicao_cliente (tabela_id, periodo_inicio, periodo_fim, total) + _item + erp_nfse_obra_medicao +
--    src/app/dashboard/projetos/obras/[id]/portal-cliente: medicao ao cliente e NFS-e; recebimento pela GE.
--  Partes/equipe da obra: src/app/dashboard/projetos/obras/[id]/partes. Alerta de seguro/documento do
--    fornecedor aparece apenas na ficha/cockpit da obra, nao em diretorio dedicado.
--  NAO existe rota em src/app/portal para proposta/qualificacao de fornecedor por link sem login.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- 178 HB5 Bidding
  ('cd985433-acc6-48d9-88dc-4dfd312faa8a', 'parcial',
   'erp_cotacoes + erp_cotacoes_itens + erp_cotacoes_fornecedores + erp_cotacoes_propostas dao a concorrencia com planilha de itens, proposta por fornecedor, equalizacao lado a lado e adjudicacao (fornecedor_vencedor_id) que GERA compra (compra_gerada_id); tela src/app/dashboard/cotacoes/page.tsx. FALTA o convite/recebimento de proposta por LINK ao fornecedor sem login (portal) e os lembretes automaticos de prazo.'),
  -- 181 HB5 Commitments
  ('57ea2c75-9c56-4684-a998-7f293ce871a2', 'parcial',
   'obra_subempreiteiro_contrato (valor_total, retencao_pct, data_inicio/fim, status) + obra_subempreiteiro_contrato_item dao o subcontrato com planilha de valores (SOV) e retencao; aprovacao pelo status; tela src/app/dashboard/projetos/obras/[id]/subempreiteiros/page.tsx. FALTA fluxo de aprovacao formal e aditivos/mudancas versionados sobre a SOV.'),
  -- 182 HB5 Company Directory
  ('374e8896-a78b-4c46-b8c3-a3a08cbf0ef5', 'parcial',
   'Fornecedores/empresas e o alerta de seguro/documento vencendo aparecem na ficha e no cockpit da obra (src/app/dashboard/projetos/obras/[id]/ficha e /cockpit). FALTA o diretorio consolidado de empresas por ESPECIALIDADE com o alerta dedicado de seguro/documento vencendo.'),
  -- 183 HB5 Directory (Project)
  ('8a261a7d-377e-4c61-a5d8-d68af45deb0e', 'parcial',
   'As partes/equipe da obra com papeis existem em src/app/dashboard/projetos/obras/[id]/partes. FALTA a distribuicao configuravel de avisos por papel (quem recebe o que) a partir desse diretorio.'),
  -- 184 HB5 Invoicing
  ('0ca4c7f5-e5db-4a49-986a-0d7b63e75317', 'parcial',
   'obra_subempreiteiro_medicao (competencia, valor_bruto, retencao_pct, inss_pct, iss_pct, status) + _item medem o subempreiteiro por periodo contra o contrato, com retencao e tributos. FALTA a medicao lancada contra a planilha de valores (SOV) item a item, os lembretes de prazo e o portal do subempreiteiro.'),
  -- 185 HB5 Planroom
  ('78257432-edfd-4fc1-b6bc-ec3022908b02', 'ausente',
   'A concorrencia interna (erp_cotacoes*) existe, mas NAO ha portal publico do fornecedor/subempreiteiro: nenhuma rota em src/app/portal permite ver o pacote da concorrencia e enviar proposta por LINK sem login.'),
  -- 186 HB5 Prequalification Portal
  ('26c56501-0a26-464c-b13f-384d3efe957c', 'ausente',
   'NAO existe portal de qualificacao do subempreiteiro por link (sem login): nenhuma rota em src/app/portal nem formulario publico de qualificacao; o cadastro de fornecedor so e preenchido internamente.'),
  -- 188 HB5 Prime Contracts
  ('f5d79ef4-969b-4d10-96db-f129b5b6bafd', 'parcial',
   'erp_medicao_cliente (tabela_id, periodo_inicio/fim, total) + _item + erp_nfse_obra_medicao e o portal-cliente da obra (src/app/dashboard/projetos/obras/[id]/portal-cliente) dao a medicao ao cliente e a NFS-e; o recebimento segue pela GE (RD-35). FALTA a planilha de valores (SOV) do contrato com o cliente e as mudancas contratuais (aditivos) versionadas.'),
  -- 189 HB5 Progress Billings
  ('08709765-c05c-4615-8536-8c51fbd84993', 'parcial',
   'As medicoes do subempreiteiro existem em obra_subempreiteiro_medicao (idem tela 184): medicao por periodo contra o contrato, com retencao e tributos. FALTA a medicao contra a planilha de valores (SOV) item a item e o portal do subempreiteiro.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
