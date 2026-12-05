-- P&M · tela 123 · req 2100bc4f (fatia 2b · front) — ajuda "?" do passo "OK interno".
-- Code: desenvolvedor_5_g
-- O front da aprovação ganha a etapa interna: o gestor dá o OK na peça ANTES de o link do cliente sair
-- (lê a marca de #7766: agency_jobs.aprovado_interno_em / fn_pm_job_aprovar_interno). A ação "OK interno"
-- é nova e exige "?" (RD-95). Esta chave alimenta o AjudaCampo da tela.
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente, sem RLS/DDL.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.aprovacao.ok_interno',
   '/dashboard/pm/aprovacao',
   'Aprovação · Ações',
   'OK interno',
   'Clique para registrar que a peça passou na sua conferência interna antes de ir ao cliente. Fica gravado quem aprovou e quando; dá para desfazer se precisar revisar de novo.',
   'É a etapa interna antes do link do cliente: enquanto o OK interno não for dado, o botão "Link do cliente" fica travado, para ninguém mandar ao cliente uma peça que ainda não passou pela sua revisão.',
   'Ex.: você confere texto, cores e preço; estando tudo certo, clica "OK interno" e só então gera o link do cliente.',
   'Gerar o link antes de revisar: por isso o link só libera depois do OK interno; se achar um erro depois, desfaça o OK, corrija e aprove de novo.',
   'pm', 6, 'publicado')
ON CONFLICT (chave) DO NOTHING;
