-- P&M · Pauta — filtro por ATENDIMENTO (chamado #12648, CEO 01/12). ADITIVA: CREATE OR REPLACE a partir do corpo
-- VIVO de fn__pauta_filtrar, acrescentando SÓ (1) o filtro p_filtros->'atendimentos' (array de uuid, restringe a
-- j.atendimento_id = ANY) com o valor especial "__sem__" (atendimento_id IS NULL, para achar o que ainda não foi
-- atribuído) e (2) o atalho "Meus" passar a trazer também os jobs em que a pessoa é o ATENDIMENTO (não só o
-- responsável). Retorno continua SETOF agency_jobs (atendimento_id já é coluna; a tela resolve o nome). Nenhum
-- backfill em empresa real — a Pdois preenche nos próprios jobs.
CREATE OR REPLACE FUNCTION public.fn__pauta_filtrar(p_company_id uuid, p_filtros jsonb DEFAULT '{}'::jsonb)
 RETURNS SETOF agency_jobs
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH f AS (SELECT COALESCE(p_filtros, '{}'::jsonb) f, (now() AT TIME ZONE 'America/Sao_Paulo')::date hoje)
  SELECT j.*
    FROM public.agency_jobs j
    LEFT JOIN public.agency_clientes c ON c.id = j.cliente_id
    CROSS JOIN f
   WHERE j.company_id = p_company_id
     AND (CASE WHEN COALESCE((f.f->>'lixeira')::boolean, false) THEN j.excluido_em IS NOT NULL ELSE j.excluido_em IS NULL END)
     AND (NOT (f.f ? 'clientes')     OR j.cliente_id::text     IN (SELECT jsonb_array_elements_text(f.f->'clientes')))
     AND (NOT (f.f ? 'responsaveis') OR j.responsavel_id::text IN (SELECT jsonb_array_elements_text(f.f->'responsaveis')))
     -- filtro por ATENDIMENTO (#12648): uuids na lista OU o valor especial "__sem__" = sem atendimento atribuído
     AND (NOT (f.f ? 'atendimentos') OR j.atendimento_id::text IN (SELECT jsonb_array_elements_text(f.f->'atendimentos'))
                                      OR ((f.f->'atendimentos') @> '["__sem__"]'::jsonb AND j.atendimento_id IS NULL))
     AND (NOT (f.f ? 'grupos')       OR c.grupo_id::text       IN (SELECT jsonb_array_elements_text(f.f->'grupos')))
     AND (NOT (f.f ? 'campanhas')    OR j.campanha_id::text    IN (SELECT jsonb_array_elements_text(f.f->'campanhas')))
     AND (NOT (f.f ? 'fees')         OR j.fee_id::text         IN (SELECT jsonb_array_elements_text(f.f->'fees'))
                                     OR j.contrato_id::text    IN (SELECT jsonb_array_elements_text(f.f->'fees')))
     AND (NOT (f.f ? 'servicos')     OR j.servico_id::text     IN (SELECT jsonb_array_elements_text(f.f->'servicos')))
     AND (NOT (f.f ? 'situacao_cliente') OR c.status           IN (SELECT jsonb_array_elements_text(f.f->'situacao_cliente')))
     AND (NOT (f.f ? 'titulo') OR j.titulo ILIKE '%' || (f.f->>'titulo') || '%')
     AND (NOT (f.f ? 'codigo') OR j.numero::text ILIKE '%' || regexp_replace(f.f->>'codigo', '[A-Za-z]+$', '') || '%')
     AND (NOT (f.f ? 'aguardando') OR ((f.f->>'aguardando')::boolean = (j.status = 'aguardando')))
     AND (NOT (f.f ? 'aguardando_de') OR j.aguardando_de IN (SELECT jsonb_array_elements_text(f.f->'aguardando_de')))
     AND (NOT (f.f ? 'data_de')  OR (CASE f.f->>'data_tipo' WHEN 'criacao' THEN j.created_at::date WHEN 'entrega' THEN j.data_entrega::date
                                       WHEN 'conclusao' THEN j.data_entrega::date ELSE j.data_prazo::date END) >= (f.f->>'data_de')::date)
     AND (NOT (f.f ? 'data_ate') OR (CASE f.f->>'data_tipo' WHEN 'criacao' THEN j.created_at::date WHEN 'entrega' THEN j.data_entrega::date
                                       WHEN 'conclusao' THEN j.data_entrega::date ELSE j.data_prazo::date END) <= (f.f->>'data_ate')::date)
     AND (CASE f.f->>'atalho'
            -- "Meus": responsável OU atendimento (#12648) — quem é o atendimento do job também o vê em "Meus"
            WHEN 'meus' THEN (j.responsavel_id = auth.uid() OR j.atendimento_id = auth.uid())
            WHEN 'atrasados' THEN j.data_prazo::date < f.hoje AND j.status NOT IN ('concluida', 'publicado')
            WHEN 'hoje' THEN j.data_prazo::date = f.hoje
            WHEN 'esperando_cliente' THEN j.status = 'aguardando' AND j.aguardando_de = 'cliente'
            WHEN 'estourando_escopo' THEN EXISTS (
                   SELECT 1 FROM public.agency_contrato_itens i
                    WHERE i.contrato_id = j.contrato_id AND i.servico_id = j.servico_id
                      AND i.ajustes_limite IS NOT NULL AND j.rodada_ajuste > i.ajustes_limite)
            -- margem: só quem pode ver dinheiro; para os demais o atalho não filtra nada por valor (devolve vazio)
            WHEN 'margem_negativa' THEN public.fn_pm_pode_ver_margem(p_company_id)
                   AND COALESCE(j.valor_job, 0) > 0 AND COALESCE(j.custo_real, j.custo_estimado, 0) > j.valor_job
            ELSE true END)
$function$;

-- Ajuda "?" do novo seletor da Pauta (RD-95).
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status) VALUES
 ('pm.pauta.filtro.atendimento', '/dashboard/pm/pauta', 'Filtros', 'Filtrar por atendimento',
  'Escolha uma ou mais pessoas de atendimento para ver só os jobs sob a conta delas.',
  'Mostra a pauta por quem cuida da conta do cliente (o atendimento), separado do responsável pela execução.',
  'Ana (atendimento) → só os jobs das contas da Ana.',
  'Use "Sem atendimento" para achar os jobs que ainda não têm atendimento definido.', 'pm', 30, 'publicado')
ON CONFLICT (chave) DO NOTHING;
