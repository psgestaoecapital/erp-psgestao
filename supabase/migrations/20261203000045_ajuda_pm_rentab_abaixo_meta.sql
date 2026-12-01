-- P&M · Rentabilidade por cliente (Z2 · semáforo da margem vs meta, tarefa 05/06) — ajuda "?" do KPI novo.
-- A tela passa a mostrar um semáforo (verde/amarelo/vermelho) comparando a margem % de cada cliente com a meta da
-- carteira, e um indicador "Clientes abaixo da meta". RD-95: todo indicador novo tem "?"; o texto vem do banco
-- (erp_ajuda_campo, lido por fn_ajuda_campo_listar). Aditivo e idempotente (on conflict por chave). Sem RLS nova
-- (a tabela já é lida pela RPC de ajuda). Sem dado de cliente.

insert into public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
values
  (
    'pm.rentab.abaixo_meta',
    '/dashboard/pm/rentabilidade',
    'Rentabilidade por cliente',
    'Clientes abaixo da meta',
    'Não se preenche aqui: é calculado. Quantos clientes do período estão com margem % abaixo da meta da carteira (30% por padrão).',
    'Mostra, num número só, quantos clientes precisam de atenção. O semáforo da coluna Margem % detalha cliente a cliente: verde na meta, amarelo até 10 pontos abaixo, vermelho abaixo disso.',
    '3 de 5 clientes abaixo da meta',
    'Achar que "abaixo da meta" é prejuízo: um cliente pode dar lucro e ainda assim ficar abaixo da meta de margem da carteira.',
    'pm', 24, 1, 'publicado'
  )
on conflict (chave) do update set
  rota = excluded.rota,
  grupo = excluded.grupo,
  rotulo = excluded.rotulo,
  o_que_preencher = excluded.o_que_preencher,
  para_que_serve = excluded.para_que_serve,
  exemplo = excluded.exemplo,
  erro_comum = excluded.erro_comum,
  vertical = excluded.vertical,
  ordem = excluded.ordem,
  status = excluded.status;
