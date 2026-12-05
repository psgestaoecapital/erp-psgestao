-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — telas 135, 136, 137 e 138
-- "Ref. mercado" (HB8 Portais / HB8 Suporte a Decisao / HB9 Engenharia / HB9 Suporte a Decisao):
-- 4 requisitos essenciais, um por tela. Esta migration SO grava a cobertura (aditiva,
-- idempotente), reavaliada pelo CODIGO VIVO e pelo BANCO (RD-38), sem alterar requisito,
-- sem tocar menu/layout e sem tocar dado de cliente. Sem nome de terceiro no texto (RD-100).
-- Resultado honesto desta rodada: 0 atendido - 3 parcial - 1 ausente.
--
-- Evidencia lida ao vivo (origin/main) + banco (projeto horsymhsinqcimflrtjo):
--  - 135 Portal do corretor (espelho e vendas) -> AUSENTE: nao ha portal de corretor de vendas de
--    unidade/obra. grep "corretor" em src so acha "corretora" de investimentos no modulo Wealth
--    (src/components/wealth/cliente-conexoes-section.tsx), que nao e portal de vendas da obra.
--  - 136 Estudo de viabilidade (fluxo, VPL, TIR) antes do lancamento -> PARCIAL: existe o Modulo
--    Viabilidade de Projetos (src/app/dashboard/viabilidade/page.tsx) que gera laudo por IA com score,
--    margem projetada, payback e observacoes de fluxo de caixa. Falta: calculo estruturado por
--    premissas com VPL e TIR e cadastro de cenarios antes do lancamento.
--  - 137 Comparativo de versoes de orcamento explicado por IA -> PARCIAL: a proposta/orcamento ja
--    tem versao e origem (erp_orcamentos.versao, orcamento_origem_id; src/app/dashboard/projetos/
--    propostas/page.tsx conta revisoes e compara com o BDI padrao). Falta: comparar duas versoes lado
--    a lado com a diferenca explicada por IA.
--  - 138 Custo por nivel com analise de desvios por IA -> PARCIAL: a tela de custo
--    (src/app/dashboard/custo/page.tsx) ja mostra o custo por nivel com orcado x realizado (desvio).
--    Falta: a explicacao dos desvios por IA.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('b6546dcf-cfb9-44a1-aee0-140e17ddfe4c', 'ausente',
   'AUSENTE: nao ha portal de corretor de vendas de unidade/obra. grep "corretor" em src so acha "corretora" de investimentos no modulo Wealth (src/components/wealth/cliente-conexoes-section.tsx), que nao e espelho de vendas da obra.'),
  ('97edd4d0-b8d0-45ec-b8f1-4fd6a9b3db75', 'parcial',
   'PARCIAL: existe o Modulo Viabilidade de Projetos (src/app/dashboard/viabilidade/page.tsx) com laudo por IA (score, margem projetada, payback, observacoes de fluxo de caixa). Falta: calculo estruturado por premissas com VPL e TIR e cadastro de cenarios antes do lancamento.'),
  ('0cd78f5a-149c-4365-b631-adcc2f6d932c', 'parcial',
   'PARCIAL: proposta/orcamento ja tem versao e origem (erp_orcamentos.versao, orcamento_origem_id; src/app/dashboard/projetos/propostas/page.tsx conta revisoes e compara com o BDI padrao). Falta: comparar duas versoes lado a lado com a diferenca explicada por IA.'),
  ('c0ee0084-b42e-47bf-b73e-1a4ae4c73bf8', 'parcial',
   'PARCIAL: a tela de custo (src/app/dashboard/custo/page.tsx) ja mostra o custo por nivel com orcado x realizado (desvio). Falta: a explicacao dos desvios por IA.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
