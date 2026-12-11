-- RD-95 · P&M · tela 2 (/dashboard/pm/leads): ajuda "?" do campo "Motivo da perda".
-- A tela trocou o window.prompt('Motivo da perda…') por um modal do kit com textarea (RD-106);
-- este seed cadastra o texto do "?" desse campo novo em erp_ajuda_campo.
-- ADITIVA e idempotente (ON CONFLICT (chave) DO UPDATE); catálogo global, sem dado de cliente.

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('pm.leads.motivo_perda', '/dashboard/pm/leads', 'Kanban', 'Motivo da perda',
   'Escreva, em poucas palavras, por que este lead foi perdido. O campo é obrigatório para marcar o lead como perdido.',
   'Fica registrado no lead e alimenta a análise do funil — mostra por que os negócios se perdem (preço, prazo, concorrência) e onde a agência precisa melhorar.',
   'Preço acima do orçamento do cliente; escolheu outra agência; projeto adiado para o próximo ano.',
   'Deixar genérico demais ("não deu certo") tira o valor da análise. Seja específico: o motivo real ajuda a corrigir o processo.',
   'pm', 70, 1, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota=EXCLUDED.rota, grupo=EXCLUDED.grupo, rotulo=EXCLUDED.rotulo,
  o_que_preencher=EXCLUDED.o_que_preencher, para_que_serve=EXCLUDED.para_que_serve,
  exemplo=EXCLUDED.exemplo, erro_comum=EXCLUDED.erro_comum,
  vertical=EXCLUDED.vertical, ordem=EXCLUDED.ordem, status=EXCLUDED.status, atualizado_em=now();
