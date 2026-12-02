-- P&M · Tela 122 (Relatório/portal de performance ao cliente) · req consolidado · RD-95 "?".
-- AJUSTES do Eng. Chefe (02/12): a RD-95 vale também para INDICADOR e AÇÃO, não só para campo.
-- O título "Consolidado dos clientes" (indicador) e o botão "Modo apresentação" (ação) já exibem o "?"
-- na tela (src/app/dashboard/pm/portal-cliente/page.tsx), mas faltavam as duas chaves no catálogo.
-- Esta migration só ACRESCENTA essas duas chaves de ajuda. Não toca nenhuma linha existente.
--
-- Aditiva/idempotente: upsert pela própria chave (ON CONFLICT). Sem impacto em dado de cliente
-- (erp_ajuda_campo é catálogo global do produto). RLS/anon da erp_ajuda_campo já definidas.

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.portal.consolidado', '/dashboard/pm/portal-cliente', 'Consolidado dos clientes',
   'Consolidado dos clientes',
   'Não se preenche: é uma visão de leitura. Mostra uma linha por cliente com a quebra dos jobs por situação (em produção, em aprovação e entregues).',
   'Dá, numa olhada só, o andamento de todos os clientes da carteira: quem tem muito parado em aprovação, quem está com tudo entregue, onde falta empurrar a produção. É a base do Modo apresentação para reunião.',
   'Cliente A: 8 jobs (3 em produção, 2 em aprovação, 3 entregues). Cliente B: 2 jobs, ambos entregues.',
   'Olhar só o total e perder o gargalo: o que trava costuma estar na coluna "Em aprovação".',
   'pm', 1, 'publicado'),
  ('pm.portal.modo_apresentacao', '/dashboard/pm/portal-cliente', 'Consolidado dos clientes',
   'Modo apresentação',
   'Não se preenche: é uma ação. Abre o Consolidado dos clientes em tela cheia, limpo, para mostrar numa reunião com o cliente ou a equipe sem a navegação do sistema em volta.',
   'Transforma o painel numa tela de apresentação em um toque: fonte maior, sem menus, pronto para projetar. Fecha e volta ao portal normal.',
   'Na reunião semanal, clicar em "Modo apresentação" e projetar o andamento dos clientes do mês.',
   'Procurar um PDF para projetar quando o próprio Modo apresentação já mostra o consolidado em tela cheia.',
   'pm', 2, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum,
  vertical = EXCLUDED.vertical, ordem = EXCLUDED.ordem, status = EXCLUDED.status,
  atualizado_em = now();
