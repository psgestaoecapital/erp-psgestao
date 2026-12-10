-- P&M · Painel 5× (Produtividade, /dashboard/pm/produtividade-5x) · RD-95 "?" do indicador LINHA DE BASE
-- Semeia a chave de ajuda do novo indicador "Linha de base (4 semanas)" da tela 134. A meta do CEO é 5× a linha de
-- base: o painel passa a mostrar a produtividade (entregas/hora) do período atual contra as 4 semanas anteriores e o
-- quanto disso já é (× da linha de base). Esta é a PR de BANCO (regra CEO 29/11: banco numa PR, tela em outra); a
-- fatia de front que liga o <AjudaCampo chave="pm.prod5x.linha_base" /> ao indicador vem em PR separada.
--
-- ADITIVA e idempotente: só INSERT em public.erp_ajuda_campo (catálogo global de ajuda; UNIQUE(chave) ->
-- ON CONFLICT (chave) DO NOTHING). Sem DDL, sem RLS/grant, sem função, sem dado de cliente. Texto em linguagem do
-- usuário. A chave obedece o CHECK de formato (^[a-z0-9_]+(\.[a-z0-9_]+)+$). RD-52: arquivo em supabase/migrations
-- + PR, versão acima da main e no máximo agora + 2 dias (faixa de segundos :45).

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'pm', 'publicado'
FROM (VALUES
 ('pm.prod5x.linha_base', 'Produtividade 5x', 'Linha de base (4 semanas)',
  'Você não preenche: é a produtividade (entregas por hora) das 4 semanas imediatamente anteriores ao período que você escolheu. O painel compara o período atual com essa base.',
  'É o ponto de partida da meta do CEO de chegar a 5× a produtividade. O "× da linha de base" mostra quantas vezes o período atual já está acima (ou abaixo) do que a equipe fazia antes.',
  'Base 0,008 entregas/hora e período atual 0,016 → 2,0× da linha de base (o dobro).',
  'Esperar um número quando a base está vazia: sem horas confirmadas nas 4 semanas anteriores não há base para comparar, e o painel diz "sem base".',
  8, '/dashboard/pm/produtividade-5x')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
