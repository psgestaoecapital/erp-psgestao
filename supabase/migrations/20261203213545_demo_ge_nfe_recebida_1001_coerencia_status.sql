-- SÓ-DEMO · correção de seed na DEMO GE (b0700000-0000-4000-a000-000000000004)
-- Rota auditada: /dashboard/compras/documentos-recebidos (alias fiscal /dashboard/fiscal/nfe-recebidas)
--
-- GAP (PDCA auditor_pdca_2 · RD-38): a NF-e recebida nº 1001 ("Fornecedor Demo 11",
-- id a744866d-03eb-46d2-a3f2-855161ff7841, valor_total R$ 4.200,00) do seed da DEMO GE ficou
-- status='lancada' e lancado_pagar=true, MAS sem NENHUM título em erp_pagar, sem duplicatas,
-- sem itens e com estoque_status='pendente'. Um auditor/cliente vê uma nota "Lançada" que não
-- gerou nem conta a pagar nem movimento de estoque — contradiz o próprio status (critério c do
-- PDCA: o que se salva fica salvo e o status muda sozinho quando deve). A causa-raiz é que
-- fn_nfe_recebida_gerar_pagar tem guarda `IF v.lancado_pagar THEN RETURN ja_lancado`, então a
-- ação "Lançar" nunca mais conserta a nota (ela se considera já lançada).
--
-- CORREÇÃO (RD-38, provado no dado — 1 linha afetada): devolver a nota ao estado coerente
-- 'completa' / lancado_pagar=false / estoque 'pendente', EXATAMENTE como as outras ~30 notas
-- prontas-para-lançar da mesma DEMO GE (ex.: nº 1002, 1003, também sem itens). A nota volta a
-- ser acionável: o usuário clica "Lançar" e o sistema gera o título a pagar + a entrada de
-- estoque ao vivo, demonstrando a jornada NF-e recebida -> Contas a Pagar.
--
-- SEGURANÇA: aditiva/corretiva, toca APENAS a empresa DEMO (duplo guard: id da DEMO GE +
-- companies.is_demo=true), uma única nota, nenhum dado de cliente, nenhuma DDL de estrutura,
-- nenhuma função/RLS alterada. Idempotente (só age enquanto lancado_pagar=true e não existir
-- título/duplicata para a nota).

UPDATE public.erp_nfe_recebidas AS n
SET status          = 'completa',
    lancado_pagar   = false,
    estoque_status  = 'pendente',
    estoque_dado_em = NULL,
    concluida_em    = NULL,
    concluida_por   = NULL,
    sem_financeiro  = false,
    updated_at      = now()
WHERE n.id = 'a744866d-03eb-46d2-a3f2-855161ff7841'
  AND n.company_id = 'b0700000-0000-4000-a000-000000000004'
  AND EXISTS (SELECT 1 FROM public.companies c WHERE c.id = n.company_id AND c.is_demo = true)
  AND n.lancado_pagar = true
  AND NOT EXISTS (SELECT 1 FROM public.erp_nfe_recebidas_duplicatas d WHERE d.nfe_recebida_id = n.id)
  AND NOT EXISTS (
        SELECT 1 FROM public.erp_pagar p
         WHERE p.company_id = n.company_id
           AND p.ref_externa_id = n.chave_acesso || ':total');
