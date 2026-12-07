-- P&M · Tela 123 · Gestão de social media · SUGESTÃO DE MELHOR HORÁRIO (req b287bdb1)
-- Requisito literal do blueprint (tela 123, id b287bdb1-d40b-4300-bac5-b4e599801d5b):
--   "ref. mercado: Calendário de conteúdo com publicação multi-rede e sugestão de melhor horário."
-- O calendário multi-rede já existe (/dashboard/pm/calendario, agency_posts.redes + publicar_em). Esta fatia
-- entrega a SUGESTÃO DE MELHOR HORÁRIO por rede, de forma HONESTA (RD-38): com base no PRÓPRIO histórico de
-- publicações da agência (os horários/dia-da-semana que ela mais usa por rede, no fuso de São Paulo). Quando o
-- cliente conectar as métricas das redes (RD-42, Cofre), a mesma função pode passar a usar o engajamento real —
-- até lá, a base é o histórico e a tela diz isso ("com base no seu histórico de N publicações").
-- 100% ADITIVO: 1 função NOVA de leitura + 1 chave de ajuda NOVA. Não toca em linha/estrutura existente.
-- Segurança: SECURITY DEFINER com guarda de empresa (fn_agency_assert); só lê a PRÓPRIA empresa; REVOKE anon/PUBLIC.

-- Sugere, por rede, os horários (dia da semana + hora) que a agência mais usou, no fuso de São Paulo.
--   p_rede NULL  → todas as redes que a empresa já usou;  p_rede informado → só aquela rede.
--   p_cliente_id NULL → todos os clientes; informado → só os posts daquele cliente (da própria empresa).
--   p_top → quantas janelas por rede (1..10, padrão 3).
CREATE OR REPLACE FUNCTION public.fn_pm_melhor_horario(
  p_company_id uuid,
  p_rede       text DEFAULT NULL,
  p_cliente_id uuid DEFAULT NULL,
  p_top        int  DEFAULT 3
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_top   int := LEAST(GREATEST(COALESCE(p_top, 3), 1), 10);
  v_rede  text := NULLIF(btrim(p_rede), '');
  v_total int;
  v_rows  jsonb;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);

  -- base: posts vivos da empresa, com data e rede (o vínculo de cliente é validado pela própria empresa)
  WITH base AS (
    SELECT lower(btrim(r)) AS rede,
           (p.publicar_em AT TIME ZONE 'America/Sao_Paulo') AS ts_sp
      FROM public.agency_posts p
      CROSS JOIN LATERAL unnest(COALESCE(p.redes, ARRAY[]::text[])) AS r
     WHERE p.company_id = p_company_id
       AND p.excluido_em IS NULL
       AND p.publicar_em IS NOT NULL
       AND (p_cliente_id IS NULL OR p.cliente_id = p_cliente_id)
       AND (v_rede IS NULL OR lower(btrim(r)) = lower(v_rede))
       AND NULLIF(btrim(r), '') IS NOT NULL
  ),
  jan AS (
    SELECT rede,
           extract(dow  FROM ts_sp)::int AS dia_semana,   -- 0=domingo … 6=sábado
           extract(hour FROM ts_sp)::int AS hora,
           count(*) AS n
      FROM base
     GROUP BY 1, 2, 3
  ),
  ranqueado AS (
    SELECT rede, dia_semana, hora, n,
           row_number() OVER (PARTITION BY rede ORDER BY n DESC, hora ASC, dia_semana ASC) AS pos
      FROM jan
  )
  SELECT COALESCE(jsonb_object_agg(rede, janelas), '{}'::jsonb)
    INTO v_rows
  FROM (
    SELECT rede,
           jsonb_agg(jsonb_build_object('dia_semana', dia_semana, 'hora', hora, 'posts', n) ORDER BY pos) AS janelas
      FROM ranqueado
     WHERE pos <= v_top
     GROUP BY rede
  ) z;

  SELECT count(*) INTO v_total FROM base;

  RETURN jsonb_build_object(
    'ok', true,
    'base', 'historico',                 -- quando houver métrica conectada (RD-42), passa a 'engajamento'
    'total_posts', v_total,
    'por_rede', COALESCE(v_rows, '{}'::jsonb)
  );
END $$;

REVOKE ALL ON FUNCTION public.fn_pm_melhor_horario(uuid, text, uuid, int) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_melhor_horario(uuid, text, uuid, int) TO authenticated;

-- Ajuda "?" (RD-95) da sugestão de melhor horário, para a PR de tela usar.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('pm.calendario.melhor_horario', '/dashboard/pm/calendario', 'Calendário', 'Melhor horário',
  'Nada a preencher: é uma sugestão de quando publicar em cada rede, com base no seu histórico de publicações.',
  'Mostra os horários e dias da semana que a sua agência mais usou por rede, para você agendar na hora mais provável de alcance. Quando você conectar as métricas da rede, a sugestão passa a usar o engajamento real.',
  'Instagram: terça às 18h (com base nas suas últimas publicações).',
  'Com poucas publicações no histórico, a sugestão fica fraca; ela melhora conforme você publica mais (ou conecta as métricas da rede).',
  'pm', 1, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
