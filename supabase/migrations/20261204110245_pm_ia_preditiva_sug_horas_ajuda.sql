-- P&M · tela 108 (/dashboard/pm/ia-preditiva) · req 8b4af015 — ajuda "?" (RD-95) do campo
-- "Horas do job novo" do bloco "Sugestão de responsável e prazo".
-- A função fn_pm_sugestao_responsavel(uuid, numeric) já está na main (#7329); esta migration só ACRESCENTA
-- a chave de ajuda que faltava para o novo campo de entrada da UI. Aditiva e idempotente (on conflict).
-- Regra Pdois (CEO 29/11): não toca nenhum dado de cliente — só a tabela global de ajuda. Sem UPDATE/DELETE
-- em linha existente da Pdois; o on conflict atualiza só a própria chave nova.

insert into public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
values
  (
    'pm.ia_preditiva.sug_horas',
    '/dashboard/pm/ia-preditiva',
    'Sugestão de responsável',
    'Horas do job novo',
    'Informe quantas horas você estima para o job que vai distribuir. É opcional: sem as horas, o painel mostra só a carga atual e quando cada pessoa fica livre.',
    'Com as horas do job, o painel calcula o "Prazo sugerido" de cada pessoa — a data em que o novo job ficaria pronto já contando a fila que ela tem.',
    'Um post para o Instagram que leva 8 h → informe 8.',
    'Deixar em branco e esperar o prazo: sem as horas estimadas a coluna "Prazo sugerido" não aparece.',
    'pm', 44, 1, 'publicado'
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
