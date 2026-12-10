-- Conserto do portão @pos (conserto-main): o spec e2e/jornadas/aceitacao/agency-origens-semente.spec.ts
-- (asserção da linha 31) exige que a lista de origens de lead da DEMO da agência (P&M) abra com as
-- origens padrão (whatsapp, site, ligacao, email, evento, ...). Com os bancos de teste desligados
-- (CEO 08/12), o @pos roda contra a DEMO de produção; esta migration GARANTE o conjunto padrão
-- naquela DEMO para a precondição do spec não depender de estado residual.
--
-- SÓ-DEMO: toda escrita é guardada por companies.is_demo = true E pelo id fixo da DEMO P&M
-- (b0700000-0000-4000-a000-000000000002). Idempotente (ON CONFLICT (company_id, chave) DO NOTHING pela
-- unique agency_lead_origem_company_chave_uk). Aditiva. ZERO impacto em dados de cliente real
-- (Pdois/Frioeste/BPO não são is_demo) — nenhuma linha existente é alterada.
-- Mesma lista padrão de fn_agency_origens_listar.

INSERT INTO public.agency_lead_origem (company_id, chave, nome, ordem)
SELECT c.id, d.chave, d.nome, d.ordem
FROM public.companies c
CROSS JOIN (VALUES
  ('whatsapp', 'WhatsApp', 10),
  ('site', 'Site', 20),
  ('indicacao', 'Indicação', 30),
  ('trafego_pago', 'Tráfego Pago', 40),
  ('ligacao', 'Ligação', 50),
  ('email', 'E-mail', 60),
  ('evento', 'Evento', 70),
  ('relacionamento', 'Relacionamento', 80),
  ('prospeccao_ia_fria', 'Prospecção IA (fria)', 90)
) AS d(chave, nome, ordem)
WHERE c.is_demo = true
  AND c.id = 'b0700000-0000-4000-a000-000000000002'
ON CONFLICT (company_id, chave) DO NOTHING;
