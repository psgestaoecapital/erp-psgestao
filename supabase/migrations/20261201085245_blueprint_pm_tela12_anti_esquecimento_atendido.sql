-- Reconciliação de baseline · blueprint_tela_requisito · tela 12 (P&M · Apontamento de horas / "Meu dia")
-- Requisito 54cfd12c "Anti-esquecimento" seguia PARCIAL. As duas lacunas apontadas na evidência anterior
-- ("falta cronômetro esquecido à noite + fechamento 1 toque") já estão VIVAS na main. Marca SÓ o que está
-- provado (RD-38), conservador.
--
-- PROVA (vivo em /dashboard/pm/apontamento-horas, /meu-dia e /pauta — tudo na main):
--  1) inatividade 30 min: fn_pm_cronometro_auto(..., p_pausa_min:=30) conta no máximo p_pausa_min por intervalo
--     entre ações (LEAST(gap, v_pausa)); page.tsx linha 98 + texto "pausas acima de 30 min não contam" (l.284).
--  2) cronômetro esquecido à noite: a MESMA regra resolve — um job posto "em_producao" sem ações até o dia
--     seguinte vira UM único intervalo, limitado a p_pausa_min; a hora não infla durante a noite.
--  3) fechamento do dia com sugestões pelas ações (I6) + confirmar em 1 toque: fn_pm_dia_fechamento monta o
--     dia (page l.104) e o botão "Confirmar o dia" (data-testid apont-confirmar-dia, l.300) chama
--     fn_pm_dia_confirmar (PR #6555, publicada) — origem='confirmada', idempotente, só do próprio dia (LGPD).
--  4) concluir job sem horas pede apontamento: AvisoSemHoras.tsx + pauta/page.tsx l.642 (exigeApontamentoAoConcluir).
--  5) barra "horas de hoje" no Meu dia: BarraHorasHoje.tsx wired em meu-dia/page.tsx l.181.
--
-- ## Base legal (RD-104)
-- LGPD (Lei 13.709/2018): o tempo é INFERIDO das próprias ações da pessoa no sistema (mudança de situação do job
-- e comentários do próprio autor) — nunca captura de tela/teclas. Base: execução de contrato de trabalho e
-- legítimo interesse do empregador no registro de jornada (art. 7º, V e IX), com TRANSPARÊNCIA: a pessoa vê o dia
-- montado e CONFIRMA com 1 toque antes de virar hora lançada, e só enxerga o próprio dia (auth.uid()).
--
-- Data-only, aditiva, idempotente (UPDATE por id da linha do blueprint). Não toca dado de cliente, código, RLS nem
-- estrutura. Faixa dev4g (segundos :45-:54); acima da main. Code: desenvolvedor_4_g
UPDATE public.blueprint_tela_requisito
   SET status_baseline = 'atendido',
       evidencia_baseline = 'VIVO na main · /dashboard/pm/apontamento-horas + /meu-dia + /pauta · (1) inatividade 30 min e (2) cronômetro esquecido à noite: fn_pm_cronometro_auto limita cada intervalo a p_pausa_min (LEAST(gap,30)); (3) fechamento do dia 1 toque: fn_pm_dia_fechamento + botão apont-confirmar-dia -> fn_pm_dia_confirmar (#6555); (4) concluir sem horas pede apontamento: AvisoSemHoras + exigeApontamentoAoConcluir; (5) barra "horas de hoje": BarraHorasHoje no Meu dia.'
 WHERE id = '54cfd12c-c7db-4eab-8cce-65e02ff72236'
   AND vertical = 'pm' AND tela_num = 12
   AND status_baseline = 'parcial';
