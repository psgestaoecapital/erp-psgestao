-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 218 (HB0)
-- Acesso por obra/bloco e parametros que nao travam apos movimento (com previa de impacto). 2 requisitos
-- essenciais sem cobertura. Esta migration SO grava blueprint_tela_cobertura (aditiva e idempotente,
-- NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar requisito, sem tocar em RBAC e sem
-- tocar em dado de cliente.
--
-- Evidencia lida ao vivo (12/2026):
--  Acesso por obra: existe erp_obra_cliente_acesso (acesso do CLIENTE a uma obra, usado no portal-cliente)
--    e projetos_obra_parte (partes da obra). Nao ha tabela de acesso de usuario INTERNO por obra: o RBAC e
--    por papel/modulo/nivel (rbac_papel*, v_user_permissions_resolved) e a RLS de projetos_obras e por
--    company_id — o usuario interno ve TODAS as obras da empresa, nao so a sua.
--  Parametros: nao ha previa de impacto ao mudar parametro nem garantia explicita de que nenhum parametro
--    trava apos haver movimento (grep previa/impacto/trava = 0 no Hub).

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('876d95f2-32d2-4094-826f-fabb56a9a92e', 'parcial',
   'Ha acesso por obra para o CLIENTE (erp_obra_cliente_acesso, portal-cliente) e vinculo de partes (projetos_obra_parte). FALTA o acesso do usuario INTERNO por obra e por bloco/fase (encarregado ve so a sua obra): o RBAC e por papel/modulo/nivel e a RLS de projetos_obras e por company_id, entao o interno ve todas as obras da empresa.'),
  ('9fa313db-4664-474b-97fa-26ca7f9a0db3', 'ausente',
   'FALTA a regra de que nenhum parametro do Hub trava depois de haver movimento e de que toda mudanca mostra a PREVIA DO IMPACTO: nao ha calculo de previa de impacto na alteracao de parametro.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
