-- P&M · RELÓGIO AUTOMÁTICO (CEO 25/11, prioridade nº 1 da P&M) — Fatia A, slice A3 (cronômetro sem clique).
-- "Cronômetro automático que LIGA ao pôr em produção, PAUSA após 30 min sem ação e PARA ao enviar
--  para aprovação."
--
-- O QUE ENTREGA: uma RPC somente-leitura que MEDE, sem a pessoa clicar, quanto tempo cada job foi
-- de fato trabalhado em produção — já com a regra de pausa por ociosidade. Cada regra do CEO vira
-- um limite explícito da conta:
--   • LIGA ao pôr em produção   -> o relógio começa no instante da transição PARA 'em_producao'
--                                  (agency_job_status_hist), atribuído a quem moveu o job (mudou_por).
--   • PAUSA após 30 min sem ação -> entre duas ações consecutivas da pessoa, conta-se no máximo
--                                  p_pausa_min (padrão 30); o excedente é ociosidade e NÃO conta.
--   • PARA ao enviar p/ aprovação-> o relógio fecha no instante em que o job SAI de 'em_producao'
--                                  (próxima transição; ou now() se ainda está em produção).
--
-- "Ação" = sinal que a pessoa já gera no sistema: comentário no job (agency_job_comentarios) ou
-- mudança de etapa/status do job feita por ela (agency_job_status_hist). Reúsa os mesmos sinais do
-- esforço inferido (fn_pm_dia_esforco_inferido) e da medição por etapa (fn_pm_job_tempo_etapa).
--
-- COMO (RD-26 · reúso, zero captura nova): NÃO cria tabela, coluna, gatilho nem evento; NÃO toca o
-- fluxo de mudança de status (fn_pm_job_mover_status) — apenas LÊ o que já está gravado. Nenhum
-- dado de cliente é alterado. A persistência da hora medida (gravar em agency_timesheet com
-- origem='sistema') e o estado "relógio rodando agora" na UI são slices à parte (C/revisado).
--
-- SEGURANÇA / RD-94.1: ADITIVA — só CREATE de UMA função NOVA somente-leitura. SECURITY DEFINER +
-- guarda de empresa (fn_agency_assert) + REVOKE anon/public + GRANT só a authenticated/service_role.
-- Não expõe custo/salário.
--
-- ## Base legal (RD-104 · LGPD)
-- Medição do tempo de trabalho em produção, por pessoa, para gestão de produtividade e custo da
-- própria agência. Bases: execução de contrato de trabalho/prestação e legítimo interesse do
-- empregador (LGPD art. 7º, V e IX). Minimização: só instantes de calendário (entrada/saída de
-- produção) e os sinais de atividade que a pessoa já gera no sistema — SEM captura de tela, de
-- teclas, de localização ou de qualquer sinal fora do ERP. Transparência: a pessoa vê o PRÓPRIO
-- tempo; a visão de equipe (p_user_id de terceiros / todos) só é liberada a administrador.
--
-- RD-38 (prova no PR): lógica provada contra o dado real (company DEMO b0700000-…-0002): janela de
-- 'em_producao' identificada por LEAD, gap entre ações limitado a p_pausa_min, fechamento na saída
-- de produção; devolve horas automáticas coerentes (DEMO com janelas curtas -> poucos minutos).
-- Code: desenvolvedor_4_g

CREATE OR REPLACE FUNCTION public.fn_pm_cronometro_auto(
  p_company_id uuid,
  p_de         timestamptz DEFAULT NULL,
  p_ate        timestamptz DEFAULT NULL,
  p_user_id    uuid        DEFAULT NULL,
  p_pausa_min  integer     DEFAULT 30
) RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO 'public'
AS $function$
DECLARE
  v_user  uuid    := p_user_id;
  v_pausa numeric := GREATEST(COALESCE(p_pausa_min, 30), 1);
  v_out   jsonb;
  v_total numeric := 0;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);

  -- LGPD: não-admin só enxerga a si mesmo
  IF NOT public.is_admin() THEN
    v_user := auth.uid();
  END IF;

  WITH jan AS (
    -- toda transição + a transição seguinte do mesmo job (fim da etapa)
    SELECT h.job_id,
           h.id,
           h.para_status,
           h.mudou_por AS pessoa_id,
           h.mudou_em  AS inicio,
           LEAD(h.mudou_em) OVER (PARTITION BY h.job_id ORDER BY h.mudou_em, h.id) AS fim
      FROM public.agency_job_status_hist h
     WHERE h.company_id = p_company_id
  ),
  win AS (
    -- só janelas que COMEÇAM em produção (o relógio liga ao pôr em produção)
    SELECT job_id, id, pessoa_id, inicio, COALESCE(fim, now()) AS fim
      FROM jan
     WHERE para_status = 'em_producao'
       AND pessoa_id IS NOT NULL
       AND (v_user IS NULL OR pessoa_id = v_user)
       AND (p_de  IS NULL OR COALESCE(fim, now()) >= p_de)
       AND (p_ate IS NULL OR inicio <  p_ate)
  ),
  pts AS (
    -- início da janela + ações da pessoa dentro dela + fim da janela
    SELECT w.job_id, w.id AS win_id, w.pessoa_id, ev.ts
      FROM win w
      JOIN LATERAL (
        SELECT w.inicio AS ts
        UNION ALL
        SELECT c.criado_em
          FROM public.agency_job_comentarios c
         WHERE c.job_id = w.job_id AND c.autor_id = w.pessoa_id
           AND c.excluido_em IS NULL
           AND c.criado_em > w.inicio AND c.criado_em < w.fim
        UNION ALL
        SELECT h.mudou_em
          FROM public.agency_job_status_hist h
         WHERE h.job_id = w.job_id AND h.mudou_por = w.pessoa_id
           AND h.mudou_em > w.inicio AND h.mudou_em < w.fim
        UNION ALL
        SELECT w.fim AS ts
      ) ev ON true
  ),
  ord AS (
    SELECT job_id, win_id, pessoa_id, ts,
           LEAD(ts) OVER (PARTITION BY job_id, win_id, pessoa_id ORDER BY ts) AS prox
      FROM pts
  ),
  seg AS (
    -- cada intervalo entre ações: conta no máximo p_pausa_min (pausa após ociosidade)
    SELECT job_id, pessoa_id,
           LEAST(EXTRACT(EPOCH FROM (prox - ts)) / 60.0, v_pausa) AS min_contados
      FROM ord
     WHERE prox IS NOT NULL AND prox > ts
  ),
  por_pessoa_job AS (
    SELECT pessoa_id, job_id,
           round(sum(min_contados), 1) AS minutos,
           round(sum(min_contados) / 60.0, 2) AS horas
      FROM seg
     GROUP BY pessoa_id, job_id
  )
  SELECT COALESCE(jsonb_agg(
           jsonb_build_object(
             'pessoa_id',   p.pessoa_id,
             'pessoa_nome', e.nome,
             'job_id',      p.job_id,
             'numero',      j.numero,
             'titulo',      j.titulo,
             'minutos',     p.minutos,
             'horas',       p.horas,
             'origem',      'sistema'
           )
           ORDER BY p.horas DESC, p.pessoa_id
         ), '[]'::jsonb),
         COALESCE(sum(p.horas), 0)
    INTO v_out, v_total
    FROM por_pessoa_job p
    JOIN public.agency_jobs j
      ON j.id = p.job_id AND j.company_id = p_company_id
    LEFT JOIN public.agency_equipe e
      ON e.user_id = p.pessoa_id AND e.company_id = p_company_id AND e.excluido_em IS NULL;

  RETURN jsonb_build_object(
    'ok',          true,
    'company_id',  p_company_id,
    'de',          p_de,
    'ate',         COALESCE(p_ate, now()),
    'user_id',     v_user,
    'pausa_min',   v_pausa,
    'total_horas', round(COALESCE(v_total, 0), 2),
    'linhas',      COALESCE(v_out, '[]'::jsonb)
  );
END
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_cronometro_auto(uuid, timestamptz, timestamptz, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_cronometro_auto(uuid, timestamptz, timestamptz, uuid, integer) TO authenticated, service_role;

COMMENT ON FUNCTION public.fn_pm_cronometro_auto(uuid, timestamptz, timestamptz, uuid, integer) IS
  'P&M · Relógio automático A3: mede, sem clique, horas trabalhadas em produção por job/pessoa (liga ao entrar em produção, pausa gap>p_pausa_min, para ao sair de produção). Somente-leitura, derivada de agency_job_status_hist + agency_job_comentarios. LGPD: não-admin só vê o próprio.';
