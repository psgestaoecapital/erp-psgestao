-- P&M · tela 105 (/dashboard/pm/equipe) + tela 114 (margem) — DEMO-SEED de FOLHA para a DEMO P&M
-- (b0700000-0000-4000-a000-000000000002). PDCA aud8 29/11 (gap secundário P2 da #6568 / task 142ab27b).
--
-- PROBLEMA (RD-38, provado no banco 29/11, company b0700000-…-002):
--   • agency_equipe ativos = 4 ([BOT] Designer, [BOT] Social Media, Assistente PS, Gilberto);
--   • folha_competencia da empresa = 0 linhas (max(competencia) IS NULL).
-- Como fn_pm_equipe_folha_sugestao retorna cedo quando max(folha_competencia.competencia) IS NULL, a
-- sugestão "a folha de MM/AAAA indica R$ X/h" (custo/hora REAL — diferencial da Z2, base da margem/tela 114)
-- fica VAZIA para os 4 membros e o aud8 segue em "dado não bate". O campo manual de custo/hora continua
-- funcionando (não é regressão); falta só a folha demonstrável.
--
-- SOLUÇÃO (aditiva, idempotente, SÓ-DEMO, DURÁVEL): estende a MESMA fn_demo_seed_pm_margem — que o
-- fn_demo_reset já chama (reset-safe) — para semear, no mês corrente, uma folha_competencia coerente
-- para cada membro ATIVO da agency_equipe, com o NOME idêntico (o casamento de fn_pm_equipe_folha_sugestao
-- é por nome normalizado; não há ponte de CPF). total_geral = custo_hora digitado × 1,15 × 220 → o ramo
-- "so_folha" de fn_rh_quadro_base devolve custo_hora = total_geral/220 (horas_mes padrão), levemente acima
-- do valor digitado, tornando o diferencial "custo/hora da folha" visível e reauditável.
--
-- PROVA RD-38 (BEGIN/ROLLBACK, 29/11) — após o seed, a sugestão aparece para os 4, todos únicos:
--   [BOT] Designer → 57,50 · [BOT] Social Media → 46,00 · Assistente PS → 51,75 · Gilberto → 138,00.
--
-- SEGURANÇA: trava dupla (p_company_id = id da DEMO P&M E companies.is_demo IS TRUE); SECURITY DEFINER,
-- roda por service_role no fn_demo_reset (sem auth.uid()); NÃO toca dado de cliente nem empresa real;
-- folha fictícia numa empresa de demonstração (LGPD RD-69 — dado da DEMO). matrículas 90001+ (faixa DEMO,
-- sem colisão com folha/ponto reais). Idempotente por (company_id, matricula, competencia).
-- RD-100: nenhum nome de sistema de terceiros. Code: code-desenvolvedor-3.
--
-- Função reproduzida EXATAMENTE a partir da versão VIVA (pg_get_functiondef, RD-38/AGENTS.md), com APENAS
-- o bloco (E) acrescentado antes do RETURN, a variável v_folha e o RETURN estendido.

CREATE OR REPLACE FUNCTION public.fn_demo_seed_pm_margem(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
-- ci-sem-guarda: fn_demo_seed_pm_margem — só a empresa de demonstração fixa da P&M (is_demo); sem GRANT a usuário, roda pelo fn_demo_reset (service_role)
DECLARE
  v_demo uuid := 'b0700000-0000-4000-a000-000000000002';
  v_jobs int := 0; v_fees int := 0; v_lig int := 0; v_novo int := 0; v_folha int := 0; r record;
BEGIN
  IF p_company_id IS DISTINCT FROM v_demo
     OR NOT EXISTS (SELECT 1 FROM companies WHERE id = p_company_id AND is_demo IS TRUE) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'so_demo_pm');
  END IF;

  -- (A) serviço + valor + custo estimado nos jobs ativos sem valor (janela da tela: 1000 mais recentes).
  --     catálogo humano (sem [BOT]); valor = base ±20%; custo = 35–70% do valor → margem variada p/ o semáforo.
  WITH svc AS (
    SELECT row_number() OVER (ORDER BY m.nome) - 1 AS idx, s.id, m.base
    FROM (VALUES ('Post feed',180),('Carrossel',350),('Stories',120),('Reels',900),
                 ('Banner para site',250),('Folder',400),('Landing page',1500),('Vídeo institucional',2500)) m(nome,base)
    JOIN agency_servico s ON s.company_id = v_demo AND s.nome = m.nome
  ), n AS (SELECT count(*) c FROM svc),
  alvo AS (
    SELECT j.id, abs(hashtext(j.id::text)) h
    FROM agency_jobs j
    WHERE j.company_id = v_demo AND j.excluido_em IS NULL AND coalesce(j.valor_job, 0) = 0
    ORDER BY j.created_at DESC NULLS LAST
    LIMIT 1000
  ),
  pick AS (SELECT a.id, a.h, s.id svc_id, s.base FROM alvo a CROSS JOIN n JOIN svc s ON s.idx = (a.h % n.c))
  UPDATE agency_jobs j
     SET servico_id     = COALESCE(j.servico_id, p.svc_id),
         valor_job      = round((p.base * (0.80 + (p.h % 41)/100.0))::numeric, 2),
         custo_estimado = round((p.base * (0.80 + (p.h % 41)/100.0) * (0.35 + ((p.h/7) % 36)/100.0))::numeric, 2)
    FROM pick p WHERE j.id = p.id;
  GET DIAGNOSTICS v_jobs = ROW_COUNT;

  -- (B) fees (agency_contratos) para 4 clientes com job, por NOME (estável entre resets). Idempotente por observacoes.
  FOR r IN
    SELECT cl.id cli, v.fee
    FROM (VALUES ('Pet Amigo',2500),('Café Serra Azul',3200),('Clínica Sorriso Vale',3500),('Academia Pulso',1800)) v(nome, fee)
    JOIN agency_clientes cl ON cl.company_id = v_demo AND cl.nome = v.nome
  LOOP
    IF NOT EXISTS (SELECT 1 FROM agency_contratos WHERE company_id = v_demo AND cliente_id = r.cli AND observacoes = 'demo-margem') THEN
      INSERT INTO agency_contratos (company_id, cliente_id, tipo, fee_mensal, dia_vencimento, data_inicio, status, documentacao_ok, observacoes)
      VALUES (v_demo, r.cli, 'recorrente', r.fee, 10,
              (date_trunc('month', now() AT TIME ZONE 'America/Sao_Paulo') - interval '3 months')::date,
              'ativo', true, 'demo-margem');
      v_fees := v_fees + 1;
    END IF;
  END LOOP;

  -- (C) liga os jobs ativos (já irrigados) dos clientes de fee ao respectivo fee; os demais ficam "avulso".
  WITH fee AS (SELECT cliente_id, id FROM agency_contratos WHERE company_id = v_demo AND observacoes = 'demo-margem')
  UPDATE agency_jobs j
     SET fee_id = f.id, contrato_id = COALESCE(j.contrato_id, f.id)
    FROM fee f
   WHERE j.company_id = v_demo AND j.excluido_em IS NULL AND j.fee_id IS NULL
     AND j.cliente_id = f.cliente_id AND coalesce(j.valor_job, 0) > 0;
  GET DIAGNOSTICS v_lig = ROW_COUNT;

  -- (D) 1 contrato recorrente NOVO no mês corrente → o Hub Comercial mostra "Novos contratos (mês)" com dado real.
  --     Idempotente pelo marcador 'demo-novo-mes'; a data_inicio se mantém no mês corrente a cada reset (autorrefresca).
  IF NOT EXISTS (SELECT 1 FROM agency_contratos WHERE company_id = v_demo AND observacoes = 'demo-novo-mes') THEN
    INSERT INTO agency_contratos (company_id, cliente_id, tipo, fee_mensal, dia_vencimento, data_inicio, status, documentacao_ok, observacoes)
    SELECT v_demo, cl.id, 'recorrente', 2800, 10,
           date_trunc('month', now() AT TIME ZONE 'America/Sao_Paulo')::date, 'ativo', true, 'demo-novo-mes'
    FROM agency_clientes cl
    WHERE cl.company_id = v_demo
      AND NOT EXISTS (SELECT 1 FROM agency_contratos c WHERE c.company_id = v_demo AND c.cliente_id = cl.id)
    ORDER BY cl.nome NULLS LAST, cl.id
    LIMIT 1;
    GET DIAGNOSTICS v_novo = ROW_COUNT;
  ELSE
    UPDATE agency_contratos
       SET data_inicio = date_trunc('month', now() AT TIME ZONE 'America/Sao_Paulo')::date
     WHERE company_id = v_demo AND observacoes = 'demo-novo-mes'
       AND data_inicio < date_trunc('month', now() AT TIME ZONE 'America/Sao_Paulo')::date;
    GET DIAGNOSTICS v_novo = ROW_COUNT;
  END IF;

  -- (E) FOLHA demonstrável para a sugestão de custo/hora REAL (fn_pm_equipe_folha_sugestao / tela 105 Equipe).
  --     Casamento por NOME normalizado (não há CPF na agency_equipe). Competência = mês corrente (autorrefresca
  --     a cada reset). total_geral = custo_hora digitado × 1,15 × 220 → fn_rh_quadro_base devolve custo_hora =
  --     total_geral/220 (horas_mes padrão) > 0, levemente acima do digitado → o diferencial "folha" fica visível.
  --     Matrículas 90001+ (faixa DEMO, sem colisão com folha/ponto reais). Idempotente por (company,matricula,competencia).
  WITH membros AS (
    SELECT e.nome,
           90000 + (row_number() OVER (ORDER BY e.nome))::int AS matricula,
           round((COALESCE(e.custo_hora, 50) * 1.15) * 220.0, 2) AS total_geral
    FROM agency_equipe e
    WHERE e.company_id = v_demo AND e.excluido_em IS NULL AND e.ativo IS TRUE
  )
  INSERT INTO folha_competencia (company_id, matricula, competencia, nome, total_geral, remuneracao, raw)
  SELECT v_demo, m.matricula,
         date_trunc('month', now() AT TIME ZONE 'America/Sao_Paulo')::date,
         m.nome, m.total_geral, round(m.total_geral / 1.3835, 2),
         jsonb_build_object('origem', 'demo-seed-pm-margem', 'folha_demo', true)
  FROM membros m
  ON CONFLICT (company_id, matricula, competencia) DO UPDATE
    SET nome = EXCLUDED.nome, total_geral = EXCLUDED.total_geral,
        remuneracao = EXCLUDED.remuneracao, raw = EXCLUDED.raw;
  GET DIAGNOSTICS v_folha = ROW_COUNT;

  RETURN jsonb_build_object('ok', true, 'jobs_irrigados', v_jobs, 'fees', v_fees,
                            'jobs_ligados_fee', v_lig, 'novo_mes', v_novo, 'folha_membros', v_folha);
END $function$;

-- Guarda de superfície (check:fn-guards · revoke_anon): seed de DEMO roda só pelo fn_demo_reset
-- (service_role). Sem rota pública; ACL viva = {postgres, service_role}. Reafirma explicitamente.
REVOKE ALL ON FUNCTION public.fn_demo_seed_pm_margem(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_demo_seed_pm_margem(uuid) TO service_role;
