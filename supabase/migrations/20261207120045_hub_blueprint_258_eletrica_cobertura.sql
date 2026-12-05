-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 258 "HB-E"
-- (bloco frente eletrica). Placar estava vazio (0 de 4 essenciais com cobertura).
-- Esta migration SO grava a cobertura (aditiva, idempotente), reavaliada pelo CODIGO/BANCO VIVOS
-- (RD-38), sem alterar nenhum requisito nem tocar dado de cliente. Resultado honesto:
-- 0 atendido - 2 parcial - 2 ausente.
--
-- Evidencia lida ao vivo:
--  - manut_ativo: ativos IMPORTADOS por conector externo (origem, id_externo, pai_id_externo,
--    importado_em, atualizado_externo_em, criticidade, posto_id). Modulo de manutencao:
--    manut_ordem/manut_execucao/manut_formulario/manut_servico/manut_peca/manut_chamado +
--    erp_hub_frota_manutencao_plano/registro. NAO ha criacao de ativo a partir do item instalado na obra.
--  - ehs_inspecao_modelo (nome, categoria, nr_referencia) + ehs_inspecao_item: inspecao EHS
--    por NR; insp_vistoria generica. Sem modelo NBR 5410/5419 nem campos ART/RT no laudo.
--  - Catalogo do Hub: projetos_servicos / projetos_servicos_bom (BOM) + erp_tabela_preco_*.
--    NAO ha catalogo de materiais eletricos de distribuidoras com ICMS-ST.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('a64f9d2c-49bb-4ee4-8831-fff5bbd73390', 'ausente',
   'Ativos criados sozinhos ao instalar o item na obra (com tipo, frequencia de teste e pontos de falha) NAO existe: manut_ativo e IMPORTADO por conector externo (origem, id_externo, importado_em, atualizado_externo_em) e nao ha geracao automatica de ativo a partir do item da obra nem campos de frequencia de teste / pontos de falha.'),
  ('7ba40678-de1d-4d37-87ce-be42ffc0a4f0', 'ausente',
   'Catalogo de materiais eletricos com preco de distribuidoras e ICMS-ST NAO existe: o catalogo do Hub e generico (projetos_servicos / projetos_servicos_bom com BOM) e os precos saem de erp_tabela_preco_*; nenhuma tabela de materiais eletricos por distribuidora nem campo de ICMS-ST dedicado.'),
  ('661bed9d-93db-4658-b4b2-f5a0a417cdc3', 'parcial',
   'Inspecao com laudo PARCIAL: ha infra de inspeccao EHS por NR (ehs_inspecao_modelo com categoria e nr_referencia + ehs_inspecao_item) e insp_vistoria generica, que cabe NR-10 pela PS EHS. FALTAM os modelos especificos NBR 5410 (instalacao eletrica) e NBR 5419 (SPDA), os campos de ART e responsavel tecnico no laudo e a emissao do relatorio pelo app.'),
  ('465aa1cc-4668-4d5e-8959-ceebbd7b5db2', 'parcial',
   'Manutencao PARCIAL: ha modulo de manutencao (manut_ativo/manut_ordem/manut_execucao/manut_formulario/manut_servico/manut_peca) e plano preventivo (erp_hub_frota_manutencao_plano/registro) que gera registro/ordem. FALTAM o teste de ativo no campo por QR com resultado aprovado/reprovado e historico, e o planejador de preventiva que gere OS sozinho para os ativos eletricos da obra.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
