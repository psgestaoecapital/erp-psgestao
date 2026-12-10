-- P&M · tela 118 Campanhas · req c454ac85 (fatia 2b): ligar PLANEJAMENTOS à campanha.
-- Hoje agency_planejamentos liga à campanha só por texto livre (coluna campanha). Esta fatia dá o
-- vínculo estruturado (campanha_id → agency_campanhas) para o planejamento entrar na visão por campanha
-- da tela 118 (contagem de planejamentos no rollup). Aditiva: coluna nova anulável, índice, guarda de
-- empresa no gatilho existente e backfill conservador por nome EXATO (idempotente). Não mexe em dinheiro
-- (planejamento é a pauta editorial, sem custo): o rollup ganha só a CONTAGEM de planejamentos.

-- 1) coluna de vínculo (anulável; some o vínculo se a campanha for excluída, sem apagar o planejamento)
ALTER TABLE public.agency_planejamentos
  ADD COLUMN IF NOT EXISTS campanha_id uuid REFERENCES public.agency_campanhas(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_agency_planejamentos_campanha
  ON public.agency_planejamentos (company_id, campanha_id) WHERE campanha_id IS NOT NULL;

-- 2) guarda no gatilho de validação (roda ANTES da RLS): campanha_id tem de ser campanha ativa DA MESMA empresa.
CREATE OR REPLACE FUNCTION public.trg_agency_planejamento_validar()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
-- Guarda de empresa logo no início: o gatilho roda ANTES da RLS (WITH CHECK) — sem ela, quem não é da empresa
-- saberia pela mensagem de duplicata que existe um planejamento daquele cliente/mês/campanha.
DECLARE v_meses text[] := ARRAY['janeiro','fevereiro','março','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'];
BEGIN
  PERFORM public.fn__guarda_empresa(NEW.company_id);
  NEW.mes := date_trunc('month', NEW.mes)::date;
  NEW.campanha := NULLIF(btrim(COALESCE(NEW.campanha, '')), '');
  NEW.titulo := btrim(COALESCE(NEW.titulo, ''));
  IF NOT EXISTS (SELECT 1 FROM erp_clientes c WHERE c.id = NEW.cliente_id AND c.company_id = NEW.company_id) THEN
    RAISE EXCEPTION 'O cliente escolhido não é do cadastro desta empresa.' USING ERRCODE = '23514';
  END IF;
  -- Vínculo com campanha cadastrada: só uma campanha ativa DESTA empresa (bloqueia vínculo cruzado por API direta).
  IF NEW.campanha_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM agency_campanhas ca
        WHERE ca.id = NEW.campanha_id AND ca.company_id = NEW.company_id AND ca.excluido_em IS NULL) THEN
    RAISE EXCEPTION 'A campanha escolhida não é desta empresa.' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.company_id IS DISTINCT FROM OLD.company_id THEN
      RAISE EXCEPTION 'A empresa do planejamento não pode mudar.' USING ERRCODE = '23514';
    END IF;
    IF NEW.cliente_id IS DISTINCT FROM OLD.cliente_id
       AND EXISTS (SELECT 1 FROM agency_posts p WHERE p.planejamento_id = NEW.id AND p.job_id IS NOT NULL) THEN
      RAISE EXCEPTION 'Este planejamento já tem posts que viraram job: o cliente não pode mudar.' USING ERRCODE = '23514';
    END IF;
    NEW.created_by := OLD.created_by; NEW.created_at := OLD.created_at; NEW.updated_at := now();
    IF NEW.excluido_em IS NOT NULL AND OLD.excluido_em IS NULL THEN NEW.excluido_por := auth.uid(); END IF;
    IF NEW.excluido_em IS NULL THEN NEW.excluido_por := NULL; END IF;
  ELSE
    NEW.created_by := COALESCE(auth.uid(), NEW.created_by);
    NEW.excluido_por := NULL;
  END IF;
  IF NEW.excluido_em IS NULL AND EXISTS (
       SELECT 1 FROM agency_planejamentos p
        WHERE p.company_id = NEW.company_id AND p.cliente_id = NEW.cliente_id AND p.mes = NEW.mes
          AND lower(COALESCE(p.campanha, '')) = lower(COALESCE(NEW.campanha, ''))
          AND p.excluido_em IS NULL AND p.id <> NEW.id) THEN
    RAISE EXCEPTION 'Já existe um planejamento deste cliente em % de % %. Use outra campanha ou abra o que já existe.',
      v_meses[extract(month FROM NEW.mes)::int], extract(year FROM NEW.mes)::int,
      CASE WHEN NEW.campanha IS NULL THEN 'sem campanha' ELSE format('com a campanha "%s"', NEW.campanha) END
      USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END $function$;

-- Gatilho SECURITY DEFINER (CREATE OR REPLACE reabre o padrão do Supabase): tranca anon/PUBLIC. O gatilho
-- continua disparando normalmente (não depende de EXECUTE do chamador), mas ninguém o chama por RPC.
REVOKE ALL ON FUNCTION public.trg_agency_planejamento_validar() FROM PUBLIC, anon;

-- 3) rollup da tela 118 ganha a CONTAGEM de planejamentos ligados (sem alterar receita/custo/resultado).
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
    WHERE c.company_id = p_company_id AND c.excluido_em IS NULL
  ) t;

  RETURN jsonb_build_object('ok', true, 'campanhas', v_arr);
END $function$;

-- CREATE OR REPLACE devolve os privilégios ao padrão do Supabase (anon/PUBLIC). Tranca de novo (RD-segurança).
REVOKE ALL ON FUNCTION public.fn_agency_campanhas_rollup(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_agency_campanhas_rollup(uuid) TO authenticated, service_role;

-- 4) Prova RD-38 SÓ-DEMO (is_demo): liga os planejamentos mensais do Café Serra Azul (cliente da DEMO P&M)
-- à campanha agência-wide "Campanha de Verão 2026", para a visão por campanha mostrar a contagem na tela 118.
-- Restrito à empresa DEMO (guarda is_demo + id b0700000-) e a ids b0cafe00- de catálogo DEMO; NÃO toca dado real.
-- Idempotente (só onde campanha_id é nulo). A campanha é agência-wide (cliente_id null), então aceita qualquer cliente.
UPDATE public.agency_planejamentos p
   SET campanha_id = 'b0cafe00-0000-4000-a000-000000000c18'
  FROM public.companies co
 WHERE p.company_id = 'b0700000-0000-4000-a000-000000000002'
   AND co.id = p.company_id AND co.is_demo = true
   AND p.cliente_id = '30817fc8-5762-4a33-b5d1-b2206575c416'
   AND p.excluido_em IS NULL
   AND p.campanha_id IS NULL
   AND EXISTS (SELECT 1 FROM public.agency_campanhas ca
               WHERE ca.id = 'b0cafe00-0000-4000-a000-000000000c18'
                 AND ca.company_id = p.company_id AND ca.excluido_em IS NULL);

-- 5) RD-95: ajuda da nova coluna "planejamentos" na tela 118 (aditiva, idempotente).
INSERT INTO public.erp_ajuda_campo (rota, chave, grupo, vertical, ordem, rotulo, status, versao, o_que_preencher, para_que_serve, exemplo, erro_comum)
SELECT '/dashboard/pm/campanhas','pm.campanhas.col_planejamentos','P&M','pm',1,'Planejamentos da campanha','publicado',1,
  'Não se preenche aqui — é a quantidade de planejamentos de conteúdo (pauta do mês) ligados a esta campanha.',
  'Mostra quantos planejamentos de conteúdo já estão sob a campanha, para ver a produção editorial junto dos jobs e PIs.',
  '· 3 planejamentos (três meses de pauta ligados à campanha).',
  'Esperar que entre no custo/resultado — o planejamento é a pauta editorial, sem valor financeiro; receita e custo vêm dos jobs e PIs.'
ON CONFLICT (chave) DO NOTHING;

-- Atualiza a ajuda do campo Campanha do planejamento (virou seleção da campanha cadastrada, não mais texto livre).
UPDATE public.erp_ajuda_campo SET
  o_que_preencher = 'Escolha a campanha cadastrada (tela Campanhas) à qual este planejamento pertence, ou deixe "sem campanha".',
  para_que_serve = 'Liga o planejamento à campanha para ele aparecer na visão por campanha (tela 118). Opcional.',
  exemplo = 'Campanha de Verão 2026; ou "sem campanha" para um mês avulso.',
  erro_comum = 'Deixar sem campanha quando o conteúdo faz parte de uma ação maior — a campanha fica sem a pauta ligada.',
  atualizado_em = now()
WHERE chave = 'pm.planejamento.campanha';
