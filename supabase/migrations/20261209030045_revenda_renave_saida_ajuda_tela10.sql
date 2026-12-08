-- RD-107 (Res. CONTRAN 1.026/2026) · Revenda · Vendas (tela 10) · bloco "Registro RENAVE · saida"
-- Ajuda RD-95 dos campos do RENAVE de SAIDA do veiculo (/dashboard/revenda/vendas). A saida no RENAVE
-- e o lancamento eletronico da baixa do veiculo na venda; e obrigatoria (Res. CONTRAN 1.026/2026) e a
-- entrega so deve ocorrer com a saida registrada. O front le a chave por fn_ajuda_campo_listar; a
-- gravacao e por fn_veic_renave_salvar(direcao=saida) (ja em producao). ADITIVA e IDEMPOTENTE: so INSERT
-- com ON CONFLICT DO NOTHING; nao toca dado de cliente, financeiro, permissao, RLS nem funcao.
-- Code: desenvolvedor_4_g.

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
VALUES
('revenda.vendas.renave','Revenda · Vendas · RENAVE','Registro RENAVE de saida',
 'Lance aqui a saida do veiculo no RENAVE quando ele for vendido: preencha o protocolo, a data e a situacao do registro.',
 'A saida no RENAVE e o meio eletronico obrigatorio para escriturar a venda do veiculo (Res. CONTRAN 1.026/2026). Deixar a saida registrada aqui mantem a prova da baixa junto da venda, para conferencia e fiscalizacao.',
 'Veiculo vendido: registrar a saida assim que o protocolo for emitido, antes de entregar o carro ao cliente.',
 'Entregar o veiculo sem lancar a saida no RENAVE: a venda fica sem a prova legal da baixa.',
 1,'/dashboard/revenda/vendas','revenda','publicado'),
('revenda.vendas.renave.protocolo','Revenda · Vendas · RENAVE','Protocolo da saida',
 'Digite o numero do protocolo gerado na escrituracao da saida do veiculo no RENAVE.',
 'E a prova de que a saida foi escriturada na venda. Guardado aqui, fica junto da venda para conferencia e fiscalizacao.',
 '2026-000987654',
 'Marcar a situacao como "registrado" sem informar o protocolo: sem protocolo nao ha prova da baixa.',
 2,'/dashboard/revenda/vendas','revenda','publicado'),
('revenda.vendas.renave.data','Revenda · Vendas · RENAVE','Data do registro',
 'Informe a data em que a saida foi escriturada no RENAVE.',
 'Serve para acompanhar o prazo legal da escrituracao da saida e para a ordem dos registros do veiculo.',
 '09/12/2026',
 'Usar a data da venda em vez da data em que a saida foi de fato registrada no RENAVE.',
 3,'/dashboard/revenda/vendas','revenda','publicado'),
('revenda.vendas.renave.situacao','Revenda · Vendas · RENAVE','Situacao',
 'Escolha "pendente" enquanto a saida ainda nao foi escriturada, "registrado" quando ja foi, ou "cancelado" se o registro foi desfeito.',
 'Controla se a saida RENAVE ja esta cumprida na venda. O veiculo so deve ser entregue com a saida RENAVE registrada.',
 'Registrado depois que o protocolo de saida foi emitido.',
 'Deixar como "pendente" uma venda cuja saida ja foi escriturada: a tela vai cobrar um registro que ja existe.',
 4,'/dashboard/revenda/vendas','revenda','publicado'),
('revenda.vendas.renave.observacao','Revenda · Vendas · RENAVE','Observacao',
 'Anote, se precisar, qualquer detalhe do registro da saida (pendencia, numero de processo, quem fez).',
 'Guarda o contexto do registro para quem abrir a venda depois. Campo livre e opcional.',
 'Saida registrada pelo despachante; aguardando confirmacao do comprador.',
 'Escrever dado pessoal sensivel do cliente sem necessidade: use so o que for preciso para o registro.',
 5,'/dashboard/revenda/vendas','revenda','publicado')
ON CONFLICT (chave) DO NOTHING;
