-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 261 (HB5)
-- Adiantamento que converte proposta em obra e medicao ao cliente por %/valor/item. 2 requisitos
-- essenciais sem cobertura. Esta migration SO grava blueprint_tela_cobertura (aditiva e idempotente,
-- NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar requisito e sem tocar em dado
-- de cliente.
--
-- Evidencia lida ao vivo (12/2026):
--  Proposta->obra: existe o vinculo (projetos_obras.orcamento_id; proposta com eh_obra=false e sinalizada),
--    mas a virada e manual/por aceite — NAO ha gatilho automatico por PAGAMENTO de adiantamento/entrada
--    (src/lib/hub/propostas.ts nao trata adiantamento/entrada/sinal/pagamento).
--  Medicao ao cliente: erp_medicao_cliente + erp_medicao_cliente_item guardam itens (quantidade x
--    preco_unitario, por item). NAO ha coluna de METODO (por % ou por valor) nem troca de metodo entre medicoes.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('b3b51bc6-3aa2-4328-b751-9e4f02cf333d', 'ausente',
   'Existe o vinculo proposta->obra (projetos_obras.orcamento_id), mas a virada e manual/por aceite. FALTA o adiantamento/entrada: quando o cliente PAGA, a proposta virar obra sozinha (sem conceito de adiantamento/entrada/sinal em propostas.ts, sem gatilho por pagamento).'),
  ('0763ba5a-dbc9-4fa3-a7f2-aa9a00cafad5', 'parcial',
   'Ha medicao ao cliente por ITEM (erp_medicao_cliente + erp_medicao_cliente_item: quantidade x preco_unitario). FALTA a medicao por % e por VALOR e a troca do metodo entre medicoes (nao ha coluna de metodo).')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
