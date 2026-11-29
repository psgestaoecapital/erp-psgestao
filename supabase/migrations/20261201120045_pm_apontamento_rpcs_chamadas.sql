-- RD-98 p3 (origem do dado) · reauditoria aud8 29/11 (msg d2b3bd2d), tela /dashboard/pm/apontamento-horas.
-- A tela viva chama 4 RPCs (fn_pm_timesheet_apontar, fn_pm_timesheet_custos, fn_pm_cronometro_auto,
-- fn_pm_timesheet_excluir), mas system_screens.rpcs_chamadas listava só 2 — a origem do dado estava
-- mentindo (RD-38). Esta migration ADITIVA acrescenta as 2 RPCs faltantes, sem remover nada e sem
-- duplicar (array_agg DISTINCT). Idempotente: re-rodar não muda o conteúdo.
UPDATE public.system_screens
SET rpcs_chamadas = (
  SELECT array_agg(DISTINCT e ORDER BY e)
  FROM unnest(rpcs_chamadas || ARRAY['fn_pm_cronometro_auto','fn_pm_timesheet_excluir']::text[]) AS e
)
WHERE rota = '/dashboard/pm/apontamento-horas';
