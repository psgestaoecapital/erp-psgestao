-- P&M · Tela 122 (Relatório de performance ao cliente · white-label) · req 8f8f0389
-- Requisito literal do blueprint (gestao/pm, tela 122):
--   "ref. mercado: Relatórios PDF agendados e links que se atualizam sozinhos. [ref. mercado mundial · 23/11]"
--
-- Esta PR é SÓ o banco: acrescenta as 3 chaves de ajuda (RD-95) das AÇÕES que a tela 122 vai expor
-- (Baixar em PDF, Link que se atualiza, Agendar envio). O <AjudaCampo> na tela chega na PR de front,
-- depois que estas chaves estiverem na main.
--
-- Aditiva/idempotente: ON CONFLICT (chave) DO NOTHING; não toca nenhuma linha existente. Catálogo global
-- (erp_ajuda_campo), sem coluna de dono e sem impacto em dado de cliente. RLS/anon da tabela já definidas.
-- Prova RD-38 (BEGIN/ROLLBACK em produção): total 6052 → 6055 (3 novas); reinserir = 0 (ON CONFLICT).

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.portal.relatorio_pdf', '/dashboard/pm/portal-cliente', 'Relatório de performance',
   'Baixar em PDF',
   'Não se preenche: é uma ação. Gera o PDF do relatório de performance do cliente com os números do período que está na tela (contratado, entregue, cumprimento).',
   'Dá ao cliente o relatório fechado para guardar ou encaminhar, com a marca da sua agência (white-label), sem ele precisar entrar no portal.',
   'Abrir o relatório de um cliente no mês → "Baixar em PDF" → sai o arquivo com os indicadores daquele mês.',
   'Esperar um PDF diferente do que a tela mostra: o PDF é uma foto dos mesmos números do período selecionado agora.',
   'pm', 1, 'publicado'),
  ('pm.portal.relatorio_link_vivo', '/dashboard/pm/portal-cliente', 'Relatório de performance',
   'Link que se atualiza',
   'Não se preenche: é uma ação. Cria (ou copia) um link do relatório do cliente que mostra sempre os dados atuais — ao abrir, ele recalcula, sem precisar gerar de novo.',
   'O cliente acompanha a performance a qualquer hora pelo mesmo link; você não reenvia um PDF a cada mudança.',
   'Enviar o link uma vez pelo WhatsApp; o cliente abre na semana seguinte e vê os números já atualizados.',
   'Confundir com o PDF: o PDF é uma foto fixa; o link é vivo e muda junto com os dados.',
   'pm', 2, 'publicado'),
  ('pm.portal.relatorio_agendar', '/dashboard/pm/portal-cliente', 'Relatório de performance',
   'Agendar envio',
   'Escolha com que frequência o relatório é enviado ao cliente (ex.: todo dia 1º) e por qual canal. Sem um canal conectado, a tela mostra o estado honesto e o botão de conectar.',
   'Deixa o relatório mensal sair sozinho, no dia combinado, sem alguém lembrar de mandar.',
   'Agendar "todo dia 1º, por e-mail" → o cliente recebe o relatório do mês anterior automaticamente.',
   'Agendar sem um canal de envio conectado: o agendamento fica pendente até conectar o canal (a tela avisa).',
   'pm', 3, 'publicado')
ON CONFLICT (chave) DO NOTHING;
