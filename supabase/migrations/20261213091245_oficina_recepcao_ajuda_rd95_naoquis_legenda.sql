-- RD-95: dois campos da Recepção da Oficina ganham "?" (ajuda de campo).
-- Tela: /dashboard/oficina/recepcao. Aditiva e idempotente (ON CONFLICT (chave) DO UPDATE).
-- 1) "Cliente não quis informar" (dispensa do WhatsApp).
-- 2) "Legenda" de cada foto do checklist de entrada.

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('oficina.recepcao.nao_quis_telefone',
   '/dashboard/oficina/recepcao',
   'Recepção da Oficina',
   'Cliente não quis informar',
   'Marque quando o cliente não quis deixar WhatsApp. Ao marcar, o campo de WhatsApp fica em branco de propósito e o sistema para de cobrar o contato.',
   'Separa "esqueci de anotar" de "o cliente recusou": com a opção marcada o sistema não avisa que falta o WhatsApp nem oferece o consentimento de pós-venda, respeitando a escolha do cliente.',
   'Ex.: cliente deixa o carro e prefere não dar o telefone — marque a opção em vez de deixar o campo vazio sem explicação.',
   'Deixar o WhatsApp vazio sem marcar a opção: o sistema continua avisando que falta o contato e você não consegue avisar quando o carro ficar pronto.',
   'oficina', 63, 'publicado'),
  ('oficina.recepcao.foto_legenda',
   '/dashboard/oficina/recepcao',
   'Recepção da Oficina',
   'Legenda da foto',
   'Escreva, em poucas palavras, o que a foto mostra: a peça e o estado (risco, amassado, trinca). Uma legenda por foto.',
   'A legenda vira a prova do estado de entrada do veículo: o cliente e o mecânico identificam cada avaria sem adivinhar qual foto é qual, evitando discussão na entrega.',
   'Ex.: "Risco na porta dianteira direita" ou "Para-choque traseiro amassado".',
   'Deixar a foto sem legenda: na entrega ninguém lembra se o dano já existia ou aconteceu na oficina.',
   'oficina', 64, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota=EXCLUDED.rota, grupo=EXCLUDED.grupo, rotulo=EXCLUDED.rotulo,
  o_que_preencher=EXCLUDED.o_que_preencher, para_que_serve=EXCLUDED.para_que_serve,
  exemplo=EXCLUDED.exemplo, erro_comum=EXCLUDED.erro_comum, vertical=EXCLUDED.vertical,
  ordem=EXCLUDED.ordem, status=EXCLUDED.status;
