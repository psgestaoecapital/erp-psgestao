-- Auditoria V1 (Eng. Chefe, 11/12/2026): a nota de cada tela só entra no painel "Qualidade por vertical" (Central › Ao
-- vivo) se a rota tiver de-para em erp_auditor_matriz_depara — sem ele, fn_matriz_registrar_nota recusa a nota para não
-- corromper a matriz. Na auditoria completa de 11/12, 25 telas de P&M e GE já medidas ficaram sem nota por falta do de-para
-- (ex.: /dashboard/pm/caixa-entrada, /dashboard/fiscal/reforma-tributaria). Esta migration cria o de-para de TODA tela de
-- system_screens que ainda não tem um, com modulo_id próprio e único ('tela_' + caminho), para cada tela ter a sua nota.
-- Aditiva e idempotente: só INSERT em catálogo de auditoria (sem dado de cliente); não altera de-para existente.
INSERT INTO public.erp_auditor_matriz_depara (rota, modulo_id, modulo_nome, rota_base, screen_id)
SELECT s.rota_norm,
       'tela_' || trim(both '_' from regexp_replace(lower(regexp_replace(s.rota_norm, '^/dashboard/', '')), '[^a-z0-9]+', '_', 'g')),
       left(coalesce(nullif(s.titulo, ''), s.rota_norm), 120),
       s.rota_norm,
       s.id::text
FROM (
  SELECT DISTINCT ON (regexp_replace(split_part(ss.rota, '?', 1), '/+$', ''))
         regexp_replace(split_part(ss.rota, '?', 1), '/+$', '') AS rota_norm, ss.titulo, ss.id
  FROM public.system_screens ss
  WHERE ss.rota LIKE '/%'
  ORDER BY regexp_replace(split_part(ss.rota, '?', 1), '/+$', ''), ss.atualizado_em DESC NULLS LAST
) s
WHERE NOT EXISTS (SELECT 1 FROM public.erp_auditor_matriz_depara d WHERE d.rota = s.rota_norm)
  AND NOT EXISTS (SELECT 1 FROM public.erp_auditor_matriz_depara d
                  WHERE d.modulo_id = 'tela_' || trim(both '_' from regexp_replace(lower(regexp_replace(s.rota_norm, '^/dashboard/', '')), '[^a-z0-9]+', '_', 'g')))
ON CONFLICT (rota) DO NOTHING;
