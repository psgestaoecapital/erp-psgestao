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

-- 2) Semente SÓ-DEMO (RD-38): RETIRADA desta migration (mesma doutrina dos AJUSTES do revisor na #8406).
--    Um UPDATE em agency_jobs dispara 4 gatilhos BEFORE por linha durante o `supabase db push` (sem sessão de
--    auth) — risco desnecessário de abortar o deploy (lição da #8246). Esta migration fica só com a ajuda "?"
--    (aditiva, sem escrita em tabela de dado). A ligação do job DEMO à janela do lembrete vai numa PR SÓ-DEMO
--    separada (seed guardada por is_demo), onde já roda com sessão de usuário.

COMMIT;
