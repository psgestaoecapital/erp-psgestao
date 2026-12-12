-- PS EHS · M12 Incidentes · req ac63dacb "Causa raiz: 5 porquês, espinha de peixe, árvore de causas" (onda E7, ausente)
-- Tela: /dashboard/ehs/incidentes
-- A investigação do incidente precisa registrar a ANÁLISE DE CAUSA RAIZ por um dos métodos clássicos: 5 porquês,
-- espinha de peixe (Ishikawa) ou árvore de causas. Esta fatia abre a camada de dados sobre o ehs_incidente já
-- existente: tabela-filha ehs_incidente_causa_raiz (método + conteúdo estruturado + causa raiz concluída) + CRUD
-- guardado + ajuda (RD-95). A UI (editor dos 3 métodos no detalhe do incidente) entra na fatia 2. Aditiva e
-- idempotente: tabela/índices/funções/policy NOVOS; RLS por empresa, REVOKE anon/PUBLIC; escrita só por RPC guardada
-- (SECURITY DEFINER valida a empresa e que o incidente é da mesma empresa). RD-98: exclusão lógica com rastro. Dado de
-- demonstração só nas empresas DEMO (seed guardado por is_demo). Não altera/apaga dado de cliente real.
-- Code: auditor_pdca_1

-- 1) Análise de causa raiz do incidente (um incidente pode ter mais de uma análise/método)
CREATE TABLE IF NOT EXISTS public.ehs_incidente_causa_raiz (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  incidente_id uuid NOT NULL REFERENCES public.ehs_incidente(id),
  metodo text NOT NULL CHECK (metodo IN ('cinco_porques','espinha_peixe','arvore_causas')),
  -- conteúdo estruturado por método (ex.: 5 porquês = [{pergunta,resposta}]; espinha = {categoria:[causas]}).
  conteudo jsonb NOT NULL DEFAULT '{}'::jsonb,
  conclusao text,                                 -- a causa raiz identificada
  analisado_por text,
  analisado_em date NOT NULL DEFAULT current_date,
  ativo boolean NOT NULL DEFAULT true,
  criado_por uuid, criado_em timestamptz NOT NULL DEFAULT now(), atualizado_em timestamptz NOT NULL DEFAULT now(),
  excluido_em timestamptz, excluido_por uuid, excluido_motivo text
);
CREATE INDEX IF NOT EXISTS ix_ehs_incidente_causa_raiz_incidente
  ON public.ehs_incidente_causa_raiz(company_id, incidente_id) WHERE ativo;

ALTER TABLE public.ehs_incidente_causa_raiz ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ehs_incidente_causa_raiz FROM anon, PUBLIC;
GRANT SELECT ON public.ehs_incidente_causa_raiz TO authenticated;
DROP POLICY IF EXISTS ehs_incidente_causa_raiz_sel_por_empresa ON public.ehs_incidente_causa_raiz;
CREATE POLICY ehs_incidente_causa_raiz_sel_por_empresa ON public.ehs_incidente_causa_raiz
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT get_user_company_ids()) OR is_admin());

-- 2) Salvar (incluir/editar) — SECURITY DEFINER guardada (valida empresa + dono do incidente)
CREATE OR REPLACE FUNCTION public.fn_ehs_incidente_causa_raiz_salvar(p_dados jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE
  v_id uuid := NULLIF(p_dados->>'id','')::uuid;
  v_comp uuid := NULLIF(p_dados->>'company_id','')::uuid;
  v_inc uuid := NULLIF(p_dados->>'incidente_id','')::uuid;
  v_met text := NULLIF(btrim(coalesce(p_dados->>'metodo','')),'');
  v_cont jsonb := coalesce(p_dados->'conteudo','{}'::jsonb);
  v_dono uuid;
BEGIN
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'empresa_obrigatoria'); END IF;
  IF NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF v_met IS NULL OR v_met NOT IN ('cinco_porques','espinha_peixe','arvore_causas') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'metodo_invalido'); END IF;
  IF jsonb_typeof(v_cont) NOT IN ('object','array') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'conteudo_invalido'); END IF;

  IF v_id IS NULL THEN
    IF v_inc IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'incidente_obrigatorio'); END IF;
    SELECT company_id INTO v_dono FROM ehs_incidente WHERE id = v_inc AND ativo;
    IF v_dono IS NULL OR v_dono <> v_comp THEN RETURN jsonb_build_object('ok', false, 'erro', 'incidente_nao_encontrado'); END IF;
    INSERT INTO ehs_incidente_causa_raiz
      (company_id, incidente_id, metodo, conteudo, conclusao, analisado_por, analisado_em, criado_por)
    VALUES
      (v_comp, v_inc, v_met, v_cont,
       NULLIF(btrim(coalesce(p_dados->>'conclusao','')),''),
       NULLIF(btrim(coalesce(p_dados->>'analisado_por','')),''),
       coalesce(NULLIF(p_dados->>'analisado_em','')::date, current_date),
       auth.uid())
    RETURNING id INTO v_id;
  ELSE
    SELECT company_id INTO v_dono FROM ehs_incidente_causa_raiz WHERE id = v_id AND ativo;
    IF v_dono IS NULL OR v_dono <> v_comp THEN RETURN jsonb_build_object('ok', false, 'erro', 'registro_nao_encontrado'); END IF;
    UPDATE ehs_incidente_causa_raiz SET
      metodo = v_met, conteudo = v_cont,
      conclusao = NULLIF(btrim(coalesce(p_dados->>'conclusao','')),''),
      analisado_por = NULLIF(btrim(coalesce(p_dados->>'analisado_por','')),''),
      analisado_em = coalesce(NULLIF(p_dados->>'analisado_em','')::date, analisado_em),
      atualizado_em = now()
    WHERE id = v_id;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_incidente_causa_raiz_salvar(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_incidente_causa_raiz_salvar(jsonb) TO authenticated;

-- 3) Listar as análises de um incidente — SECURITY DEFINER guardada
CREATE OR REPLACE FUNCTION public.fn_ehs_incidente_causa_raiz_listar(p_company_id uuid, p_incidente_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v jsonb; v_dono uuid;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  SELECT company_id INTO v_dono FROM ehs_incidente WHERE id = p_incidente_id AND ativo;
  IF v_dono IS NULL OR v_dono <> p_company_id THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'incidente_nao_encontrado'); END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id, 'metodo', a.metodo, 'conteudo', a.conteudo, 'conclusao', a.conclusao,
      'analisado_por', a.analisado_por, 'analisado_em', a.analisado_em
    ) ORDER BY a.criado_em DESC), '[]'::jsonb)
    INTO v
    FROM ehs_incidente_causa_raiz a
   WHERE a.company_id = p_company_id AND a.incidente_id = p_incidente_id AND a.ativo;
  RETURN jsonb_build_object('ok', true, 'itens', v);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_incidente_causa_raiz_listar(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_incidente_causa_raiz_listar(uuid, uuid) TO authenticated;

-- 4) Excluir (lógico, rastro, motivo obrigatório — RD-98)
CREATE OR REPLACE FUNCTION public.fn_ehs_incidente_causa_raiz_excluir(p_id uuid, p_motivo text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v_comp uuid; v_mot text := NULLIF(btrim(coalesce(p_motivo,'')),'');
BEGIN
  SELECT company_id INTO v_comp FROM ehs_incidente_causa_raiz WHERE id = p_id AND ativo;
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'registro_nao_encontrado'); END IF;
  IF NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF v_mot IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'motivo_obrigatorio'); END IF;
  UPDATE ehs_incidente_causa_raiz
     SET ativo = false, excluido_em = now(), excluido_por = auth.uid(), excluido_motivo = v_mot
   WHERE id = p_id;
  RETURN jsonb_build_object('ok', true);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_incidente_causa_raiz_excluir(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_incidente_causa_raiz_excluir(uuid, text) TO authenticated;

-- 5) "?" de ajuda (RD-95)
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('ehs.incidente.causa_raiz.metodo', '/dashboard/ehs/incidentes', 'Causa raiz', 'Método da análise',
   'Escolha o método: 5 porquês (pergunta "por quê" em cadeia), espinha de peixe (causas por categoria: pessoa, método, máquina, material, meio, medição) ou árvore de causas.',
   'Organiza a investigação para chegar à causa de fundo, não só ao sintoma.',
   '5 porquês para um corte na mão; espinha de peixe para uma parada de linha.',
   'Registrar só a causa aparente sem seguir o método até a raiz.',
   'compliance', 60, 'publicado'),
  ('ehs.incidente.causa_raiz.conteudo', '/dashboard/ehs/incidentes', 'Causa raiz', 'Análise',
   'Preencha os passos do método escolhido (as perguntas/respostas dos 5 porquês, as causas por categoria, ou os ramos da árvore).',
   'Guarda o raciocínio completo da investigação, para auditoria e para o plano de ação.',
   '1º porquê: operador escorregou — porque o piso estava molhado — porque…',
   'Deixar a análise vazia e preencher só a conclusão.',
   'compliance', 61, 'publicado'),
  ('ehs.incidente.causa_raiz.conclusao', '/dashboard/ehs/incidentes', 'Causa raiz', 'Causa raiz identificada',
   'Resuma a causa de fundo encontrada, que o plano de ação deve atacar.',
   'Liga a investigação ao plano de ação: a ação tem de eliminar esta causa.',
   'Falta de procedimento de limpeza imediata de vazamentos no setor.',
   'Confundir a causa raiz com o ato inseguro imediato.',
   'compliance', 62, 'publicado')
ON CONFLICT (chave) DO NOTHING;

-- 6) SEED só na DEMO (guardado por is_demo; idempotente: só semeia se o incidente DEMO ainda não tem análise)
INSERT INTO public.ehs_incidente_causa_raiz
  (company_id, incidente_id, metodo, conteudo, conclusao, analisado_por)
SELECT i.company_id, i.id, 'cinco_porques',
  jsonb_build_object('porques', jsonb_build_array(
    jsonb_build_object('pergunta','Por que houve o incidente?','resposta','O colaborador escorregou no piso.'),
    jsonb_build_object('pergunta','Por que o piso estava escorregadio?','resposta','Havia vazamento de óleo não contido.'),
    jsonb_build_object('pergunta','Por que o vazamento não foi contido?','resposta','Não havia rotina de inspeção do equipamento.')
  )),
  'Ausência de rotina de inspeção e contenção de vazamentos no setor.',
  'Equipe SESMT'
FROM ehs_incidente i
JOIN companies c ON c.id = i.company_id
WHERE c.is_demo = true AND i.ativo
  AND i.company_id = 'b0700000-0000-4000-a000-00000000000b'
  AND NOT EXISTS (SELECT 1 FROM ehs_incidente_causa_raiz a WHERE a.incidente_id = i.id)
ORDER BY i.criado_em
LIMIT 1;

-- 7) PROVA RD-38
DO $$
DECLARE v_fn int; v_pol int; v_aj int; v_cols int; v_seed int;
BEGIN
  SELECT count(*) INTO v_fn FROM pg_proc WHERE proname IN
    ('fn_ehs_incidente_causa_raiz_salvar','fn_ehs_incidente_causa_raiz_listar','fn_ehs_incidente_causa_raiz_excluir');
  IF v_fn <> 3 THEN RAISE EXCEPTION 'RD-38: funcoes ausentes (achou %)', v_fn; END IF;

  SELECT count(*) INTO v_cols FROM information_schema.columns
   WHERE table_schema='public' AND table_name='ehs_incidente_causa_raiz'
     AND column_name IN ('company_id','incidente_id','metodo','conteudo','conclusao','ativo');
  IF v_cols <> 6 THEN RAISE EXCEPTION 'RD-38: colunas ausentes (achou %)', v_cols; END IF;

  SELECT count(*) INTO v_pol FROM pg_policies WHERE schemaname='public' AND tablename='ehs_incidente_causa_raiz';
  IF v_pol < 1 THEN RAISE EXCEPTION 'RD-38: policy RLS ausente'; END IF;

  SELECT count(*) INTO v_aj FROM public.erp_ajuda_campo WHERE rota='/dashboard/ehs/incidentes' AND grupo='Causa raiz';
  IF v_aj < 3 THEN RAISE EXCEPTION 'RD-38: ajuda (RD-95) incompleta (achou %)', v_aj; END IF;

  SELECT count(*) INTO v_seed FROM ehs_incidente_causa_raiz WHERE company_id='b0700000-0000-4000-a000-00000000000b';
  IF v_seed < 1 THEN RAISE EXCEPTION 'RD-38: seed DEMO nao gerou analise de causa raiz'; END IF;

  RAISE NOTICE 'RD-38 OK: 3 RPCs + tabela + policy + % ajudas; DEMO com % analise(s) de causa raiz', v_aj, v_seed;
END $$;
