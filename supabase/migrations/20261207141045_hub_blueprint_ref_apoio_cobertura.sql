-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — telas 117, 120, 122 e 128
-- "Ref. mercado" (HB5 Apoio / HB5 Suprimentos-Apoio / HB6 Engenharia / HB7 Portais):
-- 4 requisitos essenciais, um por tela, todos com baseline "ausente".
-- Esta migration SO grava a cobertura (aditiva, idempotente), reavaliada pelo CODIGO VIVO e
-- pelo BANCO (RD-38), sem alterar nenhum requisito, sem tocar menu/layout e sem tocar dado de
-- cliente. Nenhum nome de sistema de terceiros no texto (RD-100).
-- Resultado honesto desta rodada: 0 atendido - 3 parcial - 1 ausente.
--
-- Evidencia lida ao vivo (origin/main) + banco (projeto horsymhsinqcimflrtjo):
--  - 117 Cadastro de indexadores (INCC/CUB/IGP-M/IPCA) com atualizacao automatica -> PARCIAL:
--    existe reajuste de contrato (tabelas public.erp_contratos_reajustes e public.hub_permuta_reajuste;
--    tela src/app/dashboard/projetos/tabelas-preco/_componentes/ReajusteContrato.tsx), mas NAO ha um
--    cadastro de indexadores gerenciado (serie, periodicidade, modo de correcao) nem atualizacao
--    automatica do indice por fonte oficial.
--  - 120 Avaliacao de fornecedores/empreiteiros (nota baixa nao sugerida) -> PARCIAL:
--    a tabela public.erp_fornecedores ja tem as colunas avaliacao_qualidade, avaliacao_prazo,
--    avaliacao_preco e avaliacao_geral, mas nenhuma tela as le/escreve (grep avaliacao_qualidade|
--    avaliacao_geral em src = 0) e nao ha criterios com peso, media das ultimas N nem bloqueio/
--    sugestao em cotacao/pedido por nota minima.
--  - 122 Bloqueio de apropriacao em itens do orcamento -> AUSENTE:
--    grep "bloqueio.*(item|apropri|orcament)|bloquear.*apropri" em src = 0 e nenhuma tabela/funcao
--    de bloqueio de item de orcamento no banco; a apropriacao de compras/contratos nao respeita
--    marcacao de item bloqueado.
--  - 128 Portal do cliente da obra -> PARCIAL:
--    existe portal real em src/app/dashboard/projetos/obras/[id]/portal-cliente/page.tsx (convite do
--    cliente), visao do cliente em src/app/portal/obras/[id]/page.tsx e src/app/cliente/[company_id]/
--    [token]/page.tsx, com RPC public.fn_obra_portal_fotos; o cliente ve avanco, fotos do diario (RDO),
--    medicoes e faturas, em SO LEITURA, isolado por obra. Falta: 2a via de boleto, demonstrativo de
--    IR, assistencia tecnica, atualizacao cadastral, FAQ e autenticacao em dois fatores.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('7a7fddd1-20f8-48e0-92be-b4e494bf0dd1', 'parcial',
   'PARCIAL: reajuste de contrato existe (public.erp_contratos_reajustes, public.hub_permuta_reajuste; tela src/app/dashboard/projetos/tabelas-preco/_componentes/ReajusteContrato.tsx). Falta: cadastro de indexadores gerenciado (INCC/CUB/IGP-M/IPCA) com serie, periodicidade e modo de correcao, e atualizacao automatica do indice por fonte oficial.'),
  ('a2a2bf65-3470-47b8-87e7-04ddbf011fce', 'parcial',
   'PARCIAL: public.erp_fornecedores ja tem avaliacao_qualidade, avaliacao_prazo, avaliacao_preco e avaliacao_geral, mas nenhuma tela as usa (grep avaliacao_qualidade|avaliacao_geral em src = 0). Falta: criterios com peso, media das ultimas N avaliacoes, avaliacao em cotacao/pedido/nota/medicao e bloqueio/nao-sugestao do fornecedor por nota minima.'),
  ('915041bd-731a-4ff0-a928-f2f111867a13', 'ausente',
   'AUSENTE: nao ha bloqueio de apropriacao em itens do orcamento. grep "bloqueio.*(item|apropri|orcament)|bloquear.*apropri" em src = 0 e nenhuma tabela/funcao de item bloqueado no banco; a apropriacao de compras/contratos nao impede item marcado.'),
  ('85d2126d-fa6a-4a76-83d7-f47831f90bc5', 'parcial',
   'PARCIAL: portal do cliente da obra existe (src/app/dashboard/projetos/obras/[id]/portal-cliente/page.tsx; visao do cliente em src/app/portal/obras/[id]/page.tsx e src/app/cliente/[company_id]/[token]/page.tsx; RPC public.fn_obra_portal_fotos). O cliente ve avanco, fotos do diario (RDO), medicoes e faturas, SO LEITURA, isolado por obra. Falta: 2a via de boleto, demonstrativo de IR, assistencia tecnica, atualizacao cadastral, FAQ e autenticacao em dois fatores.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
