-- Hub · proposta (DEMO-ORC-FC1) — correção do SEED da DEMO para o PDF da proposta comercial.
-- Auditoria do CEO (08/12): o PDF vazava código interno, usava símbolo de unidade errado e a prestadora
-- estava sem endereço/datas atuais. Esta migration corrige SÓ os DADOS da empresa DEMO (is_demo = true):
--   1) observação do item sem o marcador técnico de seed ("seed-eap315:Câmara fria" -> "Câmara fria");
--   2) unidade com símbolo certo: "ml" -> "m" (metro linear) e "m2" -> "m²" nos itens da DEMO-ORC-FC1;
--   3) endereço da prestadora DEMO + datas da proposta relativas a hoje (emissão = hoje, validade = hoje+30)
--      + prazo de execução (90 dias) para a proposta de obra deixar de aparecer vencida/incompleta.
-- Aditiva e idempotente (só UPDATE, guardado por is_demo; re-rodar não muda nada). Não cria/altera estrutura.
-- O lado do GERADOR do PDF (defesa contra vazamento + símbolo + "a combinar") vai no PR irmão.
-- Code: auditor_pdca_1
--
-- Prova RD-38 (antes, no banco):
--   itens da DEMO-ORC-FC1 com 'seed-eap315:%' em observacoes: 3  |  unidade 'ml': 2  |  unidade 'm2': 3
--   companies DEMO logradouro: NULL  |  orçamento data_emissao 2026-09-09, validade 2026-10-09, prazo 0
-- Depois: 0 leaks, 0 'ml', 0 'm2' na DEMO-ORC-FC1; endereço preenchido; datas atuais; prazo 90.

DO $$
DECLARE
  v_company uuid := 'b0700000-0000-4000-a000-000000000006';   -- Construtora Modelo · DEMO (prestadora)
  v_orc     uuid := '5a13214a-21b3-43f8-bf5f-2b472cdffc36';   -- orçamento DEMO-ORC-FC1
BEGIN
  -- Guarda dura: só a empresa DEMO (RD-69 / RD-98).
  IF NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = v_company AND c.is_demo = true) THEN
    RAISE NOTICE 'empresa % não é DEMO — migration pulada', v_company; RETURN;
  END IF;

  -- (1) Tira o marcador técnico de seed da observação dos itens da DEMO (nunca vaza código interno no PDF).
  UPDATE public.erp_orcamentos_itens i
     SET observacoes = regexp_replace(i.observacoes, '^\s*seed-[a-z0-9_-]+:\s*', '', 'i')
    FROM public.companies c
   WHERE i.company_id = c.id AND c.is_demo = true
     AND i.observacoes ~* '^\s*seed-[a-z0-9_-]+:';

  -- (2) Símbolo correto de unidade nos itens da DEMO-ORC-FC1 (metro linear e metro quadrado).
  UPDATE public.erp_orcamentos_itens i
     SET unidade = CASE lower(btrim(i.unidade))
                     WHEN 'ml' THEN 'm'
                     WHEN 'm2' THEN 'm²'
                     ELSE i.unidade
                   END
    FROM public.companies c
   WHERE i.company_id = c.id AND c.is_demo = true
     AND i.orcamento_id = v_orc
     AND lower(btrim(i.unidade)) IN ('ml', 'm2');

  -- (3a) Endereço da prestadora DEMO (preenche só o que estiver vazio — idempotente).
  UPDATE public.companies c
     SET logradouro = COALESCE(c.logradouro, 'Rua das Indústrias'),
         numero     = COALESCE(c.numero, '1200'),
         bairro     = COALESCE(c.bairro, 'Distrito Industrial'),
         cidade     = COALESCE(c.cidade, 'Joinville'),
         cep        = COALESCE(c.cep, '89219500')
   WHERE c.id = v_company AND c.is_demo = true;

  -- (3b) Datas da proposta relativas a hoje + prazo de execução, para a DEMO não aparecer vencida.
  UPDATE public.erp_orcamentos o
     SET data_emissao       = CURRENT_DATE,
         data_validade      = CURRENT_DATE + 30,
         prazo_entrega_dias = CASE WHEN COALESCE(o.prazo_entrega_dias, 0) = 0 THEN 90 ELSE o.prazo_entrega_dias END
    FROM public.companies c
   WHERE o.id = v_orc AND o.company_id = c.id AND c.is_demo = true;
END $$;
