-- P0 FC Pisos · Hub · item 4 — ajuda "?" (RD-95) para as ações de obra na lista de Propostas.
-- Aditiva e idempotente: duas chaves novas em erp_ajuda_campo (catálogo global, sem company_id, sem RLS por empresa).
-- Usadas por <AjudaCampo chave="projetos.propostas.criar_obra"> e "...ligar_obra" na tela de Propostas da Hub.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
VALUES
  ('projetos.propostas.criar_obra',
   '/dashboard/projetos/propostas',
   'Propostas',
   'Criar obra',
   'Cria a obra a partir desta proposta aprovada: herda cliente, valor previsto e os itens do escopo da proposta.',
   'Leva a proposta aprovada para Obras, Cockpit e Resultado com valor e escopo, em vez de ficar "aprovada sem obra" (tudo R$ 0).',
   'Proposta aprovada que ainda não tem obra: clique em Criar obra.',
   'Esperar que a obra apareça sem clicar: a criação só acontece com o seu clique, nunca em lote.',
   'hub', 962),
  ('projetos.propostas.ligar_obra',
   '/dashboard/projetos/propostas',
   'Propostas',
   'Ligar a obra existente',
   'Liga esta proposta aprovada a uma obra que já existe do mesmo cliente, em vez de criar uma nova.',
   'Usa quando a obra já foi aberta antes: a proposta passa a alimentar o valor e o escopo daquela obra.',
   'Cliente que já tem a obra aberta: escolha-a na lista e confirme.',
   'Ligar à obra errada: confira o número e o cliente; ligar a obra que já tem orçamento pede confirmação.',
   'hub', 963)
ON CONFLICT (chave) DO NOTHING;
