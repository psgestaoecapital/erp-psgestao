-- P&M · Importador de pauta v2 · FUNDAÇÃO DO BANCO (CEO 02/12 · CODE_MANUAL_pm_importar_pauta_v2)
-- A piloto exportou 519 jobs do sistema anterior; rodando o importador atual, só ~15 de 67 clientes ligam
-- (o cadastro está duplicado: a RPC casa só nome EXATO e desiste quando há mais de um). Esta fatia é SÓ a
-- base de banco que as telas de "Ligar clientes / Quem é quem / Peças" vão usar:
--   1) pm_importacao_perfil  — o mapa de colunas por origem, para a próxima importação já vir pronto;
--   2) pm_importacao_vinculo — a escolha aprendida (texto do sistema anterior → destino), para ligar sozinho;
--   3) fn_pm_importacao_resolver_cliente — o resolvedor CANÔNICO de cliente (CNPJ → nome exato → semelhança).
-- 100% ADITIVO: 2 tabelas NOVAS + RPCs NOVAS. NÃO escreve em cadastro de cliente (erp_clientes/agency_clientes):
-- só LÊ para sugerir. Quem cria cliente é a tela, pela pessoa (regra do CEO). Não toca dado da piloto.
-- Segurança: RLS por company_id, REVOKE anon/PUBLIC, guarda de empresa (fn_agency_assert), SECURITY DEFINER.
-- pg_trgm e unaccent confirmados em schema public ANTES (lição #7436).

-- =====================================================================================================
-- 1) Perfil de importação: o mapa de colunas (jsonb) por empresa + origem. A próxima importação reusa.
-- =====================================================================================================
CREATE TABLE IF NOT EXISTS public.pm_importacao_perfil (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL,
  origem         text NOT NULL,                    -- 'siga' | 'planilha_ps' | 'outro'
  mapa           jsonb NOT NULL DEFAULT '{}'::jsonb,
  criado_em      timestamptz NOT NULL DEFAULT now(),
  criado_por     uuid,
  atualizado_em  timestamptz NOT NULL DEFAULT now(),
  atualizado_por uuid,
  CONSTRAINT pm_importacao_perfil_origem_ok CHECK (btrim(origem) <> ''),
  CONSTRAINT pm_importacao_perfil_unq UNIQUE (company_id, origem)
);

CREATE INDEX IF NOT EXISTS pm_importacao_perfil_company
  ON public.pm_importacao_perfil (company_id, origem);

ALTER TABLE public.pm_importacao_perfil ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pm_importacao_perfil FROM anon;
REVOKE ALL ON public.pm_importacao_perfil FROM PUBLIC;
GRANT SELECT ON public.pm_importacao_perfil TO authenticated;
DROP POLICY IF EXISTS pm_importacao_perfil_sel ON public.pm_importacao_perfil;
CREATE POLICY pm_importacao_perfil_sel ON public.pm_importacao_perfil
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()));

-- =====================================================================================================
-- 2) Vínculo aprendido: texto do sistema anterior (cliente/responsável/peça) → destino escolhido.
--    Guardar a escolha faz a próxima importação ligar sozinha. destino_id é opcional (ligar a "nada"
--    também é uma decisão aprendida: "importar sem cliente").
-- =====================================================================================================
CREATE TABLE IF NOT EXISTS public.pm_importacao_vinculo (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL,
  tipo           text NOT NULL,                    -- 'cliente' | 'responsavel' | 'peca'
  texto_origem   text NOT NULL,                    -- como veio no sistema anterior (texto cru)
  texto_norm     text NOT NULL,                    -- normalizado (lower+unaccent+espaços), para casar sozinho
  destino_id     uuid,                             -- cliente/membro/serviço resolvido (NULL = decisão "sem destino")
  criado_em      timestamptz NOT NULL DEFAULT now(),
  criado_por     uuid,
  atualizado_em  timestamptz NOT NULL DEFAULT now(),
  atualizado_por uuid,
  CONSTRAINT pm_importacao_vinculo_tipo_ok CHECK (tipo IN ('cliente','responsavel','peca')),
  CONSTRAINT pm_importacao_vinculo_texto_ok CHECK (btrim(texto_origem) <> ''),
  CONSTRAINT pm_importacao_vinculo_unq UNIQUE (company_id, tipo, texto_norm)
);

CREATE INDEX IF NOT EXISTS pm_importacao_vinculo_lookup
  ON public.pm_importacao_vinculo (company_id, tipo, texto_norm);

ALTER TABLE public.pm_importacao_vinculo ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pm_importacao_vinculo FROM anon;
REVOKE ALL ON public.pm_importacao_vinculo FROM PUBLIC;
GRANT SELECT ON public.pm_importacao_vinculo TO authenticated;
DROP POLICY IF EXISTS pm_importacao_vinculo_sel ON public.pm_importacao_vinculo;
CREATE POLICY pm_importacao_vinculo_sel ON public.pm_importacao_vinculo
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()));

-- =====================================================================================================
-- 3) Normalizador de texto (puro, IMMUTABLE): lower + unaccent + colapsa espaços. Mesma receita do
--    busca_norm (lower(unaccent(...))). Usado pelo resolvedor e para gravar texto_norm do vínculo.
-- =====================================================================================================
CREATE OR REPLACE FUNCTION public.fn_pm_importacao_norm(p_txt text)
  RETURNS text
  LANGUAGE sql IMMUTABLE SET search_path TO 'public'
AS $$
  SELECT lower(public.unaccent(btrim(regexp_replace(COALESCE(p_txt, ''), '\s+', ' ', 'g'))));
$$;

-- =====================================================================================================
-- 4) Resolvedor CANÔNICO de cliente. Ordem: (0) vínculo aprendido, (1) CNPJ, (2) nome exato, (3) top-3
--    por semelhança (pg_trgm). Canônico de um conjunto duplicado = o que JÁ TEM agency_clientes; se
--    nenhum tiver, o mais antigo ativo. SÓ LEITURA: não cria nem inativa nada.
--    Devolve erp_cliente_id (sempre) e agency_cliente_id (quando já existe o espelho da agência, que é o
--    que a Pauta usa); quando agency_cliente_id vem NULL, a tela chama fn_pm_cliente_garantir pela pessoa.
-- =====================================================================================================
CREATE OR REPLACE FUNCTION public.fn_pm_importacao_resolver_cliente(
  p_company_id uuid,
  p_nome       text,
  p_cnpj       text DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_norm      text := public.fn_pm_importacao_norm(p_nome);
  v_cnpj      text := regexp_replace(COALESCE(p_cnpj, ''), '\D', '', 'g');
  v_erp       uuid;
  v_ag        uuid;
  v_nome      text;
  v_ambiguo   boolean := false;
  v_sug       jsonb;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);

  IF v_norm = '' AND v_cnpj = '' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'texto_vazio',
      'detalhe', 'informe o nome do cliente (ou o CNPJ) para ligar'); END IF;

  -- (0) vínculo aprendido pelo texto do sistema anterior
  IF v_norm <> '' THEN
    SELECT destino_id INTO v_ag
      FROM public.pm_importacao_vinculo
     WHERE company_id = p_company_id AND tipo = 'cliente' AND texto_norm = v_norm
     LIMIT 1;
    IF FOUND THEN
      SELECT a.erp_cliente_id, a.nome INTO v_erp, v_nome
        FROM public.agency_clientes a
       WHERE a.id = v_ag AND a.company_id = p_company_id;
      RETURN jsonb_build_object('ok', true, 'via', 'aprendido',
        'match', jsonb_build_object('erp_cliente_id', v_erp, 'agency_cliente_id', v_ag,
                                    'nome', v_nome, 'ambiguo', false),
        'sugestoes', '[]'::jsonb);
    END IF;
  END IF;

  -- (1) CNPJ (autoritativo) — só 11 ou 14 dígitos valem
  IF v_cnpj <> '' AND char_length(v_cnpj) IN (11, 14) THEN
    SELECT e.id, a.id, COALESCE(a.nome, e.razao_social)
      INTO v_erp, v_ag, v_nome
      FROM public.erp_clientes e
      LEFT JOIN public.agency_clientes a
             ON a.erp_cliente_id = e.id AND a.company_id = p_company_id AND a.excluido_em IS NULL
     WHERE e.company_id = p_company_id
       AND e.excluido_em IS NULL
       AND e.documento_digitos = v_cnpj
     ORDER BY (a.id IS NOT NULL) DESC, COALESCE(e.ativo, true) DESC, e.created_at ASC
     LIMIT 1;
    IF v_erp IS NOT NULL THEN
      RETURN jsonb_build_object('ok', true, 'via', 'cnpj',
        'match', jsonb_build_object('erp_cliente_id', v_erp, 'agency_cliente_id', v_ag,
                                    'nome', v_nome, 'ambiguo', false),
        'sugestoes', '[]'::jsonb);
    END IF;
  END IF;

  -- (2) nome EXATO (normalizado) — pode haver vários cadastros do mesmo nome; escolhe o canônico
  IF v_norm <> '' THEN
    WITH cand AS (
      SELECT e.id AS erp_id, a.id AS ag_id, COALESCE(a.nome, e.razao_social) AS nome,
             e.documento_digitos, e.created_at, (a.id IS NOT NULL) AS tem_ag,
             COALESCE(e.ativo, true) AS ativo
        FROM public.erp_clientes e
        LEFT JOIN public.agency_clientes a
               ON a.erp_cliente_id = e.id AND a.company_id = p_company_id AND a.excluido_em IS NULL
       WHERE e.company_id = p_company_id
         AND e.excluido_em IS NULL
         AND public.fn_pm_importacao_norm(e.razao_social) = v_norm
    )
    SELECT erp_id, ag_id, nome,
           (SELECT count(DISTINCT COALESCE(documento_digitos, '')) FROM cand) > 1
      INTO v_erp, v_ag, v_nome, v_ambiguo
      FROM cand
     ORDER BY tem_ag DESC, ativo DESC, created_at ASC
     LIMIT 1;
    IF v_erp IS NOT NULL THEN
      RETURN jsonb_build_object('ok', true, 'via', 'nome_exato',
        'match', jsonb_build_object('erp_cliente_id', v_erp, 'agency_cliente_id', v_ag,
                                    'nome', v_nome, 'ambiguo', v_ambiguo),
        'sugestoes', '[]'::jsonb);
    END IF;
  END IF;

  -- (3) sem match: top-3 por semelhança (pg_trgm) sobre o nome dos clientes da empresa
  IF v_norm <> '' THEN
    SELECT COALESCE(jsonb_agg(x ORDER BY x.score DESC), '[]'::jsonb) INTO v_sug
    FROM (
      SELECT e.id AS erp_cliente_id, a.id AS agency_cliente_id,
             COALESCE(a.nome, e.razao_social) AS nome,
             round(similarity(public.fn_pm_importacao_norm(e.razao_social), v_norm)::numeric, 3) AS score
        FROM public.erp_clientes e
        LEFT JOIN public.agency_clientes a
               ON a.erp_cliente_id = e.id AND a.company_id = p_company_id AND a.excluido_em IS NULL
       WHERE e.company_id = p_company_id
         AND e.excluido_em IS NULL
         AND similarity(public.fn_pm_importacao_norm(e.razao_social), v_norm) >= 0.30
       ORDER BY similarity(public.fn_pm_importacao_norm(e.razao_social), v_norm) DESC
       LIMIT 3
    ) x;
    RETURN jsonb_build_object('ok', true, 'via', 'sugestao',
      'match', NULL, 'sugestoes', v_sug);
  END IF;

  RETURN jsonb_build_object('ok', true, 'via', 'sem_match', 'match', NULL, 'sugestoes', '[]'::jsonb);
END $$;

-- =====================================================================================================
-- 5) Gravar/ler o PERFIL (mapa de colunas) da empresa+origem — escrita só pela RPC (não há policy de UPDATE)
-- =====================================================================================================
CREATE OR REPLACE FUNCTION public.fn_pm_importacao_perfil_salvar(
  p_company_id uuid,
  p_origem     text,
  p_mapa       jsonb
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_origem text := NULLIF(btrim(lower(p_origem)), '');
  v_id     uuid;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);
  IF v_origem IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'origem_obrigatoria', 'campo', 'origem',
      'detalhe', 'escolha de qual sistema a planilha veio (SIGA, Planilha padrão PS ou Outro)'); END IF;

  INSERT INTO public.pm_importacao_perfil (company_id, origem, mapa, criado_por, atualizado_por)
  VALUES (p_company_id, v_origem, COALESCE(p_mapa, '{}'::jsonb), v_uid, v_uid)
  ON CONFLICT (company_id, origem) DO UPDATE
     SET mapa = COALESCE(EXCLUDED.mapa, '{}'::jsonb), atualizado_em = now(), atualizado_por = v_uid
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $$;

CREATE OR REPLACE FUNCTION public.fn_pm_importacao_perfil_ler(
  p_company_id uuid,
  p_origem     text
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE v_mapa jsonb;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);
  SELECT mapa INTO v_mapa FROM public.pm_importacao_perfil
   WHERE company_id = p_company_id AND origem = NULLIF(btrim(lower(p_origem)), '');
  RETURN jsonb_build_object('ok', true, 'mapa', COALESCE(v_mapa, '{}'::jsonb));
END $$;

-- =====================================================================================================
-- 6) Gravar o VÍNCULO aprendido (texto do sistema anterior → destino). destino_id NULL = "sem destino".
-- =====================================================================================================
CREATE OR REPLACE FUNCTION public.fn_pm_importacao_vinculo_salvar(
  p_company_id   uuid,
  p_tipo         text,
  p_texto_origem text,
  p_destino_id   uuid DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_tipo  text := NULLIF(btrim(lower(p_tipo)), '');
  v_texto text := NULLIF(btrim(p_texto_origem), '');
  v_norm  text;
  v_id    uuid;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);
  IF v_tipo IS NULL OR v_tipo NOT IN ('cliente','responsavel','peca') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'tipo_invalido', 'campo', 'tipo',
      'detalhe', 'o tipo do vínculo deve ser cliente, responsavel ou peca'); END IF;
  IF v_texto IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'texto_obrigatorio', 'campo', 'texto_origem',
      'detalhe', 'informe o texto como veio no sistema anterior'); END IF;

  -- destino, quando dado, tem de ser da PRÓPRIA empresa (cliente da agência)
  IF p_destino_id IS NOT NULL AND v_tipo = 'cliente' AND NOT EXISTS (
        SELECT 1 FROM public.agency_clientes a
         WHERE a.id = p_destino_id AND a.company_id = p_company_id AND a.excluido_em IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'destino_invalido', 'campo', 'destino_id',
      'detalhe', 'o cliente escolhido não é da sua agência'); END IF;

  v_norm := public.fn_pm_importacao_norm(v_texto);
  INSERT INTO public.pm_importacao_vinculo (company_id, tipo, texto_origem, texto_norm, destino_id, criado_por, atualizado_por)
  VALUES (p_company_id, v_tipo, v_texto, v_norm, p_destino_id, v_uid, v_uid)
  ON CONFLICT (company_id, tipo, texto_norm) DO UPDATE
     SET destino_id = EXCLUDED.destino_id, texto_origem = EXCLUDED.texto_origem,
         atualizado_em = now(), atualizado_por = v_uid
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $$;

-- grants: sem anon/PUBLIC; só usuário logado
REVOKE ALL ON FUNCTION public.fn_pm_importacao_norm(text) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pm_importacao_resolver_cliente(uuid, text, text) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pm_importacao_perfil_salvar(uuid, text, jsonb) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pm_importacao_perfil_ler(uuid, text) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pm_importacao_vinculo_salvar(uuid, text, text, uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_importacao_norm(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pm_importacao_resolver_cliente(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pm_importacao_perfil_salvar(uuid, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pm_importacao_perfil_ler(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pm_importacao_vinculo_salvar(uuid, text, text, uuid) TO authenticated;
