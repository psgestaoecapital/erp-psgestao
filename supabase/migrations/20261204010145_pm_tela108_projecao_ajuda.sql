-- P&M · tela 108 (IA preditiva) · requisito db94c1ef — ajuda "?" (RD-95) do bloco "Projeção pelo ritmo".
-- A UI nova mostra, por job ativo, a data prevista de entrega pelo ritmo de horas e a classificação
-- (no prazo / risco / vai estourar) com a margem prevista (fn_pm_projecao_ritmo, já na main).
-- Esta migration é ADITIVA e idempotente: só semeia chaves de ajuda em erp_ajuda_campo (lido por
-- fn_ajuda_campo_listar). Não cria/altera tabela, não toca dado de cliente, sem RLS nova.
-- Code: aud8claudeps.

insert into public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
values
  (
    'pm.ia_preditiva.proj',
    '/dashboard/pm/ia-preditiva',
    'Projeção pelo ritmo',
    'Projeção pelo ritmo',
    'Não se preenche: é calculado. Para cada job ativo com prazo e horas estimadas, projeta a data de entrega pelo ritmo atual de horas (horas já lançadas ÷ dias desde o início).',
    'Antecipa quais jobs vão atrasar ANTES do prazo vencer, para redistribuir equipe ou renegociar com o cliente a tempo.',
    '58 jobs ativos, 4 vão estourar e 2 no prazo.',
    'Achar que a lista some quando um job termina: só entram jobs ativos com prazo e horas estimadas; jobs sem horas lançadas aparecem como "sem ritmo".',
    'pm', 30, 1, 'publicado'
  ),
  (
    'pm.ia_preditiva.proj_job',
    '/dashboard/pm/ia-preditiva',
    'Projeção pelo ritmo',
    'Job',
    'Não se preenche: é o nome do job ativo. Clique na linha (Abrir) para ver o job no painel.',
    'Identifica a entrega projetada. Abrir leva ao job para lançar horas ou ajustar o prazo.',
    'Campanha de fim de ano — social',
    'Procurar aqui jobs já concluídos: a projeção só lista jobs em andamento.',
    'pm', 31, 1, 'publicado'
  ),
  (
    'pm.ia_preditiva.proj_responsavel',
    '/dashboard/pm/ia-preditiva',
    'Projeção pelo ritmo',
    'Responsável',
    'Não se preenche: é quem responde pelo job hoje. Vem do cadastro do job.',
    'Diz com quem falar se o job estiver em risco de estourar o prazo.',
    'Equipe de criação',
    'Esperar o responsável individual quando o job está sob uma equipe: aparece o nome que está gravado no job.',
    'pm', 32, 1, 'publicado'
  ),
  (
    'pm.ia_preditiva.proj_prazo',
    '/dashboard/pm/ia-preditiva',
    'Projeção pelo ritmo',
    'Prazo',
    'Não se preenche aqui: é a data de entrega combinada, do cadastro do job.',
    'É a referência: a projeção compara a data prevista com este prazo para dizer se vai cumprir.',
    '15/12',
    'Confundir prazo com a data prevista: o prazo é o combinado; a previsão é o cálculo pelo ritmo.',
    'pm', 33, 1, 'publicado'
  ),
  (
    'pm.ia_preditiva.proj_prevista',
    '/dashboard/pm/ia-preditiva',
    'Projeção pelo ritmo',
    'Previsão',
    'Não se preenche: é calculado. Data em que o job deve terminar se o ritmo de horas de hoje continuar (horas que faltam ÷ ritmo por dia).',
    'Mostra, em data, quando o job realmente deve ficar pronto — para comparar com o prazo combinado.',
    '20/12 (prazo era 15/12)',
    'Ler a previsão como certeza: é uma estimativa pelo ritmo atual; se a equipe acelerar, a data melhora.',
    'pm', 34, 1, 'publicado'
  ),
  (
    'pm.ia_preditiva.proj_dias',
    '/dashboard/pm/ia-preditiva',
    'Projeção pelo ritmo',
    'Folga',
    'Não se preenche: é calculado. Dias entre a previsão e o prazo. Negativo = termina antes; positivo (vermelho) = passa do prazo.',
    'Resume em um número o atraso ou a folga previstos, para priorizar os jobs que mais estouram.',
    '+5 d (estoura em 5 dias); -3 d (sobra 3 dias)',
    'Trocar o sinal: positivo é atraso (passou do prazo), não folga a mais.',
    'pm', 35, 1, 'publicado'
  ),
  (
    'pm.ia_preditiva.proj_progresso',
    '/dashboard/pm/ia-preditiva',
    'Projeção pelo ritmo',
    'Horas feitas',
    'Não se preenche: é calculado. Percentual das horas estimadas que já foram lançadas no job (horas realizadas ÷ horas estimadas).',
    'Mostra o quanto do trabalho já foi feito; combinado com a previsão, indica se dá para chegar no prazo.',
    '60%',
    'Achar que 100% significa pronto: 100% das horas estimadas podem ter sido gastas e o job ainda não estar entregue.',
    'pm', 36, 1, 'publicado'
  ),
  (
    'pm.ia_preditiva.proj_margem',
    '/dashboard/pm/ia-preditiva',
    'Projeção pelo ritmo',
    'Margem',
    'Não se preenche: é calculado. Margem prevista do job em percentual (valor do job menos o maior entre custo estimado e custo já realizado, sobre o valor do job).',
    'Avisa se o job está ficando deficitário além de atrasado — vermelho = margem negativa.',
    '18%; -7% (prejuízo)',
    'Esperar a margem quando o job não tem valor cadastrado: sem valor do job, aparece "—".',
    'pm', 37, 1, 'publicado'
  ),
  (
    'pm.ia_preditiva.proj_situacao',
    '/dashboard/pm/ia-preditiva',
    'Projeção pelo ritmo',
    'Situação',
    'Não se preenche: é calculado. No prazo (previsão dentro do prazo), Risco (passa pouco do prazo) ou Vai estourar (passa bem do prazo).',
    'Dá o semáforo do job de relance: resolva primeiro os que vão estourar, depois os em risco.',
    'Vai estourar (vermelho), Risco (amarelo), No prazo (verde)',
    'Ignorar "Risco": é o aviso antecipado — agir aqui evita o job virar "Vai estourar".',
    'pm', 38, 1, 'publicado'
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
