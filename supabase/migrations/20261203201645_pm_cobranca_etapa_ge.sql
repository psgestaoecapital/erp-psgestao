-- P&M · Tela 16 · Cobrança por Etapa (requisito 9eaa98cd: "Cobrança vinculada à etapa/entrega")
-- Fronteira financeira (CEO/Eng. Chefe): a P&M NÃO grava financeiro direto — ela registra a cobrança
-- vinculada à ETAPA/ENTREGA do job e EMITE o evento; quem cria o TÍTULO A RECEBER é a Gestão Empresarial,
-- pela função canônica da GE fn_receber_criar_com_parcelas_v2 (a GE gateia pelo plano v15_gestao_empresarial_pro).
--
-- 100% ADITIVO: objeto NOVO (tabela + 3 RPCs + chaves de ajuda). Nada de UPDATE/DELETE/backfill em linhas
-- existentes. Não toca em agency_cobranca_lancamento (fee recorrente) nem em dado da Pdois. Registro só é
-- criado DEPOIS do merge (regra Pdois 00). RLS por company_id, REVOKE anon/PUBLIC, guarda de empresa nas RPCs.

-- 1) Tabela da cobrança por etapa (livro próprio; não mistura com o fee recorrente)
CREATE TABLE IF NOT EXISTS public.agency_cobranca_etapa (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL,
  job_id        uuid NOT NULL REFERENCES public.agency_jobs (id),
  job_etapa_id  uuid NOT NULL REFERENCES public.agency_job_etapa (id),
  cliente_id    uuid,                       -- agency_clientes.id (cliente P&M do job)
  descricao     text,
  valor         numeric NOT NULL CHECK (valor > 0),
  vencimento    date NOT NULL,
  competencia   date NOT NULL,              -- mês do vencimento (alinha os KPIs de período)
  status        text NOT NULL DEFAULT 'lancada'
                  CHECK (status IN ('lancada','enviada','paga','estornada')),
  receber_id    uuid,                       -- id do título a receber criado na GE (NULL quando não emitido)
  ge_estado     text NOT NULL DEFAULT 'pendente'
                  CHECK (ge_estado IN ('emitido','sem_modulo_ge','pendente')),
  lancado_em    timestamptz NOT NULL DEFAULT now(),
  lancado_por   uuid,
  estornado_em  timestamptz,
  estornado_por uuid,
  motivo_estorno text,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

-- uma cobrança viva (não estornada) por etapa — idempotência da emissão
CREATE UNIQUE INDEX IF NOT EXISTS agency_cobranca_etapa_uma_viva
  ON public.agency_cobranca_etapa (job_etapa_id) WHERE status <> 'estornada';
CREATE INDEX IF NOT EXISTS agency_cobranca_etapa_company_job
  ON public.agency_cobranca_etapa (company_id, job_id);
CREATE INDEX IF NOT EXISTS agency_cobranca_etapa_company_comp
  ON public.agency_cobranca_etapa (company_id, competencia);

-- RLS: leitura só da própria empresa; escrita só pelas RPCs SECURITY DEFINER (sem policy de INSERT/UPDATE/DELETE)
ALTER TABLE public.agency_cobranca_etapa ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agency_cobranca_etapa FROM anon;
REVOKE ALL ON public.agency_cobranca_etapa FROM PUBLIC;
GRANT SELECT ON public.agency_cobranca_etapa TO authenticated;
DROP POLICY IF EXISTS agency_cobranca_etapa_sel ON public.agency_cobranca_etapa;
CREATE POLICY agency_cobranca_etapa_sel ON public.agency_cobranca_etapa
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()));

-- 2) Emitir a cobrança da etapa → a GE cria o título a receber (por evento/fronteira)
CREATE OR REPLACE FUNCTION public.fn_agency_cobranca_etapa_gerar(
  p_company_id   uuid,
  p_job_etapa_id uuid,
  p_valor        numeric,
  p_vencimento   date,
  p_descricao    text DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_job     uuid; v_cli uuid; v_erp_cli uuid; v_cli_nome text; v_job_num text; v_job_tit text;
  v_id      uuid; v_receber jsonb; v_receber_id uuid; v_ge text; v_comp date; v_desc text;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);

  -- validações amigáveis (dizem POR QUE não salvou — regra do CEO 01/12 + RD-95 'f')
  IF p_valor IS NULL OR p_valor <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'valor_invalido', 'campo', 'valor'); END IF;
  IF p_vencimento IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'vencimento_obrigatorio', 'campo', 'vencimento'); END IF;

  -- a etapa precisa ser de um job da própria empresa
  SELECT e.job_id INTO v_job
    FROM public.agency_job_etapa e
   WHERE e.id = p_job_etapa_id AND e.company_id = p_company_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'etapa_invalida'); END IF;

  SELECT j.cliente_id, j.numero, j.titulo INTO v_cli, v_job_num, v_job_tit
    FROM public.agency_jobs j
   WHERE j.id = v_job AND j.company_id = p_company_id AND j.excluido_em IS NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'job_invalido'); END IF;

  -- cliente da GE (mestre) resolvido a partir do cliente P&M do job
  SELECT ac.erp_cliente_id, COALESCE(NULLIF(btrim(ac.nome_fantasia), ''), ac.nome)
    INTO v_erp_cli, v_cli_nome
    FROM public.agency_clientes ac
   WHERE ac.id = v_cli AND ac.company_id = p_company_id;
  IF v_erp_cli IS NULL THEN
    -- sem vínculo com a GE não há como a GE emitir o título — avisa o que fazer
    RETURN jsonb_build_object('ok', false, 'erro', 'cliente_sem_vinculo_ge'); END IF;

  -- idempotência: uma cobrança viva por etapa
  SELECT id INTO v_id FROM public.agency_cobranca_etapa
   WHERE job_etapa_id = p_job_etapa_id AND status <> 'estornada';
  IF v_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'id', v_id, 'ja_existia', true); END IF;

  v_comp := date_trunc('month', p_vencimento)::date;
  v_desc := COALESCE(NULLIF(btrim(p_descricao), ''),
                     format('P&M · %s · etapa', COALESCE(NULLIF(btrim(v_job_tit), ''), v_job_num, 'Job')));

  -- A GE cria o título a receber (função canônica da GE; gateia pelo plano da GE)
  v_ge := 'pendente'; v_receber_id := NULL;
  v_receber := public.fn_receber_criar_com_parcelas_v2(
    p_company_id   := p_company_id,
    p_cliente_id   := v_erp_cli,
    p_cliente_nome := COALESCE(v_cli_nome, 'Cliente'),
    p_descricao    := v_desc,
    p_data_emissao := now()::date,
    p_categoria    := 'P&M · Cobrança por etapa',
    p_parcelas     := jsonb_build_array(
                        jsonb_build_object('valor', p_valor, 'data_vencimento', p_vencimento))
  );
  IF COALESCE((v_receber->>'sem_plano')::boolean, false) THEN
    v_ge := 'sem_modulo_ge';                 -- empresa P&M sem o módulo de Gestão Empresarial
  ELSIF COALESCE((v_receber->>'sucesso')::boolean, false) THEN
    v_ge := 'emitido';
    v_receber_id := ((v_receber->'ids')->>0)::uuid;
  ELSE
    RETURN jsonb_build_object('ok', false, 'erro', COALESCE(v_receber->>'erro', 'falha_ge_receber'), 'origem', 'ge');
  END IF;

  INSERT INTO public.agency_cobranca_etapa
    (company_id, job_id, job_etapa_id, cliente_id, descricao, valor, vencimento, competencia,
     status, receber_id, ge_estado, lancado_por)
  VALUES
    (p_company_id, v_job, p_job_etapa_id, v_cli, NULLIF(btrim(p_descricao), ''), p_valor, p_vencimento, v_comp,
     'lancada', v_receber_id, v_ge, v_uid)
  RETURNING id INTO v_id;

  IF v_uid IS NOT NULL THEN
    INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
    VALUES (p_company_id, v_uid, COALESCE((SELECT email FROM users WHERE id = v_uid), ''),
            'agency_cobranca_etapa', v_id::text, 'cobranca_etapa_gerar', NULL,
            jsonb_build_object('job_etapa_id', p_job_etapa_id, 'valor', p_valor,
                               'vencimento', p_vencimento, 'ge', v_ge, 'receber_id', v_receber_id));
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'receber_id', v_receber_id, 'ge', v_ge);
END $$;

-- 3) Listar as cobranças por etapa (leitura, para a tela 16)
CREATE OR REPLACE FUNCTION public.fn_agency_cobranca_etapa_listar(
  p_company_id uuid,
  p_job_id     uuid DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE v jsonb;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);
  SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.lancado_em DESC), '[]'::jsonb) INTO v
    FROM (
      SELECT ce.id, ce.job_id, ce.job_etapa_id, ce.cliente_id, ce.descricao, ce.valor,
             ce.vencimento, ce.competencia, ce.status, ce.receber_id, ce.ge_estado,
             ce.lancado_em, ce.estornado_em, ce.motivo_estorno,
             e.nome AS etapa_nome, j.numero AS job_numero, j.titulo AS job_titulo,
             COALESCE(NULLIF(btrim(ac.nome_fantasia), ''), ac.nome) AS cliente_nome
        FROM public.agency_cobranca_etapa ce
        JOIN public.agency_job_etapa e ON e.id = ce.job_etapa_id
        JOIN public.agency_jobs j      ON j.id = ce.job_id
        LEFT JOIN public.agency_clientes ac ON ac.id = ce.cliente_id
       WHERE ce.company_id = p_company_id
         AND (p_job_id IS NULL OR ce.job_id = p_job_id)
    ) x;
  RETURN jsonb_build_object('ok', true, 'itens', v);
END $$;

-- 4) Estornar (RD-98: rastreável, soft). O título na GE, se emitido, é tratado na própria GE.
CREATE OR REPLACE FUNCTION public.fn_agency_cobranca_etapa_estornar(
  p_id     uuid,
  p_motivo text DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE v_uid uuid := auth.uid(); v_company uuid; v_status text;
BEGIN
  SELECT company_id, status INTO v_company, v_status
    FROM public.agency_cobranca_etapa WHERE id = p_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'cobranca_nao_encontrada'); END IF;
  PERFORM public.fn_agency_assert(v_company);
  IF v_status = 'estornada' THEN RETURN jsonb_build_object('ok', true, 'id', p_id, 'ja_estornada', true); END IF;

  UPDATE public.agency_cobranca_etapa
     SET status = 'estornada', estornado_em = now(), estornado_por = v_uid,
         motivo_estorno = NULLIF(btrim(p_motivo), ''), atualizado_em = now()
   WHERE id = p_id;

  IF v_uid IS NOT NULL THEN
    INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
    VALUES (v_company, v_uid, COALESCE((SELECT email FROM users WHERE id = v_uid), ''),
            'agency_cobranca_etapa', p_id::text, 'cobranca_etapa_estornar', NULL,
            jsonb_build_object('motivo', NULLIF(btrim(p_motivo), '')));
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', p_id);
END $$;

-- grants das RPCs: sem anon/PUBLIC; só usuário logado
REVOKE ALL ON FUNCTION public.fn_agency_cobranca_etapa_gerar(uuid, uuid, numeric, date, text) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_agency_cobranca_etapa_listar(uuid, uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_agency_cobranca_etapa_estornar(uuid, text) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_agency_cobranca_etapa_gerar(uuid, uuid, numeric, date, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_agency_cobranca_etapa_listar(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_agency_cobranca_etapa_estornar(uuid, text) TO authenticated;

-- 5) Ajuda "?" (RD-95) para os campos/ações da fatia de UI (tela 16), semeada aqui para a PR da tela usar
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('pm.cobranca.etapa_valor', '/dashboard/pm/cobranca', 'Cobrança por etapa', 'Valor da etapa',
  'O valor a cobrar do cliente por esta etapa/entrega do job.',
  'É o valor que vira o título a receber na Gestão Empresarial quando a cobrança da etapa é emitida.',
  'R$ 3.000,00 pela entrega da primeira fase do projeto.',
  'Deixar zerado ou negativo: o valor da etapa precisa ser maior que zero.', 'pm', 20, 1, 'publicado'),
 ('pm.cobranca.etapa_vencimento', '/dashboard/pm/cobranca', 'Cobrança por etapa', 'Vencimento',
  'A data em que o cliente deve pagar esta etapa.',
  'Define o vencimento do título a receber criado na Gestão Empresarial.',
  '10/01/2027.',
  'Deixar em branco: o vencimento é obrigatório para emitir a cobrança.', 'pm', 21, 1, 'publicado'),
 ('pm.cobranca.etapa_descricao', '/dashboard/pm/cobranca', 'Cobrança por etapa', 'Descrição',
  'Um texto curto que identifica a cobrança (opcional).',
  'Aparece no título a receber da Gestão Empresarial para o cliente reconhecer do que se trata.',
  'Entrega 1 — identidade visual.',
  'Se deixar vazio, a cobrança usa o nome do job e da etapa.', 'pm', 22, 1, 'publicado'),
 ('pm.cobranca.etapa_acao_gerar', '/dashboard/pm/cobranca', 'Cobrança por etapa', 'Emitir cobrança da etapa',
  'Emite a cobrança desta etapa; a Gestão Empresarial cria o título a receber do cliente.',
  'Liga a entrega do job ao financeiro sem a P&M lançar título direto — a GE é quem gera o título.',
  'Concluiu a entrega da etapa, informa valor e vencimento e clica em "Emitir cobrança da etapa".',
  'Empresa sem o módulo de Gestão Empresarial: a cobrança fica registrada na P&M e o título não é criado até ativar a GE.', 'pm', 23, 1, 'publicado'),
 ('pm.cobranca.etapa_lista', '/dashboard/pm/cobranca', 'Cobrança por etapa', 'Cobranças por etapa',
  'A lista das cobranças emitidas por etapa/entrega dos jobs da empresa.',
  'Acompanha o que já foi cobrado por etapa e se o título chegou à Gestão Empresarial.',
  'Cada linha mostra o job, a etapa, o valor, o vencimento e se o título foi emitido na GE.',
  'Não confundir com o fee recorrente (mensalidade) — este bloco é só a cobrança por etapa.', 'pm', 24, 1, 'publicado'),
 ('pm.cobranca.etapa_acao_estornar', '/dashboard/pm/cobranca', 'Cobrança por etapa', 'Estornar cobrança da etapa',
  'Estorna o registro da cobrança da etapa na P&M, com o motivo.',
  'Mantém o histórico (livro imutável, RD-98). O título já emitido na Gestão Empresarial é tratado na própria GE.',
  'Cobrança lançada por engano: estornar informando o motivo.',
  'O estorno aqui não cancela sozinho o título na GE — se ele foi emitido, cancele também na Gestão Empresarial.', 'pm', 25, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
