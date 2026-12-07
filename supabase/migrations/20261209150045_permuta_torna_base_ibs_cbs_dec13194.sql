-- Permuta na construção · base de IBS/CBS da TORNA em dinheiro (Decreto 13.194/2026)
-- ---------------------------------------------------------------------------------------------
-- Regra (Decreto 13.194/2026, construção civil): numa permuta de imóveis, a TORNA em dinheiro
-- (o complemento pago em espécie, hub_permuta.valor_dinheiro) é BASE de IBS/CBS; a parte trocada
-- em imóvel (hub_permuta.valor_permuta) segue a regra da permuta e NÃO é base imediata.
--
-- Esta migração é ADITIVA e SOMENTE LEITURA: cria uma view de referência que expõe, por permuta,
-- a torna em dinheiro como base de IBS/CBS e a estimativa pelas alíquotas de referência do ano
-- (fiscal_reforma_parametro). NÃO altera dado de cliente, NÃO muda como o dinheiro se move e NÃO
-- grava nada — a apuração fiscal definitiva é confirmada pela contabilidade (os percentuais de
-- 2027 ainda são "a confirmar" até o Senado publicar a resolução; ver observacao em 2027).
--
-- A alíquota vem SEMPRE do parâmetro (nunca cravada no código): escolhe a linha de
-- fiscal_reforma_parametro do ano da assinatura da permuta (ou o ano corrente, quando sem data),
-- caindo para o ano vigente mais recente <= esse ano.
--
-- Segurança: security_invoker = true → a RLS por company_id de hub_permuta vale para quem lê a view
-- (um usuário só enxerga as permutas das próprias empresas). fiscal_reforma_parametro é tabela de
-- referência global (parâmetro fiscal, sem dono), lida por todos. REVOKE anon/PUBLIC; GRANT SELECT
-- apenas a authenticated, conforme a disciplina de VIEW nova no public.

CREATE OR REPLACE VIEW public.vw_permuta_base_ibs_cbs
WITH (security_invoker = true) AS
SELECT
  p.id                                   AS permuta_id,
  p.company_id,
  p.obra_id,
  p.contratante,
  p.numero_contrato,
  p.data_assinatura,
  p.valor_total,
  COALESCE(p.valor_permuta, 0)::numeric  AS parte_imovel,     -- segue a regra da permuta (não é base imediata)
  COALESCE(p.valor_dinheiro, 0)::numeric AS torna_dinheiro,   -- BASE de IBS/CBS (Decreto 13.194/2026)
  frp.ano                                AS ano_parametro,
  frp.cbs_pct,
  (frp.ibs_uf_pct + frp.ibs_mun_pct)     AS ibs_pct,
  round(COALESCE(p.valor_dinheiro, 0) * frp.cbs_pct / 100.0, 2)                        AS cbs_estimado,
  round(COALESCE(p.valor_dinheiro, 0) * (frp.ibs_uf_pct + frp.ibs_mun_pct) / 100.0, 2) AS ibs_estimado
FROM public.hub_permuta p
LEFT JOIN LATERAL (
  SELECT f.ano, f.cbs_pct, f.ibs_uf_pct, f.ibs_mun_pct
  FROM public.fiscal_reforma_parametro f
  WHERE f.ano <= EXTRACT(YEAR FROM COALESCE(p.data_assinatura, CURRENT_DATE))::int
  ORDER BY f.ano DESC
  LIMIT 1
) frp ON true
WHERE p.deleted_at IS NULL
  AND COALESCE(p.valor_dinheiro, 0) > 0;

COMMENT ON VIEW public.vw_permuta_base_ibs_cbs IS
  'Decreto 13.194/2026: torna em dinheiro (hub_permuta.valor_dinheiro) como base de IBS/CBS na construção; '
  'parte em imóvel segue a regra da permuta. Estimativa de referência pelas alíquotas de fiscal_reforma_parametro '
  '(a confirmar com a contabilidade; 2027 "a confirmar" até a resolução do Senado). Somente leitura, aditiva.';

REVOKE ALL ON public.vw_permuta_base_ibs_cbs FROM anon, PUBLIC;
REVOKE ALL ON public.vw_permuta_base_ibs_cbs FROM authenticated;
GRANT SELECT ON public.vw_permuta_base_ibs_cbs TO authenticated;
