-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 324
-- "Preço, honorários e prestadores" (rota /dashboard/projetos/tabelas-preco).
-- Placar sem cobertura para 6 requisitos essenciais. Esta migration SO grava blueprint_tela_cobertura
-- (aditiva e idempotente, NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar requisito
-- e sem tocar em dado de cliente.
--
-- Evidencia lida ao vivo (12/2026):
--  Tela: src/app/dashboard/projetos/tabelas-preco/page.tsx -> HB2 Tabela de preco por cliente. Lista as
--    tabelas da empresa; o contrato inteiro aparece (faixas x condicoes com preco por celula + codigo do
--    item no cliente); calculadora acha a faixa, aplica o adicional e mostra a margem contra o custo.
--    Perfil consulta (viewer) SO le: o banco barra gravacao (gatilho trg_tabela_preco_trava_viewer +
--    fn_tabela_preco_pode_gravar) e a tela esconde as acoes. Regra unica em src/lib/hub/tabelaPreco.ts.
--    Componentes: MedicaoContrato, ReajusteContrato, SaldoContrato, VinculoCatalogo, ImportarArquivoIA.
--  Custo por m2 da mao de obra: src/lib/hub/custoMaoObra.ts (campo custo_m2 = custo de CONSTRUCAO por m2).
--  Cadastro mestre de fornecedores existe na GE: src/app/dashboard/cadastros/fornecedores/page.tsx.
--
--  LACUNAS: nao ha BANCO DE PRESTADORES/FORNECEDORES no Hub (especialidade, servicos, cidade/area de
--    atendimento, WhatsApp, historico por obra, cotacoes, contratos, avaliacao interna, favoritos) nem a
--    pesquisa/filtros por categoria/especialidade/regiao; o cadastro mestre da GE nao esta exposto como
--    banco de prestadores do Hub nem vinculado a conta no uso individual; nao existe o BLOCO OPCIONAL de
--    HONORARIOS (nenhuma referencia a honorario em src/app/dashboard/projetos nem em src/lib/hub), logo os
--    MODOS Construtora/Prestadora/Escritorio nao tem o bloco; faltam avaliacoes internas, protecao LGPD dos
--    dados pessoais do cadastro e rotina de revisao periodica/prevencao de duplicidade.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== PARCIAIS =====
  ('b4e75e35-3486-4131-8c67-fde35dd982f6', 'parcial',
   'Custo por m2 e tratado como custo de CONSTRUCAO da mao de obra em src/lib/hub/custoMaoObra.ts (campo custo_m2). Como NAO existe feature de honorario de projeto por m2 em lugar nenhum do Hub, nao ha mistura dos dois; FALTA a separacao EXPLICITA porque o lado "honorario por m2" ainda nao foi implementado para se opor ao custo por m2.'),
  ('c19aa8c0-dcae-4a8d-9bab-a5e825594d09', 'parcial',
   'Condicoes comerciais internas existem como tabela de preco por cliente (faixas x condicoes, codigo do item no cliente) com ACESSO RESTRITO: perfil consulta (viewer) so le, via trg_tabela_preco_trava_viewer + fn_tabela_preco_pode_gravar, e a tela esconde as acoes. FALTAM: avaliacoes internas de prestador, protecao LGPD dos dados pessoais do cadastro, revisao periodica de cadastros e prevencao de duplicidade.'),
  -- ===== AUSENTE =====
  ('93d794a5-d9f5-4966-be75-42bebaad7192', 'ausente',
   'Nao ha banco de prestadores/fornecedores no Hub com especialidade, servicos, cidade e area de atendimento, WhatsApp, historico por obra, cotacoes, contratos, avaliacao interna e favoritos: a rota /dashboard/projetos/tabelas-preco so trata tabela de preco e contratos; grep por especialidade/area_atendimento/favorito/avaliacao em src/app/dashboard/projetos e src/lib/hub nao retorna nada.'),
  ('9da62f3d-84de-49ad-985f-07c8f601f8fa', 'ausente',
   'MODOS com BLOCO OPCIONAL de honorarios: nenhuma referencia a honorario em src/app/dashboard/projetos nem em src/lib/hub (grep honorario/honorario vazio), logo os modos Construtora/Prestadora/Escritorio/Pessoa fisica nao tem o bloco de honorarios do arquiteto.'),
  ('7d72940e-2ce8-4c13-b54b-6461318caeea', 'ausente',
   'O cadastro mestre de fornecedores da GE existe (src/app/dashboard/cadastros/fornecedores/page.tsx), mas NAO esta exposto como banco de prestadores do Hub nem vinculado a conta do usuario no uso individual: a tela 324 nao consome esse cadastro e nao ha tela de prestadores do Hub que o reaproveite.'),
  ('ede00040-e607-4b59-bcce-3b0e201dad6c', 'ausente',
   'Nao ha pesquisa e filtros por categoria, especialidade, regiao, localidade e historico de atendimento: como o banco de prestadores do Hub nao existe, nao ha superficie de busca para ele.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
