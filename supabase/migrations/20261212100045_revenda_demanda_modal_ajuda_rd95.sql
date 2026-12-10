-- RD-95 (CEO 08/10) · Revenda · tela "O que comprar" (/dashboard/revenda/demanda) · modal "Registrar procura".
-- Auditoria 10/12 (6a249172): o modal tinha campos sem o "?" de ajuda. Esta migration é ADITIVA e idempotente:
-- semeia as 9 chaves de ajuda dos campos do modal em erp_ajuda_campo. Nenhum dado de cliente é tocado.
-- Faixa de segundos :45 (aud8claudeps); acima do tip da main; dentro de agora + 2 dias.

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('revenda.demanda.cliente','/dashboard/revenda/demanda','Registrar procura','Cliente','O nome de quem procurou o carro (opcional).','Liga a procura a uma pessoa, para você retomar o contato quando achar o veículo.','João da Silva','Deixar em branco quando o cliente deu o nome — você perde o contato depois.','revenda',10,'publicado'),
 ('revenda.demanda.contato','/dashboard/revenda/demanda','Registrar procura','Contato','Telefone ou WhatsApp do cliente (opcional).','Permite avisar o cliente assim que um carro do tipo procurado entrar no pátio.','(11) 99999-0000','Anotar só o nome e esquecer o contato — aí não há como avisar.','revenda',20,'publicado'),
 ('revenda.demanda.marca','/dashboard/revenda/demanda','Registrar procura','Marca','A marca do carro procurado. Marca OU modelo é obrigatório.','Agrupa as procuras por marca/modelo em "O que comprar" para mostrar a demanda real.','Toyota','Escrever a marca de formas diferentes (Toyota / toiota) — vira grupos separados.','revenda',30,'publicado'),
 ('revenda.demanda.modelo','/dashboard/revenda/demanda','Registrar procura','Modelo','O modelo do carro procurado. Marca OU modelo é obrigatório.','É o que cruza com o seu pátio para dizer se você tem ou precisa comprar.','Corolla','Misturar modelo e versão num campo só — padronize o modelo.','revenda',40,'publicado'),
 ('revenda.demanda.ano_min','/dashboard/revenda/demanda','Registrar procura','Ano de','O ano mais antigo que o cliente aceita (opcional).','Define a faixa de ano da procura para casar com os carros certos do pátio.','2018','Inverter: colocar o ano maior em "ano de".','revenda',50,'publicado'),
 ('revenda.demanda.ano_max','/dashboard/revenda/demanda','Registrar procura','Ano até','O ano mais novo que o cliente procura (opcional).','Fecha a faixa de ano junto com "ano de".','2022','Deixar menor que o "ano de" — a faixa fica vazia.','revenda',60,'publicado'),
 ('revenda.demanda.valor_ate','/dashboard/revenda/demanda','Registrar procura','Até R$','O valor máximo que o cliente quer pagar (opcional).','Mostra o teto de preço da demanda e ajuda a decidir quanto pagar na compra.','90.000,00','Informar o valor que VOCÊ quer vender em vez do teto do cliente.','revenda',70,'publicado'),
 ('revenda.demanda.cambio','/dashboard/revenda/demanda','Registrar procura','Câmbio','A preferência de câmbio do cliente, se houver (opcional).','Registra uma exigência comum (automático x manual) para não oferecer o carro errado.','Automático','—','revenda',80,'publicado'),
 ('revenda.demanda.observacao','/dashboard/revenda/demanda','Registrar procura','Observação','Qualquer detalhe extra da procura (cor, opcionais, urgência).','Guarda o contexto da procura para a decisão de compra ficar completa.','Prefere prata; precisa até o fim do mês.','—','revenda',90,'publicado')
ON CONFLICT (chave) DO NOTHING;
