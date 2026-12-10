-- Central de Desenvolvimento · MODO TV — ajuda "?" do anel da PUBLICAÇÃO EM CURSO (CEO 10/12).
-- Code: auditor_pdca_2
--
-- O card "Última PR publicada há" ganhou, ao lado, um anel que enche de 0 a 100 % mostrando a PR que a fila de merge
-- está publicando AGORA (cabeça da fila), com o nº, o título e a etapa atual. RD-95: todo indicador tem o "?".
-- Esta migration só SEMEIA a chave de ajuda (dado), aditiva e idempotente (ON CONFLICT DO NOTHING). Sem DDL, sem
-- tocar objeto existente. A régua de leitura do anel vem do estado que a fila já grava em erp_esteira_pr_estado.

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('dev.tv.publicacao_em_curso', '/dashboard/dev', 'Central ao vivo', 'Publicando agora', 'Nada a preencher.',
  'O anel enche de 0 a 100 % mostrando o avanço da PR que a fila de merge está publicando agora (a cabeça da fila). A porcentagem vem da etapa em que a PR está: checks rodando, aguardando o revisor, na vez esperando a main, @pos quase lá. Verde = seguindo; amarelo = esperando a vez; vermelho = travou (conflito, check vermelho ou teste da própria PR) e precisa de conserto. Some quando não há nenhuma PR na fila.',
  '#8421 em 80 %: "na fila, aguardando a vez"; 3 PRs na fila nesta rodada.',
  'Ler o anel como progresso de TODAS as PRs: ele mostra só a que está sendo publicada agora; as outras estão em "Próximas publicações".',
  'dev', 9, 'publicado')
ON CONFLICT (chave) DO NOTHING;
