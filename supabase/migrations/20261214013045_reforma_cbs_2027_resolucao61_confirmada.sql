-- RD-107 (legislação vigente primeiro) · RD-104 (CBS/IBS · EC 132/2023 · LC 214/2025)
-- Caixa aud8claudeps #a0 (CEO 11/12 18:56) item 3 · radar 809c5b44 / PRS 76/2026.
--
-- FATO LEGAL CONFIRMADO (RD-38, fonte oficial):
--   Resolução do Senado Federal nº 61/2026 (originada do PRS 76/2026), promulgada em
--   10/12/2026 e PUBLICADA no Diário Oficial da União de 11/12/2026, EM VIGOR na data
--   da publicação. Fixa a ALÍQUOTA DE REFERÊNCIA da CBS para 2027 em 10,5%.
--   Pela LC 214/2025, art. 347, a alíquota (padrão/nominal) da CBS no período de transição
--   é a referência REDUZIDA em 0,1 ponto percentual → 10,5% − 0,1 p.p. = 10,4% em 2027.
--   O IBS de transição (LC 214/2025, art. 343) permanece 0,05% estadual + 0,05% municipal.
--
-- ESTADO ATUAL (provado no banco antes desta migration):
--   fiscal_reforma_parametro(2027) = cbs_pct 10.4 / ibs_uf 0.05 / ibs_mun 0.05, porém a
--   `observacao` ainda marcava "A CONFIRMAR" (e continha "IBS-teste"), de modo que
--   fn_reforma_parametro_ano_detalhe(2027).a_confirmar = true — a resolução ainda não
--   havia sido promulgada/publicada quando a linha foi gravada (aprovação de 09/12).
--   Os VALORES numéricos já estavam corretos; só faltava CONFIRMAR com a citação oficial.
--
-- MUDANÇA (ADITIVA ao dado, idempotente — sem DDL de estrutura, sem tocar dado de cliente):
--   Reescreve a `observacao` da linha 2027 com o texto oficial confirmado (sem os termos
--   "a confirmar"/"estimativa"/"teste"/"provis" que o fn_reforma_parametro_ano_detalhe usa
--   para marcar a_confirmar=true). Resultado: a_confirmar=false e o valor passa a ser
--   autoritativo para o ServicoForm (RD-104). cbs_pct/ibs reafirmados pelo valor oficial.
--   Idempotente: re-rodar grava exatamente o mesmo conteúdo.
--   Fontes: LC 214/2025 arts. 343 e 347; Resolução SF nº 61/2026 (DOU 11/12/2026).
UPDATE public.fiscal_reforma_parametro
SET cbs_pct     = 10.4,
    ibs_uf_pct  = 0.05,
    ibs_mun_pct = 0.05,
    observacao  = 'Resolução SF nº 61/2026 (PRS 76/2026), promulgada em 10/12/2026 e publicada no DOU de 11/12/2026, em vigor: alíquota de referência da CBS para 2027 = 10,5%. Alíquota padrão (nominal) da CBS = 10,4% = referência reduzida em 0,1 ponto percentual (LC 214/2025, art. 347). IBS de transição (LC 214/2025, art. 343): 0,05% estadual + 0,05% municipal.'
WHERE ano = 2027;
