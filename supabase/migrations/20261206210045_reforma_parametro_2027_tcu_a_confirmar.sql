-- RD-104 (CBS/IBS · EC 132/2023 · LC 214/2025) — parâmetro da Reforma Tributária por ano.
--
-- ORDEM (CEO 03-04/12, radar legislativo 809c5b44 / caixa aud8claudeps #31 item a):
--   "fiscal_reforma_parametro só tem 2026 → criar linha 2027 parametrizável (Senado até 15/12;
--    sem resolução vale 11,3% TCU) com tela para o CEO preencher."
--   AJUSTE do Eng. Chefe (caixa 05/12): a linha de 2027 estava com o IBS copiado de 2026
--   (0,1% UF / 0,0% Mun). Corrigir pela regra de transição da LC 214/2025, art. 343.
--
-- PROBLEMA (RD-38, provado no banco): a tabela só tem a linha de TESTE 2026 (CBS 0,9% / IBS 0,1%).
--   fn_reforma_parametro_ano[_detalhe](2027) devolve a linha de 2026 com `defasado=true`, mas não há
--   nenhuma linha de 2027 para o CEO parametrizar o cenário de 01/01/2027.
--
-- REGRA DE TRANSIÇÃO 2027-2028 (LC 214/2025, art. 343 — regime de transição):
--   IBS: alíquota de 0,1% dividida em 0,05% ESTADUAL + 0,05% MUNICIPAL (≠ 2026, que era 0,1% UF só).
--   CBS: alíquota de REFERÊNCIA (fixada por resolução do Senado) REDUZIDA em 0,1 ponto percentual.
--        O TCU estimou em 28/10/2026 a referência de 11,3% para 2027 (a fixar por resolução do Senado
--        até 15/12/2026). Logo a CBS efetiva de 2027 = 11,3% − 0,1 p.p. = 11,2% (soma CBS+IBS ≈ 11,3%).
--        Enquanto o Senado não publica a resolução, 11,3% é a referência "a confirmar".
--   Fontes: LC 214/2025 art. 343; TCU 28/10/2026 (referência CBS 11,3%);
--     https://www12.senado.leg.br/noticias/materias/2026/11/03/senado-deve-receber-calculo-da-cbs
--
-- CORREÇÃO (ADITIVA, idempotente, fail-safe — NÃO crava alíquota autoritativa):
--   insere a linha 2027 com a CBS efetiva estimada (11,2% = referência 11,3% TCU − 0,1 p.p.) e o IBS
--   da transição (0,05% UF / 0,05% Mun). A `observacao` marca "A CONFIRMAR", de modo que
--   fn_reforma_parametro_ano_detalhe(2027) retorna `a_confirmar=true` — e o ServicoForm (RD-104) NÃO
--   prefila esses valores como autoritativos: o usuário/CEO preenche conscientemente.
--   ON CONFLICT (ano) DO NOTHING: se a linha oficial de 2027 já tiver sido gravada, não sobrescreve.
--   Sem DDL de estrutura, sem alterar a linha de 2026, sem tocar dado de cliente.
INSERT INTO public.fiscal_reforma_parametro (ano, cbs_pct, ibs_uf_pct, ibs_mun_pct, observacao)
VALUES (
  2027,
  11.2,
  0.05,
  0.05,
  'A CONFIRMAR — Transição LC 214/2025 art. 343. CBS: referência estimada pelo TCU 11,3% (Senado define por resolução até 15/12/2026) reduzida em 0,1 p.p. = 11,2% efetiva em 2027. IBS: 0,05% estadual + 0,05% municipal (0,1% total). Preencher/confirmar o valor oficial quando o Senado publicar a resolução.'
)
ON CONFLICT (ano) DO NOTHING;
