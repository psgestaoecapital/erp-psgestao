-- Revenda · Ficha do veiculo (tela 4) · RD-95 · ajuda "?" dos campos de DATA sem auxilio
-- Campos de data sem "?" na tela /dashboard/revenda/veiculo/[id]: "reservado ate" (modal Reservar),
-- "vencimento" do custo (modal Lancar conta a pagar e form +Custo) e "prazo" (modal nova OS/servico).
-- O front le a chave por fn_ajuda_campo_listar; a gravacao desses campos ja existe em producao.
-- ADITIVA e IDEMPOTENTE: so INSERT com ON CONFLICT (chave) DO NOTHING; nao toca dado de cliente,
-- financeiro, permissao, RLS nem funcao. Code: auditor_pdca_1.

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
VALUES
('revenda.veiculo.reserva.reservado_ate','Revenda · Veiculo · Reserva','Reservado ate',
 'Informe ate que dia o veiculo fica reservado para este cliente enquanto a venda nao se fecha.',
 'Segura o veiculo para o cliente por um prazo. Depois dessa data a reserva perde a validade e o veiculo volta a ficar disponivel para outros interessados.',
 '20/12/2026 para uma reserva de alguns dias enquanto o cliente aprova o financiamento.',
 'Deixar sem data: a reserva fica sem prazo e o veiculo pode ficar preso indefinidamente sem venda.',
 1,'/dashboard/revenda/veiculo','revenda','publicado'),
('revenda.veiculo.custo.vencimento','Revenda · Veiculo · Custo','Vencimento do titulo',
 'Informe a data em que o titulo gerado em Contas a Pagar da GE deve ser pago.',
 'Quando o custo do veiculo vira um titulo em Contas a Pagar, esta e a data de vencimento do titulo, usada no fluxo de caixa e nos lembretes de pagamento da GE.',
 '10/01/2027 para uma despesa com prazo de 30 dias.',
 'Usar a data do custo em vez da data de vencimento: o titulo vence errado e aparece fora do lugar no fluxo de caixa.',
 2,'/dashboard/revenda/veiculo','revenda','publicado'),
('revenda.veiculo.os.prazo','Revenda · Veiculo · Ordem de servico','Prazo',
 'Informe a data limite para concluir o servico aberto para este veiculo (opcional).',
 'Ajuda a acompanhar o andamento da OS e a priorizar o que esta mais perto do prazo. Em branco, a OS fica sem data limite.',
 '18/12/2026 para uma revisao que precisa sair antes da entrega do carro.',
 'Confundir o prazo de conclusao com a data de abertura da OS.',
 3,'/dashboard/revenda/veiculo','revenda','publicado')
ON CONFLICT (chave) DO NOTHING;
