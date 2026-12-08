-- pm · PRIORIDADE 09/10 (CEO 29/11) — "Vocabulário único de status da P&M" · fatia 1: inventário + função tradutora.
--
-- PROBLEMA: cada tela da P&M usa seus próprios nomes de status (concluido/concluida/entregue/publicado,
-- aprovado/aprovada/ativo, novo/nao_iniciada…), o que confunde o usuário e impede filtros/relatórios únicos.
--
-- FATIA 1 (sem mudar nenhuma tela): cria a FONTE ÚNICA de tradução. As telas passam a chamá-la em fatias seguintes.
--   • Vocabulário canônico — até 8 situações: rascunho, novo, em_andamento, aguardando_aprovacao, aprovado,
--     recusado, concluido, cancelado (e 'desconhecido' como escape para valor nulo/não mapeado).
--
-- INVENTÁRIO (RD-38, consulta read-only na produção, 30/11/2026) — contagem por status ANTES, com o de-para:
--   agency_jobs.status       : nao_iniciada 15426→novo | concluida 2872→concluido | em_aprovacao 2639→aguardando_aprovacao
--                              | em_producao 17→em_andamento | aguardando 5→aguardando_aprovacao | publicado 5→concluido
--   agency_propostas.status  : rascunho 4071→rascunho | aprovada 8→aprovado | recusada 5→recusado | enviada 3→aguardando_aprovacao
--   agency_briefings.status  : novo 14→novo | virou_job 4→concluido | em_analise 3→em_andamento | aprovado 2→aprovado
--   agency_aprovacoes.decisao: aprovado 2640→aprovado | (null) 8→desconhecido
--   agency_contratos.status  : ativo 18→aprovado | rascunho 14→rascunho
--   → 15 valores distintos observados; o de-para cobre 100% (0 cai em 'desconhecido' por falta de mapeamento).
--
-- ## Base legal — não se aplica: vocabulário interno de apresentação, sem efeito legal (RD-104).
--
-- REGRA PDOIS (CEO 29/11): esta função só TRADUZ na leitura; NUNCA regrava status. Migration 100% aditiva (função
--   nova), nenhum UPDATE/DELETE, nenhum dado de cliente tocado. IMMUTABLE e sem acesso a tabela (pura).

CREATE OR REPLACE FUNCTION public.fn_pm_status_canonico(p_status text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 PARALLEL SAFE
AS $function$
  -- normaliza: minúsculo, sem espaços nas pontas, sem acento, espaço/hífen → '_'
  SELECT CASE translate(lower(btrim(coalesce(p_status, ''))), 'áàâãäéèêëíìîïóòôõöúùûüç ''-', 'aaaaaeeeeiiiiooooouuuuc___')
    WHEN 'rascunho' THEN 'rascunho'

    WHEN 'novo' THEN 'novo' WHEN 'nova' THEN 'novo' WHEN 'nao_iniciada' THEN 'novo' WHEN 'nao_iniciado' THEN 'novo'
      WHEN 'a_fazer' THEN 'novo' WHEN 'pendente' THEN 'novo' WHEN 'aberto' THEN 'novo' WHEN 'aberta' THEN 'novo'
      WHEN 'recebido' THEN 'novo' WHEN 'recebida' THEN 'novo'

    WHEN 'em_analise' THEN 'em_andamento' WHEN 'em_producao' THEN 'em_andamento' WHEN 'em_andamento' THEN 'em_andamento'
      WHEN 'em_execucao' THEN 'em_andamento' WHEN 'producao' THEN 'em_andamento' WHEN 'analise' THEN 'em_andamento'
      WHEN 'executando' THEN 'em_andamento' WHEN 'em_edicao' THEN 'em_andamento'

    WHEN 'em_aprovacao' THEN 'aguardando_aprovacao' WHEN 'enviada' THEN 'aguardando_aprovacao' WHEN 'enviado' THEN 'aguardando_aprovacao'
      WHEN 'aguardando' THEN 'aguardando_aprovacao' WHEN 'aguardando_aprovacao' THEN 'aguardando_aprovacao'
      WHEN 'em_revisao' THEN 'aguardando_aprovacao' WHEN 'revisao' THEN 'aguardando_aprovacao' WHEN 'em_validacao' THEN 'aguardando_aprovacao'

    WHEN 'aprovado' THEN 'aprovado' WHEN 'aprovada' THEN 'aprovado' WHEN 'ativo' THEN 'aprovado' WHEN 'ativa' THEN 'aprovado'
      WHEN 'aceito' THEN 'aprovado' WHEN 'aceita' THEN 'aprovado' WHEN 'validado' THEN 'aprovado' WHEN 'validada' THEN 'aprovado'

    WHEN 'recusada' THEN 'recusado' WHEN 'recusado' THEN 'recusado' WHEN 'reprovado' THEN 'recusado' WHEN 'reprovada' THEN 'recusado'
      WHEN 'rejeitado' THEN 'recusado' WHEN 'rejeitada' THEN 'recusado' WHEN 'negado' THEN 'recusado' WHEN 'negada' THEN 'recusado'

    WHEN 'concluida' THEN 'concluido' WHEN 'concluido' THEN 'concluido' WHEN 'publicado' THEN 'concluido' WHEN 'publicada' THEN 'concluido'
      WHEN 'entregue' THEN 'concluido' WHEN 'entregues' THEN 'concluido' WHEN 'virou_job' THEN 'concluido'
      WHEN 'finalizado' THEN 'concluido' WHEN 'finalizada' THEN 'concluido' WHEN 'fechado' THEN 'concluido' WHEN 'fechada' THEN 'concluido'

    WHEN 'cancelado' THEN 'cancelado' WHEN 'cancelada' THEN 'cancelado' WHEN 'arquivado' THEN 'cancelado' WHEN 'arquivada' THEN 'cancelado'

    ELSE 'desconhecido'
  END;
$function$;

COMMENT ON FUNCTION public.fn_pm_status_canonico(text) IS
  'P&M — traduz qualquer status bruto (agency_jobs/propostas/briefings/aprovacoes/contratos) para o vocabulário '
  'canônico único de até 8 situações: rascunho, novo, em_andamento, aguardando_aprovacao, aprovado, recusado, '
  'concluido, cancelado (+desconhecido). Pura/IMMUTABLE, só traduz na leitura, nunca regrava (CEO 09/10).';

-- Função pura (não toca tabela): execução livre; sem risco de vazar dado. REVOKE anon mantém o padrão do projeto.
REVOKE ALL ON FUNCTION public.fn_pm_status_canonico(text) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_pm_status_canonico(text) TO authenticated, service_role;

-- TESTE (roda na aplicação da migration; deterministico, sem dado). Falha = deploy vermelho.
DO $teste$
DECLARE
  esperado CONSTANT jsonb := jsonb_build_object(
    -- 15 valores REAIS observados na produção (30/11) → canônico
    'nao_iniciada','novo', 'concluida','concluido', 'em_aprovacao','aguardando_aprovacao', 'em_producao','em_andamento',
    'aguardando','aguardando_aprovacao', 'publicado','concluido', 'rascunho','rascunho', 'aprovada','aprovado',
    'recusada','recusado', 'enviada','aguardando_aprovacao', 'novo','novo', 'virou_job','concluido',
    'em_analise','em_andamento', 'aprovado','aprovado', 'ativo','aprovado'
  );
  k text; got text;
BEGIN
  FOR k IN SELECT jsonb_object_keys(esperado) LOOP
    got := public.fn_pm_status_canonico(k);
    IF got IS DISTINCT FROM (esperado ->> k) THEN
      RAISE EXCEPTION 'fn_pm_status_canonico(%)=% esperado %', k, got, (esperado ->> k);
    END IF;
  END LOOP;
  -- robustez: acento, caixa e espaços; nulo e desconhecido → 'desconhecido'
  ASSERT public.fn_pm_status_canonico('CONCLUÍDA') = 'concluido', 'acento/caixa';
  ASSERT public.fn_pm_status_canonico('  Aprovado ') = 'aprovado', 'espaços nas pontas';
  ASSERT public.fn_pm_status_canonico('Em Aprovação') = 'aguardando_aprovacao', 'acento + espaço';
  ASSERT public.fn_pm_status_canonico(NULL) = 'desconhecido', 'nulo';
  ASSERT public.fn_pm_status_canonico('') = 'desconhecido', 'vazio';
  ASSERT public.fn_pm_status_canonico('xpto_inexistente') = 'desconhecido', 'não mapeado';
  -- nunca devolve valor fora do vocabulário canônico
  ASSERT (SELECT bool_and(public.fn_pm_status_canonico(v) = ANY (ARRAY[
            'rascunho','novo','em_andamento','aguardando_aprovacao','aprovado','recusado','concluido','cancelado','desconhecido']))
          FROM (VALUES ('rascunho'),('novo'),('ativo'),('publicado'),('qualquer_coisa')) t(v)), 'vocabulário fechado';
END $teste$;
