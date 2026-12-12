-- PS EHS · M13 Terceiros · req 3dfcdbff "Liberação de acesso: Integração com portaria" (onda E9)
-- Tela: /dashboard/ehs/prestadores
-- FATIA 1 (banco): a portaria precisa saber, em tempo real, se um terceiro/prestador pode ENTRAR na obra/planta.
-- Regra EHS: o acesso é LIBERADO só quando nenhum documento OBRIGATÓRIO do prestador está VENCIDO ou NÃO EMITIDO;
-- documento "vencendo" (perto do vencimento) NÃO bloqueia, mas vira AVISO. Esta fatia abre a camada de dados:
--   (1) uma função que CALCULA a liberação a partir da matriz de compliance já existente (v_compliance_matriz_prestadores);
--   (2) um registro de decisões de acesso da portaria (log), para auditoria de quem entrou/foi barrado e por quê;
--   (3) funções guardadas para registrar e listar essas decisões.
-- A UI (indicador de liberação na ficha + leitura na portaria) entra na fatia 2 (mesma trilha). Aditiva e idempotente:
-- tabela/índices/funções/policies NOVOS; RLS por empresa, REVOKE anon/PUBLIC; escrita só por RPC guardada. Não altera
-- nem apaga nenhum dado de cliente existente. Isolamento por empresa (RD-38): toda função valida a empresa do usuário
-- e que o prestador é da MESMA empresa. RD-95: "?" dos campos novos. RD-98: o log é append-only (trilha).
-- Code: auditor_pdca_1

-- 1) Log de decisões de acesso da portaria (append-only; a decisão fica registrada com o retrato dos bloqueios)
CREATE TABLE IF NOT EXISTS public.ehs_prestador_acesso_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  prestador_id uuid NOT NULL REFERENCES public.compliance_prestadores(id),
  decisao text NOT NULL CHECK (decisao IN ('liberado','negado')),
  motivo text,                                   -- livre (ex.: override manual com justificativa)
  bloqueios jsonb NOT NULL DEFAULT '[]'::jsonb,   -- retrato dos documentos que barraram no momento
  avisos jsonb NOT NULL DEFAULT '[]'::jsonb,      -- documentos "vencendo" no momento
  origem text NOT NULL DEFAULT 'portaria' CHECK (origem IN ('portaria','manual','api')),
  registrado_por uuid,
  registrado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_ehs_prestador_acesso_log_prestador
  ON public.ehs_prestador_acesso_log(company_id, prestador_id, registrado_em DESC);

ALTER TABLE public.ehs_prestador_acesso_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ehs_prestador_acesso_log FROM anon, PUBLIC;
GRANT SELECT ON public.ehs_prestador_acesso_log TO authenticated;
DROP POLICY IF EXISTS ehs_prestador_acesso_log_sel_por_empresa ON public.ehs_prestador_acesso_log;
CREATE POLICY ehs_prestador_acesso_log_sel_por_empresa ON public.ehs_prestador_acesso_log
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT get_user_company_ids()) OR is_admin());

-- 2) CALCULAR a liberação de acesso de um prestador (SECURITY DEFINER guardada: valida empresa + dono do prestador).
--    Lê a matriz de compliance já consolidada (v_compliance_matriz_prestadores): só os OBRIGATÓRIOS contam; "nao_emitido"
--    e "vencido" bloqueiam; "vencendo" é aviso. "nao_se_aplica" (dispensa) não entra.
CREATE OR REPLACE FUNCTION public.fn_ehs_prestador_liberacao_acesso(p_company_id uuid, p_prestador_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE
  v_dono uuid;
  v_bloqueios jsonb;
  v_avisos jsonb;
  v_total int;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;
  SELECT company_id INTO v_dono FROM compliance_prestadores WHERE id = p_prestador_id;
  IF v_dono IS NULL OR v_dono <> p_company_id THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'prestador_nao_encontrado');
  END IF;

  SELECT
    coalesce(jsonb_agg(jsonb_build_object(
      'tipo_nome', m.tipo_nome, 'status', m.status_final, 'data_validade', m.data_validade,
      'dias_para_vencer', m.dias_para_vencer
    ) ORDER BY m.tipo_nome) FILTER (WHERE m.status_final IN ('nao_emitido','vencido')), '[]'::jsonb),
    coalesce(jsonb_agg(jsonb_build_object(
      'tipo_nome', m.tipo_nome, 'data_validade', m.data_validade, 'dias_para_vencer', m.dias_para_vencer
    ) ORDER BY m.dias_para_vencer NULLS LAST) FILTER (WHERE m.status_final = 'vencendo'), '[]'::jsonb),
    count(*) FILTER (WHERE m.obrigatorio)
  INTO v_bloqueios, v_avisos, v_total
  FROM v_compliance_matriz_prestadores m
  WHERE m.company_id = p_company_id AND m.prestador_id = p_prestador_id AND m.obrigatorio;

  RETURN jsonb_build_object(
    'ok', true,
    'liberado', (jsonb_array_length(v_bloqueios) = 0),
    'total_obrigatorios', coalesce(v_total, 0),
    'bloqueios', v_bloqueios,
    'avisos', v_avisos
  );
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_prestador_liberacao_acesso(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_prestador_liberacao_acesso(uuid, uuid) TO authenticated;

-- 3) REGISTRAR a decisão de acesso (a decisão é RECALCULADA no servidor; o log guarda o retrato dos bloqueios/avisos).
--    Override manual: p_forcar_liberacao=true exige p_motivo e grava decisao='liberado' mesmo com bloqueios (trilha).
CREATE OR REPLACE FUNCTION public.fn_ehs_prestador_acesso_registrar(p_dados jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE
  v_comp uuid := NULLIF(p_dados->>'company_id','')::uuid;
  v_prest uuid := NULLIF(p_dados->>'prestador_id','')::uuid;
  v_origem text := coalesce(NULLIF(btrim(coalesce(p_dados->>'origem','')),''),'portaria');
  v_forcar boolean := coalesce((p_dados->>'forcar_liberacao')::boolean, false);
  v_motivo text := NULLIF(btrim(coalesce(p_dados->>'motivo','')),'');
  v_calc jsonb; v_liberado boolean; v_decisao text; v_id uuid;
BEGIN
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'empresa_obrigatoria'); END IF;
  IF NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF v_prest IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'prestador_obrigatorio'); END IF;
  IF v_origem NOT IN ('portaria','manual','api') THEN RETURN jsonb_build_object('ok', false, 'erro', 'origem_invalida'); END IF;

  v_calc := fn_ehs_prestador_liberacao_acesso(v_comp, v_prest);
  IF (v_calc->>'ok')::boolean IS NOT TRUE THEN RETURN v_calc; END IF;
  v_liberado := (v_calc->>'liberado')::boolean;

  IF v_liberado THEN
    v_decisao := 'liberado';
  ELSIF v_forcar THEN
    IF v_motivo IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'motivo_obrigatorio_para_override'); END IF;
    v_decisao := 'liberado';   -- override manual com justificativa (fica no log)
  ELSE
    v_decisao := 'negado';
  END IF;

  INSERT INTO ehs_prestador_acesso_log
    (company_id, prestador_id, decisao, motivo, bloqueios, avisos, origem, registrado_por)
  VALUES
    (v_comp, v_prest, v_decisao, v_motivo, v_calc->'bloqueios', v_calc->'avisos', v_origem, auth.uid())
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'decisao', v_decisao,
    'liberado_pela_regra', v_liberado, 'bloqueios', v_calc->'bloqueios', 'avisos', v_calc->'avisos');
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_prestador_acesso_registrar(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_prestador_acesso_registrar(jsonb) TO authenticated;

-- 4) LISTAR o histórico de decisões de acesso de um prestador (SECURITY DEFINER guardada)
CREATE OR REPLACE FUNCTION public.fn_ehs_prestador_acesso_log_listar(p_company_id uuid, p_prestador_id uuid, p_limite int DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v jsonb; v_dono uuid; v_lim int := least(greatest(coalesce(p_limite,50),1),500);
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;
  SELECT company_id INTO v_dono FROM compliance_prestadores WHERE id = p_prestador_id;
  IF v_dono IS NULL OR v_dono <> p_company_id THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'prestador_nao_encontrado');
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', l.id, 'decisao', l.decisao, 'motivo', l.motivo, 'origem', l.origem,
      'bloqueios', l.bloqueios, 'avisos', l.avisos, 'registrado_em', l.registrado_em
    ) ORDER BY l.registrado_em DESC), '[]'::jsonb)
    INTO v
    FROM (
      SELECT * FROM ehs_prestador_acesso_log
       WHERE company_id = p_company_id AND prestador_id = p_prestador_id
       ORDER BY registrado_em DESC LIMIT v_lim
    ) l;
  RETURN jsonb_build_object('ok', true, 'itens', v);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_prestador_acesso_log_listar(uuid, uuid, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_prestador_acesso_log_listar(uuid, uuid, int) TO authenticated;

-- 5) "?" de ajuda (RD-95) dos campos novos da portaria (a UI da fatia 2 consome estas chaves)
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('ehs.prestador.liberacao_acesso', '/dashboard/ehs/prestadores', 'Liberação de acesso',
   'Liberação de acesso (portaria)',
   'Indicador automático: o terceiro só fica LIBERADO quando nenhum documento obrigatório dele está vencido ou faltando. Não se preenche à mão — a portaria lê este status na entrada.',
   'A portaria vê na hora se pode liberar a entrada do terceiro, sem conferir documento por documento. Documento obrigatório vencido ou não emitido barra o acesso.',
   'Terceiro com ASO e NR vigentes: liberado. ASO vencido: barrado até renovar.',
   'Liberar a entrada sem olhar o indicador e deixar entrar quem está com documento vencido.',
   'compliance', 40, 'publicado'),
  ('ehs.prestador.acesso_bloqueio', '/dashboard/ehs/prestadores', 'Liberação de acesso',
   'Documentos que barram o acesso',
   'Lista dos documentos obrigatórios vencidos ou não emitidos que estão barrando a entrada do terceiro. Resolva (renovar/anexar) para liberar.',
   'Mostra exatamente o que falta para o terceiro poder entrar, para a portaria e o contratante cobrarem o documento certo.',
   'ASO vencido e NR-35 não emitida aparecem aqui como bloqueio.',
   'Ignorar o bloqueio e liberar a entrada mesmo assim.',
   'compliance', 41, 'publicado'),
  ('ehs.prestador.acesso_registrar', '/dashboard/ehs/prestadores', 'Liberação de acesso',
   'Registrar entrada na portaria',
   'Registra a decisão de acesso (liberado/negado) do terceiro na portaria. A decisão é calculada pelos documentos; só com justificativa é possível liberar manualmente um bloqueio (fica no histórico).',
   'Guarda o histórico de quem entrou, quando e com quais pendências — prova para auditoria de SST.',
   'Portaria registra a entrada liberada do eletricista às 7h12.',
   'Liberar manualmente sem justificar o motivo do override.',
   'compliance', 42, 'publicado')
ON CONFLICT (chave) DO NOTHING;

-- 6) PROVA RD-38 — falha a migration se a estrutura/leitura esperada divergir
DO $$
DECLARE v_fn int; v_pol int; v_aj int; v_cols int; v_teste jsonb; v_prest uuid; v_comp uuid;
BEGIN
  SELECT count(*) INTO v_fn FROM pg_proc
   WHERE proname IN ('fn_ehs_prestador_liberacao_acesso','fn_ehs_prestador_acesso_registrar','fn_ehs_prestador_acesso_log_listar');
  IF v_fn <> 3 THEN RAISE EXCEPTION 'RD-38: funcoes de liberacao de acesso ausentes (achou %)', v_fn; END IF;

  SELECT count(*) INTO v_cols FROM information_schema.columns
   WHERE table_schema='public' AND table_name='ehs_prestador_acesso_log'
     AND column_name IN ('company_id','prestador_id','decisao','bloqueios','avisos','origem');
  IF v_cols <> 6 THEN RAISE EXCEPTION 'RD-38: colunas do log ausentes (achou %)', v_cols; END IF;

  SELECT count(*) INTO v_pol FROM pg_policies
   WHERE schemaname='public' AND tablename='ehs_prestador_acesso_log';
  IF v_pol < 1 THEN RAISE EXCEPTION 'RD-38: policy RLS do log ausente'; END IF;

  SELECT count(*) INTO v_aj FROM public.erp_ajuda_campo
   WHERE rota='/dashboard/ehs/prestadores' AND grupo='Liberação de acesso';
  IF v_aj < 3 THEN RAISE EXCEPTION 'RD-38: ajuda (RD-95) da liberacao incompleta (achou %)', v_aj; END IF;

  -- a função CALCULA sobre a matriz: prova que roda sem erro num prestador real (se houver). No db push não há
  -- usuário logado (sem get_user_company_ids/is_admin), então o retorno legítimo é sem_acesso OU a forma completa;
  -- o que não pode é a função estourar. Qualquer outro 'erro' é falha.
  SELECT id, company_id INTO v_prest, v_comp FROM compliance_prestadores WHERE ativo LIMIT 1;
  IF v_prest IS NOT NULL THEN
    v_teste := fn_ehs_prestador_liberacao_acesso(v_comp, v_prest);
    IF (v_teste->>'ok')::boolean THEN
      IF (v_teste ? 'liberado') IS NOT TRUE OR (v_teste ? 'bloqueios') IS NOT TRUE THEN
        RAISE EXCEPTION 'RD-38: forma do retorno da liberacao divergente: %', v_teste;
      END IF;
    ELSIF (v_teste->>'erro') <> 'sem_acesso' THEN
      RAISE EXCEPTION 'RD-38: liberacao devolveu erro inesperado: %', v_teste;
    END IF;
  END IF;

  RAISE NOTICE 'RD-38 OK: 3 RPCs + log + policy + % chaves de ajuda; calculo da liberacao valida a forma', v_aj;
END $$;
