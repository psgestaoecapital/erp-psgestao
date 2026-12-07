-- P&M · Tela 114 (Rentabilidade, /dashboard/pm/rentabilidade) · R3 (doc V32 · PM-R R3) · RD-95 "?"
-- Semeia a chave de ajuda da nova coluna "Ação sugerida": a recomendação (manter / ampliar / reajustar / reduzir
-- escopo) com a SIMULAÇÃO do reajuste (receita-alvo para a meta, em R$ e %). O texto é lido numa chamada por tela
-- por fn_ajuda_campo_listar(rota); a coluna front que liga <AjudaCampo chave="pm.rentab.acao_sugerida" /> vem na
-- mesma PR (derivação de leitura, sem gravar nada).
--
-- ADITIVA e idempotente: só INSERT em public.erp_ajuda_campo (catálogo global de ajuda; UNIQUE(chave) ->
-- ON CONFLICT (chave) DO NOTHING). Sem DDL, sem RLS/grant, sem função, sem dado de cliente. Texto em linguagem do
-- usuário. A chave obedece o CHECK de formato (^[a-z0-9_]+(\.[a-z0-9_]+)+$). RD-52: arquivo em supabase/migrations
-- + PR, versão acima da main e dentro de agora + 2 dias. Code: code-desenvolvedor-3.

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
VALUES (
  'pm.rentab.acao_sugerida',
  'Rentabilidade por cliente',
  'Ação sugerida',
  'Não se preenche: é uma recomendação calculada a partir da margem do cliente — manter, ampliar, reajustar ou reduzir escopo.',
  'Traduz a margem em decisão. Quando a margem está abaixo da meta, mostra a receita-alvo (e o reajuste em R$ e %) que recolocaria o cliente na meta mantendo o custo atual; acima da meta, indica manter ou ampliar.',
  'Margem 25%: "Reajustar" — receita-alvo para 30% de margem (+R$ 695,67 · +6,6%). Margem 31%: "Manter".',
  'Tratar o reajuste como obrigatório: é uma simulação mantendo o custo atual; reduzir o custo das horas ou o escopo chega ao mesmo resultado.',
  30,
  '/dashboard/pm/rentabilidade',
  'pm',
  'publicado'
)
ON CONFLICT (chave) DO NOTHING;
