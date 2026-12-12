-- 20261214050145 · aud8claudeps · EHS · Modal "Entregar EPI" (RD-95)
-- ONDA EHS: o passo 1 do modal de entrega de EPI (ModalEntregarEPI) não tinha o "?"
-- (AjudaCampo) em nenhum dos 5 campos: Funcionário (contexto), EPI, Tipo de movimento,
-- Quantidade e Motivo. Esta migration é ADITIVA e idempotente: só acrescenta as 5 chaves
-- de ajuda em erp_ajuda_campo, na rota em que o modal é aberto
-- (/dashboard/ehs/epi/ficha/[funcionario_id]). Não toca estrutura nem dado de cliente.

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('ehs.epi.entregar_funcionario',
   '/dashboard/ehs/epi/ficha/[funcionario_id]',
   'Entregar EPI',
   'Funcionário (contexto)',
   'Apenas confere: mostra o funcionário que vai receber o EPI. É só leitura.',
   'Evita entregar EPI para a pessoa errada. Para trocar de funcionário, feche o modal e abra a ficha de EPI de quem deve receber.',
   'João da Silva · 123.456.789-00',
   'Entregar um EPI achando que é para outra pessoa — confira o nome e o CPF antes de continuar.',
   'ehs', 1, 1, 'publicado'),
  ('ehs.epi.entregar_epi',
   '/dashboard/ehs/epi/ficha/[funcionario_id]',
   'Entregar EPI',
   'EPI',
   'Escolha o EPI que será entregue, da lista da empresa ou do catálogo global PS. Cada item mostra o CA e a validade.',
   'Registra qual equipamento foi entregue, com o número do CA, para a ficha de EPI e a conformidade com a NR-6.',
   'Luva de segurança · CA 12345.',
   'Escolher um EPI com o CA vencido: confira a data de validade do CA que aparece abaixo da seleção.',
   'ehs', 2, 1, 'publicado'),
  ('ehs.epi.entregar_tipo',
   '/dashboard/ehs/epi/ficha/[funcionario_id]',
   'Entregar EPI',
   'Tipo de movimento',
   'Marque o que está acontecendo com o EPI: entrega, troca/substituição ou devolução.',
   'Controla o saldo do EPI com o funcionário e monta o histórico correto na ficha dele.',
   'Troca — quando o EPI anterior quebrou ou venceu e você está substituindo.',
   'Usar "entrega" para repor um EPI danificado: isso duplica o saldo. Para repor, use "troca".',
   'ehs', 3, 1, 'publicado'),
  ('ehs.epi.entregar_quantidade',
   '/dashboard/ehs/epi/ficha/[funcionario_id]',
   'Entregar EPI',
   'Quantidade',
   'Informe quantas unidades do EPI estão sendo entregues nesta movimentação.',
   'Mantém o saldo de EPI com o funcionário correto e dá baixa certa no estoque.',
   '1 (um par de luvas) · 2 (dois protetores auriculares).',
   'Deixar 0 ou um número maior do que o entregue de fato — confira a quantidade real na mão do funcionário.',
   'ehs', 4, 1, 'publicado'),
  ('ehs.epi.entregar_motivo',
   '/dashboard/ehs/epi/ficha/[funcionario_id]',
   'Entregar EPI',
   'Motivo (opcional)',
   'Escreva, em poucas palavras, por que o EPI está sendo entregue. É opcional.',
   'Ajuda a entender depois o motivo da movimentação (novo colaborador, EPI quebrado, perda) ao auditar a ficha.',
   'Novo membro da equipe · EPI anterior quebrado.',
   'Repetir o tipo de movimento no lugar do motivo — use este campo para o contexto, não para repetir a opção já marcada.',
   'ehs', 5, 1, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum,
  vertical = EXCLUDED.vertical, ordem = EXCLUDED.ordem, status = EXCLUDED.status;
