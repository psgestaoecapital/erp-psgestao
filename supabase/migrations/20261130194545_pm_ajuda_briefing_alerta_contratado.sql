-- P&M · tela Briefings (blueprint tela 103) · RD-95
-- Ajuda "?" do alerta amarelo "contratado ultrapassado" que passa a aparecer ao transformar um briefing em job
-- (/dashboard/pm/briefings). Mesmo aviso não-bloqueante da Pauta/Workspace e da tela Contratado × realizado.
-- Aditiva e idempotente: só insere a chave de ajuda nova; ON CONFLICT (chave) DO NOTHING preserva o que já existe.
-- Sem alterar dado de cliente, sem RLS/grant, sem DDL de estrutura. Code: desenvolvedor_4_g.

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
VALUES (
  'pm.briefing.alerta_contratado',
  '/dashboard/pm/briefings',
  'Briefings · Virar job',
  'Alerta de contratado',
  'Aviso automático: ao transformar o briefing em job, este job ultrapassaria a quantidade contratada do item no período. É só um aviso — o job é criado mesmo assim.',
  'Enxergar o estouro do contratado na hora de criar o job a partir do briefing, sem travar o trabalho.',
  '“Atenção: 5 de 4 peças no período. O job foi criado mesmo assim.”',
  'Achar que bloqueia: nunca bloqueia; é decisão sua criar o job assim mesmo.',
  'pm',
  1
)
ON CONFLICT (chave) DO NOTHING;
