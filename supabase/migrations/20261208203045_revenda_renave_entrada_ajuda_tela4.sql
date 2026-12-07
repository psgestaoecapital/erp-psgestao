-- RD-107 (Res. CONTRAN 1.026/2026) · Revenda · Ficha do veiculo (tela 4) · bloco "Registro RENAVE"
-- Ajuda RD-95 dos campos do RENAVE de ENTRADA do veiculo (/dashboard/revenda/veiculo/[id]).
-- O front le a chave por fn_ajuda_campo_listar; a gravacao e por fn_veic_renave_salvar (ja em producao,
-- migration 20261206, #7967). ADITIVA e IDEMPOTENTE: so INSERT com ON CONFLICT DO NOTHING; nao toca
-- dado de cliente, financeiro, permissao, RLS nem funcao. Code: desenvolvedor_4_g.

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
VALUES
('revenda.veiculo.renave.origem','Revenda · Veiculo · RENAVE','Origem da entrada',
 'Escolha se o veiculo entrou no RENAVE como proprio da loja (comprado) ou em consignacao (do dono, so para a loja vender).',
 'Define como o veiculo aparece na escrituracao do RENAVE: o consignado nao entra no patrimonio da loja, mas ainda precisa do registro de entrada para poder ser vendido.',
 'Proprio quando a loja comprou o carro; Consignacao quando o carro e de um cliente e a loja so intermedia a venda.',
 'Marcar como proprio um veiculo que e do cliente (consignado): isso coloca no patrimonio da loja um carro que nao e dela.',
 1,'/dashboard/revenda/veiculo','revenda','publicado'),
('revenda.veiculo.renave.protocolo','Revenda · Veiculo · RENAVE','Protocolo da entrada',
 'Digite o numero do protocolo gerado na escrituracao da entrada do veiculo no RENAVE.',
 'E a prova de que a entrada foi escriturada. Guardado aqui, fica junto da ficha do veiculo para conferencia e fiscalizacao.',
 '2026-000123456',
 'Deixar em branco e marcar a situacao como "registrado": sem protocolo nao ha prova do registro.',
 2,'/dashboard/revenda/veiculo','revenda','publicado'),
('revenda.veiculo.renave.data','Revenda · Veiculo · RENAVE','Data do registro',
 'Informe a data em que a entrada foi escriturada no RENAVE.',
 'Serve para acompanhar o prazo legal da escrituracao da entrada e para a ordem dos registros do veiculo.',
 '08/12/2026',
 'Usar a data da compra em vez da data em que a entrada foi de fato registrada no RENAVE.',
 3,'/dashboard/revenda/veiculo','revenda','publicado'),
('revenda.veiculo.renave.situacao','Revenda · Veiculo · RENAVE','Situacao',
 'Escolha "pendente" enquanto a entrada ainda nao foi escriturada, "registrado" quando ja foi, ou "cancelado" se o registro foi desfeito.',
 'Controla se a entrada RENAVE ja esta cumprida. O veiculo so pode chegar a "entregue" na venda com a saida RENAVE registrada; a entrada precisa estar registrada antes da saida.',
 'Registrado depois que o protocolo de entrada foi emitido.',
 'Deixar como "pendente" um veiculo ja escriturado: a tela vai cobrar um registro que ja existe.',
 4,'/dashboard/revenda/veiculo','revenda','publicado'),
('revenda.veiculo.renave.observacao','Revenda · Veiculo · RENAVE','Observacao',
 'Anote, se precisar, qualquer detalhe do registro (pendencia, numero de processo, quem fez).',
 'Guarda o contexto do registro para quem abrir a ficha depois. Campo livre e opcional.',
 'Entrada registrada pelo despachante; aguardando baixa do gravame anterior.',
 'Escrever dado pessoal sensivel do cliente sem necessidade: use so o que for preciso para o registro.',
 5,'/dashboard/revenda/veiculo','revenda','publicado')
ON CONFLICT (chave) DO NOTHING;
