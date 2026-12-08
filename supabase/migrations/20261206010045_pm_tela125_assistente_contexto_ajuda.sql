-- P&M · tela 125 (Assistente e agentes de IA operacionais) · req 660e89e8
-- "Assistente em linguagem natural sobre os dados da operação (jobs, margem, horas)."
--
-- Esta migration é ADITIVA e idempotente: só semeia as chaves de ajuda (RD-95, "?") do resumo da
-- operação que passa a aparecer no bloco do Assistente em /dashboard/pm/bot, alimentado por
-- fn_pm_assistente_contexto (já na main). NÃO cria/altera estrutura, NÃO toca dado de cliente,
-- NÃO mexe em RLS/permissão. A tela (front) entra em PR separada (regra CEO 29/11); o "?" fica
-- pronto quando esta migration chegar na main.
insert into public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
values
  ('pm.bot.assistente_contexto', '/dashboard/pm/bot', 'Assistente', 'A sua operação agora',
   'Não se preenche: é um retrato, calculado na hora, dos dados da sua agência (jobs, horas e margem) que o assistente usa para responder.',
   'Mostra o mesmo recorte que o Assistente em linguagem natural enxerga, para você conferir de onde vêm os números antes de perguntar: quantos jobs, quantas horas e, para quem pode ver, a margem.',
   '76 jobs · 63 em aberto · 23 atrasados',
   'Achar que é um relatório fechado: é a foto de agora e muda conforme a operação anda.',
   'pm', 29, 1, 'publicado'),
  ('pm.bot.assistente_jobs', '/dashboard/pm/bot', 'Assistente', 'Jobs da operação',
   'Não se preenche: é a contagem dos jobs da sua agência — total, em aberto (ainda não concluídos) e atrasados (passaram do prazo sem concluir).',
   'Dá o tamanho da carga atual e quanto dela está atrasada, para o assistente responder "quantos jobs tenho", "quantos atrasados" com o número certo.',
   '76 no total · 63 em aberto · 23 atrasados',
   'Somar em aberto com atrasados: todo job atrasado já está contado entre os em aberto.',
   'pm', 30, 1, 'publicado'),
  ('pm.bot.assistente_horas', '/dashboard/pm/bot', 'Assistente', 'Horas da operação',
   'Não se preenche: são as horas dos jobs — estimadas (previstas), realizadas (lançadas no job) e as medidas no apontamento (timesheet).',
   'Compara o que foi previsto com o que foi feito e com o que o time apontou, para o assistente responder sobre esforço e desvio de horas.',
   'Estimadas 334 h · apontadas 303 h · realizadas 275 h',
   'Tratar as três como a mesma coisa: estimada é a previsão, realizada é a do job e o apontamento vem do timesheet.',
   'pm', 31, 1, 'publicado'),
  ('pm.bot.assistente_margem', '/dashboard/pm/bot', 'Assistente', 'Margem da operação',
   'Não se preenche: é a receita prevista menos o custo apurado dos jobs, com o percentual. Aparece só para quem tem permissão de ver custo e margem.',
   'Mostra o resultado financeiro da operação com a mesma régua da tela de Margem (RD-38), para o assistente responder sobre margem sem você sair daqui.',
   'Receita R$ 35.265 · custo R$ 19.546 · margem 44,6%',
   'Esperar ver a margem sem permissão de custo: quem não vê custo enxerga só jobs e horas.',
   'pm', 32, 1, 'publicado')
on conflict (chave) do nothing;
