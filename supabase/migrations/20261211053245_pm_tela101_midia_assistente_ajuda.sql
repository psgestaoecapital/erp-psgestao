-- P&M · tela 101 · req c8ae0127 (blueprint_tela_requisito c8ae0127)
-- "Evitar o atrito de mercado (Mídia simplificada com 35 campos técnicos):
--  assistente de mídia em linguagem simples, campos técnicos recolhidos com '?'."
--
-- Fatia SÓ-TELA (Mídia/PI): no "Novo PI" (/dashboard/pm/midia) aparece um "Assistente de mídia (em
-- linguagem simples)" — perguntas curtas ("Onde o anúncio vai aparecer?", "Em que cidade?", "Começa
-- quando?", "Quanto o cliente vai investir?") que PREENCHEM os campos técnicos do PI (veículo, praça,
-- formato, período, valor bruto). É ligação de mão dupla com os próprios campos do form (reaproveita a
-- tela), então ajustar depois nos campos técnicos continua valendo. As perguntas reutilizam o "?" dos
-- campos técnicos; esta migration só semeia a chave de ajuda do PAINEL do assistente (RD-95 "?").
-- Nenhuma regra nova, nenhum dado alterado. ADITIVO/idempotente.
-- RD-52: arquivo em supabase/migrations + PR (faixa desenvolvedor_5_g :45-:54, acima da main).

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'pm', 'publicado'
FROM (VALUES
 ('pm.midia.assistente', 'Mídia (PI)',
  'Assistente de mídia (linguagem simples)',
  'Nada a preencher aqui no título — responda as perguntas curtas do assistente em linguagem do dia a dia.',
  'O pedido de inserção (PI) tem muitos campos técnicos das Normas-Padrão. O assistente faz perguntas simples ("Onde o anúncio vai aparecer?", "Em que cidade?", "Começa e termina quando?", "Quanto o cliente vai investir?") e já preenche por você os campos técnicos (veículo, praça, formato, período e valor bruto). Como é ligação de mão dupla, você pode ajustar qualquer coisa depois nos campos técnicos abaixo — e o contrário também vale.',
  'Para um post patrocinado no Instagram do cliente por 2 semanas: responda "Instagram do cliente", "São Paulo", as duas datas e o valor — o PI já nasce com veículo, praça, período e valor bruto preenchidos.',
  'Achar que o assistente substitui o PI: ele só facilita o preenchimento; o PI continua sendo salvo com os mesmos campos técnicos (que você pode revisar antes de salvar).',
  1, '/dashboard/pm/midia')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
