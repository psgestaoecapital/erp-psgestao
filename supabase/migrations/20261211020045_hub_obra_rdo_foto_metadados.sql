-- Hub · Diário de Obra (RDO) · metadados da foto (blueprint tela 321, req 10616e79, essencial).
-- Requisito: "Fotos guardam os metadados disponíveis (data, hora, posição) e o arquivo original;
-- a IA sugere a descrição da imagem, sempre revisável."
--
-- Hoje projetos_obra_rdo.fotos é só um text[] de caminhos no bucket (sem data de captura, sem posição,
-- sem arquivo original, sem descrição). Esta fatia é ADITIVA e NÃO altera o array legado: cria uma tabela
-- por foto com os metadados disponíveis e a descrição (a do usuário e a sugerida pela IA, sempre revisável).
-- A chamada da IA é fatia futura (edge); aqui fica só o armazenamento. O upload segue no bucket já isolado
-- por empresa (projetos-plantas, pasta <company_id>/rdo/<os_id>/...), igual ao RDO; a função só aceita
-- caminho dentro da pasta da OS do RDO.
--
-- Só objetos NOVOS (aditiva, RD-94.1 c):
-- 1) tabela projetos_obra_rdo_foto — uma linha por foto do RDO, RLS por empresa só de leitura, REVOKE anon,
--    exclusão lógica (RD-30). Grava só pela função com guarda.
-- 2) fn_obra_rdo_foto_registrar(rdo, dados) — guarda de empresa (fn__guarda_empresa), valida o caminho na
--    pasta da OS, grava/atualiza os metadados e a descrição da foto (upsert por rdo+caminho).
-- 3) fn_obra_rdo_foto_listar(rdo) — lista as fotos do RDO com metadados, da empresa do usuário.
-- 4) "?" (RD-95) dos dois campos novos visíveis (descrição com sugestão da IA; local e hora da foto).
-- RD-55: nenhum dado de cliente é alterado. Plano de volta: DROP FUNCTION fn_obra_rdo_foto_listar(uuid);
-- DROP FUNCTION fn_obra_rdo_foto_registrar(uuid, jsonb); DROP TABLE projetos_obra_rdo_foto;
-- DELETE das chaves projetos.os_obra.rdo_foto_*.

CREATE TABLE IF NOT EXISTS public.projetos_obra_rdo_foto (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id             uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  obra_id                uuid NOT NULL REFERENCES public.projetos_obras(id),
  rdo_id                 uuid NOT NULL REFERENCES public.projetos_obra_rdo(id) ON DELETE CASCADE,
  caminho                text NOT NULL,
  caminho_original       text,
  capturada_em           timestamptz,
  latitude               numeric(9,6) CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
  longitude              numeric(9,6) CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),
  descricao              text,
  descricao_ia           text,
  descricao_ia_revisada  boolean NOT NULL DEFAULT false,
  criado_por             uuid,
  criado_em              timestamptz NOT NULL DEFAULT now(),
  atualizado_em          timestamptz NOT NULL DEFAULT now(),
  excluido_em            timestamptz,
  excluido_por           uuid
);
CREATE UNIQUE INDEX IF NOT EXISTS projetos_obra_rdo_foto_rdo_caminho_uq
  ON public.projetos_obra_rdo_foto (rdo_id, caminho) WHERE excluido_em IS NULL;
CREATE INDEX IF NOT EXISTS projetos_obra_rdo_foto_idx
  ON public.projetos_obra_rdo_foto (company_id, rdo_id, capturada_em DESC NULLS LAST) WHERE excluido_em IS NULL;

ALTER TABLE public.projetos_obra_rdo_foto ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.projetos_obra_rdo_foto FROM PUBLIC, anon;
DROP POLICY IF EXISTS projetos_obra_rdo_foto_ler ON public.projetos_obra_rdo_foto;
CREATE POLICY projetos_obra_rdo_foto_ler ON public.projetos_obra_rdo_foto FOR SELECT TO authenticated
  USING (public.is_admin() OR company_id IN (SELECT public.get_user_company_ids()));
GRANT SELECT ON public.projetos_obra_rdo_foto TO authenticated;

-- Grava/atualiza os metadados e a descrição de UMA foto do RDO (upsert por rdo+caminho).
CREATE OR REPLACE FUNCTION public.fn_obra_rdo_foto_registrar(p_rdo_id uuid, p_dados jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_company uuid; v_obra uuid; v_os uuid; v_id uuid;
  v_caminho text := NULLIF(btrim(COALESCE(p_dados->>'caminho', '')), '');
  v_caminho_orig text := NULLIF(btrim(COALESCE(p_dados->>'caminho_original', '')), '');
  v_capturada timestamptz := NULLIF(p_dados->>'capturada_em', '')::timestamptz;
  v_lat numeric := NULLIF(p_dados->>'latitude', '')::numeric;
  v_lng numeric := NULLIF(p_dados->>'longitude', '')::numeric;
  v_desc text := NULLIF(btrim(COALESCE(p_dados->>'descricao', '')), '');
  v_desc_ia text := NULLIF(btrim(COALESCE(p_dados->>'descricao_ia', '')), '');
  v_ia_revisada boolean := COALESCE((p_dados->>'descricao_ia_revisada')::boolean, false);
BEGIN
  SELECT company_id, obra_id, os_id INTO v_company, v_obra, v_os
    FROM public.projetos_obra_rdo WHERE id = p_rdo_id AND excluido_em IS NULL;
  IF v_company IS NULL THEN RAISE EXCEPTION 'Diário (RDO) não encontrado'; END IF;
  PERFORM public.fn__guarda_empresa(v_company);

  IF v_caminho IS NULL THEN RAISE EXCEPTION 'Informe o caminho da foto'; END IF;
  IF v_caminho NOT LIKE v_company::text || '/rdo/' || v_os::text || '/%' THEN
    RAISE EXCEPTION 'Foto fora da pasta desta OS';
  END IF;
  IF v_caminho_orig IS NOT NULL AND v_caminho_orig NOT LIKE v_company::text || '/rdo/' || v_os::text || '/%' THEN
    RAISE EXCEPTION 'Arquivo original fora da pasta desta OS';
  END IF;
  IF v_capturada IS NOT NULL AND v_capturada > now() + interval '1 day' THEN
    RAISE EXCEPTION 'A data/hora da captura não pode ser futura';
  END IF;
  IF v_lat IS NOT NULL AND (v_lat < -90 OR v_lat > 90) THEN RAISE EXCEPTION 'Latitude inválida'; END IF;
  IF v_lng IS NOT NULL AND (v_lng < -180 OR v_lng > 180) THEN RAISE EXCEPTION 'Longitude inválida'; END IF;

  SELECT id INTO v_id FROM public.projetos_obra_rdo_foto
    WHERE rdo_id = p_rdo_id AND caminho = v_caminho AND excluido_em IS NULL;
  IF v_id IS NULL THEN
    INSERT INTO public.projetos_obra_rdo_foto
      (company_id, obra_id, rdo_id, caminho, caminho_original, capturada_em, latitude, longitude,
       descricao, descricao_ia, descricao_ia_revisada, criado_por)
    VALUES (v_company, v_obra, p_rdo_id, v_caminho, v_caminho_orig, v_capturada, v_lat, v_lng,
       v_desc, v_desc_ia, v_ia_revisada, auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.projetos_obra_rdo_foto SET
      caminho_original = COALESCE(v_caminho_orig, caminho_original),
      capturada_em = COALESCE(v_capturada, capturada_em),
      latitude = COALESCE(v_lat, latitude),
      longitude = COALESCE(v_lng, longitude),
      descricao = v_desc,
      descricao_ia = COALESCE(v_desc_ia, descricao_ia),
      descricao_ia_revisada = v_ia_revisada,
      atualizado_em = now()
    WHERE id = v_id;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $$;
REVOKE ALL ON FUNCTION public.fn_obra_rdo_foto_registrar(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_obra_rdo_foto_registrar(uuid, jsonb) TO authenticated, service_role;

-- Lista as fotos de um RDO com metadados (só da empresa do usuário).
CREATE OR REPLACE FUNCTION public.fn_obra_rdo_foto_listar(p_rdo_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_company uuid;
BEGIN
  SELECT company_id INTO v_company FROM public.projetos_obra_rdo WHERE id = p_rdo_id AND excluido_em IS NULL;
  IF v_company IS NULL THEN RAISE EXCEPTION 'Diário (RDO) não encontrado'; END IF;
  PERFORM public.fn__guarda_empresa(v_company);
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', f.id, 'caminho', f.caminho, 'caminho_original', f.caminho_original,
      'capturada_em', f.capturada_em, 'latitude', f.latitude, 'longitude', f.longitude,
      'descricao', f.descricao, 'descricao_ia', f.descricao_ia, 'descricao_ia_revisada', f.descricao_ia_revisada
    ) ORDER BY f.capturada_em DESC NULLS LAST, f.criado_em DESC)
    FROM public.projetos_obra_rdo_foto f
    WHERE f.rdo_id = p_rdo_id AND f.company_id = v_company AND f.excluido_em IS NULL
  ), '[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.fn_obra_rdo_foto_listar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_obra_rdo_foto_listar(uuid) TO authenticated, service_role;

-- RD-95: "?" dos dois campos novos visíveis da foto do diário.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
VALUES
  ('projetos.os_obra.rdo_foto_descricao', '/dashboard/projetos/obras/os', 'OS de obra', 'hub_projetos', 30, 'Descrição da foto',
   'O que a foto mostra. A IA pode sugerir um texto a partir da imagem — ele vem como rascunho e você confere e corrige antes de salvar; a sugestão nunca entra sozinha.',
   'Dá contexto à foto no relatório ao cliente e na busca dos diários.',
   'Impermeabilização da laje do 2º pavimento concluída', 'Deixar a sugestão da IA sem conferir — ela pode errar o serviço ou o local.'),
  ('projetos.os_obra.rdo_foto_local_hora', '/dashboard/projetos/obras/os', 'OS de obra', 'hub_projetos', 31, 'Local e hora da foto',
   'Nada a preencher: vem da própria foto (data, hora e posição, quando o aparelho registra) e o arquivo original é guardado.',
   'Comprova quando e onde a foto foi tirada — prova do andamento numa discussão de prazo ou qualidade.',
   '14/11 09:32 · -23.561, -46.656', 'Achar que falta o local quando a foto foi tirada sem GPS ligado no aparelho.')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo, o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve = EXCLUDED.para_que_serve, exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum,
  vertical = EXCLUDED.vertical, atualizado_em = now();
