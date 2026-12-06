-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 126 "HB7 · Comercial"
-- (bloco pos-obra / assistencia tecnica). Placar estava vazio (0 de 3 essenciais com cobertura).
-- Esta migration SO grava a cobertura (aditiva, idempotente), reavaliada pelo CODIGO/BANCO VIVOS
-- (RD-38), sem alterar nenhum requisito nem tocar dado de cliente. Resultado honesto:
-- 0 atendido - 2 parcial - 1 ausente.
--
-- Evidencia lida ao vivo (colunas das tabelas autoritativas):
--  - erp_obra_termo_entrega: data_entrega, status, assinatura, assinado_por/em, termo_pdf_path (por obra).
--  - erp_obra_retencao_garantia: garantia_prazo_meses, garantia_inicio, garantia_fim, garantia_status (por OBRA).
--  - insp_vistoria: inspecao generica (escopo, alvo_tabela, alvo_id, modelo_id) sem vinculo a pos-obra.
--  - Nao ha tabela nem rota de chamado de pos-obra do cliente, de garantia por item, ou de modelos de
--    pos-obra em src/app/dashboard/projetos nem no schema public.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('c6da20dc-daa5-4535-b901-0c32f17899c2', 'parcial',
   'Base de pos-obra PARCIAL: erp_obra_termo_entrega tem data_entrega por obra (com status, assinatura e termo_pdf_path) e erp_obra_retencao_garantia tem garantia_prazo_meses/garantia_inicio/garantia_fim/garantia_status por OBRA. FALTAM garantia POR ITEM e o catalogo de origens/modelos de pos-obra (nenhuma tabela/rota de garantia por item ou de modelos de pos-obra em src/ nem no schema public).'),
  ('28e26fc1-b58a-46ec-a385-70b2a8078bfa', 'ausente',
   'Chamado de pos-obra do cliente (com foto) que gera vistoria automatica e prazos de garantia NAO existe: nao ha tabela nem rota de chamado de pos-obra ligada a garantia; insp_vistoria e inspecao generica (escopo/alvo_tabela/alvo_id/modelo_id) sem vinculo a chamado do cliente nem geracao automatica a partir dele.'),
  ('6af38b2a-ae30-4ec2-9a5d-0e7bdde52779', 'parcial',
   'Data de entrega por obra existe (erp_obra_termo_entrega.data_entrega, status, assinatura), mas NAO libera chamados de garantia: nao ha entidade de chamado de garantia nem automacao que a entrega dispare; a garantia hoje e so prazo por obra (erp_obra_retencao_garantia.garantia_prazo_meses/inicio/fim), sem gatilho a partir da entrega da obra/unidade.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
