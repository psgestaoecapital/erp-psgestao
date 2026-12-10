-- RD-95 · Revenda · tela "O que comprar" (/dashboard/revenda/demanda)
-- A tela não tinha nenhum "?" (robô de tela 10/12). Esta migration cadastra a ajuda dos dois pontos
-- visíveis do topo da tela: o filtro de período das procuras e a ação de registrar uma procura.
-- O "?" em si entra pelo <AjudaCampo chave="..."> na page.tsx (mesmo PR). Texto em linguagem do usuário
-- (o que preencher, para que serve, exemplo, erro comum), padrão das demais telas da revenda.
-- Aditiva e idempotente (ON CONFLICT (chave) DO NOTHING) — não sobrescreve texto já publicado.

INSERT INTO public.erp_ajuda_campo (rota, chave, grupo, vertical, ordem, rotulo, status, versao, o_que_preencher, para_que_serve, exemplo, erro_comum)
SELECT v.rota, v.chave, v.grupo, 'revenda', v.ordem, v.rotulo, 'publicado', 1, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum
FROM (VALUES
  ('/dashboard/revenda/demanda','revenda.demanda.periodo', 'Filtros', 1, 'Período',
   'Escolha a janela de tempo das procuras que entram na conta: 30, 90, 180 dias ou 1 ano.',
   'Define o recorte da demanda não atendida. Uma janela maior mostra padrões mais estáveis; uma menor mostra o que o cliente está procurando agora.',
   '90 dias — o padrão para ver tendência sem pegar procura muito antiga.',
   'Usar 1 ano e achar que há demanda alta por causa de procuras velhas que já passaram. Na dúvida, comece em 90 dias.'),
  ('/dashboard/revenda/demanda','revenda.demanda.registrar_procura', 'Ações', 2, 'Registrar procura',
   'Abra o formulário e informe o que o cliente procurou e você não tinha: marca, modelo, faixa de ano e valor pretendido.',
   'Cada procura registrada vira demanda nesta tela. Com algumas do mesmo modelo, o sistema mostra o que vale a pena comprar.',
   'Cliente queria um sedã 2020 automático até R$ 60 mil e você não tinha — registre aqui.',
   'Deixar de registrar a procura perdida: sem ela, a tela não enxerga o que falta no pátio.')
) AS v(rota, chave, grupo, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
ON CONFLICT (chave) DO NOTHING;
