-- P&M · Kit da marca por cliente (PRIORIDADE 01/07 · a base da IA 4–5×)
--
-- Fonte única de identidade da marca de cada cliente da agência, usada por criação, legenda e revisão das peças:
-- tom de voz, cores, fontes, logos, termos proibidos, termos obrigatórios e exemplos aprovados (links).
--
-- Esta fatia é a FUNDAÇÃO (dados + leitura/gravação). A aba "Marca" no cadastro do cliente (tela de Produção da P&M)
-- e o upload de arquivos de logo vêm nas fatias seguintes; por isso `logos` já existe como lista de referências
-- {nome, url} para o upload futuro não exigir nova migration.
--
-- Chave = agency_clientes.id (o cadastro do cliente da P&M; agency_jobs.cliente_id aponta para cá). Uma linha por
-- cliente. RLS por company_id, nada para anônimo; gravação só pela RPC SECURITY DEFINER que valida empresa e o id do
-- cliente recebido. Aditiva e idempotente.

-- ── 1) tabela ───────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.agency_cliente_marca (
  cliente_id          uuid PRIMARY KEY REFERENCES public.agency_clientes(id) ON DELETE CASCADE,
  company_id          uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  tom_de_voz          text,
  cores               jsonb NOT NULL DEFAULT '[]'::jsonb,  -- [{"nome":"Verde","hex":"#1B7A4B"}]
  fontes              jsonb NOT NULL DEFAULT '[]'::jsonb,  -- [{"nome":"Poppins","uso":"títulos"}]
  logos               jsonb NOT NULL DEFAULT '[]'::jsonb,  -- [{"nome":"Logo principal","url":"..."}] (upload em fatia futura)
  termos_proibidos    text[] NOT NULL DEFAULT '{}',
  termos_obrigatorios text[] NOT NULL DEFAULT '{}',
  exemplos_aprovados  jsonb NOT NULL DEFAULT '[]'::jsonb,  -- [{"titulo":"Post dia das mães","url":"..."}]
  observacoes         text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  created_by          uuid,
  updated_by          uuid,
  CHECK (jsonb_typeof(cores) = 'array'),
  CHECK (jsonb_typeof(fontes) = 'array'),
  CHECK (jsonb_typeof(logos) = 'array'),
  CHECK (jsonb_typeof(exemplos_aprovados) = 'array')
);
COMMENT ON TABLE public.agency_cliente_marca IS
  'P&M · Kit da marca de um cliente da agência (agency_clientes): tom de voz, cores, fontes, logos, termos proibidos/obrigatórios e exemplos aprovados. Fonte única para criação, legenda e revisão das peças.';
CREATE INDEX IF NOT EXISTS agency_cliente_marca_company_idx ON public.agency_cliente_marca (company_id);

-- ── 2) RLS: por empresa, nada para anônimo ──────────────────────────────────────────────────────────────────────
ALTER TABLE public.agency_cliente_marca ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agency_cliente_marca FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS agency_cliente_marca_empresa ON public.agency_cliente_marca;
CREATE POLICY agency_cliente_marca_empresa ON public.agency_cliente_marca FOR ALL TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin())
  WITH CHECK (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
-- leitura direta pelo app (RLS acima); gravação só pela RPC SECURITY DEFINER (sem INSERT/UPDATE a authenticated)
GRANT SELECT ON public.agency_cliente_marca TO authenticated;
GRANT ALL ON public.agency_cliente_marca TO service_role;

-- ── 3) ler o kit (defaults quando ainda não há linha) ───────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_agency_marca_ler(p_cliente_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_company uuid; v_row public.agency_cliente_marca%ROWTYPE;
BEGIN
  SELECT company_id INTO v_company FROM public.agency_clientes WHERE id = p_cliente_id AND excluido_em IS NULL;
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Cliente não encontrado.');
  END IF;
  IF NOT public.is_admin() AND v_company NOT IN (SELECT public.get_user_company_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Sem acesso a este cliente.');
  END IF;

  SELECT * INTO v_row FROM public.agency_cliente_marca WHERE cliente_id = p_cliente_id;
  RETURN jsonb_build_object(
    'ok', true,
    'cliente_id', p_cliente_id,
    'existe', FOUND,
    'tom_de_voz', COALESCE(v_row.tom_de_voz, ''),
    'cores', COALESCE(v_row.cores, '[]'::jsonb),
    'fontes', COALESCE(v_row.fontes, '[]'::jsonb),
    'logos', COALESCE(v_row.logos, '[]'::jsonb),
    'termos_proibidos', to_jsonb(COALESCE(v_row.termos_proibidos, '{}'::text[])),
    'termos_obrigatorios', to_jsonb(COALESCE(v_row.termos_obrigatorios, '{}'::text[])),
    'exemplos_aprovados', COALESCE(v_row.exemplos_aprovados, '[]'::jsonb),
    'observacoes', COALESCE(v_row.observacoes, ''),
    'updated_at', v_row.updated_at
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_agency_marca_ler(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_agency_marca_ler(uuid) TO authenticated, service_role;

-- ── 4) salvar o kit (upsert; valida empresa e o id do cliente) ──────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_agency_marca_salvar(
  p_cliente_id          uuid,
  p_tom_de_voz          text,
  p_cores               jsonb,
  p_fontes              jsonb,
  p_logos               jsonb,
  p_termos_proibidos    text[],
  p_termos_obrigatorios text[],
  p_exemplos_aprovados  jsonb,
  p_observacoes         text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_company uuid;
BEGIN
  SELECT company_id INTO v_company FROM public.agency_clientes WHERE id = p_cliente_id AND excluido_em IS NULL;
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Cliente não encontrado.');
  END IF;
  IF NOT public.is_admin() AND v_company NOT IN (SELECT public.get_user_company_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Sem acesso a este cliente.');
  END IF;

  -- listas têm de ser arrays (defende contra payload malformado)
  IF COALESCE(jsonb_typeof(p_cores), 'array') <> 'array'
     OR COALESCE(jsonb_typeof(p_fontes), 'array') <> 'array'
     OR COALESCE(jsonb_typeof(p_logos), 'array') <> 'array'
     OR COALESCE(jsonb_typeof(p_exemplos_aprovados), 'array') <> 'array' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Cores, fontes, logos e exemplos precisam ser listas.');
  END IF;

  INSERT INTO public.agency_cliente_marca AS m (
    cliente_id, company_id, tom_de_voz, cores, fontes, logos,
    termos_proibidos, termos_obrigatorios, exemplos_aprovados, observacoes, created_by, updated_by
  ) VALUES (
    p_cliente_id, v_company, NULLIF(btrim(COALESCE(p_tom_de_voz, '')), ''),
    COALESCE(p_cores, '[]'::jsonb), COALESCE(p_fontes, '[]'::jsonb), COALESCE(p_logos, '[]'::jsonb),
    COALESCE(p_termos_proibidos, '{}'::text[]), COALESCE(p_termos_obrigatorios, '{}'::text[]),
    COALESCE(p_exemplos_aprovados, '[]'::jsonb), NULLIF(btrim(COALESCE(p_observacoes, '')), ''),
    auth.uid(), auth.uid()
  )
  ON CONFLICT (cliente_id) DO UPDATE SET
    tom_de_voz = EXCLUDED.tom_de_voz,
    cores = EXCLUDED.cores,
    fontes = EXCLUDED.fontes,
    logos = EXCLUDED.logos,
    termos_proibidos = EXCLUDED.termos_proibidos,
    termos_obrigatorios = EXCLUDED.termos_obrigatorios,
    exemplos_aprovados = EXCLUDED.exemplos_aprovados,
    observacoes = EXCLUDED.observacoes,
    updated_at = now(),
    updated_by = auth.uid();

  RETURN jsonb_build_object('ok', true, 'cliente_id', p_cliente_id);
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_agency_marca_salvar(uuid, text, jsonb, jsonb, jsonb, text[], text[], jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_agency_marca_salvar(uuid, text, jsonb, jsonb, jsonb, text[], text[], jsonb, text) TO authenticated, service_role;

-- ── 5) demonstração: 1 cliente da DEMO P&M com o kit preenchido (PROVA RD-38) ───────────────────────────────────
-- Só a empresa de demonstração fixa da P&M (is_demo) e só o cliente "Café Serra Azul"; idempotente.
INSERT INTO public.agency_cliente_marca (
  cliente_id, company_id, tom_de_voz, cores, fontes, termos_proibidos, termos_obrigatorios, exemplos_aprovados, observacoes
)
SELECT cl.id, cl.company_id,
  'Acolhedor, próximo e caloroso. Fala como um café de bairro que conhece o cliente pelo nome. Frases curtas, convite ao encontro.',
  '[{"nome":"Verde serra","hex":"#1B7A4B"},{"nome":"Creme","hex":"#F3E9D2"},{"nome":"Marrom café","hex":"#5A3A22"}]'::jsonb,
  '[{"nome":"Poppins","uso":"títulos"},{"nome":"Lora","uso":"texto"}]'::jsonb,
  ARRAY['barato','promoção relâmpago','liquida']::text[],
  ARRAY['grãos selecionados','feito na hora']::text[],
  '[{"titulo":"Post de inverno aprovado","url":"https://exemplo.demo/cafe-serra-azul/inverno"}]'::jsonb,
  'Kit de demonstração (DEMO P&M).'
FROM public.agency_clientes cl
JOIN public.companies c ON c.id = cl.company_id AND c.is_demo = true
WHERE cl.id = '9c62b44a-c827-48df-9ea4-1037d52909a0' AND cl.company_id = 'b0700000-0000-4000-a000-000000000002'
ON CONFLICT (cliente_id) DO NOTHING;
