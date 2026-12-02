-- P&M · Tela 131 (IA · Revisão automática antes do cliente) · req 6ba6fc1f
-- Requisito literal do blueprint (gestão/pm, tela 131, rota /dashboard/pm/aprovacao):
--   "Antes de ir ao cliente, a IA confere a peça contra o kit da marca e o briefing (logo, cores,
--    texto obrigatório, ortografia, preço/condição, uso de imagem e dados pessoais) e devolve a lista
--    do que corrigir — menos rodadas de alteração. [ref. mercado mundial · 25/11 · IA 4–5× (CEO)]"
--
-- Esta PR é SÓ o banco: acrescenta as 2 chaves de ajuda (RD-95) do painel "Revisão por IA" que a tela
-- de aprovação vai expor. A revisão por IA usa a credencial do PRÓPRIO cliente (RD-42): sem credencial
-- conectada, a tela mostra o estado honesto e o botão de conectar. O <AjudaCampo> na tela chega na PR
-- de front, depois que estas chaves estiverem na main.
--
-- Aditiva/idempotente: ON CONFLICT (chave) DO NOTHING; não toca nenhuma linha existente. Catálogo global
-- (erp_ajuda_campo), sem coluna de dono e sem impacto em dado de cliente. RLS/anon da tabela já definidas.

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.aprovacao.ia_revisao', '/dashboard/pm/aprovacao', 'Revisão por IA',
   'Revisão por IA',
   'Não se preenche: é uma verificação de leitura. Antes de mandar a peça ao cliente, a IA compara a peça com o kit da marca e o briefing (logo, cores, textos obrigatórios, ortografia, preço/condição, uso de imagem e dados pessoais) e devolve a lista do que corrigir.',
   'Pega o erro antes do cliente ver, então sobram menos rodadas de alteração e a aprovação sai mais rápido.',
   'Peça com o telefone antigo no rodapé → a revisão aponta "contato divergente do kit" antes de ir ao cliente.',
   'Tratar a lista da IA como aprovação: ela só aponta o que revisar; quem decide e aprova continua sendo a pessoa.',
   'pm', 1, 'publicado'),
  ('pm.aprovacao.ia_conectar', '/dashboard/pm/aprovacao', 'Revisão por IA',
   'Conectar IA de revisão',
   'A revisão usa a conta de IA do próprio cliente (RD-42), guardada no Cofre. Conecte a conta uma vez; sem ela, a revisão fica indisponível e a tela mostra este botão.',
   'Garante que o custo e os dados da IA ficam na conta do cliente, sem custo fixo da PS, e que a revisão só roda quando há uma conta conectada.',
   'Clicar em "Conectar IA de revisão" → escolher a conta de IA do cliente no Cofre → a revisão passa a ficar disponível.',
   'Esperar a revisão funcionar sem conectar nenhuma conta: sem credencial, a tela mostra o estado honesto, nunca um botão que não funciona.',
   'pm', 2, 'publicado')
ON CONFLICT (chave) DO NOTHING;
