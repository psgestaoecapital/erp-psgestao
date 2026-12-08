-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 115
-- "Ref. mercado · HB4 · Engenharia" (4 essenciais ainda sem cobertura: aprovacao de medicao fisica;
-- locais da obra para fotos/apontamentos; relatorio fotografico por obra e local; tipos do diario de obra).
-- Esta migration SO grava a cobertura (aditiva, idempotente), reavaliada pelo CODIGO VIVO + BANCO
-- (RD-38), sem alterar nenhum requisito, sem tocar menu/layout e sem tocar dado de cliente.
-- Resultado honesto: 0 atendido - 2 parcial - 2 ausente.
--
-- Evidencia lida ao vivo (origin/main) + prova no banco (DEMO Construtora Modelo b0700000-...0006):
--  - Medicao: PS tem cadeia de aprovacao de medicao de obra (fn_obra_medicao_etapa_minhas_pendentes/
--    _listar/_iniciar/_decidir + componente MedicaoEtapas + tela src/app/dashboard/projetos/aprovacoes/page.tsx).
--  - Locais da obra: 0 tabela de local/setor de obra no schema; grep setor|canteiro|pavimento em projetos = 0.
--  - Relatorio fotografico: RDO guarda fotos por obra (projetos_obra_rdo.fotos); nao ha relatorio
--    fotografico por LOCAL nem exportacao em PDF (grep "relatorio fotografico|fotografico" = 0).
--  - Tipos do diario: RDO tem ocorrencias/efetivo livres; sem catalogo de tipos de ocorrencia/equipe/
--    equipamento com padroes prontos (grep tipo_ocorrencia|tipos de ocorr = 0).

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('36912ce4-e659-4ce5-8bcd-465e8a782032', 'parcial',
   'PARCIAL: PS tem cadeia de aprovacao de medicao de obra — fn_obra_medicao_etapa_minhas_pendentes/_listar/_iniciar/_decidir + componente MedicaoEtapas + tela src/app/dashboard/projetos/aprovacoes/page.tsx. Falta: a "alcada SIMPLES e OPCIONAL" do requisito — hoje a aprovacao e uma cadeia fixa de etapas, nao um passo unico opcional por alcada (prova RD-38 na DEMO Construtora b0700000-...0006).'),
  ('537912bc-40a1-42c0-82c9-6af9aa09f83b', 'ausente',
   'AUSENTE: nao ha cadastro de LOCAIS DA OBRA (para associar fotos e apontamentos). Prova RD-38 (DEMO Construtora b0700000-...0006): 0 tabelas de local/setor de obra no schema public e grep setor|canteiro|pavimento em src/app/dashboard/projetos = 0.'),
  ('44ef541a-9a20-4754-a862-c9b70c26432e', 'parcial',
   'PARCIAL: o RDO (projetos_obra_rdo.fotos) guarda fotos POR OBRA. Falta: relatorio fotografico por LOCAL da obra e a exportacao em PDF do relatorio (grep "relatorio fotografico|fotografico" em src/app/dashboard/projetos e src/lib = 0; prova RD-38 na DEMO Construtora b0700000-...0006).'),
  ('24a33d2b-9230-4a12-9048-b0fbd1132f16', 'ausente',
   'AUSENTE: o RDO registra ocorrencias e efetivo em texto livre, sem catalogo de TIPOS do diario (ocorrencia / equipe / equipamento) com padroes prontos. Prova RD-38 (DEMO Construtora b0700000-...0006): grep tipo_ocorrencia|tipos de ocorr|catalogo de equip em src/app/dashboard/projetos = 0.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
