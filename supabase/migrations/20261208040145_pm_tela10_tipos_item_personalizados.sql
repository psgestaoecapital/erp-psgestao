-- pm · tela 10 (Workspace/Produção) · req 3fb74697 (banco · fatia 1)
-- "Modelos de processo (blueprints) e tipos de item personalizados para padronizar
--  trabalho recorrente."  A metade "modelos de processo" já existe (agency_servico +
--  agency_servico_etapa instanciam as etapas do job em fn_agency_job_etapas_listar).
--  Esta fatia entrega a metade que falta: TIPOS DE ITEM (peça) PERSONALIZADOS por
--  agência — hoje o seletor "Peça / tipo" do job é uma lista fixa no código (TIPOS_PECA);
--  aqui cada agência cadastra os seus próprios tipos para padronizar o trabalho.
--
-- Aditiva e idempotente. Tabela nova com RLS por empresa, REVOKE anon/PUBLIC e guarda
-- de empresa em toda RPC (fn_agency_assert). Não altera nenhuma tabela/função existente
-- nem dado de cliente. A tela (fatia 2) lê fn_agency_job_tipo_listar e mescla com os
-- tipos padrão; o cadastro usa fn_agency_job_tipo_salvar.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1) Tabela: tipos de item (peça) personalizados por agência
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.agency_job_tipo (
  id             uuid        NOT NULL DEFAULT gen_random_uuid(),
  company_id     uuid        NOT NULL,
  codigo         text        NOT NULL,
  nome           text        NOT NULL,
  ordem          integer     NOT NULL DEFAULT 0,
  ativo          boolean     NOT NULL DEFAULT true,
  criado_em      timestamptz NOT NULL DEFAULT now(),
  atualizado_em  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pk_agency_job_tipo PRIMARY KEY (id)
);

-- um código por empresa (case-insensitive): o código é o valor gravado em agency_jobs.tipo
CREATE UNIQUE INDEX IF NOT EXISTS uq_agency_job_tipo_codigo
  ON public.agency_job_tipo (company_id, lower(codigo));
CREATE INDEX IF NOT EXISTS ix_agency_job_tipo_company
  ON public.agency_job_tipo (company_id, ordem, nome);

ALTER TABLE public.agency_job_tipo ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='public' AND tablename='agency_job_tipo'
      AND policyname='p_agency_job_tipo_tenant'
  ) THEN
    CREATE POLICY p_agency_job_tipo_tenant ON public.agency_job_tipo
      FOR ALL
      USING  ((company_id IN (SELECT public.get_user_company_ids())) OR public.is_admin())
      WITH CHECK ((company_id IN (SELECT public.get_user_company_ids())) OR public.is_admin());
  END IF;
END $$;

REVOKE ALL ON public.agency_job_tipo FROM anon, PUBLIC;
GRANT SELECT ON public.agency_job_tipo TO authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2) RPC: listar os tipos personalizados da agência (para o seletor e o cadastro)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_agency_job_tipo_listar(
  p_company_id uuid,
  p_so_ativos  boolean DEFAULT false
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v jsonb;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);

  SELECT COALESCE(jsonb_agg(
           jsonb_build_object(
             'id', t.id, 'codigo', t.codigo, 'nome', t.nome,
             'ordem', t.ordem, 'ativo', t.ativo
           ) ORDER BY t.ordem, lower(t.nome)
         ), '[]'::jsonb)
    INTO v
    FROM public.agency_job_tipo t
   WHERE t.company_id = p_company_id
     AND (NOT p_so_ativos OR t.ativo = true);

  RETURN jsonb_build_object('ok', true, 'tipos', v);
END $function$;

REVOKE ALL ON FUNCTION public.fn_agency_job_tipo_listar(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_agency_job_tipo_listar(uuid, boolean) TO authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3) RPC: cadastrar/editar um tipo (upsert). Erros em português dizendo o motivo
--    (regra do CEO 01/12: todo aviso de erro diz POR QUE não salvou).
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_agency_job_tipo_salvar(
  p_company_id uuid,
  p_payload    jsonb
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_id     uuid := NULLIF(p_payload->>'id','')::uuid;
  v_nome   text := btrim(COALESCE(p_payload->>'nome',''));
  v_codigo text := btrim(COALESCE(p_payload->>'codigo',''));
  v_ordem  int  := COALESCE(NULLIF(p_payload->>'ordem','')::int, 0);
  v_ativo  boolean := COALESCE((p_payload->>'ativo')::boolean, true);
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
    v_codigo := regexp_replace(
                  lower(public.unaccent(v_nome)),
                  '[^a-z0-9]+', '_', 'g');
    v_codigo := btrim(v_codigo, '_');
  END IF;
  IF v_codigo = '' THEN
    RAISE EXCEPTION 'Não foi possível gerar um código a partir do nome. Use letras ou números no nome do tipo.';
  END IF;
  IF length(v_codigo) > 40 THEN
    RAISE EXCEPTION 'O código do tipo de item tem % caracteres; o limite é 40.', length(v_codigo);
  END IF;

  IF v_id IS NULL THEN
    -- código único por empresa
    IF EXISTS (SELECT 1 FROM public.agency_job_tipo t
                WHERE t.company_id = p_company_id AND lower(t.codigo) = lower(v_codigo)) THEN
      RAISE EXCEPTION 'Já existe um tipo de item com o código "%" nesta agência. Use outro nome/código.', v_codigo;
    END IF;
    INSERT INTO public.agency_job_tipo (company_id, codigo, nome, ordem, ativo)
    VALUES (p_company_id, v_codigo, v_nome, v_ordem, v_ativo)
    RETURNING * INTO r;
  ELSE
    UPDATE public.agency_job_tipo t
       SET nome = v_nome, ordem = v_ordem, ativo = v_ativo, atualizado_em = now()
     WHERE t.id = v_id AND t.company_id = p_company_id
    RETURNING * INTO r;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Tipo de item não encontrado nesta agência (ele pode ter sido removido). Recarregue a lista e tente de novo.';
    END IF;
  END IF;

  RETURN jsonb_build_object('ok', true, 'tipo',
    jsonb_build_object('id', r.id, 'codigo', r.codigo, 'nome', r.nome, 'ordem', r.ordem, 'ativo', r.ativo));
END $function$;

REVOKE ALL ON FUNCTION public.fn_agency_job_tipo_salvar(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_agency_job_tipo_salvar(uuid, jsonb) TO authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4) Ajuda RD-95 do novo campo "Tipo de item (personalizado)"
-- ─────────────────────────────────────────────────────────────────────────────
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('pm.job.tipo_personalizado',
   '/dashboard/producao',
   'Produção',
   'Tipo de item (personalizado)',
   'Dê um nome curto ao tipo de peça/entrega que sua agência repete (ex.: "Reels institucional", "E-mail marketing"). O código é gerado do nome e identifica o tipo nos jobs.',
   'Padroniza o trabalho recorrente: além dos tipos padrão do sistema, a agência cadastra os seus, e eles passam a aparecer no seletor "Peça / tipo" ao criar um job. Assim os relatórios e o tempo padrão por tipo ficam consistentes com o jeito da sua agência trabalhar.',
   'Cadastre "Reels institucional" uma vez; depois é só escolhê-lo em cada novo job em vez de digitar de novo.',
   'Dois tipos com o mesmo nome geram o mesmo código e o sistema recusa o segundo — ajuste o nome para diferenciar, ou reative o tipo existente em vez de criar outro.',
   'pm',
   40,
   1,
   'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota            = excluded.rota,
  grupo           = excluded.grupo,
  rotulo          = excluded.rotulo,
  o_que_preencher = excluded.o_que_preencher,
  para_que_serve  = excluded.para_que_serve,
  exemplo         = excluded.exemplo,
  erro_comum      = excluded.erro_comum,
  vertical        = excluded.vertical,
  ordem           = excluded.ordem,
  status          = excluded.status,
  atualizado_em   = now();
