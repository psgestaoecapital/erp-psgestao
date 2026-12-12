-- P&M · tela 10 (req 3fb74697 · fatia 3a) · ligar o Tipo de item ao MODELO DE ETAPAS (serviço, tela 5)
-- Objetivo: cada Tipo de item (agency_job_tipo) passa a poder apontar para um serviço (agency_servico),
-- cujas etapas (agency_servico_etapa) viram o "modelo de processo" do tipo. A herança das etapas no job
-- (ao criar um job com o tipo) é a próxima fatia (3b); aqui entra só a DEFINIÇÃO do vínculo + UI + ajuda.
--
-- ADITIVA e IDEMPOTENTE (RD-52): acrescenta a coluna servico_id (nullable) em agency_job_tipo, atualiza as
-- RPCs já existentes (CREATE OR REPLACE preserva os privilégios), acrescenta 1 linha de AJUDA (RD-95) e liga
-- os tipos da empresa DEMO da P&M ao serviço correspondente. Não altera RLS/grant nem toca dado de empresa real
-- (toda escrita de dado é guardada por is_demo — SÓ-DEMO). Code: desenvolvedor_5_g

-- 1) Coluna do vínculo tipo → serviço (modelo de etapas). Nullable: tipo pode não ter modelo ainda.
--    ON DELETE SET NULL: se o serviço for removido, o tipo apenas perde o modelo (sem apagar o tipo).
ALTER TABLE public.agency_job_tipo
  ADD COLUMN IF NOT EXISTS servico_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'agency_job_tipo_servico_fk'
      AND conrelid = 'public.agency_job_tipo'::regclass
  ) THEN
    ALTER TABLE public.agency_job_tipo
      ADD CONSTRAINT agency_job_tipo_servico_fk
      FOREIGN KEY (servico_id) REFERENCES public.agency_servico(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_agency_job_tipo_servico
  ON public.agency_job_tipo(company_id, servico_id);

-- 2) Listagem: devolve o serviço vinculado (id + nome) para a tela mostrar/editar o modelo.
CREATE OR REPLACE FUNCTION public.fn_agency_job_tipo_listar(p_company_id uuid, p_so_ativos boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v jsonb;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);

  SELECT COALESCE(jsonb_agg(
           jsonb_build_object(
             'id', t.id, 'codigo', t.codigo, 'nome', t.nome,
             'ordem', t.ordem, 'ativo', t.ativo,
             'servico_id', t.servico_id,
             'servico_nome', (SELECT s.nome FROM public.agency_servico s
                               WHERE s.id = t.servico_id AND s.company_id = p_company_id)
           ) ORDER BY t.ordem, lower(t.nome)
         ), '[]'::jsonb)
    INTO v
    FROM public.agency_job_tipo t
   WHERE t.company_id = p_company_id
     AND (NOT p_so_ativos OR t.ativo = true);

  RETURN jsonb_build_object('ok', true, 'tipos', v);
END $function$;

-- Reafirma a guarda da função recriada (SECURITY DEFINER nunca aberta ao anon — check-fn-guards).
REVOKE ALL ON FUNCTION public.fn_agency_job_tipo_listar(uuid, boolean) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_agency_job_tipo_listar(uuid, boolean) TO authenticated;

-- 3) Gravação: aceita servico_id no payload (valida que o serviço é da própria empresa).
--    A chave 'servico_id' é opcional: só mexe no vínculo quando ela vem no payload (null limpa o vínculo).
CREATE OR REPLACE FUNCTION public.fn_agency_job_tipo_salvar(p_company_id uuid, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_id      uuid := NULLIF(p_payload->>'id','')::uuid;
  v_nome    text := btrim(COALESCE(p_payload->>'nome',''));
  v_codigo  text := btrim(COALESCE(p_payload->>'codigo',''));
  v_ordem   int  := COALESCE(NULLIF(p_payload->>'ordem','')::int, 0);
  v_ativo   boolean := COALESCE((p_payload->>'ativo')::boolean, true);
  v_tem_srv boolean := (p_payload ? 'servico_id');
  v_servico uuid := NULLIF(p_payload->>'servico_id','')::uuid;
  r public.agency_job_tipo;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);

  IF v_nome = '' THEN
    RAISE EXCEPTION 'Informe o nome do tipo de item (o campo "Nome" está vazio).';
  END IF;
  IF length(v_nome) > 60 THEN
    RAISE EXCEPTION 'O nome do tipo de item tem % caracteres; o limite é 60.', length(v_nome);
  END IF;

  -- código: se não vier, deriva do nome (minúsculas, sem acento/espaço → "_")
  IF v_codigo = '' THEN
    v_codigo := regexp_replace(lower(public.unaccent(v_nome)), '[^a-z0-9]+', '_', 'g');
    v_codigo := btrim(v_codigo, '_');
  END IF;
  IF v_codigo = '' THEN
    RAISE EXCEPTION 'Não foi possível gerar um código a partir do nome. Use letras ou números no nome do tipo.';
  END IF;
  IF length(v_codigo) > 40 THEN
    RAISE EXCEPTION 'O código do tipo de item tem % caracteres; o limite é 40.', length(v_codigo);
  END IF;

  -- modelo de etapas: valida que o serviço escolhido é da própria agência
  IF v_servico IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.agency_servico s
        WHERE s.id = v_servico AND s.company_id = p_company_id
     ) THEN
    RAISE EXCEPTION 'O modelo de etapas (serviço) escolhido não pertence a esta agência. Recarregue a lista e escolha de novo.';
  END IF;

  IF v_id IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.agency_job_tipo t
                WHERE t.company_id = p_company_id AND lower(t.codigo) = lower(v_codigo)) THEN
      RAISE EXCEPTION 'Já existe um tipo de item com o código "%" nesta agência. Use outro nome/código.', v_codigo;
    END IF;
    INSERT INTO public.agency_job_tipo (company_id, codigo, nome, ordem, ativo, servico_id)
    VALUES (p_company_id, v_codigo, v_nome, v_ordem, v_ativo, v_servico)
    RETURNING * INTO r;
  ELSE
    UPDATE public.agency_job_tipo t
       SET nome = v_nome, ordem = v_ordem, ativo = v_ativo,
           servico_id = CASE WHEN v_tem_srv THEN v_servico ELSE t.servico_id END,
           atualizado_em = now()
     WHERE t.id = v_id AND t.company_id = p_company_id
    RETURNING * INTO r;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Tipo de item não encontrado nesta agência (ele pode ter sido removido). Recarregue a lista e tente de novo.';
    END IF;
  END IF;

  RETURN jsonb_build_object('ok', true, 'tipo',
    jsonb_build_object('id', r.id, 'codigo', r.codigo, 'nome', r.nome, 'ordem', r.ordem,
                       'ativo', r.ativo, 'servico_id', r.servico_id,
                       'servico_nome', (SELECT s.nome FROM public.agency_servico s
                                         WHERE s.id = r.servico_id AND s.company_id = p_company_id)));
END $function$;

-- Reafirma a guarda da função recriada (SECURITY DEFINER nunca aberta ao anon — check-fn-guards).
REVOKE ALL ON FUNCTION public.fn_agency_job_tipo_salvar(uuid, jsonb) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_agency_job_tipo_salvar(uuid, jsonb) TO authenticated;

-- 4) Ajuda ("?") do novo campo "Modelo de etapas" (RD-95) — idempotente por chave.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('pm.config.job_tipo_modelo',
  '/dashboard/pm/configuracoes', 'Configurações · Tipos de item', 'Modelo de etapas',
  'Escolha o serviço (tela Serviços) cujas etapas servem de modelo para este tipo de item. Deixe em branco para o tipo não ter um modelo de etapas.',
  'Liga o tipo de item ao modelo de processo: as etapas do serviço escolhido passam a ser a referência de produção desse tipo (a herança automática das etapas no job vem na próxima entrega).',
  'Tipo "Post de social media" → serviço "Post feed" (etapas: briefing, arte, revisão, aprovação…).',
  'Apontar para um serviço de outra agência: só aparecem os serviços da sua própria agência.',
  'pm', 33, 1, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota            = EXCLUDED.rota,
  grupo           = EXCLUDED.grupo,
  rotulo          = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve  = EXCLUDED.para_que_serve,
  exemplo         = EXCLUDED.exemplo,
  erro_comum      = EXCLUDED.erro_comum,
  vertical        = EXCLUDED.vertical,
  status          = EXCLUDED.status,
  atualizado_em   = now();

-- 5) Semente SÓ-DEMO: liga os tipos da Agência (P&M) - DEMO ao serviço correspondente (modelo de etapas).
--    Guardada por is_demo + id fixo da DEMO; casa por código do tipo × nome do serviço; idempotente
--    (só preenche quando o vínculo ainda está vazio). Nunca escreve em empresa real.
UPDATE public.agency_job_tipo t
   SET servico_id = s.id, atualizado_em = now()
  FROM public.agency_servico s, public.companies c
 WHERE t.company_id = c.id
   AND s.company_id = c.id
   AND c.id = 'b0700000-0000-4000-a000-000000000002'::uuid
   AND c.is_demo = true
   AND t.servico_id IS NULL
   AND ( (t.codigo = 'post_social' AND s.nome = 'Post feed')
      OR (t.codigo = 'design'      AND s.nome = 'Carrossel')
      OR (t.codigo = 'video'       AND s.nome = 'Vídeo institucional')
      OR (t.codigo = 'campanha'    AND s.nome = 'Landing page') );
