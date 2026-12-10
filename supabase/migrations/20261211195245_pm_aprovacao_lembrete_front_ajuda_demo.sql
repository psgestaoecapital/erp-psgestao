-- P&M · Aprovação (tela 11) · req e975cb2f + c3e03273 — FRONT do lembrete automático 1 dia útil antes do prazo.
-- O banco do lembrete (tabela + fn_pm_aprovacao_lembrete_gerar, aviso interno ao responsável + texto do WhatsApp) já
-- está na main (#8253). Esta migration aditiva traz só o que a tela precisa:
--   1) Ajuda "?" (RD-95) do painel "Lembretes de aprovação" (chave nova, idempotente);
--   2) SEMENTE SÓ-DEMO (guardada por companies.is_demo = true + id fixo do job): coloca 1 job da DEMO P&M dentro da
--      janela do lembrete (prazo no próximo dia útil) para a tela PROVAR o painel de ponta a ponta na DEMO — RD-38.
-- Aditiva: nenhuma estrutura alterada; nenhum dado de cliente real tocado (escrita guardada por is_demo).
-- RD-52: arquivo em supabase/migrations + PR (faixa desenvolvedor_5_g :45, acima da main, dentro de now+2d).

BEGIN;

-- 1) Ajuda "?" (RD-95) do painel de lembretes de aprovação ------------------------------------------
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, vertical, status)
SELECT v.chave, '/dashboard/pm/aprovacao', 'Aprovação', v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, 'pm', 'publicado'
FROM (VALUES
 ('pm.aprovacao.lembrete', 'Lembretes de aprovação',
  'Lista automática; não se preenche.',
  'Mostra os jobs cuja aprovação do cliente vence em 1 dia útil ou menos. Ao abrir a tela, o sistema avisa o responsável de cada um (aviso interno) e deixa um texto pronto para você mandar ao cliente pelo WhatsApp. O envio automático ao cliente só acontece quando a agência conecta um canal em Integrações (credencial da agência); sem canal conectado, é só copiar o texto e enviar pelo seu WhatsApp.',
  'Job "Reels — provador ao vivo" vence amanhã: aparece aqui com o responsável já avisado e o botão "Copiar texto do WhatsApp" para você mandar ao cliente.',
  'Esperar que o cliente receba sozinho: sem um canal conectado em Integrações, o sistema só prepara o texto — quem envia é você.',
  12)
) AS v(chave, rotulo, o_que, para_que, exemplo, erro, ordem)
ON CONFLICT (chave) DO NOTHING;

-- 2) Semente SÓ-DEMO (RD-38): coloca 1 job da DEMO P&M na janela do lembrete ------------------------
--    Guardada por companies.is_demo = true E id fixo do job; nunca toca empresa real. Idempotente: define o prazo
--    como o próximo dia útil (dentro da janela do lembrete) só no job DEMO que já tem link enviado e não foi aprovado.
UPDATE public.agency_jobs j
   SET aprovacao_prazo = public.fn_proximo_dia_util(((now() AT TIME ZONE 'America/Sao_Paulo')::date) + 1)
  FROM public.companies co
 WHERE j.id = 'ec3df7a6-e7b6-4aad-afe3-79b01bfb68c2'::uuid
   AND co.id = j.company_id
   AND co.is_demo = true
   AND j.aprovacao_token IS NOT NULL
   AND j.aprovado_em_cliente IS NULL;

COMMIT;
