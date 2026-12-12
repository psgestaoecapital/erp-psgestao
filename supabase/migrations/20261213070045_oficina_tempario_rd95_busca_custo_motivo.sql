-- RD-95: "?" nos campos ainda sem ajuda do Tempário da Oficina:
--  (a) busca de serviço (filtro), (b) custo homem-hora manual (parâmetro), (c) motivo da exclusão do serviço.
-- Aditiva e idempotente: só acrescenta chaves de ajuda; não altera dado de cliente nem regra de cálculo.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('oficina.tempario.busca','/dashboard/oficina/tempario','Oficina','Buscar serviço',
  'Digite parte do nome do serviço ou da categoria para filtrar a lista do tempário.',
  'Encontra rápido um serviço entre os cadastrados, sem rolar a lista inteira.',
  'Digite "pastilha" para achar "Troca de pastilhas dianteiras".',
  'Esperar resultado exato: a busca acha qualquer trecho, então "freio" já mostra vários serviços.',
  'oficina',4,1,'publicado'),
 ('oficina.param.custo_hora_manual','/dashboard/oficina/tempario','Oficina','Custo homem-hora manual (R$)',
  'O valor em reais do custo da sua hora de oficina, quando você quiser informar à mão em vez do cálculo automático.',
  'Fixa o custo por hora usado no preço dos serviços; deixe vazio para o sistema calcular dos custos reais lançados no Financeiro (GE).',
  'R$ 90,00 por hora produtiva.',
  'Preencher com o preço de venda da hora em vez do custo — o preço do serviço sai inflado.',
  'oficina',64,1,'publicado'),
 ('oficina.tempario.excluir_motivo','/dashboard/oficina/tempario','Oficina','Motivo da exclusão',
  'Opcional: escreva por que está excluindo o serviço do tempário.',
  'Fica registrado junto com a exclusão (soft-delete), para quem consultar depois entender o motivo.',
  'Serviço duplicado; substituído por "Revisão completa".',
  'Achar que a exclusão apaga de vez — o registro é preservado; o motivo só documenta a decisão.',
  'oficina',5,1,'publicado'),
 ('oficina.param.modelo_atendimento','/dashboard/oficina/tempario','Oficina','Modelo de atendimento',
  'Escolha como a oficina atende: com tablet no box (o mecânico lança itens no Diagnóstico e os valores entram na Aprovação do cliente) ou centralizado na atendente (itens e valores já no Diagnóstico).',
  'Define em que etapa os valores da OS são lançados e como fluem até a aprovação do cliente.',
  'Oficina com atendente única na recepção: escolha "Atendimento centralizado".',
  'Trocar o modelo com OS em aberto esperando que as já criadas mudem de etapa — vale para o novo fluxo daqui pra frente.',
  'oficina',59,1,'publicado')
ON CONFLICT (chave) DO NOTHING;
