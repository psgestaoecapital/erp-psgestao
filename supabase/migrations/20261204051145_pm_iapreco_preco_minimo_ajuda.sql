-- P&M · Tela 107 (Preço sugerido, /dashboard/pm/ia-preco) · RD-95 "?"
-- Semeia a chave de ajuda do novo KPI "Preço mínimo" (break-even = custo apurado). Par da PR de front que
-- adiciona o KPI "Preço mínimo" ao lado do "Preço sugerido" (regra CEO 29/11: banco numa PR, tela em outra).
--
-- ADITIVA e idempotente: só INSERT em public.erp_ajuda_campo (UNIQUE(chave) -> ON CONFLICT (chave) DO NOTHING).
-- Sem DDL, sem RLS/grant, sem função, sem dado de cliente. Texto em linguagem do usuário. A chave respeita o CHECK
-- de formato (^[a-z0-9_]+(\.[a-z0-9_]+)+$). RD-52: arquivo em supabase/migrations + PR, versão acima da main e
-- dentro de agora + 2 dias. Code: code-desenvolvedor-3.

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
VALUES (
  'pm.ia_preco.preco_minimo',
  'Preço sugerido',
  'Preço mínimo',
  'Não se preenche: é o custo apurado do serviço (horas médias reais × custo/hora da equipe). É o piso do preço.',
  'Mostra abaixo de quanto o job dá prejuízo. O preço sugerido é este mínimo mais a margem-alvo; cobrar menos que o mínimo é vender no prejuízo.',
  'Preço mínimo R$ 2.026,86; com margem-alvo de 35%, o sugerido fica R$ 3.118,24.',
  'Confundir o mínimo com o preço de venda: o mínimo só cobre o custo, sem lucro.',
  2,
  '/dashboard/pm/ia-preco',
  'pm',
  'publicado'
)
ON CONFLICT (chave) DO NOTHING;
