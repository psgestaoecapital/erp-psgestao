-- RD-95: "?" nos campos da gestão do formulário público de lead (/dashboard/pm/leads · tela 126 · req e4923987 fatia 3):
-- link público ativo, nome do link (rótulo), limite por hora e revogar.
-- Aditivo: só textos de ajuda em erp_ajuda_campo (sem tabela/RLS/dado de cliente). Idempotente (ON CONFLICT chave).
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, 'Leads (Formulário público)', v.rotulo, v.o, v.p, v.e, v.x, v.ordem, '/dashboard/pm/leads', 'pm', 'publicado'
FROM (VALUES
 ('pm.leads.form_publico_link','Link público ativo','Endereço que você compartilha para captar leads sem login. Quem abrir preenche o contato e cai direto no seu funil.','Permite receber leads de redes, anúncios ou site sem dar acesso ao sistema — o lead entra com origem "Formulário público".','Copie o link e cole na bio do Instagram ou no botão "Fale com a gente" do site.','Compartilhar um link já revogado: ele para de funcionar. Gere um novo e troque onde estiver publicado.',1),
 ('pm.leads.form_publico_rotulo','Nome do link','Um apelido para você lembrar de onde vem este link (não aparece para quem preenche).','Ajuda a identificar a origem quando você usa links diferentes por campanha ou canal.','"Campanha Black Friday" ou "Bio do Instagram".','Deixar vários links sem nome: fica difícil saber qual é qual na lista de links gerados.',2),
 ('pm.leads.form_publico_limite_hora','Limite por hora','Quantos leads o link aceita por hora (de 1 a 200). Protege contra envios em excesso ou abuso.','Evita que um robô ou um pico inesperado encha seu funil de cadastros falsos.','20 é um bom padrão; suba para 100 numa campanha grande e esperada.','Deixar muito baixo numa campanha forte: envios reais passam a ser recusados até a próxima hora.',3),
 ('pm.leads.form_publico_revogar','Revogar o link','Desativa o link na hora. A partir daí ele para de aceitar novos leads.','Use quando o link vazar, a campanha acabar ou você quiser trocar por um novo.','Revogou o link antigo depois de gerar um novo e atualizar a bio.','Revogar o link ativo sem gerar outro: você fica sem formulário público até gerar um novo.',4)
) AS v(chave, rotulo, o, p, e, x, ordem)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
