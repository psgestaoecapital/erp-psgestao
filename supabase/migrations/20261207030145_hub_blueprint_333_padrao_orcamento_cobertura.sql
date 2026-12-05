-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 333
-- "Padrao PS de orcamento (EAP + biblioteca de referencia)" (rota /dashboard/projetos/catalogo/padrao).
-- Placar sem cobertura para 14 requisitos essenciais. Esta migration SO grava blueprint_tela_cobertura
-- (aditiva e idempotente, NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar requisito
-- e sem tocar em dado de cliente.
--
-- Evidencia lida ao vivo (12/2026):
--  Nao ha pagina em /catalogo/padrao; a biblioteca de referencia e exibida pelo componente
--    src/components/projetos/BibliotecaPadraoPS.tsx (usado em /obras/[id]/orcamento): lista
--    projetos_ref_servico_padrao filtrada pelos RAMOS da empresa (empresa_hub_perfil.ramos; sem perfil =
--    edificacao), mostra codigo, EAP (etapa/subetapa), unidade, custo de material e mao de obra (mediana) e a
--    faixa min-max; o botao "Usar" copia 1 servico via fn_projetos_usar_servico_padrao; esconde
--    especifico_obra. Orcamento por EAP (/obras/[id]/orcamento) tem o toggle Etapa/Local
--    (fn_projetos_orcamento_eap_arvore p_por_local): o LOCAL e dimensao do item, nao nivel da EAP.
--
--  Prova RD-38 (banco vivo):
--    projetos_eap_padrao: nivel 1=23 etapas, nivel 2=95 subetapas, nivel 3=60 grupos (total 178 nos), versao PS-EAP-2026.1.
--    projetos_ref_servico_padrao: 1536 servicos (edificacao). Por ramo (s.ramos @> ramo): hidrossanitario 343,
--      eletrica 303, acabamentos_interiores 159, esquadrias 154, incendio_gas_spda 144, estrutura_fundacoes 112,
--      limpeza_obra 76, pisos_revestimentos 54, instalacoes_mecanicas 37, pintura 35, arquitetura_projetos 31,
--      terraplenagem_drenagem 22, impermeabilizacao 17, alvenaria 14, paisagismo_piscina 13, gesso_drywall 13,
--      climatizacao 9 — bate EXATAMENTE com o ponto de partida do requisito 4248fab3.
--    projetos_ref_ramo: 18 ramos (com modo e eap_prefixos). projetos_local_tipo: 6 tipos.
--    projetos_servicos.ref_padrao_codigo existe (vinculo do servico da empresa ao padrao).
--
--  LACUNAS: ocorrencias/n_locais nao exibidos; indice/fator global/arredondamento das formulas; versionamento
--    que nao altera orcamento aprovado; importacao PUBLICA antiga ainda nao filtra por ramo (Onda M); tres
--    camadas de custo (direto/adicionais %/fora da obra); verba fechada + quantidade.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== ATENDIDOS =====
  ('c71e09d3-68a0-418b-808e-a9bd48812cd7', 'atendido',
   'Biblioteca padrao global e so leitura: BibliotecaPadraoPS le projetos_ref_servico_padrao (tabela propria, separada do catalogo publico/is_publico), filtra pelos ramos da empresa (overlaps ramos) e o botao "Usar" copia APENAS o servico escolhido para o catalogo da empresa via fn_projetos_usar_servico_padrao, com custo de referencia; esconde especifico_obra. Nao ha cadastro da biblioteca de referencia como biblioteca publica.'),
  ('f91837e8-4c4c-4d17-94a3-7c02ae2c572e', 'atendido',
   'Biblioteca por ramo: projetos_ref_ramo tem 18 ramos (RD-38 count=18) com modo e eap_prefixos; BibliotecaPadraoPS filtra os servicos pelos ramos de empresa_hub_perfil.ramos (sem perfil = edificacao). Construtora ve a edificacao completa; prestadora ve so o(s) ramo(s) dela; escritorio ve arquitetura/projetos. Empresa com varios ramos ve a uniao.'),
  ('420948a6-c646-4d35-bea1-a319126a9bd7', 'atendido',
   'O LOCAL nao e nivel da EAP: no orcamento (/obras/[id]/orcamento, fn_projetos_orcamento_eap_arvore p_por_local) o item = servico da EAP x local (projetos_local_tipo, 6 tipos: pavimento, unidade, ambiente, fachada, zona, equipamento) e ha o toggle Etapa/Local para agrupar a arvore por EAP ou por local, a escolha. Comentario vivo: "O LOCAL e dimensao do item, nao nivel da EAP".'),
  ('4aae7d69-2806-496e-8212-246c52149bed', 'atendido',
   'Padrao do sistema presente (RD-38): projetos_eap_padrao = 178 nos (23 etapas + 95 subetapas + 60 grupos), versao PS-EAP-2026.1; projetos_ref_servico_padrao = 1536 servicos de referencia com unidade e custo de material e de mao de obra separados; projetos_local_tipo = 6 tipos. Migracao 20261124090000_hub_padrao_orcamento_eap.'),
  ('4248fab3-13ce-4d1f-80f3-10c84a3d1dbc', 'atendido',
   'Ponto de partida por biblioteca confere EXATAMENTE (RD-38, s.ramos @> ramo): edificacao 1536, hidrossanitario 343, eletrica 303, acabamentos 159, esquadrias 154, incendio 144, estrutura 112, limpeza 76, pisos 54, instalacoes mecanicas 37, pintura 35, arquitetura 31, terraplenagem 22, impermeabilizacao 17, alvenaria 14, paisagismo 13, gesso 13, climatizacao 9. Ramos finos (gesso/pintura/pisos/arquitetura) seguem a completar com catalogo real, como diz o requisito.'),
  ('5e588938-211e-40b6-b606-383526cfc924', 'atendido',
   'Sigilo comercial respeitado: o catalogo de servico de cada empresa e por company_id (RLS) e continua so dela; a biblioteca de referencia e agregada (mediana + faixa min-max), sem identificar empresa, e esconde especifico_obra. Nao ha compartilhamento de tabela de preco de um cliente para concorrente.'),
  -- ===== PARCIAIS =====
  ('6c0e5ddc-8dcd-4430-8407-eefe5355727f', 'parcial',
   'As 23 etapas padrao existem em projetos_eap_padrao (RD-38: nivel 1 = 23 nos, com coluna ordem) na ordem canonica (01 Projetos e taxas ... 23 Servicos finais). FALTA provar o "a obra desliga etapas que nao usa sem renumerar as outras" (comportamento na EAP da obra).'),
  ('778fdc25-a5f6-4e0a-b0b0-05709df65f31', 'parcial',
   'BibliotecaPadraoPS mostra por servico: codigo, EAP (etapa/subetapa via eap_codigo), descricao, unidade, custo de material e de mao de obra (mediana: custo_material_ref/custo_mao_obra_ref) e a faixa min-max. FALTAM exibir "quantas vezes apareceu" (ocorrencias_ref) e "em quantos locais" (n_locais_ref) — existem na tabela mas nao estao no select/tela.'),
  ('988b67ac-2734-4f76-87bc-4789c52543f0', 'parcial',
   'Vinculo ao padrao presente: projetos_servicos.ref_padrao_codigo liga o servico da empresa ao codigo padrao (permite comparar entre obras/empresas) e projetos_eap_padrao/ref_servico_padrao tem versao=PS-EAP-2026.1. FALTA a regra de que uma versao NOVA do padrao nao altera orcamento ja aprovado (sem congelamento/snapshot de versao provado).'),
  ('00772eb3-924f-4256-9104-1b9530630bf6', 'parcial',
   'A arvore do orcamento (fn_projetos_orcamento_eap_arvore) calcula material x mao de obra x total e % por no e por etapa (total da etapa / total da obra). FALTAM o indice (coeficiente do item) e o fator global do orcamento, e o arredondamento explicito a 2 casas das formulas padrao.'),
  ('65dce4e1-b46c-4ac8-8a5d-89188a048369', 'parcial',
   'MODOS pela biblioteca de ramo (projetos_ref_ramo.modo + empresa_hub_perfil.ramos): Construtora (edificacao completa) e Escritorio (arquitetura/projetos) atendidos; Prestadora ve so o(s) ramo(s) dela (ex. FC Pisos -> pisos; Tryo -> gesso+pintura+pisos). FALTA a Pessoa fisica em etapas resumidas (sem versao reduzida da EAP).'),
  -- ===== AUSENTES =====
  ('036e5cfe-281c-4834-b611-3f2b99e79fee', 'ausente',
   'A importacao da biblioteca PUBLICA antiga do catalogo (fn_projetos_importar_catalogo_publico, em /catalogo e /insumos) ainda NAO filtra pelo ramo da empresa: copia os servicos publicos para qualquer empresa que importar. O filtro por ramo (Onda M) existe so na biblioteca de REFERENCIA nova (BibliotecaPadraoPS), nao na importacao publica.'),
  ('ad2d5519-dfce-47e9-89b1-e2ff8931811b', 'ausente',
   'Nao ha as tres camadas de custo separadas e nunca misturadas: (1) custo direto = soma da EAP (existe), mas (2) adicionais da obra em % do custo direto (riscos, pos-obra, maquinas, bitributacao PIS/IRPJ = MO x 35% x 6,3%) e (3) custos fora da obra (terreno, outorga, corretagem, marketing, RET) nao tem estrutura propria no orcamento.'),
  ('ef28c626-9f01-417c-a028-fdec98766247', 'ausente',
   'Nao ha o tratamento de "verba distribuida": quando o custo do item e um valor fechado dividido pela quantidade, nao se guarda o valor da verba E a quantidade (so o unitario), de modo que o total mudaria sozinho ao corrigir a quantidade. Sem campo de verba + quantidade no item do orcamento.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
