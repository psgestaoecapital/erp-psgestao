-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 334
-- "Importador de planilha de orcamento (xlsx)" (rota /dashboard/projetos/obras/[id]/orcamento/importar).
-- Placar sem cobertura para 8 requisitos essenciais. Esta migration SO grava blueprint_tela_cobertura
-- (aditiva e idempotente, NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar requisito
-- e sem tocar em dado de cliente.
--
-- Evidencia lida ao vivo (12/2026):
--  Tela: src/app/dashboard/projetos/obras/[id]/orcamento/importar/page.tsx. 3 passos (upload -> preview ->
--    resultado): le o .xlsx no navegador (SheetJS), autodetecta o layout tipo Gaia (codigo "1.2.3",
--    descricao, unidade, quantidade, material, mao de obra, local), ignora abas de nome nao-EAP, mostra a
--    PREVIA com validacao e so grava apos "Confirmar" (nada e gravado antes). Gravacao idempotente por HASH
--    do arquivo (guarda nome + hash). nivelEap pela quantidade de pontos; linha com unidade = item, linha com
--    codigo e sem unidade/quantidade/custo = agrupador (nao conta como erro nem e importado).
--  Backing (RD-38): fn_projetos_orcamento_eap_importar_validar (previa) e fn_projetos_orcamento_eap_importar
--    (gravacao) — AMBAS SECURITY DEFINER (prosecdef=true), guarda por empresa, REVOKE anon (conforme o cabecalho
--    da tela). Conferencia do total: detectarTotalPlanilha x soma importada, difTotal "confere" quando <= 1 centavo,
--    com aviso na divergencia. Relatorio da previa: codigos repetidos (renumerar), unidades padronizadas,
--    linhas ignoradas, agrupadores de estrutura.
--
--  LACUNAS: ligacao de cada item a biblioteca padrao (333) por descricao+unidade com grau de confianca
--    (nao implementada); passo explicito de reconhecer/ajustar colunas e a importacao virar uma VERSAO do
--    orcamento; diferenca do total LINHA A LINHA; levar "Outros Custos"/"Analise" a viabilidade (316) como
--    vinculo; processamento em lote no servidor com barra de progresso (10 mil linhas); mapeamento completo A..Q
--    e aceitar planilha so com total por item; versao reduzida do MODO Pessoa fisica.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== ATENDIDO =====
  ('7079fa42-efbb-4c28-98c9-543c33adedb0', 'atendido',
   'Relatorio do que nao foi lido ou ficou ambiguo na previa (antes de confirmar): codigos repetidos listados por "codigo x vezes" para renumerar guardando o original; unidades fora do padrao normalizadas para a grafia canonica (un, m, m2, m3, kg, pc, vb, mes, h) com contador; linhas ignoradas (titulos/vazias) e agrupadores de estrutura contados a parte, sem virar "erro". A previa mostra tudo isso antes do "Confirmar".'),
  -- ===== PARCIAIS =====
  ('c89b3a39-1011-44ae-b638-25ba13feed35', 'parcial',
   'A importacao ignora as abas de nome claramente nao-EAP (so a aba de EAP entra). FALTA levar "Outros Custos" e "Analise" para a viabilidade (316) como VINCULO (nao numero copiado) e o processamento em LOTE no servidor com barra de progresso para 10 mil linhas sem travar (hoje o parse e no navegador + 1 RPC).'),
  ('3247e640-0237-450d-936a-0dbcaf546b07', 'parcial',
   'Assistente com upload -> previa (validacao) -> resultado; NADA e gravado antes do "Confirmar"; guarda o nome e o HASH do arquivo (gravacao idempotente). FALTAM o passo explicito de reconhecer/ajustar as colunas (hoje o mapa de colunas e so automatico) e a importacao virar uma VERSAO do orcamento (a "V31" da planilha como versao no sistema).'),
  ('0d21b7e9-eead-40a9-aadf-b33718a16b3c', 'parcial',
   'Le os valores calculados (nao as formulas) e confere o total: detectarTotalPlanilha x soma importada, com difTotal que "confere" quando a diferenca <= 1 centavo e aviso explicito na divergencia (nao confirma sem ciencia). FALTA mostrar a diferenca LINHA A LINHA quando o total diverge.'),
  ('54f77f66-a2a5-4b42-b245-72d97d312e8e', 'parcial',
   'O importador e generico e serve Construtora, Prestadora (planilha do servico dela) e Escritorio lendo a mesma deteccao de layout. FALTA a versao do MODO Pessoa fisica (planilha simples, so total por item) tratada de forma propria.'),
  ('12c4cc78-24e2-4f93-8551-94c304bce009', 'parcial',
   'Nivel pela quantidade de pontos do codigo (nivelEap: 1 = etapa, 1.1 = subetapa...); linha COM unidade = item e linha com codigo SEM unidade/quantidade/custo = agrupador/titulo (nao e item, nao conta como erro). O local e capturado (local_tipo) como dimensao do item. FALTA classificar cada agrupador explicitamente em etapa/grupo/local e os locais criarem a estrutura fisica da obra (314).'),
  ('6ba346e1-8f6d-410a-961c-c6c31f35de77', 'parcial',
   'Reconhece o cabecalho e autodetecta as colunas por regex (mapaColunas): item/codigo, descricao, unidade, quantidade, custo de material, custo de mao de obra e local. FALTA o mapeamento COMPLETO das colunas A..Q da planilha (indice, precos unitarios e totais de material/MO, preco do grupo, %, observacao) e aceitar explicitamente planilha so com total por item.'),
  -- ===== AUSENTE =====
  ('04fd11fa-de27-48e3-90c2-bda6d8349ba7', 'ausente',
   'Nao ha a ligacao de cada item importado a biblioteca padrao (333) por descricao + unidade com sugestao e grau de confianca para o usuario confirmar ou trocar; o que nao casar viraria servico proprio da empresa. Hoje a importacao grava os itens sem o casamento assistido contra projetos_ref_servico_padrao.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
