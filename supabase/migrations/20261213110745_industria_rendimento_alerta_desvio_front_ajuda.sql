-- Indústria · Rendimento por lote (tela 60, rota /dashboard/produtividade/rendimento) · req f8857818 — FRONT.
-- O banco do alerta de desvio por lote já está na main: fn_prod_rendimento_lote_alertas + prod_rendimento_alerta_config
-- (tolerância por planta, padrão 5 p.p.) em 20261213074545_industria_rendimento_alerta_desvio_lote.sql.
-- Esta migration aditiva traz só o "?" (RD-95) do painel "Alertas de desvio por lote" que a tela passa a exibir:
-- lotes/cortes cujo rendimento real fica fora da faixa do padrão, para conferência e investigação (painel de perdas).
-- Aditiva e idempotente: só uma linha nova em erp_ajuda_campo (catálogo global de ajuda); nenhuma estrutura alterada,
-- nenhum dado de cliente tocado.
-- RD-52: arquivo em supabase/migrations + PR (faixa auditor_pdca_2 :45, acima da main, dentro de now+2d).

BEGIN;

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, vertical, status)
SELECT v.chave, '/dashboard/produtividade/rendimento', 'Rendimento', v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, 'industria', 'publicado'
FROM (VALUES
 ('prod.rendimento.alerta_desvio', 'Alertas de desvio por lote',
  'Lista automática; não se preenche.',
  'Mostra os lotes cujo rendimento real de um corte ficou fora da faixa do padrão — acima ou abaixo da tolerância configurada por planta (padrão ± 5 p.p.). Serve para separar rapidamente o que precisa de conferência: cada linha traz o lote, a data, a origem, o corte, o padrão × o real, e a diferença em p.p., kg e R$. É o ponto de partida da investigação de perdas.',
  'Lote 284 do dia 12/12: coxão mole saiu 15,2% (padrão 19,4%) → desvio −4,2 p.p. aparece aqui em vermelho, com a perda em kg e R$.',
  'Ler o desvio como erro sem checar a origem: um desvio grande pode ser lote com pouca entrada ou pesagem parcial — confira o kg real da origem antes de concluir.',
  11)
) AS v(chave, rotulo, o_que, para_que, exemplo, erro, ordem)
ON CONFLICT (chave) DO NOTHING;

COMMIT;
