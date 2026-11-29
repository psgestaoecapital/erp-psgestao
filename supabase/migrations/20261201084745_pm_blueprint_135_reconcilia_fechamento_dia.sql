-- Reconciliação de baseline · blueprint_tela_requisito · tela 135 (P&M · Apontamento de horas / Relógio automático)
-- Requisito do "Fechamento do dia" seguia PARCIAL de um PDCA (28/11) ANTERIOR ao merge da fatia C-write (#6555,
-- publicada em 29/11). A feature está VIVA na main — marca SÓ o que está provado (RD-38), conservador.
--
--  "Fechamento do dia pronto: o sistema mostra o dia montado (horas por job e etapa) e a pessoa confirma com 1
--   toque." [3e70e317] — parcial -> ATENDIDO.
--   PROVA (vivo em /dashboard/pm/apontamento-horas):
--     - o sistema MONTA o dia: fn_pm_dia_fechamento (leitura, já na main) alimenta a seção "Tempo automático do
--       dia" e o bloco "A confirmar como lançado: N job(s) · Xh" (horas por job sugeridas pelo sistema);
--     - CONFIRMA COM 1 TOQUE: botão "Confirmar o dia" (data-testid apont-confirmar-dia) -> fn_pm_dia_confirmar
--       (PR #6555, publicada 29/11), que grava as horas sugeridas ainda não lançadas com origem='confirmada',
--       idempotente e só do próprio dia (auth.uid(), LGPD). Lançamento manual continua disponível.
--
-- Data-only, aditiva, idempotente (UPDATE por id da linha do blueprint). Não toca dado de cliente, código, RLS nem
-- estrutura. RD-38: antes status_baseline='parcial'; depois 'atendido' com a evidência da PR viva.
-- Faixa dev4g (segundos :45-:54); acima da main. Code: desenvolvedor_4_g
UPDATE public.blueprint_tela_requisito
   SET status_baseline = 'atendido',
       evidencia_baseline = 'PR #6555 (publicada) · /dashboard/pm/apontamento-horas · o sistema monta o dia (fn_pm_dia_fechamento) e a pessoa confirma com 1 toque — botão "Confirmar o dia" -> fn_pm_dia_confirmar (origem=confirmada, idempotente, próprio dia/LGPD).'
 WHERE id = '3e70e317-2836-4fbe-8b57-3222d1a16f5f'
   AND vertical = 'pm' AND tela_num = 135
   AND status_baseline = 'parcial';
