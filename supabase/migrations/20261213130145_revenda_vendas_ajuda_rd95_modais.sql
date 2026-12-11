-- RD-95 · Revenda · Vendas (tela 10) · campos sem "?" nos modais de devolucao, NF-e, entrega e termo
-- Ajuda dos 4 campos que o gate RD-95 apontou sem "?" em /dashboard/revenda/vendas:
--   - revenda.vendas.motivo            : textarea do modal de motivo (devolucao / cancelamento)
--   - revenda.vendas.checklist_entrega : checklist de itens conferidos na entrega
--   - revenda.vendas.km_entrega        : KM do veiculo no momento da entrega
--   - revenda.vendas.termo_aceite_nome : nome de quem recebe o veiculo (aceite do termo)
-- A chave revenda.vendas.nfe_info_complementares ja existe (nao e recriada).
-- O front le por fn_ajuda_campo_listar. ADITIVA e IDEMPOTENTE: so INSERT com ON CONFLICT DO NOTHING;
-- nao toca dado de cliente, financeiro, permissao, RLS nem funcao.
-- Code: auditor_pdca_1.

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
VALUES
('revenda.vendas.motivo','Revenda · Vendas','Motivo (devolucao / cancelamento)',
 'Descreva por que a venda esta sendo devolvida ou cancelada: o que aconteceu e, se houver, o acordo com o cliente.',
 'O motivo fica guardado junto da venda e explica a quem abrir depois por que ela deixou de valer. Em devolucao, orienta o acerto do que volta ao estoque e do financeiro.',
 'Cliente desistiu da compra em 3 dias; carro voltou sem avarias e sera devolvido o sinal.',
 'Deixar o motivo generico ("cancelado") sem contexto: dificulta a conferencia e o acerto depois.',
 20,'/dashboard/revenda/vendas','revenda','publicado'),
('revenda.vendas.checklist_entrega','Revenda · Vendas · Entrega','Itens conferidos na entrega',
 'Marque cada item que foi conferido com o cliente na entrega do veiculo. Os itens marcados como obrigatorios precisam estar todos marcados para concluir a entrega.',
 'Serve de comprovante do que foi entregue e conferido (documentos, chaves, estado do veiculo), evitando reclamacao depois. A entrega so e concluida com os obrigatorios marcados.',
 'Documento do veiculo, duas chaves, manual e estepe conferidos com o comprador.',
 'Concluir a entrega sem conferir os obrigatorios: a tela nao deixa avancar e, se deixasse, faltaria a prova do que foi entregue.',
 21,'/dashboard/revenda/vendas','revenda','publicado'),
('revenda.vendas.km_entrega','Revenda · Vendas · Entrega','KM na entrega',
 'Informe a quilometragem do painel do veiculo no momento em que ele e entregue ao cliente.',
 'Registra o KM de saida da loja, usado como referencia de estado do veiculo na entrega e para eventual garantia.',
 '71000',
 'Repetir o KM da compra em vez de ler o painel na hora da entrega.',
 22,'/dashboard/revenda/vendas','revenda','publicado'),
('revenda.vendas.termo_aceite_nome','Revenda · Vendas · Termo','Aceite — nome de quem recebe',
 'Digite o nome da pessoa que esta recebendo o veiculo e dando o aceite do termo de entrega.',
 'Fica no termo como registro de quem recebeu e concordou com o estado do veiculo na entrega. Depois de registrado o aceite, o campo nao muda mais.',
 'Nome completo de quem assina o recebimento.',
 'Registrar o aceite sem o nome de quem recebe: o termo fica sem a identificacao de quem concordou.',
 23,'/dashboard/revenda/vendas','revenda','publicado')
ON CONFLICT (chave) DO NOTHING;
