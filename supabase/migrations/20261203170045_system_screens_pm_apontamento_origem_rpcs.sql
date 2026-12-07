-- RD-98 p3 (origem do dado) · reauditoria aud8claudeps 29/11 02:30Z
-- A tela viva src/app/dashboard/pm/apontamento-horas/page.tsx chama duas RPCs que
-- NÃO estavam em system_screens.rpcs_chamadas, fazendo a origem do dado "mentir" (RD-38):
--   - fn_pm_cronometro_auto  (bloco "Tempo automático do dia", linha 86)
--   - fn_pm_timesheet_excluir (exclusão rastreável RD-98 p4, linha 158)
-- Antes:  rpcs_chamadas = {fn_pm_timesheet_apontar, fn_pm_timesheet_custos}
-- Correção aditiva e idempotente: só acrescenta o que falta, ordenado e sem duplicar.
UPDATE public.system_screens
SET rpcs_chamadas = (
      SELECT array_agg(DISTINCT r ORDER BY r)
      FROM unnest(
        COALESCE(rpcs_chamadas, '{}'::text[])
        || ARRAY['fn_pm_cronometro_auto', 'fn_pm_timesheet_excluir']
      ) AS r
    ),
    atualizado_em = now()
WHERE rota = '/dashboard/pm/apontamento-horas';
