-- P&M · Biblioteca de ativos (PRIORIDADE 09/12 · fatia 1 UI) — ajuda "?" do campo de busca por texto.
-- RD-95: todo campo novo da tela tem "?"; o texto vem do banco (erp_ajuda_campo, lido por fn_ajuda_campo_listar).
-- Aditivo e idempotente: só semeia a chave de ajuda. Sem RLS nova (a tabela já é lida pela RPC de ajuda).
-- Sem dado de cliente.

insert into public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
values
  (
    'pm.biblioteca.busca',
    '/dashboard/pm/biblioteca',
    'Biblioteca de ativos',
    'Buscar',
    'Parte do nome da peça, do cliente, do job ou da descrição que você procura.',
    'Filtra na hora o acervo de peças finais, sem diferenciar acento nem maiúscula, para você achar a peça para reaproveitar.',
    'natal',
    'Esperar que a busca procure dentro da imagem; nesta fatia ela olha só os textos (peça, cliente, job e descrição).',
    'pm', 15, 1, 'publicado'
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
  versao = excluded.versao,
  status = excluded.status;
