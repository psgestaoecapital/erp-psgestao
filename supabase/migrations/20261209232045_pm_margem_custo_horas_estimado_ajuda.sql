-- P&M · tela 114 (Margem por job) · req 2db24f09 — "?" RD-95 do custo de horas ESTIMADO.
-- Continuação do #8068: a função fn_pm_job_margem já devolve custo_horas_estimado (parcela do custo das horas
-- que não veio do custo/hora gravado no apontamento, e sim da tarifa da equipe — fallback). A tela passa a
-- mostrar essa parcela na composição "Horas apontadas", para a margem não parecer melhor do que é (custo real).
-- Esta migration só semeia a chave de ajuda RD-95 do novo indicador.
-- ADITIVA e IDEMPOTENTE: não cria/altera estrutura, função, permissão nem dado de cliente; não toca fn_demo_reset.
-- Faixa :45, acima da última da main. Code: code-desenvolvedor-3.

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
VALUES
('pm.margem.custo_horas_estimado','Margem · Composição do custo','Horas apontadas (parcela estimada)',
 'Não se preenche. É automático: a parte do custo das horas que veio da tarifa da equipe, porque o apontamento não tinha custo/hora próprio.',
 'Separa o custo REAL (custo/hora gravado no apontamento) do ESTIMADO (tarifa da equipe). Sem isso, horas sem custo/hora entrariam custando zero e a margem ficaria melhor do que é.',
 'Horas apontadas R$ 1.387,50 — inclui R$ 106,65 estimado pela tarifa da equipe.',
 'Tratar o valor estimado como custo fechado: aponte o custo/hora real da pessoa (tela Equipe) para a margem deixar de depender da estimativa.',
 15,'/dashboard/pm/margem-job','pm','publicado')
ON CONFLICT (chave) DO NOTHING;
