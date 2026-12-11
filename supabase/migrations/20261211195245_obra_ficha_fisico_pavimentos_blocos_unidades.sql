-- Hub · Ficha da obra (tela 314): pavimentos, blocos e unidades
-- Completa o requisito essencial da tela 314 ("área construída, área do terreno, pavimentos,
-- blocos e unidades"): acrescenta à ficha os 3 campos físicos que faltavam, com "?" (RD-95) e
-- gravação guardada por empresa. Reconstrução da PR #5962 sobre a definição VIVA das funções
-- (as defs do ramo antigo estavam defasadas — ver pg_get_functiondef em 08/12).
-- Aditiva e idempotente. Code: desenvolvedor_4_g

-- 1) Colunas físicas (nullable, sem rewrite)
ALTER TABLE public.projetos_obras ADD COLUMN IF NOT EXISTS pavimentos integer;
ALTER TABLE public.projetos_obras ADD COLUMN IF NOT EXISTS blocos integer;
ALTER TABLE public.projetos_obras ADD COLUMN IF NOT EXISTS unidades integer;

-- 2) Leitura: superset da def viva + os 3 campos novos
CREATE OR REPLACE FUNCTION public.fn_obra_ficha_ler(p_obra_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v public.projetos_obras%ROWTYPE;
BEGIN
  SELECT * INTO v FROM public.projetos_obras WHERE id = p_obra_id AND deleted_at IS NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'Obra não encontrada'); END IF;
  IF auth.uid() IS NOT NULL AND NOT public.is_admin()
     AND v.company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'ok', true,
    'obra_id', v.id,
    'numero', v.numero,
    'nome', v.nome,
    'cliente_nome', v.cliente_nome,
    'tipo_execucao', v.tipo_execucao,
    'modelo_contratacao', v.modelo_contratacao,
    'matricula', v.matricula,
    'inscricao_imobiliaria', v.inscricao_imobiliaria,
    'tipo_edificacao', v.tipo_edificacao,
    'area_construida_m2', v.area_construida_m2,
    'area_terreno_m2', v.area_terreno_m2,
    'pavimentos', v.pavimentos,
    'blocos', v.blocos,
    'unidades', v.unidades
  );
END; $function$;

REVOKE ALL ON FUNCTION public.fn_obra_ficha_ler(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_obra_ficha_ler(uuid) TO authenticated, service_role;

-- 3) Gravação: a def viva tem 6 args. Para não deixar overload ambíguo no PostgREST, removemos a
--    versão de 6 args e recriamos UMA função com os 3 novos parâmetros default NULL (o front chama
--    com 9 nomeados; chamadas de 6 args continuam válidas pelos defaults). Grants restaurados.
DROP FUNCTION IF EXISTS public.fn_obra_ficha_identidade_salvar(uuid, text, text, text, numeric, numeric);

CREATE OR REPLACE FUNCTION public.fn_obra_ficha_identidade_salvar(
  p_obra_id uuid,
  p_matricula text,
  p_inscricao_imobiliaria text,
  p_tipo_edificacao text,
  p_area_construida_m2 numeric,
  p_area_terreno_m2 numeric,
  p_pavimentos integer DEFAULT NULL,
  p_blocos integer DEFAULT NULL,
  p_unidades integer DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v public.projetos_obras%ROWTYPE;
  v_mat  text := nullif(btrim(p_matricula), '');
  v_insc text := nullif(btrim(p_inscricao_imobiliaria), '');
  v_tipo text := nullif(btrim(p_tipo_edificacao), '');
BEGIN
  SELECT * INTO v FROM public.projetos_obras WHERE id = p_obra_id AND deleted_at IS NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'Obra não encontrada'); END IF;
  IF auth.uid() IS NOT NULL AND NOT public.is_admin()
     AND v.company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;
  IF v_tipo IS NOT NULL AND v_tipo NOT IN ('residencial', 'comercial', 'industrial', 'misto') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Tipo de edificação inválido.');
  END IF;
  IF p_area_construida_m2 IS NOT NULL AND p_area_construida_m2 < 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Área construída não pode ser negativa.');
  END IF;
  IF p_area_terreno_m2 IS NOT NULL AND p_area_terreno_m2 < 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Área do terreno não pode ser negativa.');
  END IF;
  IF p_pavimentos IS NOT NULL AND p_pavimentos < 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Número de pavimentos não pode ser negativo.');
  END IF;
  IF p_blocos IS NOT NULL AND p_blocos < 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Número de blocos não pode ser negativo.');
  END IF;
  IF p_unidades IS NOT NULL AND p_unidades < 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Número de unidades não pode ser negativo.');
  END IF;

  UPDATE public.projetos_obras
     SET matricula = v_mat, inscricao_imobiliaria = v_insc, tipo_edificacao = v_tipo,
         area_construida_m2 = p_area_construida_m2, area_terreno_m2 = p_area_terreno_m2,
         pavimentos = p_pavimentos, blocos = p_blocos, unidades = p_unidades, updated_at = now()
   WHERE id = p_obra_id;

  INSERT INTO public.audit_log_global(company_id, user_id, tabela, registro_id, acao, valor_anterior, valor_novo)
  VALUES (v.company_id, auth.uid(), 'projetos_obras', p_obra_id::text, 'obra_ficha_identidade',
          jsonb_build_object('matricula', v.matricula, 'inscricao_imobiliaria', v.inscricao_imobiliaria, 'tipo_edificacao', v.tipo_edificacao, 'area_construida_m2', v.area_construida_m2, 'area_terreno_m2', v.area_terreno_m2, 'pavimentos', v.pavimentos, 'blocos', v.blocos, 'unidades', v.unidades),
          jsonb_build_object('matricula', v_mat, 'inscricao_imobiliaria', v_insc, 'tipo_edificacao', v_tipo, 'area_construida_m2', p_area_construida_m2, 'area_terreno_m2', p_area_terreno_m2, 'pavimentos', p_pavimentos, 'blocos', p_blocos, 'unidades', p_unidades));

  RETURN jsonb_build_object('ok', true, 'obra_id', p_obra_id);
END; $function$;

REVOKE ALL ON FUNCTION public.fn_obra_ficha_identidade_salvar(uuid, text, text, text, numeric, numeric, integer, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_obra_ficha_identidade_salvar(uuid, text, text, text, numeric, numeric, integer, integer, integer) TO authenticated, service_role;

-- 4) Ajuda "?" (RD-95) — idempotente por chave
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
SELECT * FROM (VALUES
  ('projetos.obra_ficha.pavimentos', '/dashboard/projetos/obras/[id]/ficha', 'Ficha da obra', 'Pavimentos',
   'Informe quantos pavimentos (andares) a edificação tem, contando o térreo.',
   'Dimensiona a obra e ajuda no cronograma físico e no rateio por nível.',
   '4 (térreo + 3 andares).',
   'Esquecer de contar o térreo ou contar subsolo como pavimento quando o projeto não o considera.',
   'hub_projetos', 9, 'publicado'),
  ('projetos.obra_ficha.blocos', '/dashboard/projetos/obras/[id]/ficha', 'Ficha da obra', 'Blocos',
   'Informe quantos blocos (torres/edifícios independentes) compõem o empreendimento.',
   'Organiza medição e custos por bloco quando a obra tem mais de uma torre.',
   '2 (Bloco A e Bloco B).',
   'Lançar 0 quando há um único bloco — use 1 para um bloco.',
   'hub_projetos', 10, 'publicado'),
  ('projetos.obra_ficha.unidades', '/dashboard/projetos/obras/[id]/ficha', 'Ficha da obra', 'Unidades',
   'Informe o total de unidades autônomas (apartamentos, lojas, salas) do empreendimento.',
   'Base para indicadores por unidade e para a venda/entrega das unidades.',
   '48 (apartamentos no total).',
   'Contar só as unidades de um bloco quando o empreendimento tem vários.',
   'hub_projetos', 11, 'publicado')
) AS v(chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave);
