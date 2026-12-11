-- Ajuda (RD-95) da fatia frontend "Rendimento por LOTE de desossa" (tela 60, req 9e85b2c0).
-- A RPC fn_prod_rendimento_por_lote (PR #8585) já está na main; esta migration só acrescenta
-- as duas chaves de ajuda novas da seção por lote. Aditiva, idempotente (ON CONFLICT DO NOTHING).
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/produtividade/rendimento', 'industria', 'publicado'
FROM (VALUES
 ('prod.rendimento.por_lote', 'Por lote', 'Rendimento por lote',
  'Nada a preencher: é uma visão que abre quando você clica em "Ver rendimento por lote". Ela calcula o rendimento de cada LOTE de desossa que entrou no período, em vez do agregado do dia/turno.',
  'Mostra o rendimento real de cada corte dentro de CADA lote de carcaça/matéria-prima, comparado com o padrão da origem, com o desvio em kg e em %. Serve para rastrear de qual lote de origem veio a perda, e não só a média do período.',
  'O lote 123456 rendeu coxão mole 9,1% (padrão 9,0%, +0,1 p.p.) e dianteiro 47,2% (padrão 48%, −0,8 p.p.).',
  'Esperar números sem produção apontada no período: o lote só aparece quando houve entrada de origem e saída de cortes registradas no sistema vinculado.', 120),
 ('prod.rendimento.lote', 'Por lote', 'Lote de origem',
  'Nada a preencher: é o número do lote/documento de desossa (ex.: ordem de desossa) do sistema de produção vinculado, que amarra a carcaça que entrou aos cortes que saíram dela.',
  'É o rastro da rastreabilidade: pelo número do lote você liga a origem que entrou aos cortes que saíram, para auditar o rendimento de um lote específico.',
  'Lote 123456 de 10/12: entrou 10.700 kg de carcaça, saíram coxão, dianteiro e sebo.',
  'Procurar o lote em outra data: o lote aparece pela data de estoque do período filtrado acima.', 121)
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
