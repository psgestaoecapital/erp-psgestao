-- pm · tela 126 · req 4313d344 · LEAD SCORING determinístico (front-only, sem IA paga).
-- A tela de Leads (funil P&M) passa a mostrar uma pontuação de 0 a 100 da chance de o lead avançar, calculada
-- só com o dado do próprio funil (etapa, interação, origem, tempo parado). Esta migration é 100% ADITIVA:
-- só a chave de ajuda "?" do novo indicador (RD-95). Sem DDL de estrutura, sem função, sem toque em dado de cliente.
insert into public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
values
  ('pm.leads.score', '/dashboard/pm/leads', 'Leads', 'Pontuação do lead (0–100)',
   'Nada a preencher: a pontuação é calculada sozinha a partir do próprio funil — quanto o lead avançou, se tem reunião marcada, contato e valor informados, a origem e há quanto tempo está parado na etapa.',
   'Mostrar em qual lead vale a pena investir energia agora: "quente" (70+) tem mais chance de fechar, "morno" (40–69) precisa de um empurrão, "frio" (abaixo de 40) esfriou ou acabou de entrar. É uma regra fixa e transparente (sem IA): etapa do funil (+), reunião agendada (+22), valor estimado (+10), contato informado (+8), origem (+) e tempo parado na etapa (−1 por dia, até −25).',
   'Lead na etapa de proposta, com reunião marcada e valor informado, parado há 2 dias → "quente · 82". O mesmo lead parado há 20 dias cai para "morno" sozinho — é o sinal de cobrar o follow-up.',
   'Achar que a nota decide por você: ela só prioriza. Lead "frio" recém-criado pode virar quente assim que você marca a reunião e registra o valor.',
   'pm', 7, 'publicado')
on conflict (chave) do update set
  rota = excluded.rota, grupo = excluded.grupo, rotulo = excluded.rotulo,
  o_que_preencher = excluded.o_que_preencher, para_que_serve = excluded.para_que_serve,
  exemplo = excluded.exemplo, erro_comum = excluded.erro_comum,
  vertical = excluded.vertical, ordem = excluded.ordem, status = excluded.status,
  atualizado_em = now();
