-- GE Permutas · ícone "Manual" na tela de Permutas (CEO 03/12) — só o "?" (RD-95) do botão e das ações do manual.
-- Aditiva e idempotente (upsert por chave). Sem dado de empresa. O texto do manual em si vive só no .md do repositório
-- (src/content/manuais/permutas.md), servido por /api/manuais/permutas com o mesmo acesso da tela de Permutas.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('ge.permutas.manual','/dashboard/gestao-empresarial/permutas','Manual','Manual de Permutas',
   'Nada a preencher: clique em "Manual" para abrir o passo a passo de todas as telas de Permutas ao lado da tela, sem sair dela.',
   'Tira dúvida na hora: o que cada tela faz, em que ordem usar e a rotina mensal. Dá para baixar em PDF ou Word/Markdown.',
   'Abra o manual, toque em "Tela 3" no índice e siga o passo a passo enquanto lança a permuta.',
   'Procurar o manual fora do sistema: ele é sempre a versão em vigor, igual à que está aqui.',
   'gestao_empresarial',900,1,'publicado'),
  ('ge.permutas.manual.indice','/dashboard/gestao-empresarial/permutas','Manual','Índice do manual',
   'Clique no nome da seção para ir direto a ela.',
   'Encontrar rápido a tela que você está usando, sem rolar o manual inteiro.',
   '"Rotina mensal" leva à lista do que conferir todo mês.',
   'Rolar o manual todo à procura da seção: use o índice.',
   'gestao_empresarial',901,1,'publicado'),
  ('ge.permutas.manual.pdf','/dashboard/gestao-empresarial/permutas','Manual','Baixar PDF',
   'Clique e, na janela de impressão, escolha "Salvar como PDF" como destino.',
   'Gera o manual em A4, só com o texto do manual (sem menu nem painel), para guardar ou imprimir.',
   'Destino "Salvar como PDF" → Salvar → Manual de Permutas.pdf.',
   'Escolher a impressora em vez de "Salvar como PDF" quando a ideia é só ter o arquivo.',
   'gestao_empresarial',902,1,'publicado'),
  ('ge.permutas.manual.baixar_md','/dashboard/gestao-empresarial/permutas','Manual','Baixar Word/Markdown',
   'Clique para baixar o manual em texto (.md), que abre no Word, no Google Docs ou em qualquer editor.',
   'Ter uma cópia editável para treinar a equipe ou anotar o jeito da sua empresa.',
   'Abra o Manual-de-Permutas.md no Word: os títulos e tabelas vêm junto.',
   'Editar a cópia baixada esperando mudar o sistema: a versão oficial continua sendo a do botão "Manual".',
   'gestao_empresarial',903,1,'publicado'),
  ('ge.permutas.manual.pagina_inteira','/dashboard/gestao-empresarial/permutas','Manual','Abrir em página inteira',
   'Clique para ler o manual numa página própria, com mais espaço para as tabelas.',
   'Ler com calma ou deixar aberto numa aba enquanto trabalha noutra.',
   'Abra em página inteira e use "Voltar para Permutas" quando terminar.',
   'Nenhum: o conteúdo é o mesmo do painel lateral.',
   'gestao_empresarial',904,1,'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum, vertical = EXCLUDED.vertical,
  ordem = EXCLUDED.ordem, versao = EXCLUDED.versao, status = EXCLUDED.status;
