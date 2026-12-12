-- RD-95: "?" nos campos de identificação do modal "Novo veículo" do Pátio (/dashboard/revenda/patio):
--  chassi, placa e ano modelo. Aditiva e idempotente: só acrescenta chaves de ajuda; não altera dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('revenda.patio.novo.chassi','/dashboard/revenda/patio','Revenda de Veículos','Chassi (novo veículo)',
  'O número do chassi (VIN), com 17 caracteres, como está gravado no veículo e no documento. É obrigatório para cadastrar.',
  'Identifica o veículo de forma única no pátio e é a chave para evitar cadastro duplicado.',
  '9BWZZZ377VT004251',
  'Confundir as letras I, O e Q com os números 1 e 0 — o VIN não usa as letras I, O e Q.',
  'revenda_veiculos',10,1,'publicado'),
 ('revenda.patio.novo.placa','/dashboard/revenda/patio','Revenda de Veículos','Placa (novo veículo)',
  'A placa do veículo, no padrão atual (Mercosul) ou antigo. É opcional — veículo sem placa pode ser cadastrado.',
  'Ajuda a localizar o veículo no pátio e aparece nos documentos quando houver.',
  'ABC1D23 (Mercosul) ou ABC1234 (antigo).',
  'Deixar em branco achando que é obrigatório — aqui a placa é opcional; o obrigatório é o chassi.',
  'revenda_veiculos',11,1,'publicado'),
 ('revenda.patio.novo.ano_modelo','/dashboard/revenda/patio','Revenda de Veículos','Ano modelo (novo veículo)',
  'O ano-modelo do veículo (apenas o ano, com 4 dígitos).',
  'Usado na precificação, nos anúncios e para separar ano-modelo de ano de fabricação.',
  '2021',
  'Digitar o nome do modelo neste campo — o nome vai em "Modelo"; aqui vai só o ano.',
  'revenda_veiculos',12,1,'publicado')
ON CONFLICT (chave) DO NOTHING;
