-- P&M · tela 108 (Previsão de estouro) · requisito db94c1ef — a parte "entregas × contratado".
-- Complementa a projeção pelo ritmo de horas (fn_pm_projecao_ritmo, já na main) com a segunda lente
-- do requisito: por item de contrato, as entregas já feitas × as contratadas no período, projetando
-- se vai cumprir, ficar em RISCO de não entregar, ou ESTOURAR o contratado — "alerta antes de ultrapassar".
--
-- Função de LEITURA PURA (RD-38): não cria/altera tabela nem linha existente; só LÊ contratos, itens e jobs.
-- 100% aditiva. Escopo por company_id (mesmo guard de fn_pm_projecao_ritmo). Fronteira financeira preservada
-- (não grava nada). Reaproveita exatamente a mesma regra de "realizado" de fn_pm_contratado_realizado
-- (job casado ao item por serviço/tipo e, para mensal, pela competência), sem duplicar tela.
-- Também semeia as chaves de ajuda "?" (RD-95) do bloco novo.
-- Code: aud8claudeps.

CREATE OR REPLACE FUNCTION public.fn_pm_entregas_contratado(p_company_id uuid, p_mes date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_lista jsonb; v_resumo jsonb; v_mes date;
BEGIN
  -- Guarda de empresa (mesmo padrão de fn_pm_projecao_ritmo): usuário logado só vê a própria empresa.
  IF auth.uid() IS NOT NULL AND NOT public.is_admin()
     AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  v_mes := COALESCE(p_mes, date_trunc('month', current_date)::date);

  WITH esc AS (
    SELECT v_mes AS mes_inicio,
           (v_mes + interval '1 month' - interval '1 day')::date AS mes_fim
  ),
  itens AS (
    SELECT ci.id AS item_id, ci.contrato_id, ct.cliente_id,
           COALESCE(cli.nome_fantasia, cli.nome, 'Cliente') AS cliente_nome,
           ci.tipo_servico, ci.servico_id, sv.nome AS servico_nome,
           ci.unidade, ci.periodicidade,
           COALESCE(ci.quantidade_contratada, 0) AS contratado,
           (lower(COALESCE(ci.periodicidade, 'mensal'))
              NOT IN ('unico','único','projeto','sob_demanda','sob demanda')) AS is_mensal
      FROM public.agency_contrato_itens ci
      JOIN public.agency_contratos ct ON ct.id = ci.contrato_id
      LEFT JOIN public.agency_clientes cli ON cli.id = ct.cliente_id
      LEFT JOIN public.agency_servico sv ON sv.id = ci.servico_id
     WHERE ci.company_id = p_company_id
  ),
  realizado AS (
    SELECT i.item_id, count(j.id) AS qtd
      FROM itens i
      LEFT JOIN public.agency_jobs j
        ON j.contrato_id = i.contrato_id
       AND j.company_id = p_company_id
       AND j.excluido_em IS NULL
       AND ((i.servico_id IS NOT NULL AND j.servico_id = i.servico_id)
         OR (i.servico_id IS NULL AND j.tipo = i.tipo_servico))
       AND (NOT i.is_mensal
         OR date_trunc('month', COALESCE(j.data_entrega, j.data_prazo, j.data_inicio))
              = (SELECT mes_inicio FROM esc))
     GROUP BY i.item_id
  ),
  calc AS (
    SELECT i.*, COALESCE(r.qtd, 0)::int AS realizado,
           (SELECT mes_inicio FROM esc) AS mes_inicio,
           (SELECT mes_fim FROM esc) AS mes_fim,
           ((SELECT mes_fim FROM esc) - (SELECT mes_inicio FROM esc) + 1) AS dias_periodo,
           GREATEST(LEAST(current_date, (SELECT mes_fim FROM esc)) - (SELECT mes_inicio FROM esc) + 1, 1) AS dias_decorridos,
           GREATEST((SELECT mes_fim FROM esc) - current_date, 0) AS dias_restantes
      FROM itens i LEFT JOIN realizado r ON r.item_id = i.item_id
  ),
  proj AS (
    SELECT c.*,
           CASE WHEN c.is_mensal AND c.dias_decorridos > 0 AND c.realizado > 0
                THEN round(c.realizado::numeric / c.dias_decorridos, 2) END AS ritmo_dia,
           CASE WHEN c.is_mensal AND c.dias_decorridos > 0 AND c.realizado > 0
                THEN CEIL(c.realizado::numeric / c.dias_decorridos * c.dias_periodo)::int
                ELSE c.realizado END AS projetado_fim,
           (c.contratado - c.realizado) AS saldo,
           CASE WHEN c.contratado > 0 THEN round(c.realizado * 100.0 / c.contratado, 0) END AS pct,
           (c.dias_decorridos::numeric / NULLIF(c.dias_periodo, 0)) AS pct_tempo
      FROM calc c
  ),
  classif AS (
    SELECT p.*,
           CASE
             WHEN p.realizado > p.contratado THEN 'estourado'
             WHEN p.is_mensal AND p.projetado_fim > p.contratado THEN 'vai_estourar'
             WHEN p.is_mensal AND p.projetado_fim < p.contratado AND p.pct_tempo >= 0.5 THEN 'risco'
             ELSE 'no_prazo'
           END AS situacao
      FROM proj p
  )
  SELECT jsonb_agg(jsonb_build_object(
           'item_id', item_id,
           'contrato_id', contrato_id,
           'cliente_nome', cliente_nome,
           'servico', COALESCE(servico_nome, tipo_servico, '(serviço)'),
           'unidade', unidade,
           'periodicidade', COALESCE(periodicidade, 'mensal'),
           'contratado', contratado,
           'realizado', realizado,
           'projetado_fim', projetado_fim,
           'saldo', saldo,
           'pct', pct,
           'ritmo_dia', ritmo_dia,
           'dias_restantes', dias_restantes,
           'situacao', situacao,
           'alerta_ultrapassar', (situacao IN ('estourado','vai_estourar')),
           'rota', '/dashboard/pm/contratado-realizado')
           ORDER BY CASE situacao WHEN 'estourado' THEN 1 WHEN 'vai_estourar' THEN 2
                                  WHEN 'risco' THEN 3 ELSE 4 END,
                    (realizado - contratado) DESC)
    INTO v_lista
    FROM classif;

  v_lista := COALESCE(v_lista, '[]'::jsonb);

  SELECT jsonb_build_object(
           'total',        jsonb_array_length(v_lista),
           'estourado',    (SELECT count(*) FROM jsonb_array_elements(v_lista) e WHERE e->>'situacao' = 'estourado'),
           'vai_estourar', (SELECT count(*) FROM jsonb_array_elements(v_lista) e WHERE e->>'situacao' = 'vai_estourar'),
           'risco',        (SELECT count(*) FROM jsonb_array_elements(v_lista) e WHERE e->>'situacao' = 'risco'),
           'no_prazo',     (SELECT count(*) FROM jsonb_array_elements(v_lista) e WHERE e->>'situacao' = 'no_prazo'),
           'alertas',      (SELECT count(*) FROM jsonb_array_elements(v_lista) e WHERE (e->>'alerta_ultrapassar')::boolean))
    INTO v_resumo;

  RETURN jsonb_build_object('ok', true, 'gerado_em', now(), 'mes', v_mes, 'resumo', v_resumo, 'itens', v_lista);
END $function$;

-- Guarda estática (check-fn-guards): SECURITY DEFINER exige REVOKE explícito de anon/PUBLIC no ledger.
REVOKE ALL ON FUNCTION public.fn_pm_entregas_contratado(uuid, date) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_entregas_contratado(uuid, date) TO authenticated, service_role;

-- Ajuda "?" (RD-95) do bloco "Entregas × contratado" da tela 108. Aditivo e idempotente.
insert into public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
values
  ('pm.ia_preditiva.ec', '/dashboard/pm/ia-preditiva', 'Entregas × contratado', 'Entregas × contratado',
   'Não se preenche: é calculado. Por item de contrato, compara as entregas já feitas no mês com as contratadas e projeta o fim do mês pelo ritmo de entregas.',
   'Avisa ANTES de ultrapassar o contratado (entregar de graça, perder margem) ou de ficar abaixo do combinado (risco de SLA).',
   '3 itens, 1 vai estourar e 1 em risco.',
   'Confundir com a projeção por horas (logo acima): aqui o ritmo é de ENTREGAS; lá é de HORAS.',
   'pm', 40, 1, 'publicado'),
  ('pm.ia_preditiva.ec_cliente', '/dashboard/pm/ia-preditiva', 'Entregas × contratado', 'Cliente',
   'Não se preenche: é o cliente do contrato. Clique em Abrir para ver o quadro completo de contratado × realizado.',
   'Identifica de quem é o contrato cujas entregas estão sendo acompanhadas.',
   'Cliente Demonstração', 'Procurar aqui clientes sem contrato: só aparecem itens de contrato.',
   'pm', 41, 1, 'publicado'),
  ('pm.ia_preditiva.ec_servico', '/dashboard/pm/ia-preditiva', 'Entregas × contratado', 'Serviço',
   'Não se preenche: é o serviço/entrega contratado (ex.: posts, artes, vídeos).',
   'Diz qual entrega está sendo medida contra o contrato.',
   'Posts para redes sociais', 'Esperar um serviço quando o item só tem tipo: aparece o tipo da entrega.',
   'pm', 42, 1, 'publicado'),
  ('pm.ia_preditiva.ec_contratado', '/dashboard/pm/ia-preditiva', 'Entregas × contratado', 'Contratado',
   'Não se preenche: é a quantidade contratada no período (do item de contrato).',
   'É a referência: a projeção compara as entregas previstas com esta quantidade.',
   '8 posts/mês', 'Somar itens de serviços diferentes: cada linha é um serviço do contrato.',
   'pm', 43, 1, 'publicado'),
  ('pm.ia_preditiva.ec_realizado', '/dashboard/pm/ia-preditiva', 'Entregas × contratado', 'Realizado',
   'Não se preenche: é calculado. Entregas (jobs) já feitas no mês para este item de contrato.',
   'Mostra quanto do contratado já foi entregue até hoje.',
   '5 de 8', 'Contar jobs de outro mês: para serviço mensal, só o mês selecionado entra.',
   'pm', 44, 1, 'publicado'),
  ('pm.ia_preditiva.ec_projetado', '/dashboard/pm/ia-preditiva', 'Entregas × contratado', 'Previsão fim do mês',
   'Não se preenche: é calculado. Entregas previstas para o fim do mês se o ritmo atual continuar (entregas feitas ÷ dias decorridos × dias do mês).',
   'Antecipa se vai sobrar (ultrapassar o contratado) ou faltar entrega no fim do mês.',
   '10 (contratado era 8 → vai estourar)', 'Ler como certeza: é estimativa pelo ritmo; se o ritmo mudar, a previsão muda.',
   'pm', 45, 1, 'publicado'),
  ('pm.ia_preditiva.ec_situacao', '/dashboard/pm/ia-preditiva', 'Entregas × contratado', 'Situação',
   'Não se preenche: é calculado. No prazo (previsão bate o contratado), Risco (previsão fica abaixo com metade do mês já passado), Vai estourar (previsão passa do contratado) ou Estourado (já passou).',
   'Semáforo da entrega: aja primeiro no que vai estourar/estourado; depois no que está em risco.',
   'Vai estourar (vermelho), Risco (amarelo), No prazo (verde)',
   'Ignorar "Vai estourar": entregar além do contratado sem renegociar derruba a margem.',
   'pm', 46, 1, 'publicado')
on conflict (chave) do update set
  rota = excluded.rota, grupo = excluded.grupo, rotulo = excluded.rotulo,
  o_que_preencher = excluded.o_que_preencher, para_que_serve = excluded.para_que_serve,
  exemplo = excluded.exemplo, erro_comum = excluded.erro_comum,
  vertical = excluded.vertical, ordem = excluded.ordem, versao = excluded.versao, status = excluded.status;
