-- PE 1B — ajuda "?" (RD-95) do campo novo "Anotações da reunião" por etapa (fn_pe_etapa_anotar).
-- Aditiva e idempotente (ON CONFLICT por chave). Rota compartilhada do planejamento.
insert into public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
values
  ('pe.etapa.anotacao', '/dashboard/_compartilhado/planejamento', 'Método',
   'Anotações da reunião',
   'O que o grupo combinou nesta etapa: decisões, responsáveis e o que revisar no próximo encontro.',
   'Guarda a memória da reunião junto da etapa; entra no caderno do planejamento e não se perde entre um encontro e outro.',
   'Decidimos focar em reduzir a devolução; responsável: qualidade; revisar no E4.',
   'Usar como rascunho pessoal: aqui é o combinado do grupo — texto curto e claro, que qualquer um entenda depois.',
   'industrial', 40, 'publicado')
on conflict (chave) do update set
  rota = excluded.rota, grupo = excluded.grupo, rotulo = excluded.rotulo,
  o_que_preencher = excluded.o_que_preencher, para_que_serve = excluded.para_que_serve,
  exemplo = excluded.exemplo, erro_comum = excluded.erro_comum,
  vertical = excluded.vertical, ordem = excluded.ordem, status = excluded.status,
  atualizado_em = now();
