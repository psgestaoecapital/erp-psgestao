-- RD-95: "?" das colunas da tabela "Por cliente" do Portfólio — saúde das entregas (Painel de Jobs · P&M).
-- Auditoria do Eng. Chefe 11/12 (/pm/painel-jobs): a tabela de saúde por cliente não tinha ajuda em coluna nenhuma.
-- Catálogo de ajuda — aditivo e idempotente (ON CONFLICT DO NOTHING).
-- Code: desenvolvedor_5_g
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
VALUES
  (
    'pm.painel_jobs.saude_col_cliente',
    '/dashboard/pm/painel-jobs',
    'Painel de Jobs · Portfólio',
    'Cliente',
    'Coluna de leitura: nome do cliente dono das entregas somadas nesta linha. Não se preenche — vem dos jobs do filtro atual.',
    'Agrupa a saúde das entregas por cliente, para ver de relance quem concentra prazos em risco ou estourados.',
    'A linha "Agência Alfa" soma todas as entregas abertas dessa agência no filtro aplicado.',
    'Clientes sem prazo nos jobs não aparecem aqui — contam no selo "Sem prazo" acima da tabela.',
    'pm',
    0
  ),
  (
    'pm.painel_jobs.saude_col_no_prazo',
    '/dashboard/pm/painel-jobs',
    'Painel de Jobs · Portfólio',
    'No prazo',
    'Coluna de leitura: quantas entregas abertas do cliente ainda estão dentro do prazo. Não se preenche.',
    'Mostra o volume saudável por cliente, para comparar com "Em risco" e "Estourado".',
    '3 significa 3 entregas desse cliente com prazo ainda folgado.',
    'Entrega já concluída não entra na contagem — a tabela olha só o que está aberto.',
    'pm',
    1
  ),
  (
    'pm.painel_jobs.saude_col_em_risco',
    '/dashboard/pm/painel-jobs',
    'Painel de Jobs · Portfólio',
    'Em risco',
    'Coluna de leitura: entregas abertas do cliente com o prazo chegando (perto de estourar). Não se preenche.',
    'Destaca onde agir antes de atrasar; o número aparece colorido quando há entregas em risco.',
    '2 em risco pede atenção do responsável antes do prazo virar.',
    'Risco não é atraso ainda: ignorar essa coluna é o que vira "Estourado" na semana seguinte.',
    'pm',
    2
  ),
  (
    'pm.painel_jobs.saude_col_estourado',
    '/dashboard/pm/painel-jobs',
    'Painel de Jobs · Portfólio',
    'Estourado',
    'Coluna de leitura: entregas abertas do cliente com o prazo já vencido. Não se preenche.',
    'Mede o atraso real por cliente; o número aparece colorido quando há entregas estouradas.',
    '1 estourado indica uma entrega vencida que ainda não foi concluída.',
    'Entrega estourada continua contando até ser concluída ou ter o prazo renegociado no job.',
    'pm',
    3
  ),
  (
    'pm.painel_jobs.saude_col_total',
    '/dashboard/pm/painel-jobs',
    'Painel de Jobs · Portfólio',
    'Total',
    'Coluna de leitura: soma das entregas abertas com prazo do cliente (no prazo + em risco + estourado). Não se preenche.',
    'Dá o tamanho da carteira em aberto por cliente, para dimensionar esforço e comparar clientes.',
    'Total 6 = 3 no prazo + 2 em risco + 1 estourado na mesma linha.',
    'O Total não inclui entregas sem prazo nem as já concluídas — por isso pode ser menor que o nº de jobs do cliente.',
    'pm',
    4
  )
ON CONFLICT (chave) DO NOTHING;
