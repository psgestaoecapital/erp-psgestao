-- GE › Financeiro › Permutas V2 — FATIA 1: SÉRIE DE ÍNDICES (CEO 28/11, spec 6b771fcf, tag permutas).
-- A permuta indexada (fichário real da construtora) precisa de uma SÉRIE do índice setorial (INCC-M, CUB-SC, IGP-M,
-- IPCA): o número-índice de cada competência (mês). A FATIA 2 converte o contrato em UNIDADES do índice (R$ ÷ número da
-- data-base) e cada abatimento pela cotação do mês do pagamento. Esta fatia cria a fonte única desse número: tabela nova
-- indice_economico_serie (lançamento mensal com conferência), com TRAVA DE SANIDADE que bloqueia variação mensal fora da
-- faixa — mata o "19697,482" (lixo de fórmula apontado no fichário 1601).
-- RD-26: evolui o modelo de permutas (não recria). RD-38: nada de permuta/índice real existe hoje (auditado).
-- Aditivo, RLS por empresa, escrita só por RPC com guarda (fail-closed), REVOKE anon, soft-delete (RD-98).
--
-- ## Base legal (RD-104)
-- Correção monetária de contrato imobiliário por índice setorial: Lei 10.931/2004 art. 46 (atualização de obrigações do
-- incorporador por índice setorial, p.ex. INCC) e Lei 4.591/1964 (incorporação imobiliária). A série aqui é só o REGISTRO
-- do número-índice oficial por competência — não decide a fórmula do contrato (isso é cláusula contratual e vem na fatia 2).
-- Confirmar com o contador/jurídico antes do merge.

-- ── 1) indice_economico_serie: número-índice por competência, por empresa ───────────────────────────────────────
-- Company-scoped: cada empresa carrega a sua série (CUB-SC é regional; a carga automática de fonte oficial gratuita —
-- RD-42 — virá em fatia futura e pode popular por empresa). numero_indice é o VALOR do índice no mês (ex.: CUB-SC 2.950,34).
CREATE TABLE IF NOT EXISTS public.indice_economico_serie (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  indice         text NOT NULL CHECK (length(btrim(indice)) > 0),           -- 'INCC-M','CUB-SC','IGP-M','IPCA' ou livre
  competencia    date NOT NULL,                                             -- 1º dia do mês de referência
  numero_indice  numeric NOT NULL CHECK (numero_indice > 0),                -- número-índice (cotação do mês)
  fonte          text,                                                      -- 'FGV','Sinduscon-SC','IBGE','lançamento manual'…
  obs            text,
  carregado_por  uuid,
  criado_em      timestamptz NOT NULL DEFAULT now(),
  atualizado_em  timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz,
  deleted_by     uuid,
  delete_motivo  text
);
-- um número por empresa+índice+competência (ativo). O índice é normalizado (maiúsculo, sem espaços nas pontas) na trava.
CREATE UNIQUE INDEX IF NOT EXISTS ux_indice_serie_ativo
  ON public.indice_economico_serie (company_id, upper(btrim(indice)), competencia) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_indice_serie_company ON public.indice_economico_serie (company_id, indice) WHERE deleted_at IS NULL;

-- ── RLS: leitura por empresa; escrita só por RPC (SECURITY DEFINER com guarda). Fail-closed. ───────────────────
ALTER TABLE public.indice_economico_serie ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.indice_economico_serie FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS indice_serie_sel ON public.indice_economico_serie;
CREATE POLICY indice_serie_sel ON public.indice_economico_serie FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
GRANT SELECT ON public.indice_economico_serie TO authenticated;
GRANT ALL ON public.indice_economico_serie TO service_role;

-- faixa de sanidade da variação mensal (20% para cima/baixo). Índices setoriais mensais variam muito menos; acima disso
-- quase sempre é erro de digitação/fórmula (ex.: "19697,482" sobre um índice de ~2.950). O usuário pode forçar com conferência.
-- ── 2) fn_indice_serie_add: lança/confere um número-índice do mês, com trava de sanidade ──────────────────────
CREATE OR REPLACE FUNCTION public.fn_indice_serie_add(
  p_company_id uuid, p_indice text, p_competencia date, p_numero_indice numeric,
  p_fonte text DEFAULT NULL, p_obs text DEFAULT NULL, p_forcar boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_ind text := upper(btrim(COALESCE(p_indice,'')));
  v_comp date := date_trunc('month', p_competencia)::date;
  v_anterior numeric; v_ant_comp date; v_var numeric; v_id uuid; v_banda numeric := 0.20;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF v_ind = '' THEN RETURN jsonb_build_object('ok', false, 'erro', 'indice_obrigatorio'); END IF;
  IF p_competencia IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'competencia_obrigatoria'); END IF;
  IF p_numero_indice IS NULL OR p_numero_indice <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'numero_invalido'); END IF;
  -- já lançado nessa competência (ativo)?
  IF EXISTS (SELECT 1 FROM public.indice_economico_serie
             WHERE company_id = p_company_id AND upper(btrim(indice)) = v_ind
               AND competencia = v_comp AND deleted_at IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'competencia_ja_lancada'); END IF;
  -- trava de sanidade: compara com a competência ANTERIOR existente
  SELECT numero_indice, competencia INTO v_anterior, v_ant_comp
  FROM public.indice_economico_serie
  WHERE company_id = p_company_id AND upper(btrim(indice)) = v_ind
    AND competencia < v_comp AND deleted_at IS NULL
  ORDER BY competencia DESC LIMIT 1;
  IF v_anterior IS NOT NULL AND v_anterior > 0 THEN
    v_var := round((p_numero_indice / v_anterior - 1), 4);
    IF abs(v_var) > v_banda AND NOT p_forcar THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'variacao_fora_da_faixa',
        'variacao', v_var, 'anterior', v_anterior, 'competencia_anterior', v_ant_comp,
        'msg', format('Variação de %s%% sobre %s (%s). Fora da faixa de ±%s%%. Confira o número; se estiver certo, lance mesmo assim.',
          to_char(v_var*100,'FM999990D0'), to_char(v_anterior,'FM999990D00'), to_char(v_ant_comp,'MM/YYYY'), to_char(v_banda*100,'FM990')));
    END IF;
  END IF;
  INSERT INTO public.indice_economico_serie (company_id, indice, competencia, numero_indice, fonte, obs, carregado_por)
  VALUES (p_company_id, btrim(p_indice), v_comp, p_numero_indice, NULLIF(btrim(p_fonte),''), NULLIF(btrim(p_obs),''), auth.uid())
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'variacao', v_var);
END $function$;
REVOKE ALL ON FUNCTION public.fn_indice_serie_add(uuid, text, date, numeric, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_indice_serie_add(uuid, text, date, numeric, text, text, boolean) TO authenticated, service_role;

-- ── 3) fn_indice_serie_excluir: soft-delete rastreável (RD-98) ─────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_indice_serie_excluir(p_id uuid, p_motivo text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_company uuid;
BEGIN
  SELECT company_id INTO v_company FROM public.indice_economico_serie WHERE id = p_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_encontrado'); END IF;
  PERFORM public.fn__guarda_empresa(v_company);
  UPDATE public.indice_economico_serie
     SET deleted_at = now(), deleted_by = auth.uid(), delete_motivo = NULLIF(btrim(p_motivo),''), atualizado_em = now()
   WHERE id = p_id;
  RETURN jsonb_build_object('ok', true);
END $function$;
REVOKE ALL ON FUNCTION public.fn_indice_serie_excluir(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_indice_serie_excluir(uuid, text) TO authenticated, service_role;

-- ── 4) fn_indice_serie_indices: índices distintos da empresa (para o seletor) ──────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_indice_serie_indices(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_out jsonb;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  SELECT COALESCE(jsonb_agg(x ORDER BY x->>'indice'), '[]'::jsonb) INTO v_out FROM (
    SELECT jsonb_build_object(
      'indice', btrim(indice),
      'lancamentos', count(*),
      'ultima_competencia', max(competencia),
      'ultimo_numero', (array_agg(numero_indice ORDER BY competencia DESC))[1]
    ) AS x
    FROM public.indice_economico_serie
    WHERE company_id = p_company_id AND deleted_at IS NULL
    GROUP BY upper(btrim(indice)), btrim(indice)
  ) t;
  RETURN jsonb_build_object('ok', true, 'indices', v_out);
END $function$;
REVOKE ALL ON FUNCTION public.fn_indice_serie_indices(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_indice_serie_indices(uuid) TO authenticated, service_role;

-- ── 5) fn_indice_serie_listar: série de um índice, com variação mês a mês ───────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_indice_serie_listar(p_company_id uuid, p_indice text)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_out jsonb;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', id, 'competencia', competencia, 'numero_indice', numero_indice,
           'fonte', fonte, 'obs', obs,
           'variacao', CASE WHEN ant > 0 THEN round((numero_indice/ant - 1), 4) ELSE NULL END
         ) ORDER BY competencia DESC), '[]'::jsonb) INTO v_out
  FROM (
    SELECT id, competencia, numero_indice, fonte, obs,
           lag(numero_indice) OVER (ORDER BY competencia) AS ant
    FROM public.indice_economico_serie
    WHERE company_id = p_company_id AND upper(btrim(indice)) = upper(btrim(p_indice)) AND deleted_at IS NULL
  ) s;
  RETURN jsonb_build_object('ok', true, 'serie', v_out);
END $function$;
REVOKE ALL ON FUNCTION public.fn_indice_serie_listar(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_indice_serie_listar(uuid, text) TO authenticated, service_role;

-- ── 6) Ajuda "?" (RD-95) dos campos da gestão de séries de índice ──────────────────────────────────────────────
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('ge.permutas.indices.abrir','/dashboard/gestao-empresarial/permutas','Séries de índice','Índices',
   'Abre a gestão das séries de índice (INCC-M, CUB-SC, IGP-M, IPCA) usadas para corrigir as permutas.',
   'Guarda o número-índice de cada mês. A permuta indexada usa esse número para converter o contrato em unidades do índice.',
   'Abrir para lançar o CUB-SC de outubro antes de corrigir a permuta.',
   'Tentar corrigir a permuta sem ter lançado o índice do mês primeiro.',
   'gestao_empresarial',10,1,'publicado'),
  ('ge.permutas.indices.indice','/dashboard/gestao-empresarial/permutas','Séries de índice','Índice',
   'Escolha ou digite o índice: INCC-M, CUB-SC, IGP-M, IPCA ou outro usado no seu contrato.',
   'Separa uma série por índice. Cada permuta aponta para o índice do seu contrato.',
   'CUB-SC para contrato corrigido pelo custo da construção em Santa Catarina.',
   'Misturar dois índices na mesma série (ex.: lançar IGP-M dentro do CUB-SC).',
   'gestao_empresarial',20,1,'publicado'),
  ('ge.permutas.indices.competencia','/dashboard/gestao-empresarial/permutas','Séries de índice','Competência (mês)',
   'O mês de referência do número-índice (o sistema guarda sempre o 1º dia do mês).',
   'Organiza a série por mês e permite calcular a variação de um mês para o outro.',
   'Escolher 10/2026 para o índice de outubro.',
   'Lançar o número no mês errado e desalinhar a correção.',
   'gestao_empresarial',30,1,'publicado'),
  ('ge.permutas.indices.numero','/dashboard/gestao-empresarial/permutas','Séries de índice','Número-índice',
   'O valor do índice no mês, exatamente como a fonte oficial publicou.',
   'É o número que converte reais em unidades do índice (R$ ÷ número-índice) e vice-versa.',
   'CUB-SC de 2.950,34.',
   'Digitar um número fora de faixa (ex.: 19697) por erro — a trava de sanidade avisa.',
   'gestao_empresarial',40,1,'publicado'),
  ('ge.permutas.indices.fonte','/dashboard/gestao-empresarial/permutas','Séries de índice','Fonte',
   'De onde veio o número: FGV (INCC-M/IGP-M), Sinduscon (CUB), IBGE (IPCA) ou lançamento manual.',
   'Deixa rastro de onde o número saiu, para auditoria e conferência.',
   'Sinduscon-SC para o CUB-SC.',
   'Deixar sem fonte e depois não saber se o número foi conferido.',
   'gestao_empresarial',50,1,'publicado'),
  ('ge.permutas.indices.obs','/dashboard/gestao-empresarial/permutas','Séries de índice','Observação',
   'Uma nota livre sobre o lançamento (ex.: número provisório, revisado, conferido com a publicação).',
   'Registra o contexto do número para quem conferir depois.',
   '"Provisório — confirmar com a publicação oficial".',
   'Escrever o valor do índice aqui em vez do campo Número-índice.',
   'gestao_empresarial',60,1,'publicado'),
  ('ge.permutas.indices.variacao','/dashboard/gestao-empresarial/permutas','Séries de índice','Variação',
   'Mostra quanto o índice subiu ou caiu em relação ao mês anterior da série.',
   'Ajuda a perceber um número digitado errado: uma variação enorme quase sempre é erro.',
   '+0,8% de um mês para o outro é normal; +500% é erro.',
   'Ignorar uma variação absurda e corrigir a permuta com número errado.',
   'gestao_empresarial',70,1,'publicado'),
  ('ge.permutas.indices.lancar','/dashboard/gestao-empresarial/permutas','Séries de índice','Lançar índice do mês',
   'Grava o número-índice do mês escolhido. Se a variação sair da faixa, o sistema pede conferência antes.',
   'Alimenta a série que corrige as permutas indexadas.',
   'Lançar o CUB-SC do mês assim que o Sinduscon publicar.',
   'Lançar duas vezes a mesma competência (o sistema avisa que já existe).',
   'gestao_empresarial',80,1,'publicado'),
  ('ge.permutas.indices.lista','/dashboard/gestao-empresarial/permutas','Séries de índice','Série do índice',
   'A lista dos números-índice lançados, do mês mais recente para o mais antigo, com a variação de cada mês.',
   'Mostra a série completa para conferência e serve de base para a correção das permutas.',
   'Ver o CUB-SC dos últimos 12 meses.',
   'Achar que a série está vazia quando o filtro de índice está em outro índice.',
   'gestao_empresarial',90,1,'publicado'),
  ('ge.permutas.indices.excluir','/dashboard/gestao-empresarial/permutas','Séries de índice','Excluir lançamento',
   'Remove um lançamento errado da série. Ele sai da lista; o histórico fica registrado (exclusão rastreável).',
   'Corrige um número lançado errado sem apagar o rastro.',
   'Excluir o CUB de um mês que foi digitado com o número de outro mês.',
   'Excluir o mês certo por engano — confira a competência antes.',
   'gestao_empresarial',100,1,'publicado')
ON CONFLICT DO NOTHING;
