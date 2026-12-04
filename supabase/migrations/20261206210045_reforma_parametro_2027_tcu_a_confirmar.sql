-- RD-104 (CBS/IBS · EC 132/2023 · LC 214/2025) — parâmetro da Reforma Tributária por ano.
--
-- ORDEM (CEO 03-04/12, radar legislativo 809c5b44 / caixa aud8claudeps #31 item a):
--   "fiscal_reforma_parametro só tem 2026 → criar linha 2027 parametrizável (Senado até 15/12;
--    sem resolução vale 11,3% TCU) com tela para o CEO preencher."
--
-- PROBLEMA (RD-38, provado no banco): a tabela só tem a linha de TESTE 2026 (CBS 0,9% / IBS 0,1%).
--   fn_reforma_parametro_ano[_detalhe](2027) devolve a linha de 2026 com `defasado=true`, mas não há
--   nenhuma linha de 2027 para o CEO parametrizar o cenário de 01/01/2027.
--
-- CORREÇÃO (ADITIVA, idempotente, fail-safe — NÃO crava alíquota autoritativa):
--   insere a linha 2027 com a alíquota de REFERÊNCIA da CBS estimada pelo TCU (11,3%) como ponto de
--   partida enquanto o Senado não publica a resolução (prazo 15/12/2026), e o IBS na fase de teste da
--   transição (0,1% UF / 0,0% Mun, igual a 2026). A `observacao` marca "A CONFIRMAR", de modo que
--   fn_reforma_parametro_ano_detalhe(2027) retorna `a_confirmar=true` — e o ServicoForm (RD-104) NÃO
--   prefila esses valores como autoritativos: o usuário/CEO preenche conscientemente.
--   ON CONFLICT (ano) DO NOTHING: se a linha oficial de 2027 já tiver sido gravada, não sobrescreve.
--   Sem DDL de estrutura, sem alterar a linha de 2026, sem tocar dado de cliente.
--
-- Fonte oficial: https://www12.senado.leg.br/noticias/materias/2026/11/03/senado-deve-receber-calculo-da-cbs
--   (alíquota de referência da CBS; TCU estima 11,3% na ausência de resolução até 15/12/2026).
INSERT INTO public.fiscal_reforma_parametro (ano, cbs_pct, ibs_uf_pct, ibs_mun_pct, observacao)
VALUES (
  2027,
  11.3,
  0.1,
  0.0,
  'A CONFIRMAR — CBS: alíquota de referência estimada pelo TCU 11,3% (Senado define por resolução até 15/12/2026); IBS: fase de teste da transição (0,1% UF / 0,0% Mun, igual a 2026). Preencher o valor oficial quando publicado.'
)
ON CONFLICT (ano) DO NOTHING;
