-- PM · Leads (tela de funil) · RD-95 "?" — fatia "Novo lead": semeia os textos de ajuda ("?") dos campos do
-- formulário de criação de lead (Empresa/cliente, Contato, Email, Telefone, Origem, Valor estimado, Observações),
-- que até aqui não tinham o "?" do padrão (AjudaCampo). Aditiva e idempotente: só insere linhas no catálogo GLOBAL
-- de ajuda (public.erp_ajuda_campo, sem dono/RLS); ON CONFLICT não sobrescreve texto já existente.
-- Code: desenvolvedor_5_g.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, status, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum) VALUES
  ('pm.leads.novo_empresa', '/dashboard/pm/leads', 'Leads · Novo lead', 'pm', 'publicado', 20,
   'Empresa / cliente', 'O nome da empresa ou cliente deste lead. Busque um cliente já cadastrado (preenche sozinho) ou digite um novo.',
   'Liga o lead ao cliente da base; quando já existe cadastro, a proposta e o contrato nascem sem redigitar os dados.',
   'Padaria Pão Quente', 'Digitar um nome novo quando o cliente já está cadastrado (cria duplicado).'),
  ('pm.leads.novo_contato_nome', '/dashboard/pm/leads', 'Leads · Novo lead', 'pm', 'publicado', 21,
   'Contato (nome)', 'O nome da pessoa com quem você fala nesse lead.',
   'É quem a agência procura para dar seguimento; aparece no card e nos lembretes.',
   'Maria Souza', 'Pôr o nome da empresa de novo no lugar da pessoa de contato.'),
  ('pm.leads.novo_contato_email', '/dashboard/pm/leads', 'Leads · Novo lead', 'pm', 'publicado', 22,
   'Email', 'O e-mail do contato do lead.',
   'Usado para enviar proposta e manter o histórico de conversa com o lead.',
   'maria@empresa.com.br', 'Informar um e-mail sem o "@" ou com espaço.'),
  ('pm.leads.novo_contato_telefone', '/dashboard/pm/leads', 'Leads · Novo lead', 'pm', 'publicado', 23,
   'Telefone', 'O telefone ou WhatsApp do contato, com DDD.',
   'Facilita o retorno rápido e o lembrete de follow-up do lead.',
   '(11) 90000-0000', 'Esquecer o DDD ou misturar dois números no mesmo campo.'),
  ('pm.leads.novo_origem', '/dashboard/pm/leads', 'Leads · Novo lead', 'pm', 'publicado', 24,
   'Origem do Lead', 'De onde o lead chegou (indicação, site, redes, evento…). Use "Gerenciar origens" para criar uma nova.',
   'Mostra quais canais mais trazem clientes e ajuda a decidir onde investir.',
   'Indicação', 'Deixar tudo como "Outros" e perder a leitura de qual canal funciona.'),
  ('pm.leads.novo_valor_estimado', '/dashboard/pm/leads', 'Leads · Novo lead', 'pm', 'publicado', 25,
   'Valor Total Estimado do Contrato (R$)', 'Quanto você estima que o contrato vale no total, se o lead fechar.',
   'Alimenta o valor do funil (pipeline) e ajuda a priorizar os leads mais relevantes.',
   'R$ 24.000,00', 'Pôr o valor do mês em vez do total do contrato (ou deixar em zero sem estimar).'),
  ('pm.leads.novo_observacoes', '/dashboard/pm/leads', 'Leads · Novo lead', 'pm', 'publicado', 26,
   'Observações', 'Anotações livres sobre o lead: contexto, necessidade, o que foi combinado.',
   'Guarda o que foi conversado para quem pegar o lead depois não começar do zero.',
   'Quer começar por social; pediu proposta até sexta.', 'Registrar dado sensível que não é necessário para o atendimento.')
ON CONFLICT (chave) DO NOTHING;
