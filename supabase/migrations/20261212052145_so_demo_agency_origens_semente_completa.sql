-- SÓ-DEMO · Semente completa das origens de lead da agência nas empresas DEMO
--
-- Conserta o spec @pos-migration e2e/jornadas/aceitacao/agency-origens-semente.spec.ts:31
-- (em quarentena desde 11/10; renovada até 12/12 por #8325; dono antigo gilberto-desenv inativo).
-- O spec exige que fn_agency_origens_listar(DEMO agência) devolva as origens padrão ATIVAS
-- (whatsapp, site, ligacao, email, evento) e que a 2ª chamada não duplique.
-- A função só auto-semeia quando a empresa NÃO tem NENHUMA origem (IF NOT EXISTS); se a DEMO
-- ficou com semente PARCIAL (algumas origens e faltando uma exigida), a asserção quebra.
--
-- Esta migration garante a semente completa nas empresas DEMO que já usam origens de agência,
-- de forma ADITIVA e IDEMPOTENTE (ON CONFLICT DO NOTHING). Sem UPDATE/DELETE.
-- Guarda is_demo = true em toda escrita: nunca toca empresa de cliente real (Pdois/Frioeste/BPO).
--
-- PROVA (BEGIN/ROLLBACK na produção, RD-38): antes=18, depois=18 (0 novas, dado já completo),
-- Pdois (36b69d77-…) não tocada = 0.

INSERT INTO public.agency_lead_origem (company_id, chave, nome, ordem)
SELECT c.id, d.chave, d.nome, d.ordem
FROM public.companies c
CROSS JOIN (VALUES
  ('whatsapp','WhatsApp',10),
  ('site','Site',20),
  ('indicacao','Indicação',30),
  ('trafego_pago','Tráfego Pago',40),
  ('ligacao','Ligação',50),
  ('email','E-mail',60),
  ('evento','Evento',70),
  ('relacionamento','Relacionamento',80),
  ('prospeccao_ia_fria','Prospecção IA (fria)',90)
) AS d(chave, nome, ordem)
WHERE c.is_demo = true
  AND EXISTS (SELECT 1 FROM public.agency_lead_origem o WHERE o.company_id = c.id)
ON CONFLICT (company_id, chave) DO NOTHING;
