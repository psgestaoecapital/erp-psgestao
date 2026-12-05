-- P&M · tela 115 "Produtividade da equipe (meta +50%)" · trilha 6 — req 0326f4bb (essencial).
-- Painel de produtividade: ENTREGAS PONDERADAS (peso por tipo de peça, calibrado pelas HORAS REAIS)
-- ÷ horas, com LINHA DE BASE de 4 semanas e META +50%, mais as ALAVANCAS (retrabalho, espera do
-- cliente, administrativo). Decisão do Eng. Chefe (02/12 09h UTC): próxima fatia da trilha 6.
--
-- Peso de cada tipo de peça = média de horas REAIS por job entregue daquele tipo ÷ média geral
-- (calibração company-wide até a data final). Assim uma entrega "pesada" (ex.: vídeo) vale mais que
-- uma "leve" (ex.: post), e a produtividade = horas-equivalentes entregues por hora trabalhada.
-- Sem base de horas para um tipo → peso 1 (a entrega conta como uma unidade).
--
-- NÃO duplica fn_pm_produtividade_pessoa (produtividade POR PESSOA, LGPD por linha, painel 5×): esta é a
-- visão AGREGADA da equipe com ponderação por esforço e comparação com a base/meta — nenhum dado
-- individual de pessoa, salário ou custo é exposto.
--
-- 100% aditiva (RD-38): cria só a função nova e as chaves de ajuda; não toca tabela nem linha
-- existente. Leitura pura (STABLE). Escopo por company_id (mesmo guard de fn_pm_produtividade_pessoa).
-- Semeia o "?" (RD-95) e o erro diz o motivo (regra do CEO 01/12). Code: aud8claudeps.

CREATE OR REPLACE FUNCTION public.fn_pm_produtividade_ponderada(
  p_company_id uuid,
  p_desde      date DEFAULT NULL,
  p_ate        date DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ate  date := COALESCE(p_ate, current_date);
  v_de   date := COALESCE(p_desde, COALESCE(p_ate, current_date) - 27);  -- padrão: últimas 4 semanas
  v_dias int;
  v_de_base  date;
  v_ate_base date;
  v_eu   uuid := auth.uid();

  v_pond_atual numeric; v_pond_base  numeric;
  v_ent_atual  int;     v_ent_base   int;
  v_horas_atual numeric; v_horas_base numeric;
  v_h_admin numeric; v_h_retrab numeric; v_espera int;

  v_prod_atual numeric; v_prod_base numeric; v_meta numeric; v_atingido numeric;
  v_com_base boolean; v_mensagem text;

  fmt3 constant text := 'FM999990.000';
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'Informe a empresa (company_id).' USING ERRCODE = '22023';
  END IF;

  -- Guarda de empresa (fail-closed): usuário logado só vê a própria empresa.
  IF v_eu IS NOT NULL AND NOT public.is_admin()
     AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  IF v_de > v_ate THEN
    RAISE EXCEPTION 'A data inicial não pode ser depois da data final.' USING ERRCODE = '22023';
  END IF;

  v_dias     := (v_ate - v_de) + 1;
  v_ate_base := v_de - 1;
  v_de_base  := v_de - v_dias;           -- janela anterior do MESMO tamanho (base de 4 semanas no padrão)

  WITH cal AS (                           -- calibração: horas reais por job ENTREGUE até a data final
    SELECT COALESCE(j.tipo, '(sem tipo)') AS tipo,
           COALESCE((SELECT sum(t.horas) FROM public.agency_timesheet t
                       WHERE t.job_id = j.id AND t.excluido_em IS NULL
                         AND t.origem IN ('manual','confirmada')), 0) AS horas
      FROM public.agency_jobs j
     WHERE j.company_id = p_company_id AND j.excluido_em IS NULL
       AND j.status IN ('concluida','publicado')
       AND j.data_entrega IS NOT NULL AND j.data_entrega <= v_ate
  ),
  avg_geral AS (SELECT avg(horas) AS a FROM cal WHERE horas > 0),
  peso AS (                               -- peso(tipo) = média de horas do tipo ÷ média geral (default 1)
    SELECT c.tipo,
           COALESCE((avg(c.horas) FILTER (WHERE c.horas > 0))
                    / NULLIF((SELECT a FROM avg_geral), 0), 1) AS peso
      FROM cal c GROUP BY c.tipo
  ),
  ent AS (                                -- entregas por tipo nas duas janelas (atual e base)
    SELECT COALESCE(j.tipo, '(sem tipo)') AS tipo,
           count(*) FILTER (WHERE j.data_entrega BETWEEN v_de AND v_ate)           AS n_atual,
           count(*) FILTER (WHERE j.data_entrega BETWEEN v_de_base AND v_ate_base) AS n_base
      FROM public.agency_jobs j
     WHERE j.company_id = p_company_id AND j.excluido_em IS NULL
       AND j.status IN ('concluida','publicado')
       AND j.data_entrega BETWEEN v_de_base AND v_ate
     GROUP BY 1
  ),
  pondq AS (
    SELECT COALESCE(sum(ent.n_atual * peso.peso), 0) AS pa,
           COALESCE(sum(ent.n_base  * peso.peso), 0) AS pb,
           COALESCE(sum(ent.n_atual), 0)             AS na,
           COALESCE(sum(ent.n_base),  0)             AS nb
      FROM ent LEFT JOIN peso ON peso.tipo = ent.tipo
  ),
  hrq AS (                                -- horas reais e alavancas por hora, nas duas janelas
    SELECT COALESCE(sum(t.horas) FILTER (WHERE t.data BETWEEN v_de AND v_ate), 0)           AS ha,
           COALESCE(sum(t.horas) FILTER (WHERE t.data BETWEEN v_de_base AND v_ate_base), 0) AS hb,
           COALESCE(sum(t.horas) FILTER (
             WHERE t.data BETWEEN v_de AND v_ate
               AND j.cliente_id IS NULL AND j.contrato_id IS NULL AND j.proposta_id IS NULL), 0) AS h_admin,
           COALESCE(sum(t.horas) FILTER (
             WHERE t.data BETWEEN v_de AND v_ate
               AND COALESCE(j.rodada_ajuste, 0) >= 2), 0) AS h_retrab
      FROM public.agency_timesheet t
      JOIN public.agency_jobs j ON j.id = t.job_id
     WHERE t.company_id = p_company_id AND t.excluido_em IS NULL
       AND t.origem IN ('manual','confirmada')
       AND t.data BETWEEN v_de_base AND v_ate
  ),
  esq AS (                                -- espera do cliente: jobs ativos aguardando o cliente agora
    SELECT count(*) AS n FROM public.agency_jobs j
     WHERE j.company_id = p_company_id AND j.excluido_em IS NULL
       AND j.aguardando_de = 'cliente'
       AND j.status NOT IN ('concluida','publicado','cancelada')
  )
  SELECT pondq.pa, pondq.pb, pondq.na, pondq.nb,
         hrq.ha, hrq.hb, hrq.h_admin, hrq.h_retrab, esq.n
    INTO v_pond_atual, v_pond_base, v_ent_atual, v_ent_base,
         v_horas_atual, v_horas_base, v_h_admin, v_h_retrab, v_espera
    FROM pondq, hrq, esq;

  v_prod_atual := round(v_pond_atual / NULLIF(v_horas_atual, 0), 3);
  v_prod_base  := round(v_pond_base  / NULLIF(v_horas_base,  0), 3);
  v_com_base   := (v_horas_base > 0 AND v_pond_base > 0);
  v_meta       := CASE WHEN v_com_base THEN round(v_prod_base * 1.5, 3) END;
  v_atingido   := CASE WHEN v_com_base AND v_prod_atual IS NOT NULL
                       THEN round(v_prod_atual / NULLIF(v_prod_base, 0) * 100) END;

  v_mensagem := CASE
    WHEN v_prod_atual IS NULL THEN
      'Ainda sem horas lançadas no período: lance as horas da equipe para medir a produtividade.'
    WHEN NOT v_com_base THEN
      'Produtividade de ' || replace(trim(to_char(v_prod_atual, fmt3)), '.', ',') ||
      ' (entregas ponderadas por hora). Ainda sem base de 4 semanas para comparar com a meta.'
    WHEN v_prod_atual >= v_meta THEN
      'Produtividade de ' || replace(trim(to_char(v_prod_atual, fmt3)), '.', ',') ||
      ', ' || v_atingido || '% da base — na meta de +50% (' ||
      replace(trim(to_char(v_meta, fmt3)), '.', ',') || ').'
    ELSE
      'Produtividade de ' || replace(trim(to_char(v_prod_atual, fmt3)), '.', ',') ||
      ', ' || v_atingido || '% da base. A meta de +50% é ' ||
      replace(trim(to_char(v_meta, fmt3)), '.', ',') || ' por hora.'
  END;

  RETURN jsonb_build_object(
    'ok', true,
    'company_id', p_company_id,
    'periodo', jsonb_build_object('de', v_de, 'ate', v_ate, 'dias', v_dias),
    'base', jsonb_build_object('de', v_de_base, 'ate', v_ate_base),
    'horas', round(v_horas_atual, 1),
    'entregas', v_ent_atual,
    'entregas_ponderadas', round(v_pond_atual, 2),
    'produtividade', v_prod_atual,
    'base_horas', round(v_horas_base, 1),
    'base_entregas', v_ent_base,
    'base_entregas_ponderadas', round(v_pond_base, 2),
    'base_produtividade', v_prod_base,
    'com_base', v_com_base,
    'meta', v_meta,
    'atingido_pct', v_atingido,
    'alavancas', jsonb_build_object(
      'retrabalho_pct',    round(100 * v_h_retrab / NULLIF(v_horas_atual, 0), 1),
      'administrativo_pct', round(100 * v_h_admin  / NULLIF(v_horas_atual, 0), 1),
      'espera_cliente_jobs', v_espera
    ),
    'mensagem', v_mensagem
  );
END $function$;

-- Guarda estática (check-fn-guards): SECURITY DEFINER exige REVOKE explícito de anon/PUBLIC no ledger.
REVOKE ALL ON FUNCTION public.fn_pm_produtividade_ponderada(uuid, date, date) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_produtividade_ponderada(uuid, date, date) TO authenticated, service_role;

-- "?" (RD-95) do painel da tela 115. Chaves semeadas aqui para a fatia de UI entrar front-only.
insert into public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
values
  ('pm.produtividade.pond_painel', '/dashboard/pm/produtividade', 'Produtividade (meta +50%)', 'Produtividade ponderada',
   'Não se preenche: é calculado. Entregas ponderadas pelo esforço (peso por tipo de peça, calibrado pelas horas reais) divididas pelas horas trabalhadas no período.',
   'Mede quanto a equipe entrega por hora, dando mais peso às peças que custam mais horas — e compara com a base e a meta.',
   '0,045 entregas ponderadas por hora',
   'Comparar com a contagem simples de entregas: aqui cada entrega vale pelo esforço típico do tipo.',
   'pm', 70, 1, 'publicado'),
  ('pm.produtividade.pond_entregas', '/dashboard/pm/produtividade', 'Produtividade (meta +50%)', 'Entregas no período',
   'Não se preenche: é a contagem de jobs concluídos/publicados com data de entrega no período.',
   'Mostra o volume bruto de entregas, antes da ponderação por esforço.',
   '27 entregas', 'Esperar que bata com a ponderada: a ponderada pesa cada entrega pelo tipo.',
   'pm', 71, 1, 'publicado'),
  ('pm.produtividade.pond_horas', '/dashboard/pm/produtividade', 'Produtividade (meta +50%)', 'Horas trabalhadas',
   'Não se preenche: é a soma das horas reais lançadas (manuais/confirmadas) no período.',
   'É o divisor da produtividade: entregas ponderadas por hora.',
   '320 h', 'Incluir horas sugeridas pelo sistema: só horas de verdade contam.',
   'pm', 72, 1, 'publicado'),
  ('pm.produtividade.pond_base', '/dashboard/pm/produtividade', 'Produtividade (meta +50%)', 'Base (4 semanas)',
   'Não se preenche: é a mesma produtividade medida nas 4 semanas imediatamente anteriores ao período.',
   'É a referência do progresso: a meta é +50% sobre esta base.',
   '0,030 por hora', 'Ler como período atual: a base é o passado recente, não o agora.',
   'pm', 73, 1, 'publicado'),
  ('pm.produtividade.pond_meta', '/dashboard/pm/produtividade', 'Produtividade (meta +50%)', 'Meta +50%',
   'Não se preenche: é a base multiplicada por 1,5 (meta de +50% do CEO).',
   'É o alvo de produtividade por hora que o período precisa alcançar.',
   '0,045 por hora (base 0,030)', 'Cobrar a meta sem base: sem 4 semanas anteriores o painel avisa "sem base".',
   'pm', 74, 1, 'publicado'),
  ('pm.produtividade.alav_retrabalho', '/dashboard/pm/produtividade', 'Produtividade (meta +50%)', 'Retrabalho',
   'Não se preenche: é a fatia das horas do período gasta em jobs que entraram em 2ª rodada de ajuste ou mais.',
   'Alavanca de produtividade: quanto mais retrabalho, menos entrega por hora — ataque aqui primeiro.',
   '18% das horas', 'Confundir com ajuste normal: só a 2ª rodada em diante entra como retrabalho.',
   'pm', 75, 1, 'publicado'),
  ('pm.produtividade.alav_espera', '/dashboard/pm/produtividade', 'Produtividade (meta +50%)', 'Espera do cliente',
   'Não se preenche: é a contagem de jobs ativos parados aguardando o cliente agora.',
   'Alavanca: job parado no cliente não vira entrega — use para cobrar o cliente parado.',
   '3 jobs aguardando', 'Achar que são horas: aqui é o número de jobs parados no cliente.',
   'pm', 76, 1, 'publicado'),
  ('pm.produtividade.alav_admin', '/dashboard/pm/produtividade', 'Produtividade (meta +50%)', 'Administrativo',
   'Não se preenche: é a fatia das horas do período em jobs sem cliente/contrato/proposta (interno/administrativo).',
   'Alavanca: hora administrativa não é entrega ao cliente; reduzi-la aumenta a produtividade.',
   '12% das horas', 'Tratar como desperdício sempre: parte do administrativo é necessária — acompanhe a tendência.',
   'pm', 77, 1, 'publicado')
on conflict (chave) do update set
  rota = excluded.rota, grupo = excluded.grupo, rotulo = excluded.rotulo,
  o_que_preencher = excluded.o_que_preencher, para_que_serve = excluded.para_que_serve,
  exemplo = excluded.exemplo, erro_comum = excluded.erro_comum,
  vertical = excluded.vertical, ordem = excluded.ordem, versao = excluded.versao, status = excluded.status;
