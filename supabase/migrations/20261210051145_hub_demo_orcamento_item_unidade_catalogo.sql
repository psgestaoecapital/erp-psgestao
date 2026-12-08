-- Hub · tela 315 — corrige a unidade de texto livre inválida nos itens de orçamento da DEMO.
-- A proposta em PDF (DEMO-ORC-FC1) mostrava "ml" (rodapé sanitário, junta de dilatação). No catálogo de unidades
-- do Hub (src/lib/projetos/unidades.ts) NÃO existe "ml": o mililitro é "mL" e o metro linear é "m". Em orçamento de
-- obra, "ml" é metro linear → deve ser o código de catálogo "m". O gerador do PDF passou a exibir o SÍMBOLO do
-- catálogo (rotuloUnidade: m2 → m², m3 → m³); aqui normalizamos o código gravado inválido da DEMO.
--
-- Aditivo/idempotente (só troca o código da unidade; re-rodar não muda nada depois da 1ª vez). SÓ empresa DEMO
-- (is_demo = true) e só na tabela de orçamentos do Hub (contexto de obra). Nunca toca dado de cliente real nem
-- estrutura. Os códigos "m2"/"m3" são válidos no catálogo e ficam intactos (o PDF já mostra m²/m³).
-- Code: auditor_pdca_1
--
-- Prova RD-38 (antes): DEMO-ORC-FC1 tem 2 itens com unidade 'ml' (rodapé 420; junta 380) e 3 com 'm2'.
-- Prova RD-38 (depois): os 2 itens 'ml' viram 'm'; nenhum 'ml' restante na DEMO; subtotais intactos.
DO $$
DECLARE
  v_afetados integer;
BEGIN
  UPDATE public.erp_orcamentos_itens i
     SET unidade = 'm'
    FROM public.companies c
   WHERE c.id = i.company_id
     AND c.is_demo = true
     AND i.unidade = 'ml';
  GET DIAGNOSTICS v_afetados = ROW_COUNT;
  RAISE NOTICE 'itens de orçamento DEMO com unidade "ml" (metro linear) normalizados para "m": %', v_afetados;
END $$;
