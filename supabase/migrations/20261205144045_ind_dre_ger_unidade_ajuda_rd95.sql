-- Indústria · Inteligência · Financeiro · aba "DRE gerencial" (CEO 03/12) — ajuda "?" (RD-95) do seletor de unidade.
-- O enquadramento da grade (pedido do CEO na reunião) acrescenta o seletor "Valores em" (R$ · R$ mil · R$ mi, padrão
-- R$ mil) para os números caberem em 1920 px sem rolagem horizontal. Todo controle novo precisa do "?" (RD-95).
-- Aditiva e idempotente: só insere a chave que falta, sem tocar estrutura nem dado de empresa.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
SELECT v.chave, '/dashboard/inteligencia/financeiro', 'DRE gerencial', v.rotulo,
       v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum, 'industrial', v.ordem
FROM (VALUES
  ('ind.dre_ger.unidade', 'Valores em',
   'Escolhe a unidade dos números da grade do DRE gerencial: R$ (valor cheio), R$ mil (dividido por mil) ou R$ mi (milhões). Muda só como a grade MOSTRA os números — não altera nenhum valor.',
   'Deixa a grade legível e sem rolar na horizontal: em "R$ mil" os meses do ano inteiro cabem lado a lado. O valor completo, ao centavo, continua aparecendo no detalhe de cada conta ("De onde vem este valor").',
   'Com "R$ mil", uma receita de R$ 10.392.000 aparece como 10.392; em "R$ mi", como 10,4.',
   'Ler o número da grade como reais quando a unidade é "R$ mil" ou "R$ mi": confira a unidade no cabeçalho da coluna Conta.',
   1)
) AS v(chave, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo e WHERE e.chave = v.chave);
