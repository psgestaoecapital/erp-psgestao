-- Indústria · Blueprint: cobrir a LOGÍSTICA OPERACIONAL (Frota e Viagens) que já existe no código
-- (auditoria diária Eng. Chefe 08/12 — PASSO ZERO, telas do código fora do blueprint).
-- Sob /dashboard/industrial/logistica existem duas telas operacionais sem requisito no blueprint:
--   /dashboard/industrial/logistica/frota   (controle de frota — reusa a tela do Hub, fn_hub_frota_*)
--   /dashboard/industrial/logistica/viagens (controle de viagens — reusa a tela do Hub, fn_viagem_*)
-- Diferentes da tela 92 (BI de logística, /dashboard/inteligencia/logistica). Aqui são as telas
-- operacionais do dia a dia. (/dashboard/produtividade/importar é um redirect para a aba de Postos e
-- vagas — não é tela própria, fica de fora; folha/ponto/mao-obra/vagas seguem em frente própria.)
-- Esta migration é ADITIVA e IDEMPOTENTE (INSERT ... WHERE NOT EXISTS por requisito).
-- Só dado de referência global (blueprint_tela_requisito). Nenhuma estrutura, RLS ou dado de cliente
-- é tocado. Nomes GENÉRICOS (regra do genérico / RD-96 — serve qualquer indústria).
-- status_baseline='ausente'; a cobertura é registrada depois por fn_blueprint_cobertura_registrar (RD-38).
-- Code: auditor_pdca_2

INSERT INTO blueprint_tela_requisito (vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline)
SELECT v.vertical, v.tela_num, v.tela_nome, v.rota_padrao, v.requisito, v.tipo, v.prioridade, 'ausente'
FROM (VALUES
  -- 94 · Logística · Frota (controle de veículos)
  ('industria', 94, 'Logística · Frota', '/dashboard/industrial/logistica/frota',
   'A tela de frota lista os veiculos da empresa com situacao e custo, so com dados da empresa', 'tela', 'essencial'),
  ('industria', 94, 'Logística · Frota', '/dashboard/industrial/logistica/frota',
   'Incluir, editar e excluir um veiculo ficam visiveis e pedem confirmacao antes de gravar (RD-98)', 'funcao', 'essencial'),
  ('industria', 94, 'Logística · Frota', '/dashboard/industrial/logistica/frota',
   'Cada campo, filtro e acao da tela tem o "?" de ajuda do padrao da tela (RD-95)', 'guard', 'essencial'),

  -- 95 · Logística · Viagens (controle de deslocamentos)
  ('industria', 95, 'Logística · Viagens', '/dashboard/industrial/logistica/viagens',
   'A tela de viagens registra os deslocamentos com origem, destino, datas e custo, so com dados da empresa', 'tela', 'essencial'),
  ('industria', 95, 'Logística · Viagens', '/dashboard/industrial/logistica/viagens',
   'Incluir, editar e excluir uma viagem ficam visiveis e pedem confirmacao antes de gravar (RD-98)', 'funcao', 'essencial'),
  ('industria', 95, 'Logística · Viagens', '/dashboard/industrial/logistica/viagens',
   'Estado vazio diz o que fazer quando ainda nao ha viagem, em vez de lista em branco', 'funcao', 'essencial')
) AS v(vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_requisito b
  WHERE b.vertical = v.vertical
    AND b.rota_padrao = v.rota_padrao
    AND b.requisito = v.requisito
);
