-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 331 (Hub V30)
-- Marca e nome do produto x nomes funcionais das telas. 1 requisito essencial sem cobertura. Esta migration SO
-- grava blueprint_tela_cobertura (aditiva e idempotente, NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS
-- (RD-38), sem alterar requisito e sem tocar em dado de cliente.
--
-- Evidencia lida ao vivo (12/2026) em system_screens (rota ILIKE '/dashboard/projetos/obras%'):
--  As telas MANTEM nomes de FUNCAO, nao de produto: "Obras (lista)", "Cronograma da obra",
--  "Orcamento por EAP", "Diario de Obra (RDO)", "Custos da obra", "Medicoes ao cliente",
--  "Resultado por obra" etc. Nenhum titulo de tela carrega nome de marca/produto.
--  => a PARTE funcional do requisito (telas mantem nomes de funcao) esta ATENDIDA e provada no banco.
--  A definicao do NOME DO PRODUTO/marca em si e DECISAO PENDENTE DO CEO (proprio nome da tela 331),
--  entao o requisito fica PARCIAL: falta so o lado da marca, que nao e tecnico.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('82a28580-2a2e-45ec-b2ec-99d26a78189c', 'parcial',
   'system_screens do Hub ja usa SO nomes funcionais nas telas (Obras, Cronograma da obra, Orcamento por EAP, Diario de Obra/RDO, Custos da obra, Medicoes ao cliente, Resultado por obra) — nenhum titulo carrega nome de produto/marca, logo a separacao funcional esta atendida. FALTA apenas a definicao do NOME DO PRODUTO/marca, que e decisao pendente do CEO (nao tecnica).')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
