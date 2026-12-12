-- P&M · Conhecimento (/dashboard/pm/conhecimento): texto do "?" (RD-95) da coluna "Atualizada em"
-- da tabela de páginas. Era a única das colunas/campos da tela sem ajuda (auditoria 11/12/2026).
-- Só dado, aditivo e idempotente. Catálogo global de ajuda (sem dono); nenhum dado de cliente é tocado.

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, status, ordem, versao, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
SELECT v.chave, '/dashboard/pm/conhecimento', 'Conhecimento', 'pm', 'publicado', v.ordem, 1,
       v.rotulo, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum
FROM (VALUES
  ('pm.conhecimento.atualizado', 7, 'Atualizada em',
    'Não se preenche: é a data e a hora em que a página foi criada ou salva pela última vez, no fuso do seu aparelho.',
    'Mostra o quão recente é cada página, para a equipe saber se o conteúdo ainda vale ou se precisa de revisão.',
    'Um guia salvo hoje de manhã aparece com a data de hoje; um padrão antigo mantém a data da última edição.',
    'Achar que a página está desatualizada só pela data: a data muda a cada "Salvar página", mesmo sem alterar o texto.')
) AS v(chave, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave);
