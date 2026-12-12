-- P&M · tela 118 Campanhas · req c454ac85 (fatia 2c): ligar os FEES (contratos recorrentes) à campanha.
-- Jobs, PIs e planejamentos já entram na campanha (fatias anteriores). Esta fatia liga os CONTRATOS
-- (o fee recorrente da agência, agency_contratos.fee_mensal) a uma campanha, fechando o "ligando jobs, PIs,
-- fees e planejamentos" do requisito.
--
-- DECISÃO SOBRE A DUPLA CONTAGEM COM valor_job (pedido do Eng. Chefe · rodada 67):
--   O fee é a receita recorrente (retainer); o valor_job é a receita avulsa (projeto cobrado por job).
--   Na DEMO P&M (RD-38): dos 81 jobs, 21 têm valor_job = 0 — são os jobs COBERTOS pelo fee (entregues
--   dentro do retainer, não cobrados à parte); os outros 60 têm valor_job > 0 (avulsos). Ou seja, o fee e
--   o valor_job são conjuntos DISJUNTOS de receita: o job coberto pelo fee entra com valor_job = 0, então
--   somar o fee NÃO duplica a receita dos jobs.
--
--   NESTA FATIA (2c-i) o fee entra como INFORMAÇÃO ligada à campanha (n_contratos e fee_mensal_vinculado),
--   NÃO somado ainda a receita/resultado. Dobrar o fee_mensal no resultado da campanha exige a regra de
--   ATRIBUIÇÃO POR PERÍODO (fee_mensal × meses de sobreposição entre a vigência do contrato e a janela da
--   campanha) — uma conta de dinheiro com data; fica para a fatia 2c-ii, com a regra escrita e provada.
--   Aqui não se chuta a conta: liga o fee, mostra o valor mensal ligado, e deixa receita/resultado intactos.
--
-- Mudança ADITIVA e não-regressiva: coluna anulável nova, sem backfill (nasce NULL em todos os contratos),
-- então o gatilho NÃO dispara durante o deploy (lição da #8406/#8246). A ligação é feita pelo usuário no
-- modal "Ligar" da tela de Campanhas.

-- 1) Coluna de ligação do contrato (fee) à campanha ------------------------------------------------------
ALTER TABLE public.agency_contratos
  ADD COLUMN IF NOT EXISTS campanha_id uuid
    REFERENCES public.agency_campanhas(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_agency_contratos_campanha
  ON public.agency_contratos (campanha_id)
  WHERE campanha_id IS NOT NULL;

COMMENT ON COLUMN public.agency_contratos.campanha_id IS
  'req c454ac85: campanha (agency_campanhas) à qual este contrato/fee está ligado. Anulável; validado pelo gatilho trg_agency_contrato_campanha_guard (mesma empresa, campanha não excluída).';

-- 2) Guarda: a campanha ligada tem de ser da MESMA empresa e não excluída (bloqueia vínculo cruzado por API
--    direta; roda antes da RLS). Só valida quando campanha_id está preenchido e mudou — nunca varre tabela.
CREATE OR REPLACE FUNCTION public.trg_agency_contrato_campanha_guard()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF NEW.campanha_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.campanha_id IS DISTINCT FROM OLD.campanha_id) THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.agency_campanhas ac
       WHERE ac.id = NEW.campanha_id
         AND ac.company_id = NEW.company_id
         AND ac.excluido_em IS NULL
    ) THEN
      RAISE EXCEPTION 'Campanha inválida para este contrato (precisa ser uma campanha ativa da mesma empresa).'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $function$;

DROP TRIGGER IF EXISTS trg_agency_contrato_campanha_guard ON public.agency_contratos;
CREATE TRIGGER trg_agency_contrato_campanha_guard
  BEFORE INSERT OR UPDATE OF campanha_id ON public.agency_contratos
  FOR EACH ROW EXECUTE FUNCTION public.trg_agency_contrato_campanha_guard();

-- 3) RPCs de ligar/desligar o contrato (fee) na campanha — mesmo padrão de fn_agency_campanha_vincular_job.
CREATE OR REPLACE FUNCTION public.fn_agency_campanha_vincular_contrato(p_campanha_id uuid, p_contrato_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_company uuid;
BEGIN
  SELECT company_id INTO v_company FROM agency_campanhas WHERE id = p_campanha_id AND excluido_em IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'campanha_nao_encontrada'); END IF;
  IF NOT (v_company IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF NOT EXISTS (SELECT 1 FROM agency_contratos WHERE id = p_contrato_id AND company_id = v_company) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'contrato_invalido'); END IF;

  UPDATE agency_contratos SET campanha_id = p_campanha_id, atualizado_em = now()
   WHERE id = p_contrato_id AND company_id = v_company;
  RETURN jsonb_build_object('ok', true);
END $function$;

CREATE OR REPLACE FUNCTION public.fn_agency_campanha_desvincular_contrato(p_contrato_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_company uuid;
BEGIN
  SELECT company_id INTO v_company FROM agency_contratos WHERE id = p_contrato_id;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'contrato_nao_encontrado'); END IF;
  IF NOT (v_company IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;

  UPDATE agency_contratos SET campanha_id = NULL, atualizado_em = now()
   WHERE id = p_contrato_id AND company_id = v_company;
  RETURN jsonb_build_object('ok', true);
END $function$;

-- 4) Rollup da campanha ganha n_contratos e fee_mensal_vinculado (INFORMATIVO; receita/custo/resultado
--    ficam EXATAMENTE como antes — o fee não entra no resultado nesta fatia, ver cabeçalho).
CREATE OR REPLACE FUNCTION public.fn_agency_campanhas_rollup(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_arr jsonb;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;

  SELECT COALESCE(jsonb_agg(row_to_json(t)::jsonb ORDER BY t.inicio DESC NULLS LAST, t.nome), '[]'::jsonb)
    INTO v_arr
  FROM (
    SELECT c.id, c.nome, c.cliente_id, c.inicio, c.fim, c.status, c.objetivo, c.contato, c.responsavel_id,
           COALESCE(NULLIF(btrim(ru.full_name), ''), ru.email)        AS responsavel_nome,
           COALESCE(c.orcamento, 0)                                   AS orcamento,
           cl.nome                                                    AS cliente_nome,
           COALESCE(j.n_jobs, 0)                                      AS n_jobs,
           COALESCE(pi.n_pis, 0)                                      AS n_pis,
           COALESCE(pl.n_planejamentos, 0)                            AS n_planejamentos,
           COALESCE(ct.n_contratos, 0)                                AS n_contratos,
           COALESCE(ct.fee_mensal_vinculado, 0)                       AS fee_mensal_vinculado,
           COALESCE(pi.pi_comissao, 0)                                AS pi_comissao,
           COALESCE(j.receita, 0) + COALESCE(pi.pi_comissao, 0)       AS receita,
           COALESCE(j.custo, 0)                                       AS custo,
           (COALESCE(j.receita, 0) + COALESCE(pi.pi_comissao, 0))
             - COALESCE(j.custo, 0)                                   AS resultado,
           COALESCE(j.horas_estimadas, 0)                             AS horas_estimadas,
           COALESCE(j.horas_realizadas, 0)                            AS horas_realizadas
    FROM agency_campanhas c
    LEFT JOIN agency_clientes cl ON cl.id = c.cliente_id
    LEFT JOIN users ru ON ru.id = c.responsavel_id
    LEFT JOIN LATERAL (
      SELECT count(*)                                              AS n_jobs,
             sum(COALESCE(jb.valor_job, 0))                        AS receita,
             sum(COALESCE(jb.custo_real, jb.custo_estimado, 0))    AS custo,
             sum(COALESCE(jb.horas_estimadas, 0))                  AS horas_estimadas,
             sum(COALESCE(jb.horas_realizadas, 0))                 AS horas_realizadas
      FROM agency_jobs jb
      WHERE jb.campanha_id = c.id AND jb.company_id = c.company_id AND jb.excluido_em IS NULL
    ) j ON true
    LEFT JOIN LATERAL (
      SELECT count(*)                                              AS n_pis,
             sum(COALESCE(p.valor_comissao, 0))                    AS pi_comissao
      FROM agency_pi p
      WHERE p.campanha_id = c.id AND p.company_id = c.company_id AND p.excluido_em IS NULL
    ) pi ON true
    LEFT JOIN LATERAL (
      SELECT count(*)                                              AS n_planejamentos
      FROM agency_planejamentos pp
      WHERE pp.campanha_id = c.id AND pp.company_id = c.company_id AND pp.excluido_em IS NULL
    ) pl ON true
    LEFT JOIN LATERAL (
      -- fees (contratos recorrentes) ligados à campanha: contagem e soma do fee mensal (informativo).
      SELECT count(*)                                              AS n_contratos,
             sum(COALESCE(k.fee_mensal, 0))                        AS fee_mensal_vinculado
      FROM agency_contratos k
      WHERE k.campanha_id = c.id AND k.company_id = c.company_id
    ) ct ON true
    WHERE c.company_id = p_company_id AND c.excluido_em IS NULL
  ) t;

  RETURN jsonb_build_object('ok', true, 'campanhas', v_arr);
END $function$;

-- ACL (check_fn_guards): fora de anon/PUBLIC; execução só por authenticated/service_role.
REVOKE ALL ON FUNCTION public.fn_agency_campanha_vincular_contrato(uuid, uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_agency_campanha_vincular_contrato(uuid, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_agency_campanha_desvincular_contrato(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_agency_campanha_desvincular_contrato(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_agency_campanhas_rollup(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_agency_campanhas_rollup(uuid) TO authenticated, service_role;

-- 5) Ajuda da nova coluna da tela 118 (RD-95).
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES (
  'pm.campanhas.col_contratos',
  '/dashboard/pm/campanhas',
  'P&M',
  'Fees (contratos) da campanha',
  'Não se preenche aqui — é a quantidade de contratos recorrentes (fees) ligados a esta campanha e a soma do fee mensal deles. Ligue pelo botão "Ligar" da campanha.',
  'Mostra o fee recorrente que sustenta a campanha, ao lado dos jobs, PIs e planejamentos, para ver tudo o que está sob a campanha num lugar só.',
  '· 2 contratos (R$ 7.500/mês de fee ligado à campanha).',
  'Esperar que o fee mensal entre no resultado da campanha nesta tela — por ora ele é informativo; a receita e o custo vêm dos jobs e PIs. O job coberto pelo fee entra com valor R$ 0, então o fee e o valor dos jobs não se somam em dobro.',
  'pm',
  1,
  'publicado'
)
ON CONFLICT (chave) DO UPDATE SET
  rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo,
  erro_comum = EXCLUDED.erro_comum,
  atualizado_em = now();
