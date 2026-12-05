-- HUB-4 · Tela 321 (Diário de Obra / RDO) · req 32e5bdfb (parcial → avança)
-- "Diário com clima, equipes e quantidade de trabalhadores, equipamentos, materiais recebidos e usados…"
-- Fatia: registra EQUIPAMENTOS e MATERIAIS do dia no RDO. Aditiva e idempotente.
--  - duas colunas de texto novas (nullable) em projetos_obra_rdo;
--  - fn_obra_rdo_salvar passa a gravar os dois campos, com a mesma proteção do
--    quantidade_executada: tela antiga (sem o campo) NÃO apaga o que já estava lançado;
--  - duas chaves de ajuda RD-95 para os campos novos do formulário.
-- RLS/GRANT: projetos_obra_rdo já tem RLS por empresa e REVOKE anon; as colunas são texto
-- descritivo (não é salário/custo) — nenhum GRANT por coluna novo é necessário.

ALTER TABLE public.projetos_obra_rdo ADD COLUMN IF NOT EXISTS equipamentos text;
ALTER TABLE public.projetos_obra_rdo ADD COLUMN IF NOT EXISTS materiais text;

CREATE OR REPLACE FUNCTION public.fn_obra_rdo_salvar(p_os_id uuid, p_dados jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_company uuid; v_obra uuid; v_status text; v_id uuid;
  v_data date := COALESCE(NULLIF(p_dados->>'data', '')::date, current_date);
  v_clima text := COALESCE(NULLIF(p_dados->>'clima', ''), 'sol');
  v_efetivo integer := COALESCE(NULLIF(p_dados->>'efetivo', '')::integer, 0);
  v_ativ text := NULLIF(btrim(COALESCE(p_dados->>'atividades', '')), '');
  v_ocor text := NULLIF(btrim(COALESCE(p_dados->>'ocorrencias', '')), '');
  v_equip text := NULLIF(btrim(COALESCE(p_dados->>'equipamentos', '')), '');
  v_mater text := NULLIF(btrim(COALESCE(p_dados->>'materiais', '')), '');
  v_qtd numeric := NULLIF(replace(btrim(COALESCE(p_dados->>'quantidade_executada', '')), ',', '.'), '')::numeric;
  v_fotos text[] := COALESCE(ARRAY(SELECT jsonb_array_elements_text(COALESCE(p_dados->'fotos', '[]'::jsonb))), '{}');
BEGIN
  SELECT company_id, obra_id, status INTO v_company, v_obra, v_status
    FROM public.projetos_obra_os WHERE id = p_os_id AND excluido_em IS NULL;
  IF v_company IS NULL THEN RAISE EXCEPTION 'OS não encontrada'; END IF;
  PERFORM public.fn__guarda_empresa(v_company);
  IF v_status NOT IN ('aberta', 'em_execucao') THEN
    RAISE EXCEPTION 'Só dá para lançar o diário em OS aberta ou em execução';
  END IF;
  IF v_data > current_date THEN RAISE EXCEPTION 'O diário é do dia que já aconteceu — a data não pode ser futura'; END IF;
  IF v_clima NOT IN ('sol', 'nublado', 'chuva', 'chuva_forte') THEN RAISE EXCEPTION 'Clima inválido'; END IF;
  IF v_efetivo < 0 THEN RAISE EXCEPTION 'O efetivo não pode ser negativo'; END IF;
  IF v_ativ IS NULL AND v_ocor IS NULL THEN RAISE EXCEPTION 'Conte o que foi feito ou o que aconteceu no dia'; END IF;
  IF v_qtd < 0 THEN RAISE EXCEPTION 'A quantidade executada não pode ser negativa'; END IF;
  IF cardinality(v_fotos) > 10 THEN RAISE EXCEPTION 'No máximo 10 fotos por dia'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(v_fotos) f WHERE f NOT LIKE v_company::text || '/rdo/' || p_os_id::text || '/%') THEN
    RAISE EXCEPTION 'Foto fora da pasta desta OS';
  END IF;

  SELECT id INTO v_id FROM public.projetos_obra_rdo WHERE os_id = p_os_id AND data = v_data AND excluido_em IS NULL;
  IF v_id IS NULL THEN
    INSERT INTO public.projetos_obra_rdo
      (company_id, obra_id, os_id, data, clima, praticavel, efetivo, atividades, ocorrencias, equipamentos, materiais, fotos, criado_por, quantidade_executada)
    VALUES (v_company, v_obra, p_os_id, v_data, v_clima, COALESCE((p_dados->>'praticavel')::boolean, true), v_efetivo,
      v_ativ, v_ocor, v_equip, v_mater, v_fotos, auth.uid(), v_qtd)
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.projetos_obra_rdo SET clima = v_clima, praticavel = COALESCE((p_dados->>'praticavel')::boolean, true),
      efetivo = v_efetivo, atividades = v_ativ, ocorrencias = v_ocor, fotos = v_fotos, atualizado_em = now(),
      -- tela antiga (sem o campo) não apaga o que já foi lançado
      quantidade_executada = CASE WHEN p_dados ? 'quantidade_executada' THEN v_qtd ELSE quantidade_executada END,
      equipamentos = CASE WHEN p_dados ? 'equipamentos' THEN v_equip ELSE equipamentos END,
      materiais = CASE WHEN p_dados ? 'materiais' THEN v_mater ELSE materiais END
    WHERE id = v_id;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $function$;

-- Reafirma a guarda de acesso da função SECURITY DEFINER (CREATE OR REPLACE preserva os grants,
-- mas o check-fn-guards exige o REVOKE/GRANT explícito a cada recriação).
REVOKE ALL ON FUNCTION public.fn_obra_rdo_salvar(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_obra_rdo_salvar(uuid, jsonb) TO authenticated, service_role;

-- RD-95: "?" dos campos novos do formulário (rota da tela de OS, como os demais campos do RDO)
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
VALUES
  ('projetos.os_obra.rdo_equipamentos', '/dashboard/projetos/obras/os', 'OS de obra', 'Equipamentos do dia',
   'Liste os equipamentos usados na obra no dia (máquinas, ferramentas de porte, veículos).',
   'Guarda no diário quais equipamentos estiveram em uso, para comprovar mobilização e apurar custo de locação.',
   'Ex.: betoneira, andaime fachadeiro, caminhão munck (meio período)',
   'Deixar genérico demais ("equipamentos diversos"): escreva o que realmente esteve na obra.',
   'hub_projetos', 28),
  ('projetos.os_obra.rdo_materiais', '/dashboard/projetos/obras/os', 'OS de obra', 'Materiais recebidos / usados',
   'Anote os materiais que chegaram à obra e os que foram consumidos no dia.',
   'Registra o movimento de material do dia, base para conferir entregas e o consumo previsto × real.',
   'Ex.: recebidas 40 placas de forro; usados 12 sacos de argamassa',
   'Confundir material recebido com consumido: diga o que chegou e o que foi usado.',
   'hub_projetos', 29)
ON CONFLICT (chave) DO NOTHING;
