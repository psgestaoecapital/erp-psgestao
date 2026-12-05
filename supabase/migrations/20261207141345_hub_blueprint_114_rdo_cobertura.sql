-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 114
-- "Ref. mercado · HB4 · Construpoint" (1 essencial: RDO no celular, offline, no mesmo app do Campo
-- Digital da PS EHS, sincronizando sozinho).
-- Esta migration SO grava a cobertura (aditiva, idempotente), reavaliada pelo CODIGO VIVO + BANCO
-- (RD-38), sem alterar nenhum requisito, sem tocar menu/layout e sem tocar dado de cliente.
-- Resultado honesto: 0 atendido - 1 parcial - 0 ausente.
--
-- Evidencia lida ao vivo (origin/main) + prova no banco (DEMO Construtora Modelo b0700000-...0006):
--  - PS tem Diario de Obra (RDO) dedicado por obra: tela src/app/dashboard/projetos/obras/[id]/rdo/page.tsx
--    (Livro de Ordem, CONFEA 1.094/2017) + ultimos RDO no cockpit (src/.../obras/[id]/cockpit/page.tsx),
--    sobre a tabela projetos_obra_rdo (obra_id, os_id, data, clima, praticavel, efetivo, atividades,
--    ocorrencias, fotos, quantidade_executada).
--  - Porem o RDO e WEB: projetos_obra_rdo nao tem colunas de offline/sincronizacao/origem-app
--    (sem fila offline, sem flag de sincronizado, sem app id). Nao roda no app Campo Digital da EHS
--    offline com sincronizacao automatica ao reconectar.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('6d90e516-1ef9-4c22-b464-171e5a8f1dc5', 'parcial',
   'PARCIAL: PS tem Diario de Obra (RDO) dedicado por obra — tela src/app/dashboard/projetos/obras/[id]/rdo/page.tsx (Livro de Ordem CONFEA 1.094/2017) + ultimos RDO no cockpit, sobre projetos_obra_rdo (obra_id, data, clima, praticavel, efetivo, atividades, ocorrencias, fotos, quantidade_executada). Falta: rodar no CELULAR, OFFLINE, no mesmo app Campo Digital da PS EHS, sincronizando sozinho — projetos_obra_rdo nao tem colunas de offline/sincronizacao/origem-app (prova RD-38 na DEMO Construtora b0700000-...0006).')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
