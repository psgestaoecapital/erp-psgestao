-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 108
-- "Ref. mercado · HB2 · Engenharia" (orcamento de obra). 8 requisitos essenciais seguiam sem
-- cobertura no placar; o placar estava defasado e ja contradiz a main. Esta migration SO grava
-- blueprint_tela_cobertura (aditiva e idempotente, NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS
-- (RD-38, metodo "sem abrir tela"), sem alterar requisito e sem tocar em dado de cliente.
-- RD-100: nenhum nome de sistema de terceiro na evidencia (so rotas/funcoes/componentes proprios).
--
-- Evidencia lida ao vivo (12/2026):
--   req 6c7d4ae3 (BDI calculado composicao TCU + encargos) -> ATENDIDO (o placar dizia ausente):
--     src/components/projetos/BdiPreview.tsx L52 implementa a formula AEC TCU/SINAPI
--     BDI = ((1+AC+SG+RI+GA)*(1+DF)*(1+LU))/(1-IM)-1, com os componentes (admin central, seguros,
--     riscos, garantia, desp. financeira, lucro, impostos) editados em /dashboard/projetos/configuracoes
--     (BdiSlider + BdiPreview); fn_projetos_config_salvar recalcula e persiste bdi_total_pct, que vira a
--     fonte unica do preco de venda (ComposicaoCpu.tsx "BDI da Hub (TCU)").
--     Prova RD-38 (banco vivo): projetos_modulo_config = 15 configs com bdi_total_pct calculado (15/15);
--     pg_proc fn_projetos_config_salvar = 1.
--   req 0ef1b3a8 (copiar orcamento de outra obra ou de modelo) -> ATENDIDO (o placar dizia ausente):
--     /dashboard/projetos/obras/[id]/orcamento (page.tsx L296 copiarOrcamento, modal data-testid
--     orc-copiar-confirmar) copia itens + EAP de um orcamento de origem via RPC
--     fn_projetos_orcamento_copiar(p_orcamento_destino, p_orcamento_origem), devolvendo itens_copiados.
--     Prova RD-38 (banco vivo): pg_proc fn_projetos_orcamento_copiar = 1.
--   req 3d7cac2f (emissao sintetico/analitico com BDI) -> PARCIAL:
--     /dashboard/projetos/obras/[id]/orcamento/relatorios emite "Sintetico" (totais por etapa/EAP com
--     material, MO e peso), "Analitico" (todos os itens com custo unitario de material/MO e subtotal) e
--     "cega"; o relatorio sai por CUSTO. A emissao COM BDI/encargos sai pela proposta/precificacao
--     (ComposicaoCpu), nao pelo relatorio de orcamento -> parcial.
--   req 96ab29c6 (insumos no contexto da obra: preco, marca, detalhe) -> PARCIAL:
--     itens do orcamento/BOM carregam preco (orcamento/importar + BomEditor); marca/detalhe por insumo
--     da obra ainda nao e completo -> parcial.
--   req 3e5e9fb0 (orcamento de venda a partir do custo, margem alvo, rateio automatico) -> PARCIAL:
--     ComposicaoCpu.tsx deriva preco_venda do custo com margem (margem_rs, margem_pct, margem_material_pct,
--     margem_mo_pct) e impostos; "margem alvo" configuravel e rateio por componente existem, rateio
--     automatico pleno ainda parcial -> parcial.
--   req a52d5924 (reajuste de precos dos insumos da obra EM MASSA) -> AUSENTE:
--     existe reajuste por revisao de escopo (obras/[id]/revisoes, valor antes/depois) e reajuste da
--     tabela de preco (ReajusteContrato), mas NAO ha reajuste em massa dos insumos de UMA obra -> ausente.
--   req 0cd967e9 (reajuste em massa por % ou indice, com opcao de levar as obras) -> PARCIAL:
--     tabelas-preco/_componentes/ReajusteContrato.tsx reajusta faixas por indice economico (IGP-M, INCC,
--     IPCA) OU percentual manual via RPC fn_tabela_preco_reajustar, com versoes; a "opcao de levar as
--     obras" (propagacao para as obras) ainda nao esta confirmada -> parcial.
--   req 2f25f813 (versoes do orcamento rascunho->pendente->aprovada + diff entre versoes) -> PARCIAL:
--     erp_orcamentos tem a maquina de status (rascunho, em_elaboracao, enviado, visualizado, aprovado;
--     "pendente" derivado no KPI) e versionamento (versao, orcamento_origem_id); diff visivel entre
--     versoes existe para a tabela de preco (ReajusteContrato ItemDiff), mas o diff entre versoes do
--     ORCAMENTO ainda e parcial -> parcial.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('6c7d4ae3-6cac-4861-9743-a143216c0050', 'atendido',
   'BDI por composicao AEC TCU/SINAPI presente: src/components/projetos/BdiPreview.tsx L52 BDI=((1+AC+SG+RI+GA)*(1+DF)*(1+LU))/(1-IM)-1; componentes editados em /dashboard/projetos/configuracoes (BdiSlider+BdiPreview), fn_projetos_config_salvar recalcula e persiste bdi_total_pct, fonte unica do preco (ComposicaoCpu "BDI da Hub (TCU)"). RD-38: projetos_modulo_config=15 configs com bdi_total_pct calculado (15/15); pg_proc fn_projetos_config_salvar=1.'),
  ('0ef1b3a8-a372-4e2f-ab42-9f0501d6d989', 'atendido',
   'Copiar orcamento de outra obra presente: /dashboard/projetos/obras/[id]/orcamento (page.tsx L296 copiarOrcamento, modal orc-copiar-confirmar) copia itens+EAP de um orcamento de origem via fn_projetos_orcamento_copiar(p_orcamento_destino,p_orcamento_origem). RD-38: pg_proc fn_projetos_orcamento_copiar=1.'),
  ('3d7cac2f-26a9-4483-bf06-4b719a068dfb', 'parcial',
   'Emissao sintetico/analitico presente em /dashboard/projetos/obras/[id]/orcamento/relatorios (Sintetico=totais por etapa/EAP com material/MO/peso; Analitico=itens com custo unitario material/MO e subtotal; e cega), porem por CUSTO; a emissao COM BDI/encargos sai pela proposta/precificacao (ComposicaoCpu), nao pelo relatorio do orcamento.'),
  ('96ab29c6-389a-433b-a0c8-1d817e202056', 'parcial',
   'Insumos no contexto da obra com preco presentes (orcamento/importar + BomEditor carregam preco por item); marca e detalhe por insumo da obra ainda nao completos.'),
  ('3e5e9fb0-7630-4f87-8bab-368d07e1d83e', 'parcial',
   'Orcamento de venda a partir do custo com margem presente: ComposicaoCpu.tsx deriva preco_venda (margem_rs, margem_pct, margem_material_pct, margem_mo_pct, impostos); margem alvo configuravel e rateio por componente existem; rateio automatico pleno ainda parcial.'),
  ('a52d5924-375d-4ba5-b82c-7164a1f51802', 'ausente',
   'Nao ha reajuste EM MASSA dos insumos de UMA obra. Existe reajuste por revisao de escopo (obras/[id]/revisoes, valor antes/depois) e reajuste da tabela de preco (ReajusteContrato), mas nao a atualizacao em massa dos precos dos insumos da obra.'),
  ('0cd967e9-80a8-4b22-933f-31fe2ad7a0c5', 'parcial',
   'Reajuste em massa por % ou indice presente em tabelas-preco/_componentes/ReajusteContrato.tsx (indices IGP-M/INCC/IPCA ou percentual manual) via fn_tabela_preco_reajustar, com versoes; a opcao de "levar as obras" (propagar o reajuste para as obras) ainda nao confirmada.'),
  ('2f25f813-ea68-4dab-9daa-80adb2fb830c', 'parcial',
   'Versoes e fluxo de status presentes: erp_orcamentos tem status (rascunho, em_elaboracao, enviado, visualizado, aprovado; "pendente" derivado) e versionamento (versao, orcamento_origem_id); diff visivel entre versoes existe para a tabela de preco (ReajusteContrato ItemDiff); o diff entre versoes do ORCAMENTO em si ainda e parcial.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
