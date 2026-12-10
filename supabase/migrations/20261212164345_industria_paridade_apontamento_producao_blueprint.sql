-- Indústria · Produção genérica (tarefa 8b73ea60, fatia d) — PARIDADE do apontamento de produção.
-- O "Lançar produção do dia" tem de fazer, para quem NÃO tem sistema de produção, o que o sistema de
-- produção da empresa faz hoje. Esta migration grava no blueprint vivo (blueprint_tela_requisito) a TRILHA
-- de paridade: tudo o que o apontamento do sistema de produção faz e o PS ainda não faz — para substituir
-- os sistemas de origem ao longo do tempo. Tela 89 "Apontamento de produção" (/dashboard/industrial/apontamento).
--
-- ADITIVA e IDEMPOTENTE: só INSERT de requisitos novos (anti-join por vertical+tela+texto), nenhum dado de
-- cliente, nenhum UPDATE/DELETE. Texto visível sem nome de terceiro (RD-100): "sistema de produção".
-- Todos entram como 'ausente' (o PS ainda não faz) — a auditoria do Eng. Chefe sobe o status com prova.

INSERT INTO public.blueprint_tela_requisito (vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline, evidencia_baseline)
SELECT v.vertical, v.tela_num, v.tela_nome, v.rota_padrao, v.requisito, 'paridade', v.prioridade, 'ausente', v.evidencia
FROM (VALUES
  ('industria', 89, 'Apontamento de produção', '/dashboard/industrial/apontamento',
   'Paridade: lançar por lote e emitir etiqueta do produto (código + nome, lote, data, peso/quantidade, validade) para a caixa/palete.',
   'essencial', 'Sistemas de produção emitem etiqueta por lote; o PS ainda não imprime etiqueta a partir do lançamento.'),
  ('industria', 89, 'Apontamento de produção', '/dashboard/industrial/apontamento',
   'Paridade: pesagem — ler o peso de uma balança/báscula no lançamento (entrada manual quando não houver integração de balança).',
   'essencial', 'Sistemas de produção capturam o peso da balança; o PS ainda não lê balança nem valida o peso informado.'),
  ('industria', 89, 'Apontamento de produção', '/dashboard/industrial/apontamento',
   'Paridade: rastreabilidade — genealogia do lote produzido até as origens consumidas (do lote de origem a todos os produtos e vice-versa).',
   'essencial', 'Sistemas de produção ligam consumo × produção por documento; o PS ainda não monta a genealogia a partir dos movimentos.'),
  ('industria', 89, 'Apontamento de produção', '/dashboard/industrial/apontamento',
   'Paridade: inventário de câmara/estoque de produto acabado atualizado pelo lançamento (entrada por produção, saída por consumo/expedição, saldo por lote).',
   'essencial', 'Sistemas de produção movimentam o estoque de câmara; o PS ainda não reflete o saldo por lote no lançamento.'),
  ('industria', 89, 'Apontamento de produção', '/dashboard/industrial/apontamento',
   'Paridade: romaneio/expedição — agrupar lotes produzidos em um romaneio de saída com volumes, pesos e destino.',
   'essencial', 'Sistemas de produção fecham romaneio de expedição; o PS ainda não gera o romaneio a partir dos lotes.'),
  ('industria', 89, 'Apontamento de produção', '/dashboard/industrial/apontamento',
   'Paridade: modo conectado × próprio — quando a empresa tem sistema de produção integrado, a tela mostra os números "do sistema de produção" (só leitura) e confere as diferenças com o que foi lançado no PS.',
   'essencial', 'O modo conectado (integração) alimenta o modelo canônico; a conferência de diferenças ainda não existe na tela.'),
  ('industria', 89, 'Apontamento de produção', '/dashboard/industrial/apontamento',
   'Paridade: lançamento próprio no celular em até 3 toques (produto por código+nome, tipo do movimento, quantidade na unidade do produto), para a empresa sem sistema de produção.',
   'essencial', 'O modo próprio (lançar na tela) ainda não existe; o modelo canônico prod_producao_mov entrou na fatia (a).')
) AS v(vertical, tela_num, tela_nome, rota_padrao, requisito, prioridade, evidencia)
WHERE NOT EXISTS (
  SELECT 1 FROM public.blueprint_tela_requisito b
  WHERE b.vertical = v.vertical AND b.tela_num = v.tela_num AND b.requisito = v.requisito
);
