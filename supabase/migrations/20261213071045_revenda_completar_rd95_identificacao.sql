-- RD-95: "?" nos campos de identificação do veículo na tela Completar dados (/dashboard/revenda/completar):
--  placa, Renavam e chassi. Aditiva e idempotente: só acrescenta chaves de ajuda; não altera dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('revenda.completar.placa','/dashboard/revenda/completar','Revenda de Veículos','Placa',
  'A placa do veículo, no padrão atual (Mercosul) ou antigo.',
  'Identifica o veículo nos documentos, na emissão fiscal e nas consultas de histórico.',
  'ABC1D23 (Mercosul) ou ABC1234 (antigo).',
  'Trocar a letra O pelo número 0 (ou vice-versa) — confira com o documento do veículo.',
  'revenda_veiculos',1,1,'publicado'),
 ('revenda.completar.renavam','/dashboard/revenda/completar','Revenda de Veículos','Renavam',
  'O número do Renavam (Registro Nacional de Veículos Automotores), com 11 dígitos.',
  'Vincula o veículo ao registro oficial do Detran, exigido na transferência e na emissão fiscal.',
  '00123456789',
  'Digitar o número do documento (CRLV) no lugar do Renavam — são números diferentes.',
  'revenda_veiculos',2,1,'publicado'),
 ('revenda.completar.chassi','/dashboard/revenda/completar','Revenda de Veículos','Chassi',
  'O número do chassi (VIN), com 17 caracteres, como está gravado no veículo e no documento.',
  'Identifica o veículo de forma única; é base para a sugestão de ano e para conferências fiscais.',
  '9BWZZZ377VT004251',
  'Confundir as letras I, O e Q com os números 1 e 0 — o VIN não usa as letras I, O e Q.',
  'revenda_veiculos',3,1,'publicado')
ON CONFLICT (chave) DO NOTHING;
