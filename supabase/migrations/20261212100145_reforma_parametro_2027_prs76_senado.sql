-- RD-107 (radar legislativo) — parâmetro da Reforma Tributária, linha 2027.
-- Norma: PRS 76/2026 (Senado Federal, aprovado em plenário 09/12/2026).
-- Conformidade: norma 33061249-d457-40f6-a937-bd61e506c484.
--
-- O QUE MUDA (fonte oficial Agência Senado 09/12/2026):
--   "A alíquota de referência da Contribuição sobre Bens e Serviços (CBS) em 2027 será de 10,5%."
--   "a alíquota-padrão da CBS em 2027 será de 10,4%." (referência 10,5% reduzida em 0,1 p.p. do IBS-teste)
--   "O texto segue para promulgação."
--   Link: https://www12.senado.leg.br/noticias/materias/2026/12/09/senado-fixa-em-10-5-a-aliquota-de-referencia-da-cbs-novo-tributo-para-2027
--   Antes (migration 20261207180145): referência TCU 11,3% → CBS efetiva 11,2% "a confirmar".
--
-- REGRA RD-107 (valor legal não confirmado): a Resolução AINDA NÃO saiu no DOU (10/12/2026).
--   Mantém-se "A CONFIRMAR" na observação — fn_reforma_parametro_ano_detalhe/_listar derivam
--   a_confirmar=true de observacao ILIKE '%a confirmar%', de modo que o ServicoForm (RD-104) e o
--   simulador NÃO prefilam/aplicam o valor como autoritativo. Quando o radar registrar o nº da
--   Resolução no DOU, uma segunda PR curta remove o "a confirmar".
--   O IBS da transição (0,05% estadual + 0,05% municipal — LC 214/2025 art. 343) não muda.
--
-- ADITIVA, idempotente, fail-safe:
--   UPDATE apenas da linha 2027 E somente enquanto ela ainda estiver "a confirmar" (ILIKE), para
--   NÃO sobrescrever um valor oficial já gravado por outra migration/CEO. Rodar de novo com os
--   mesmos valores é no-op (observacao/cbs_pct idênticos). Sem DDL de estrutura, sem tocar a linha
--   de 2026, sem tocar dado de cliente.
UPDATE public.fiscal_reforma_parametro
SET
  cbs_pct    = 10.4,
  observacao = 'A CONFIRMAR — Senado aprovou 10,5% (PRS 76/2026, 09/12/2026) — CBS padrão 10,4%; '
             || 'referência de 10,5% reduzida em 0,1 p.p. (IBS-teste). IBS da transição: 0,05% '
             || 'estadual + 0,05% municipal (LC 214/2025 art. 343). Aguardando publicação da '
             || 'Resolução no DOU para confirmar/aplicar. Redutor de compras governamentais 39,7% '
             || '(PRS 76/2026) ainda não aplicado — depende do DOU.',
  updated_at = now()
WHERE ano = 2027
  AND observacao ILIKE '%a confirmar%';
