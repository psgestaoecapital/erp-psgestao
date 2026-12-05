-- SÓ-DEMO · PDCA Hub tela 329 (cockpit/prontuário da obra) · gap 2b · auditor_pdca_1 28/11
-- O bloco "Equipe da obra" do cockpit lê projetos_obra_mao_obra_apontamento com
-- membro_id NOT NULL e junta o nome em projetos_equipe_membro. Na DEMO 006
-- (Construtora Modelo) os 88 apontamentos têm membro_id = NULL -> o bloco cai SEMPRE
-- no estado vazio e não é auditável populado (RD-38 / RD-98 p1 demonstrabilidade).
--
-- Correção SÓ-DEMO, idempotente: vincula apontamento -> colaborador nas 2 maiores obras
-- (5a016907 = 54 apont.; 11a80fcc = 11 apont.) distribuindo os 3 membros da equipe por
-- rodízio determinístico (ordem de data/id × ordem do membro). Só toca a empresa DEMO
-- (id b0700000-...006) e só linhas com membro_id NULL — re-rodar não altera nada.
WITH membros AS (
  SELECT id,
         (row_number() OVER (ORDER BY ordem, id) - 1) AS mi,
         (count(*) OVER ())                           AS total
  FROM public.projetos_equipe_membro
  WHERE company_id = 'b0700000-0000-4000-a000-000000000006'
),
alvo AS (
  SELECT id,
         (row_number() OVER (ORDER BY data, id) - 1) AS rn
  FROM public.projetos_obra_mao_obra_apontamento
  WHERE company_id = 'b0700000-0000-4000-a000-000000000006'
    AND obra_id IN (
      '5a016907-af97-4736-bea4-8057380f3966',
      '11a80fcc-0c9c-492b-b993-08df3a74fd77'
    )
    AND excluido_em IS NULL
    AND membro_id IS NULL
)
UPDATE public.projetos_obra_mao_obra_apontamento a
SET membro_id = m.id
FROM alvo t
JOIN membros m ON m.mi = (t.rn % NULLIF(m.total, 0))
WHERE a.id = t.id;
