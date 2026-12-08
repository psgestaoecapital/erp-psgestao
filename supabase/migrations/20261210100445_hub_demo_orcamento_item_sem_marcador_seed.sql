-- Hub · tela 315 — limpeza do marcador técnico de semente nas observações dos itens de orçamento da DEMO.
-- A semente 20261124020045 gravou `observacoes = 'seed-eap315:<ambiente>'` como marcador de idempotência, e esse
-- texto VAZAVA para a proposta em PDF do cliente (itens 1–3 de DEMO-ORC-FC1 mostravam "seed-eap315:Câmara fria").
-- A proposta deve mostrar só o nome do ambiente ("Câmara fria"). O gerador do PDF (src/lib/orcamento/propostaPdf.ts)
-- passou a remover o prefixo defensivamente; aqui normalizamos o DADO da DEMO para o texto humano.
--
-- Aditivo/idempotente (só normaliza texto; re-rodar não muda nada depois da 1ª vez). SÓ empresa DEMO (is_demo = true):
-- nunca toca dado de cliente real. Não cria/altera estrutura.
-- Code: auditor_pdca_1
--
-- Prova RD-38 (antes): 3 itens de DEMO-ORC-FC1 com observacoes 'seed-eap315:Câmara fria' / 'Expedição' / 'Doca de carga'.
-- Prova RD-38 (depois): os mesmos 3 itens com observacoes 'Câmara fria' / 'Expedição' / 'Doca de carga'; subtotais e
-- total intactos (113970.00 + 42738.75 + 80728.75 = 237437.50); nenhum 'seed-' restante na DEMO.
DO $$
DECLARE
  v_afetados integer;
BEGIN
  UPDATE public.erp_orcamentos_itens i
     SET observacoes = regexp_replace(i.observacoes, '^\s*seed-[a-z0-9_-]+:\s*', '', 'i')
    FROM public.companies c
   WHERE c.id = i.company_id
     AND c.is_demo = true
     AND i.observacoes ~* '^\s*seed-[a-z0-9_-]+:';
  GET DIAGNOSTICS v_afetados = ROW_COUNT;
  RAISE NOTICE 'itens de orçamento DEMO normalizados (sem marcador seed): %', v_afetados;
END $$;
