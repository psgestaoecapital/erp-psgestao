-- RD-95 · tela /dashboard/revenda/veiculo/[id]/precificacao: ao recusar um item da avaliação
-- o motivo passa a ser digitado num MODAL do produto (RD-106, antes era window.prompt nativo).
-- Cadastra o texto de ajuda ("?") do novo campo "Motivo da recusa". Aditiva e idempotente.
-- A tela usa <AjudaCampo chave="revenda.veiculo.precificacao.motivo_recusa" />.

INSERT INTO public.erp_ajuda_campo (rota, chave, grupo, vertical, ordem, rotulo, status, versao, o_que_preencher, para_que_serve, exemplo, erro_comum)
SELECT v.rota, v.chave, 'Precificação', 'revenda_veiculos', v.ordem, v.rotulo, 'publicado', 1, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum
FROM (VALUES
  ('/dashboard/revenda/veiculo/precificacao','revenda.veiculo.precificacao.motivo_recusa', 3, 'Motivo da recusa',
   'Por que este item da avaliação não será consertado antes da venda (texto livre, obrigatório).',
   'Fica registrado junto do item recusado e derruba a previsão de gastos — o preço mínimo cai igual em todas as telas, com a justificativa visível para quem auditar depois.',
   'O cliente aceita o carro sem trocar o pneu reserva.',
   'Recusar sem escrever o motivo — o item some do custo sem explicação e ninguém entende depois por que o piso caiu.')
) AS v(rota, chave, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
WHERE NOT EXISTS (
  SELECT 1 FROM public.erp_ajuda_campo e WHERE e.rota = v.rota AND e.chave = v.chave
);
