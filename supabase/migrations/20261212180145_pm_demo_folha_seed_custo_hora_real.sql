-- Z2 (custo/hora REAL da folha) — seed SÓ-DEMO da folha da agência DEMO P&M
--
-- Contexto: a camada "folha-direto" da margem do job (fn_pm_job_margem) e a sugestão
-- fn_pm_equipe_folha_sugestao leem o custo/hora da folha via fn_rh_quadro_base
-- (custo_hora = total_geral / horas_mes). A DEMO P&M (b0700000-...-002) estava com
-- folha_competencia = 0, então essa camada não era demonstrável (RD-38) e a tela 114
-- caía sempre no fallback do custo/hora manual da equipe.
--
-- Esta migration semeia uma competência de folha SÓ para a empresa DEMO P&M, derivando
-- o total_geral do próprio custo/hora já configurado em agency_equipe
-- (total_geral = custo_hora * 220; remuneração = total_geral / (1 + encargos 38,35%)),
-- de modo que a camada folha retorne um custo/hora coerente com o já exibido e a
-- jornada de rentabilidade fique provável ponta a ponta.
--
-- SEGURANÇA / escopo:
--  * Toda escrita é guardada por companies.is_demo = true (empresa DEMO P&M), SÓ-DEMO.
--  * Idempotente: não duplica se a competência do mês já estiver semeada por esta origem.
--  * Aditiva: só INSERT em folha_competencia da DEMO; nenhuma estrutura é alterada,
--    nenhum dado de cliente real é tocado. Nomes não são hardcoded (lidos da tabela).

INSERT INTO public.folha_competencia
  (company_id, matricula, cpf, competencia, nome,
   remuneracao, total_geral, salario_base, origem, custo_estimado)
SELECT
  e.company_id,
  (900000 + row_number() OVER (ORDER BY e.created_at, e.id))::int            AS matricula,
  lpad(((900000 + row_number() OVER (ORDER BY e.created_at, e.id)) * 11)::text, 11, '0') AS cpf,
  date_trunc('month', current_date)::date                                    AS competencia,
  e.nome,
  round((e.custo_hora * 220) / 1.3835, 2)                                     AS remuneracao,
  round(e.custo_hora * 220, 2)                                               AS total_geral,
  round((e.custo_hora * 220) / 1.3835, 2)                                     AS salario_base,
  'seed_demo_pm'                                                             AS origem,
  true                                                                       AS custo_estimado
FROM public.agency_equipe e
JOIN public.companies c ON c.id = e.company_id AND c.is_demo = true
WHERE e.company_id = 'b0700000-0000-4000-a000-000000000002'::uuid
  AND e.excluido_em IS NULL
  AND e.custo_hora IS NOT NULL
  AND e.custo_hora > 0
  AND NOT EXISTS (
    SELECT 1 FROM public.folha_competencia f
    WHERE f.company_id = e.company_id
      AND f.competencia = date_trunc('month', current_date)::date
      AND f.origem = 'seed_demo_pm'
  );
