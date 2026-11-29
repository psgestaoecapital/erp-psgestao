-- Hub · tela 329 (Cockpit da obra) · SÓ-DEMO · demonstrabilidade do bloco "Equipe da obra" (#6465).
-- Problema (auditor_pdca_1, RD-38 na DEMO Construtora 006): o bloco "Equipe da obra" lista o top por horas via
-- projetos_obra_mao_obra_apontamento -> projetos_equipe_membro, mas os 88 apontamentos da DEMO 006 têm membro_id = NULL
-- (e nenhum funcao_id bate com a função dos 3 membros), então o bloco cai SEMPRE no estado vazio e não é auditável
-- populado. Este seed vincula cada apontamento a um membro da equipe da DEMO, distribuindo por obra (rodízio estável),
-- para a tela mostrar DADO REAL por pessoa.
--
-- Escopo SÓ-DEMO: toda escrita é guardada pelo id da empresa DEMO (b0700000-0000-4000-a000-000000000006). Não toca
-- estrutura (sem DDL), não toca empresa de cliente, não mexe em RLS/fiscal/financeiro.
-- Idempotente: só preenche apontamento com membro_id IS NULL; re-rodar não altera o que já foi vinculado.

DO $$
DECLARE
  v_company constant uuid := 'b0700000-0000-4000-a000-000000000006';
BEGIN
  -- guarda extra: só age se a empresa for realmente DEMO (nunca dado de cliente)
  IF NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = v_company AND c.is_demo = true) THEN
    RAISE NOTICE 'empresa % não é DEMO — seed ignorado', v_company;
    RETURN;
  END IF;

  WITH ranked AS (
    SELECT a.id,
           row_number() OVER (PARTITION BY a.obra_id ORDER BY a.data, a.criado_em, a.id) AS rn
      FROM public.projetos_obra_mao_obra_apontamento a
     WHERE a.company_id = v_company
       AND a.excluido_em IS NULL
       AND a.membro_id IS NULL
  ),
  membros AS (
    SELECT id, (row_number() OVER (ORDER BY ordem, nome_pessoa) - 1) AS idx
      FROM public.projetos_equipe_membro
     WHERE company_id = v_company
  ),
  nm AS (SELECT count(*) AS c FROM membros)
  UPDATE public.projetos_obra_mao_obra_apontamento a
     SET membro_id = m.id
    FROM ranked r
    JOIN membros m ON m.idx = (r.rn - 1) % (SELECT c FROM nm)
   WHERE a.id = r.id
     AND (SELECT c FROM nm) > 0;
END $$;
