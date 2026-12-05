-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 314 "Obra como cadastro central".
-- Placar sem cobertura para 10 requisitos essenciais (status NULL). Esta migration SO grava
-- blueprint_tela_cobertura (aditiva e idempotente), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar
-- requisito e sem tocar em dado de cliente. Apenas os 10 requisitos ESSENCIAIS ainda sem cobertura.
--
-- Evidencia lida ao vivo (12/2026):
--  Criar obra: src/app/dashboard/projetos/obras/nova/page.tsx — assistente Cliente>Local>Criar; cliente
--    escolhido do cadastro mestre (erp_clientes, por cliente_id) ou texto livre quando ainda nao cadastrado.
--  Ficha: src/app/dashboard/projetos/obras/[id]/ficha/page.tsx (fn_obra_ficha_ler/_salvar) — matricula,
--    inscricao imobiliaria, tipo_edificacao, area_construida_m2, area_terreno_m2, padrao_construtivo,
--    sistema_estrutural, status (dominio projetos_obras.status), datas inicio/prevista_fim/conclusao, pino
--    no mapa (lat/lon do CEP), e resumo de regularizacao (fn_obra_licenca_listar: CNO, ARTs/RRTs, tecnicos).
--  Estrutura fisica: src/app/dashboard/projetos/obras/[id]/estrutura/page.tsx — arvore Bloco>Pavimento>Unidade.
--  Tipos de local padrao: tabela projetos_local_tipo (6 tipos: ambiente, equipamento, fachada, pavimento,
--    unidade, zona), usada pelo orcamento por EAP e pela importacao da tela 334.
--  Prova RD-38: SELECT count(*) FROM projetos_local_tipo = 6 (ambiente,equipamento,fachada,pavimento,unidade,zona),
--    exatamente os tipos padrao do requisito 773c43c7.
--  LACUNAS: vinculo automatico oportunidade>proposta>obra sem redigitar; proprietario distinto do cliente no
--    cadastro mestre; estrutura proposta na importacao 334 com nomes padronizados; versao reduzida dos MODOS
--    Prestadora/Pessoa fisica; projetistas/executoras/prestadores na ficha; tabela de areas por pavimento por
--    categoria com a base de cada calculo.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== ATENDIDOS =====
  ('9d09c318-b326-4d03-a9c6-e867fa60afb2', 'atendido',
   'A obra e o registro principal: em /obras/nova o cliente e escolhido no cadastro da empresa (erp_clientes, busca por razao_social/nome_fantasia) ou criado por texto livre, e a obra nasce ligada por cliente_id (nova-obra-cliente-ligado). Um cliente pode ter varias obras; nao ha cadastro paralelo de cliente no Hub.'),
  ('dabaaffe-9fe5-42fa-903b-9dfe3a4afefc', 'atendido',
   'Estrutura fisica em arvore de 3 niveis Bloco > Pavimento > Unidade/ambiente (/obras/[id]/estrutura, leitura/gravacao guardadas por empresa), base para apontar avanco e servicos por local e reaproveitada pelo orcamento por EAP.'),
  ('773c43c7-f056-4601-800d-922c308fee3d', 'atendido',
   'Tipos de local padrao na tabela projetos_local_tipo com os 6 tipos pavimento, unidade, ambiente/area comum, fachada, zona/bloco e equipamento (prova RD-38: count=6 = ambiente,equipamento,fachada,pavimento,unidade,zona), usados pela arvore da EAP (fn_orcamento_eap_arvore) e pela importacao da tela 334.'),
  -- ===== PARCIAIS =====
  ('de55634b-4921-4663-ac5b-42eb8fc7f1bd', 'parcial',
   'A obra ja agrega os registros ligados a ela (cliente por cliente_id, orcamento, custos, cronograma, medicoes, diario, documentos de regularizacao) numa mesma obra, acessiveis pelo cockpit. FALTA fechar o nascimento automatico da obra a partir da PROPOSTA ganha (oportunidade>proposta>contrato>obra) sem redigitar, com todos esses registros ja vinculados.'),
  ('eccb5d77-babd-4cfd-a6fa-e37e68ebed6b', 'parcial',
   'A importacao de orcamento (tela 334, fn de importacao EAP) ja le os locais e monta a arvore por tipo de local. FALTA a proposta de estrutura fisica a partir dos locais encontrados com nomes padronizados (sem duplicar grafias) e a tela de revisao pelo usuario antes de gravar.'),
  ('00545a6b-3960-4549-abf1-d17212773161', 'parcial',
   'Cliente usa o cadastro mestre da Gestao Empresarial (erp_clientes: PF/PJ, CPF/CNPJ, contatos, endereco), sem cadastro paralelo no Hub. FALTA tratar o PROPRIETARIO como papel distinto do cliente no mesmo cadastro mestre e impedir a obra de seguir so com o texto livre quando o cliente nao esta cadastrado.'),
  ('4c589239-bfbd-4473-b24e-76997265f766', 'parcial',
   'A ficha da obra (fn_obra_ficha_ler/_salvar) tem nome, endereco e pino no mapa (lat/lon do CEP), matricula, inscricao imobiliaria, tipo de edificacao, area construida e area do terreno, padrao construtivo, sistema estrutural, datas previstas/efetivas e situacao (dominio projetos_obras.status). FALTA expor na ficha a contagem de pavimentos, blocos e unidades (hoje so na tela de estrutura).'),
  ('e70569ef-5b94-441a-95d9-e7d54de02980', 'parcial',
   'O cadastro de obra e generico e serve Construtora e Escritorio. FALTAM as versoes adaptadas dos MODOS Prestadora (a obra onde ela presta) e Pessoa fisica (a propria casa, versao simples); nao ha logica de modo/perfil em /obras/nova nem na ficha (depende da governadora 328).'),
  ('167f8e9c-2188-4b2b-bb18-0ddc81ccd9ab', 'parcial',
   'A ficha mostra o resumo de regularizacao a partir do dado real (fn_obra_licenca_listar): alvara e licencas com validade, CNO, ARTs e RRTs e responsaveis tecnicos. FALTAM na ficha os projetistas, as empresas executoras e os prestadores da obra.'),
  ('18eaf794-7f80-4f85-9e98-7e20078c02b5', 'parcial',
   'A ficha guarda area construida e area do terreno (valores unicos). FALTA a tabela de areas da obra POR PAVIMENTO por categoria (garagens, circulacoes, lazer, reservatorio, tecnica/shafts, terracos, privativa, vagas simples/duplas) e deixar claro qual area e a base de cada calculo (area da analise x area usada nos itens por m2).')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
