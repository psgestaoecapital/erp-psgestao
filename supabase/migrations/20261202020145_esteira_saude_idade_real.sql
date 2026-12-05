-- Saúde da Esteira (aba Codes) · idade REAL da fila (CEO 29/11, item 4 da aba Codes).
-- Problema: "a mais antiga há 0.1 h" não batia. A idade vinha de erp_esteira_pr_estado.atualizado_em, que a fila
-- REESCREVE a cada rodada (todas as linhas ficam com a hora da última rodada → sempre ~0 h), e só olhava 'fora-da-rodada',
-- ignorando as ~100 PRs 'esperando' (ex.: #5838, parada há dias).
-- Correção: a idade passa a vir da hora de ENTRADA na fila — o primeiro evento 'aberta'/'pronta' de cada PR em
-- erp_dev_entrega (fonte durável) — e expõe DOIS números:
--   • pr_parada_mais_antiga_h  = idade real da PR 'fora-da-rodada' mais antiga (alimenta o semáforo da fila, como hoje);
--   • pr_espera_mais_antiga_h  = idade real da PR 'esperando' mais antiga (informativo: o backlog que o CEO quer ver).
-- Observação (item 4): "tempo_vermelho_24h_min" (Estabilidade) mede o PORTÃO = TESTE DA MAIN (erp_esteira_portao_hist),
-- e NÃO o deploy-migrations. O deploy-migrations não tem histórico gravado em tabela consultável hoje; incluí-lo exige
-- uma nova ingestão (decisão do Eng. Chefe) e não é inventado aqui. O "?" do card passa a dizer essa fonte com clareza.
-- Aditiva/idempotente: CREATE OR REPLACE da MESMA função (sem mudar assinatura, grants nem RLS); sem dado de cliente.

CREATE OR REPLACE FUNCTION public.fn_esteira_saude()
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
WITH g AS (SELECT verde, desde, spec_falha FROM erp_dev_main_teste WHERE id=1),
hist AS (
  SELECT verde, mudou_em, COALESCE(lead(mudou_em) OVER (ORDER BY mudou_em), now()) AS ate
  FROM erp_esteira_portao_hist WHERE mudou_em > now() - interval '24 hours'),
verm AS (SELECT COALESCE(SUM(EXTRACT(EPOCH FROM (ate-mudou_em))/60),0) AS min_v FROM hist WHERE verde=false),
quedas AS (SELECT count(*) AS n FROM erp_esteira_portao_hist WHERE verde=false AND mudou_em > now()-interval '24 hours'),
pubs AS (SELECT ocorrido_em - lag(ocorrido_em) OVER (ORDER BY ocorrido_em) AS gap
         FROM erp_dev_entrega WHERE evento='publicada' AND ocorrido_em > now()-interval '24 hours'),
med AS (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM gap)/60) AS m FROM pubs WHERE gap IS NOT NULL),
fila AS (SELECT count(*) FILTER (WHERE estado='esperando') AS esp,
                count(*) FILTER (WHERE estado='fora-da-rodada') AS par
         FROM erp_esteira_pr_estado),
-- Idade real: hora de entrada (primeiro aberta/pronta em erp_dev_entrega), não a hora da última rodada da fila.
entrada AS (
  SELECT e.estado,
    (SELECT min(d.ocorrido_em) FROM erp_dev_entrega d WHERE d.pr_numero=e.pr_numero AND d.evento IN ('aberta','pronta')) AS entrou
  FROM erp_esteira_pr_estado e WHERE e.estado IN ('esperando','fora-da-rodada')),
idade AS (
  SELECT round(EXTRACT(EPOCH FROM (now()-min(entrou) FILTER (WHERE estado='fora-da-rodada')))/3600,1) AS parada_h,
         round(EXTRACT(EPOCH FROM (now()-min(entrou) FILTER (WHERE estado='esperando')))/3600,1)      AS espera_h
  FROM entrada)
SELECT jsonb_build_object(
  'portao_verde',(SELECT verde FROM g),
  'portao_desde',(SELECT desde FROM g),
  'portao_spec_falha',(SELECT spec_falha FROM g),
  'quarentena_abertas',(SELECT count(*) FROM erp_quarentena_spec WHERE quarentenado AND resolvido_em IS NULL),
  'quedas_24h',(SELECT n FROM quedas),
  'tempo_vermelho_24h_min',round((SELECT min_v FROM verm)::numeric,0),
  'merges_24h',(SELECT count(DISTINCT pr_numero) FROM erp_dev_entrega WHERE evento='publicada' AND ocorrido_em>now()-interval '24 hours'),
  'intervalo_mediano_merge_min',round((SELECT m FROM med)::numeric,0),
  'fila_esperando',(SELECT esp FROM fila),
  'fila_parada',(SELECT par FROM fila),
  'pr_parada_mais_antiga_h',(SELECT parada_h FROM idade),
  'pr_espera_mais_antiga_h',(SELECT espera_h FROM idade)
);
$function$;

COMMENT ON FUNCTION public.fn_esteira_saude() IS
  'Saúde da Esteira (aba Codes). Idade da fila vem da hora de entrada (erp_dev_entrega aberta/pronta), não da última rodada. CEO 29/11/2026.';

-- SECURITY DEFINER: fecha a RPC a quem não está logado (IDOR). Painel interno = só authenticated.
REVOKE ALL ON FUNCTION public.fn_esteira_saude() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_esteira_saude() TO authenticated;
