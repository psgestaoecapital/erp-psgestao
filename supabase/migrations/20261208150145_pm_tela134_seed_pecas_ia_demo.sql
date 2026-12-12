-- P&M · tela 134 (req 06426fda) · seed SÓ-DEMO — marcar as peças finais da DEMO "com IA" / "sem IA"
--
-- A DEMO "Agência (P&M) - DEMO" (b0700000-0000-4000-a000-000000000002) tem 2 peças finais do mesmo post
-- ("Bom dia com café coado", v1 e v2), ambas SEM marca (feita_com_ia NULL). Enquanto não marcadas, o painel
-- de Produtividade 5× não consegue mostrar a prova do indicador "com IA × sem IA" (RD-38).
-- Esta seed marca a v2 como feita COM IA e a v1 como feita SEM IA, dando a prova de uso do indicador na DEMO.
--
-- SÓ-DEMO: toda escrita é guardada pelo id exato da empresa DEMO + companies.is_demo = true (nunca toca dado de
-- cliente real). ADITIVA/IDEMPOTENTE (RD-52): não cria/altera estrutura, RLS nem grant; reexecução define os mesmos
-- valores. so-demo.
-- Code: desenvolvedor_5_g

-- v2 "Bom dia com café coado" → feita COM IA
UPDATE public.agency_job_peca_final p
   SET feita_com_ia = true
 WHERE p.id = '44efbd72-89c2-477e-b9df-ddf53168f309'
   AND p.company_id = 'b0700000-0000-4000-a000-000000000002'
   AND EXISTS (SELECT 1 FROM public.companies c WHERE c.id = p.company_id AND c.is_demo = true);

-- v1 "Bom dia com café coado" → feita SEM IA
UPDATE public.agency_job_peca_final p
   SET feita_com_ia = false
 WHERE p.id = '2d79b0c5-f853-4288-98ef-43fa59df4a81'
   AND p.company_id = 'b0700000-0000-4000-a000-000000000002'
   AND EXISTS (SELECT 1 FROM public.companies c WHERE c.id = p.company_id AND c.is_demo = true);
