-- Gestão Empresarial · Fiscal · radar RTC item 6 (Resolução CGSN 196/2026) — fatia 2: a TELA.
-- A base "a receber em 31/12 por empresa do Simples Nacional" (saldo dos títulos a receber ainda em aberto na
-- virada do ano, para a competência de dezembro no regime de CAIXA) já existe em
-- fn_fiscal_simples_a_receber_fim_ano (fatia 1 backend, já na main). Esta migration é ADITIVA e IDEMPOTENTE e só:
--   1) registra a tela /dashboard/fiscal/simples-a-receber-fim-ano em system_screens (para o usuário enxergá-la);
--   2) semeia os textos de ajuda "?" (RD-95) de cada indicador/filtro/coluna da tela.
-- Sem DDL de estrutura, sem alterar função/view/policy, sem tocar em dado de cliente. Só seed em tabelas de catálogo.

-- 1) Tela em system_screens (idempotente por rota)
INSERT INTO public.system_screens (rota, area, titulo, descricao_funcional, modulo, estado_real, auditavel_robo, prioridade_monitoramento)
SELECT '/dashboard/fiscal/simples-a-receber-fim-ano', 'gestao_empresarial', 'Simples · A receber em 31/12 (CGSN 196)',
       'Relatório de conferência do contador para a Resolução CGSN 196/2026: lista, por empresa do Simples Nacional no regime de caixa, os títulos a receber ainda em aberto na virada do ano (saldo em 31/12), para incluir na competência de dezembro. Leitura por empresa e ano, com exportação em CSV.',
       'fiscal', 'pronto', true, 'media'
WHERE NOT EXISTS (SELECT 1 FROM public.system_screens s WHERE s.rota = '/dashboard/fiscal/simples-a-receber-fim-ano');

-- 2) Ajuda de campo "?" (RD-95) — idempotente por chave
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('fiscal.simples_receber_fim.tela','/dashboard/fiscal/simples-a-receber-fim-ano','CGSN 196 · A receber em 31/12','Simples · A receber em 31/12 (CGSN 196)',
  'Tela de leitura: lista os títulos a receber que continuam em aberto na data de corte (31/12 do ano escolhido), com o saldo de cada um.',
  'Serve para o contador conferir o que a empresa do Simples no regime de caixa deve incluir na competência de dezembro (Resolução CGSN 196/2026: vendas realizadas e ainda não recebidas até 31/12).',
  '28 títulos em aberto, saldo a receber de R$ 27.347,28 em 31/12/2026.',
  'Aparece vazia quando a empresa não é do Simples Nacional (a regra não se aplica) ou quando não há saldo em aberto no corte.',
  'gestao_empresarial',1,'publicado'),
 ('fiscal.simples_receber_fim.kpi_saldo','/dashboard/fiscal/simples-a-receber-fim-ano','CGSN 196 · Indicadores','Saldo a receber (31/12)',
  'Soma do saldo em aberto de todos os títulos listados na data de corte.',
  'É o total que entra na competência de dezembro pelo regime de caixa do Simples.',
  'R$ 27.347,28','Somar o valor cheio dos títulos em vez do saldo (valor menos o que já foi recebido até o corte).',
  'gestao_empresarial',2,'publicado'),
 ('fiscal.simples_receber_fim.kpi_titulos','/dashboard/fiscal/simples-a-receber-fim-ano','CGSN 196 · Indicadores','Títulos em aberto',
  'Quantidade de títulos a receber com saldo positivo na data de corte.',
  'Dá a dimensão de quantos recebíveis compõem o valor a incluir em dezembro.',
  '28','Contar títulos já quitados até 31/12 — eles não entram.',
  'gestao_empresarial',3,'publicado'),
 ('fiscal.simples_receber_fim.kpi_corte','/dashboard/fiscal/simples-a-receber-fim-ano','CGSN 196 · Indicadores','Data de corte',
  'Último dia do ano escolhido (31/12), até quando se considera o que já foi recebido.',
  'Define a fotografia do saldo: recebimentos após essa data não abatem o saldo mostrado.',
  '31/12/2026','Esperar que pagamentos lançados em janeiro já apareçam abatidos aqui.',
  'gestao_empresarial',4,'publicado'),
 ('fiscal.simples_receber_fim.filtro_ano','/dashboard/fiscal/simples-a-receber-fim-ano','CGSN 196 · Filtros','Ano',
  'Ano cujo 31/12 serve de corte para a conferência.',
  'Troque o ano para conferir a virada de outro exercício.',
  '2026','Usar o ano seguinte esperando ver o saldo da virada atual.',
  'gestao_empresarial',5,'publicado'),
 ('fiscal.simples_receber_fim.col_cliente','/dashboard/fiscal/simples-a-receber-fim-ano','CGSN 196 · Colunas','Cliente',
  'Nome do cliente do título a receber.',
  'Identifica de quem é o valor que ficou em aberto no corte.',
  'Cliente Exemplo LTDA','Procurar o cliente pela nota em vez do nome — a coluna NF é separada.',
  'gestao_empresarial',6,'publicado'),
 ('fiscal.simples_receber_fim.col_documento','/dashboard/fiscal/simples-a-receber-fim-ano','CGSN 196 · Colunas','Documento',
  'Número do documento interno do título a receber (pedido, duplicata ou lançamento).',
  'Ajuda a localizar o título no contas a receber do ERP.',
  'DUP-000123','Confundir com o número da nota fiscal, que fica na coluna NF.',
  'gestao_empresarial',7,'publicado'),
 ('fiscal.simples_receber_fim.col_nf','/dashboard/fiscal/simples-a-receber-fim-ano','CGSN 196 · Colunas','NF',
  'Número da nota fiscal ligada ao título, quando houver.',
  'Liga o recebível ao documento fiscal emitido.',
  '000123','Esperar sempre uma nota — há recebíveis sem nota vinculada.',
  'gestao_empresarial',8,'publicado'),
 ('fiscal.simples_receber_fim.col_emissao','/dashboard/fiscal/simples-a-receber-fim-ano','CGSN 196 · Colunas','Emissão',
  'Data em que o título a receber foi emitido.',
  'Confirma que a venda foi realizada dentro do ano de corte.',
  '15/10/2026','Confundir emissão com vencimento ou com a data do recebimento.',
  'gestao_empresarial',9,'publicado'),
 ('fiscal.simples_receber_fim.col_vencimento','/dashboard/fiscal/simples-a-receber-fim-ano','CGSN 196 · Colunas','Vencimento',
  'Data de vencimento do título a receber.',
  'Mostra o prazo combinado do recebível em aberto.',
  '15/01/2027','Supor que vencimento no ano seguinte tira o título da base — o que conta é o saldo em 31/12.',
  'gestao_empresarial',10,'publicado'),
 ('fiscal.simples_receber_fim.col_valor','/dashboard/fiscal/simples-a-receber-fim-ano','CGSN 196 · Colunas','Valor',
  'Valor cheio do título a receber.',
  'É a base de onde se abate o que já foi recebido até o corte para chegar ao saldo.',
  'R$ 1.200,00','Tratar o valor cheio como o que entra em dezembro — o que entra é o saldo.',
  'gestao_empresarial',11,'publicado'),
 ('fiscal.simples_receber_fim.col_recebido','/dashboard/fiscal/simples-a-receber-fim-ano','CGSN 196 · Colunas','Recebido até 31/12',
  'Soma das baixas (recebimentos) do título com data até 31/12 do ano de corte.',
  'É o que já entrou no caixa e, portanto, não precisa ser incluído de novo.',
  'R$ 200,00','Incluir baixas lançadas depois de 31/12 — essas não abatem o saldo do corte.',
  'gestao_empresarial',12,'publicado'),
 ('fiscal.simples_receber_fim.col_saldo','/dashboard/fiscal/simples-a-receber-fim-ano','CGSN 196 · Colunas','Saldo a receber',
  'Valor do título menos o recebido até 31/12 — o que ficou em aberto no corte.',
  'É exatamente o valor que a empresa do Simples no caixa inclui na competência de dezembro.',
  'R$ 1.000,00','Ler o saldo sem notar que ele já desconta os recebimentos parciais até o corte.',
  'gestao_empresarial',13,'publicado')
ON CONFLICT (chave) DO NOTHING;
