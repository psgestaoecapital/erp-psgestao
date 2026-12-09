-- Hub · Obras · tela 321 (Diário / RDO) · req 55677f26 — FRONT do relatório emitido.
-- Pareia com o banco da #8205 (tabela projetos_obra_relatorio_emitido + RPC
-- fn_obra_relatorio_emitido_registrar): o front ganha o botão "Registrar relatório emitido"
-- no diário consolidado e a lista "Relatórios emitidos". Esta migration só ACRESCENTA as duas
-- chaves de ajuda (RD-95) desses novos itens. Aditiva e idempotente (RD-52). Sem DDL de estrutura.
-- Code: auditor_pdca_1

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('projetos.obra_rdo.relatorio_emitido_registrar',
  '/dashboard/projetos/obras/[id]/rdo/consolidado', 'Diário consolidado', 'Registrar relatório emitido',
  'Botão de ação: ao clicar, guarda no histórico que este relatório consolidado (do período escolhido acima) foi emitido ao cliente, com data e hora e quem emitiu.',
  'Deixa um registro de quais relatórios já foram enviados ao cliente e quando — assim ninguém manda o mesmo período duas vezes sem saber, e fica a prova de que o relatório foi entregue.',
  'Escolha o período, clique em "Imprimir / PDF" para gerar e envie ao cliente; depois clique em "Registrar relatório emitido" para guardar no histórico.',
  'Registrar sem ter escolhido o período: o botão fica indisponível enquanto não houver diário no período selecionado.',
  'hub_projetos', 71, 1, 'publicado'),
 ('projetos.obra_rdo.relatorios_emitidos',
  '/dashboard/projetos/obras/[id]/rdo/consolidado', 'Diário consolidado', 'Relatórios emitidos',
  'Não é um campo de digitar: é o histórico dos relatórios do diário já emitidos ao cliente, com o período de cada um e a data/hora da emissão.',
  'Mostra de relance o que já foi entregue ao cliente, para acompanhar a prestação de contas da obra sem depender da memória de quem enviou.',
  'Dois registros: "Diário consolidado 01/12 a 07/12 — emitido em 08/12 09:30" e o da semana anterior.',
  'Procurar aqui o conteúdo do relatório: esta lista é só o histórico de emissões; o conteúdo é o próprio relatório impresso/PDF do período.',
  'hub_projetos', 72, 1, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota            = EXCLUDED.rota,
  grupo           = EXCLUDED.grupo,
  rotulo          = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve  = EXCLUDED.para_que_serve,
  exemplo         = EXCLUDED.exemplo,
  erro_comum      = EXCLUDED.erro_comum,
  vertical        = EXCLUDED.vertical,
  status          = EXCLUDED.status,
  atualizado_em   = now();
