-- P&M · tela 101 · req acfa5bf5 (blueprint_tela_requisito acfa5bf5)
-- "Evitar o atrito de mercado (Contato e responsável repetidos em todo documento):
--  herdados do cliente/fee/campanha, editáveis só quando muda."
--
-- Fatia SÓ-TELA (briefing): o campo "Contato do cliente" do Briefing (/dashboard/pm/briefings) passa a
-- NASCER herdado do cadastro do cliente (agency_clientes.contato_principal) / do fee, e fica EDITÁVEL —
-- só preenche quando está vazio, nunca sobrescreve o que foi digitado, e não toca registro já salvo.
-- Grava em agency_briefings.contato (coluna já existente, #6998). Nenhuma regra nova, nenhum dado
-- alterado. ADITIVO: só semeia a chave de ajuda do campo novo (RD-95 "?").
-- RD-52: arquivo em supabase/migrations + PR (faixa desenvolvedor_5_g :45-:54, acima da main).

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'pm', 'publicado'
FROM (VALUES
 ('pm.briefing.contato', 'Briefing',
  'Contato do cliente',
  'Quem fala pelo cliente neste briefing — nome, e-mail ou telefone. Já vem preenchido com o contato principal do cadastro do cliente; troque se for outra pessoa.',
  'Deixa claro com quem a agência fala sobre este briefing, sem redigitar o contato em todo documento. O valor é herdado do cadastro do cliente (ou do fee) e fica editável: só preenche quando o campo está vazio e nunca apaga o que você digitou.',
  'Cliente "Padaria Pão & Cia" tem contato principal "Marina (marina@paoecia.com)"; ao escolher o cliente, o briefing já traz esse contato — se quem acompanha esta campanha for o Rafael, basta trocar aqui.',
  'Apagar o contato herdado achando que é obrigatório mudar: se o contato principal do cliente é o certo, pode deixar como veio.',
  90, '/dashboard/pm/briefings')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
