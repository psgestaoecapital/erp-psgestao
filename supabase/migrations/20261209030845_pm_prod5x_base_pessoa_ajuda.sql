-- P&M · Painel 5× (Produtividade, /dashboard/pm/produtividade-5x) · req 06426fda fatia 2a
-- RD-95 "?" da nova coluna "× base" POR PESSOA na visão "Por pessoa".
-- A tela já compara a produtividade da EQUIPE contra a linha de base (4 semanas anteriores). Esta fatia leva a
-- mesma comparação para CADA PESSOA: ao lado da produtividade dela (entregas/hora) aparece o "× base" dela — quantas
-- vezes ela já está acima do que fazia nas 4 semanas anteriores. O dado vem da MESMA RPC (fn_pm_produtividade_pessoa)
-- já carregada na janela da base (sem nova RPC, sem novo cálculo no banco); quando a pessoa não tem horas na base,
-- a coluna diz "sem base" (RD-38 — nada inventado).
--
-- ADITIVA e idempotente: só INSERT em public.erp_ajuda_campo (catálogo global de ajuda; UNIQUE(chave) ->
-- ON CONFLICT (chave) DO NOTHING). Sem DDL, sem RLS/grant, sem função, sem dado de cliente. Texto em linguagem do
-- usuário. A chave obedece o CHECK de formato (^[a-z0-9_]+(\.[a-z0-9_]+)+$). RD-52: arquivo em supabase/migrations
-- + PR, versão acima da main e no máximo agora + 2 dias (faixa de segundos :45).

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'pm', 'publicado'
FROM (VALUES
 ('pm.prod5x.pessoa_base', 'Produtividade 5x', '× base (por pessoa)',
  'Você não preenche: é a produtividade da pessoa no período (entregas por hora) dividida pela produtividade dela nas 4 semanas imediatamente anteriores. Mostra quantas vezes ela já está acima da própria linha de base.',
  'Leva a meta de 5× para o nível de cada pessoa: dá para ver quem já multiplicou a produtividade e quem ainda está na base. É a mesma comparação do indicador da equipe, agora por pessoa.',
  'Base 0,004 entregas/hora e período atual 0,008 → 2,0× (o dobro do que a pessoa fazia antes).',
  'Esperar um número quando a pessoa não tem horas confirmadas nas 4 semanas anteriores: sem base para comparar, a coluna mostra "sem base".',
  9, '/dashboard/pm/produtividade-5x')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
