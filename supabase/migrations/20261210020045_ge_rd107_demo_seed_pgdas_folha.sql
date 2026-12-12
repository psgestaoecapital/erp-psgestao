-- Gestão Empresarial · Fiscal · RADAR RD-107 · Reauditoria do relatório PGDAS-D
-- (Receitas Anteriores à Opção — RBT12/FS12/fator_r) · semeadura da FOLHA na DEMO GE.
-- Ordem da caixa aud8claudeps · Eng. Chefe #9099edda ("notas emitidas + folha em 3 competências;
-- mostre o resultado esperado calculado à mão × o que a função devolve").
--
-- Contexto: a DEMO Comércio (GE) já tem receita emitida (NF-e) em out/2026 (R$8.300) e nov/2026
-- (R$8.550), mas folha ZERADA em todas as competências — então fn_fiscal_pgdas_receitas_anteriores
-- devolve FS12 = 0 e fator_r = 0,0000 (sem significado), impedindo a reauditoria do fator r.
-- Esta migration semeia a FOLHA (2 funcionários DEMO) em 3 competências sobre a janela da receita
-- (out, nov e dez/2026), tornando FS12 e o fator_r calculáveis e conferíveis.
--
-- SEGURANÇA / RD-69 / LGPD:
--   * Escreve APENAS na empresa DEMO Comércio (GE) id b0700000-0000-4000-a000-000000000004,
--     e só se companies.is_demo = true (guarda WHERE EXISTS). Nenhum dado de pessoa/cliente real
--     (funcionários fictícios "Demo A/B", matrículas 9001/9002, sem CPF).
--   * ADITIVA e IDEMPOTENTE: ids fixos + ON CONFLICT (id) DO NOTHING. Sem DDL, sem UPDATE/DELETE.
--   * RD-100: nenhum nome de sistema de terceiro.
--
-- PROVA (RD-38) — BEGIN/ROLLBACK contra a produção (DEMO GE, current_date 2026-12-07), ANTES:
--   Consulta: SELECT public.fn_fiscal_pgdas_receitas_anteriores('b0700000-...-004');
--   ANTES : totais = {folha_13m: 0, receita_bruta_13m: 16850}; fator_r de out/nov/dez = 0,0000.
--   DEPOIS: totais = {folha_13m: 16200, receita_bruta_13m: 16850}.
--     folha por mês = total_vencimentos (3000+2000=5000) + fgts_mes (240+160=400) = 5400.
--     Cálculo à mão × função (FS12 = soma móvel 12m de venc+fgts; fator_r = FS12/RBT12):
--       2026-10: FS12 5.400,00  RBT12  8.300,00  fator_r 5400/8300  = 0,6506  (função: 0.6506) ✓
--       2026-11: FS12 10.800,00 RBT12 16.850,00  fator_r 10800/16850= 0,6409  (função: 0.6409) ✓
--       2026-12: FS12 16.200,00 RBT12 16.850,00  fator_r 16200/16850= 0,9614  (função: 0.9614) ✓

INSERT INTO public.folha_competencia
 (id, company_id, matricula, nome, competencia, total_geral, remuneracao, salario_base,
  total_vencimentos, base_inss, base_fgts, fgts_mes, origem, custo_estimado)
SELECT v.id, v.company_id, v.matricula, v.nome, v.competencia, v.total_geral, v.remuneracao,
       v.salario_base, v.total_vencimentos, v.base_inss, v.base_fgts, v.fgts_mes, v.origem, v.custo_estimado
FROM (VALUES
 ('b0700000-0000-4000-a004-00000f01a001'::uuid,'b0700000-0000-4000-a000-000000000004'::uuid,9001,'Funcionário Demo A','2026-10-01'::date,3000::numeric,3000::numeric,3000::numeric,3000::numeric,3000::numeric,3000::numeric,240::numeric,'demo_seed',false),
 ('b0700000-0000-4000-a004-00000f01a002'::uuid,'b0700000-0000-4000-a000-000000000004'::uuid,9002,'Funcionário Demo B','2026-10-01'::date,2000::numeric,2000::numeric,2000::numeric,2000::numeric,2000::numeric,2000::numeric,160::numeric,'demo_seed',false),
 ('b0700000-0000-4000-a004-00000f01b001'::uuid,'b0700000-0000-4000-a000-000000000004'::uuid,9001,'Funcionário Demo A','2026-11-01'::date,3000::numeric,3000::numeric,3000::numeric,3000::numeric,3000::numeric,3000::numeric,240::numeric,'demo_seed',false),
 ('b0700000-0000-4000-a004-00000f01b002'::uuid,'b0700000-0000-4000-a000-000000000004'::uuid,9002,'Funcionário Demo B','2026-11-01'::date,2000::numeric,2000::numeric,2000::numeric,2000::numeric,2000::numeric,2000::numeric,160::numeric,'demo_seed',false),
 ('b0700000-0000-4000-a004-00000f01c001'::uuid,'b0700000-0000-4000-a000-000000000004'::uuid,9001,'Funcionário Demo A','2026-12-01'::date,3000::numeric,3000::numeric,3000::numeric,3000::numeric,3000::numeric,3000::numeric,240::numeric,'demo_seed',false),
 ('b0700000-0000-4000-a004-00000f01c002'::uuid,'b0700000-0000-4000-a000-000000000004'::uuid,9002,'Funcionário Demo B','2026-12-01'::date,2000::numeric,2000::numeric,2000::numeric,2000::numeric,2000::numeric,2000::numeric,160::numeric,'demo_seed',false)
) AS v(id,company_id,matricula,nome,competencia,total_geral,remuneracao,salario_base,
       total_vencimentos,base_inss,base_fgts,fgts_mes,origem,custo_estimado)
WHERE EXISTS (
  SELECT 1 FROM public.companies c
  WHERE c.id = 'b0700000-0000-4000-a000-000000000004'::uuid AND c.is_demo = true
)
ON CONFLICT (id) DO NOTHING;
