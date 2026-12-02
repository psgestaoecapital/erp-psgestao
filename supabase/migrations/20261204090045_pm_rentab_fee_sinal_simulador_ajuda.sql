-- P&M · tela 114 (Rentabilidade) · R3 — Sinal por fee + simulador de reajuste · RD-95
-- Semeia a ajuda "?" do bloco "Sinal por fee" da tela /dashboard/pm/rentabilidade (semáforo da margem do fee,
-- recomendação e simulação do reajuste). Aditiva e idempotente: só INSERT com ON CONFLICT DO NOTHING; não altera
-- nenhuma linha existente nem toca dado de cliente. Grupo próprio "Sinal por fee" (vertical pm).

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('pm.rentab.fee_receita', '/dashboard/pm/rentabilidade', 'Sinal por fee', 'Receita do fee',
   'Não é digitado aqui: vem do fee mensal do contrato recorrente ativo do cliente.',
   'É a receita do mês usada no sinal: margem do fee = receita do fee − custo real dos jobs do mês.',
   'Fee recorrente de R$ 3.500/mês.',
   'Confundir com o faturado no período: o sinal olha o fee contratado do mês corrente.',
   'pm', 60, 1, 'publicado'),

  ('pm.rentab.fee_custo', '/dashboard/pm/rentabilidade', 'Sinal por fee', 'Custo real do fee',
   'Não é digitado: é a soma do custo real dos jobs do fee no mês (horas medidas × custo/hora da equipe).',
   'Mostra quanto o fee consumiu de verdade, para comparar com a receita e revelar a margem.',
   'R$ 2.400 de custo nos jobs do fee no mês.',
   'Esperar custo antes de apontar horas: sem apontamento confirmado, o custo aparece baixo ou zero.',
   'pm', 61, 1, 'publicado'),

  ('pm.rentab.fee_margem', '/dashboard/pm/rentabilidade', 'Sinal por fee', 'Margem do fee (R$)',
   'Não é digitada: margem = receita do fee − custo real dos jobs do mês.',
   'É o lucro do fee no mês em reais; negativa (vermelho) indica fee deficitário.',
   'R$ 3.500 − R$ 2.400 = R$ 1.100 de margem.',
   'Ler só o valor em R$ sem olhar a margem %: um fee grande pode ter margem % baixa.',
   'pm', 62, 1, 'publicado'),

  ('pm.rentab.fee_margem_pct', '/dashboard/pm/rentabilidade', 'Sinal por fee', 'Margem % e sinal do fee',
   'Não é digitada: margem % = margem ÷ receita do fee. O ponto colorido é o semáforo.',
   'Compara a margem % com a meta (30%): verde na meta, amarelo até 10 pontos abaixo, vermelho abaixo disso.',
   'Margem R$ 1.100 ÷ receita R$ 3.500 = 31,4% → verde.',
   'Tratar amarelo como problema: amarelo é alerta de atenção, ainda não prejuízo.',
   'pm', 63, 1, 'publicado'),

  ('pm.rentab.fee_recomendacao', '/dashboard/pm/rentabilidade', 'Sinal por fee', 'Recomendação',
   'Não é digitada: sai do sinal — reajustar/reduzir escopo (vermelho), revisar (amarelo), manter ou ampliar (verde).',
   'Dá o próximo passo sugerido para proteger a margem do fee; é apoio, não decisão automática.',
   'Fee vermelho → "Reajustar o fee ou reduzir o escopo".',
   'Seguir a recomendação sem conferir as horas: valide o apontamento antes de reajustar com o cliente.',
   'pm', 64, 1, 'publicado'),

  ('pm.rentab.fee_simular', '/dashboard/pm/rentabilidade', 'Sinal por fee', 'Simular reajuste do fee (%)',
   'Digite o reajuste em % (ex.: 10 para +10%, -5 para redução de 5%). Zero desliga a simulação.',
   'Recalcula a margem e o sinal de cada fee como ficariam com esse reajuste, sem gravar nada — só uma projeção.',
   '+8% para ver se o fee sai do vermelho.',
   'Achar que salvou: a simulação é só visual; o reajuste real do fee é feito no contrato.',
   'pm', 65, 1, 'publicado'),

  ('pm.rentab.fee_simulacao', '/dashboard/pm/rentabilidade', 'Sinal por fee', 'Simulação',
   'Não é digitada: mostra a margem % e o sinal projetados com o reajuste informado acima.',
   'Deixa testar o reajuste antes de falar com o cliente: a cor nova indica se o fee entra na meta.',
   'Com +10%, um fee amarelo de 22% passa para 29% (ainda amarelo, perto do verde).',
   'Comparar sem ter informado o reajuste: com 0% a coluna fica "—".',
   'pm', 66, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
