-- P&M · RELÓGIO AUTOMÁTICO (CEO 25/11) · 03/07 — RD-95: "?" do cartão e da ação de fechar o dia em 1 toque
-- na tela "Meu dia" (tela 135). A ação lê fn_pm_dia_fechamento (preview) e grava com fn_pm_dia_confirmar
-- (já em produção): os blocos SUGERIDOS pelo relógio automático viram horas confirmadas (origem 'confirmada',
-- confiança 'alta'), sem tocar hora já lançada à mão e sem duplicar dia já confirmado.
-- Esta é a fatia de BANCO (ajuda); a fatia de TELA (cartão "Fechar o dia" + botão) vem em PR separada
-- (regra Eng. Chefe 29/11: banco numa PR, tela em outra), referenciando estas chaves.
-- ADITIVA (RD-94.1-c): só texto de ajuda novo em erp_ajuda_campo; não altera tabela/função nem toca dado de
-- cliente. Idempotente (ON CONFLICT (chave) DO NOTHING). Regra Pdois respeitada: nenhuma linha existente muda.
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'pm', 'publicado'
FROM (VALUES
 ('pm.dia.fechamento', 'Meu dia · Fechar o dia', 'Fechar o dia',
  'Nada a preencher: o sistema junta os blocos de esforço que estimou pelo que você fez hoje (comentários, troca de etapa, cronômetro) e mostra quanto ainda não virou hora apontada.',
  'Deixa você fechar o dia de uma vez, confirmando as horas que o relógio automático estimou, em vez de apontar job por job à mão.',
  'O relógio estimou 3h10 em 2 jobs que você ainda não apontou → o cartão mostra "3h10 em 2 jobs para confirmar".',
  'Achar que precisa apontar de novo o que já lançou: o fechamento só confirma o que o sistema inferiu e você ainda NÃO apontou; hora lançada à mão fica intacta.',
  5, '/dashboard/pm/meu-dia'),
 ('pm.dia.fechamento.confirmar', 'Meu dia · Fechar o dia', 'Confirmar meu dia',
  'Nada a preencher: um toque grava como horas confirmadas (origem "confirmada", confiança "alta") os blocos que o relógio estimou e você ainda não apontou.',
  'Fecha o dia em 1 toque: transforma a estimativa do relógio automático em horas confirmadas, sem digitar nada.',
  'Dia com 3 blocos estimados → "Confirmar meu dia" → 3 horas confirmadas aparecem no seu dia.',
  'Confirmar duas vezes esperando dobrar: dia já confirmado não confirma de novo — o botão fica desligado e nada muda.',
  6, '/dashboard/pm/meu-dia')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
