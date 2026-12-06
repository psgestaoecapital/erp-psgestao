-- HB3 · Cronograma da obra (tela 317 · blueprint essencial 433de1c1)
-- Curva física-financeira MENSAL: ajuda RD-95 do novo indicador.
-- Aditivo e idempotente (ON CONFLICT (chave) DO NOTHING). Não altera dado de cliente.

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, 'Cronograma da obra', v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/projetos/obras/[id]/cronograma', 'hub_construcao', 'publicado'
FROM (VALUES
 ('projetos.cronograma.curva_mensal', 'Curva física-financeira mensal', 'Nada a preencher: o custo previsto de cada tarefa é distribuído dia a dia no período dela e somado por mês.', 'Mostra quanto de custo o cronograma prevê em cada mês (no mês e acumulado) e aponta o mês de pico; alimenta o fluxo de caixa previsto da obra.', 'Out/2026: R$ 232.413,75 · Nov/2026: R$ 72.051,85 · pico em out/2026.', 'Esperar o valor pago no mês: aqui é o custo previsto rateado pelo prazo, não o desembolso real.', 30)
) AS v(chave, rotulo, o_que, para_que, exemplo, erro, ordem)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
