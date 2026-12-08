-- Indústria · Blueprint: completar com a tela de PLANO DE INDICADORES (editor) que já existe no código
-- (auditoria diária Eng. Chefe 08/12 — PASSO ZERO, continuação da fatia de telas do código).
-- Sob /dashboard/industrial existe a rota /dashboard/industrial/indicadores/editor (Plano de Indicadores ·
-- Editor: árvore tipo plano de contas, por empresa, com semeadura do catálogo global e metas) sem nenhum
-- requisito no blueprint da Indústria. Esta fatia cobre só essa tela (tela_num 93, antes inexistente).
-- (folha, ponto, mao-obra e vagas seguem de fora: pessoas/folha estão sob outra frente — Eng. Chefe 07/12.)
-- Esta migration é ADITIVA e IDEMPOTENTE (INSERT ... WHERE NOT EXISTS por requisito).
-- Só dado de referência global (blueprint_tela_requisito). Nenhuma estrutura, RLS ou dado de cliente
-- é tocado. Nomes GENÉRICOS (regra do genérico / RD-96 — serve qualquer indústria).
-- status_baseline='ausente'; a cobertura é registrada depois por fn_blueprint_cobertura_registrar (RD-38).
-- Code: auditor_pdca_2

INSERT INTO blueprint_tela_requisito (vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline)
SELECT v.vertical, v.tela_num, v.tela_nome, v.rota_padrao, v.requisito, v.tipo, v.prioridade, 'ausente'
FROM (VALUES
  -- 93 · Plano de Indicadores (editor)
  ('industria', 93, 'Plano de Indicadores · Editor', '/dashboard/industrial/indicadores/editor',
   'A tela monta a arvore de indicadores da empresa (tipo plano de contas), com niveis e totalizadores, editavel por empresa', 'tela', 'essencial'),
  ('industria', 93, 'Plano de Indicadores · Editor', '/dashboard/industrial/indicadores/editor',
   'Semear o catalogo a partir do template global traz os indicadores sugeridos sem apagar o que a empresa ja ajustou (RD-30)', 'funcao', 'essencial'),
  ('industria', 93, 'Plano de Indicadores · Editor', '/dashboard/industrial/indicadores/editor',
   'Definir metas por recorte (negocio, unidade ou setor) e por periodo (ano/mes), guardadas so para a empresa', 'funcao', 'essencial'),
  ('industria', 93, 'Plano de Indicadores · Editor', '/dashboard/industrial/indicadores/editor',
   'Acesso por permissao: ver e editar indicadores sao concedidos login a login; ninguem ve por padrao', 'guard', 'essencial'),
  ('industria', 93, 'Plano de Indicadores · Editor', '/dashboard/industrial/indicadores/editor',
   'Cada campo, filtro e acao da arvore tem o "?" de ajuda do padrao da tela (RD-95)', 'guard', 'essencial'),
  ('industria', 93, 'Plano de Indicadores · Editor', '/dashboard/industrial/indicadores/editor',
   'Incluir, editar e desativar um indicador ficam visiveis; desativar e reversivel (soft-delete, RD-30/RD-98)', 'funcao', 'essencial')
) AS v(vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_requisito b
  WHERE b.vertical = v.vertical
    AND b.rota_padrao = v.rota_padrao
    AND b.requisito = v.requisito
);
