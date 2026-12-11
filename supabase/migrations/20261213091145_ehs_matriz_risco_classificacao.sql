-- PS EHS · M2 Gerenciamento de riscos ocupacionais (GRO e PGR, NR-1) — req 321af978.
-- Requisito: "Matriz de risco: Probabilidade × severidade configurável".
-- Entrega: grade 5×5 (probabilidade × severidade) com o nível de risco resultante, CONFIGURÁVEL por empresa.
--   A grade é sempre completa (25 células) calculada pelo produto probabilidade×severidade; a empresa pode
--   PERSONALIZAR o nível e a ação recomendada de qualquer célula (ex.: subir um moderado para substancial).
--   O nível alimenta o grau do inventário de riscos por setor (ehs_matriz_risco_setor / prod_setor_risco).
--
-- Tabela nova ehs_matriz_risco_classe: só guarda as células PERSONALIZADAS (override). RLS ligada, SEM policy,
--   REVOKE de anon/authenticated → acesso só pelas RPCs guardadas (padrão do núcleo). Escrita confere a empresa
--   (get_user_company_ids/is_admin) e grava autoria por auth.uid().
-- Aditiva e idempotente. Não toca dado de cliente, NR-36, outras RLS/policies nem catálogos de outras áreas.
-- Nada retroativo: a grade não reescreve nenhum risco já lançado — é referência de classificação.
-- RD-100: nenhum nome de sistema de terceiros. Faixa de segundos :45.
-- Code: aud8claudeps

-- 1) Tabela dos overrides de célula (sem acesso direto; só RPC). A grade padrão é calculada; aqui só o que mudou.
CREATE TABLE IF NOT EXISTS public.ehs_matriz_risco_classe (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  probabilidade smallint NOT NULL CHECK (probabilidade BETWEEN 1 AND 5),
  severidade smallint NOT NULL CHECK (severidade BETWEEN 1 AND 5),
  nivel text NOT NULL CHECK (nivel IN ('trivial','toleravel','moderado','substancial','intoleravel')),
  acao text,                                   -- ação/resposta recomendada (opcional; cai no padrão do nível)
  criado_por uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  atualizado_por uuid,
  updated_at timestamptz,
  UNIQUE (company_id, probabilidade, severidade)
);
CREATE INDEX IF NOT EXISTS ix_ehs_matriz_risco_classe_company ON public.ehs_matriz_risco_classe(company_id);
ALTER TABLE public.ehs_matriz_risco_classe ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ehs_matriz_risco_classe FROM anon, authenticated;

-- 2) Listar a grade 5×5 completa (padrão calculado + overrides da empresa) — SECURITY DEFINER guardada
CREATE OR REPLACE FUNCTION public.fn_ehs_matriz_risco_listar(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v jsonb; r jsonb;
BEGIN
  IF p_company_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'empresa_obrigatoria'); END IF;
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;

  WITH grid AS (
    SELECT p AS probabilidade, s AS severidade, (p * s) AS produto
    FROM generate_series(1,5) p, generate_series(1,5) s
  ),
  base AS (
    SELECT g.*,
      CASE
        WHEN produto <= 2  THEN 'trivial'
        WHEN produto <= 4  THEN 'toleravel'
        WHEN produto <= 9  THEN 'moderado'
        WHEN produto <= 15 THEN 'substancial'
        ELSE 'intoleravel'
      END AS nivel_padrao
    FROM grid g
  ),
  eff AS (
    SELECT b.probabilidade, b.severidade, b.produto, b.nivel_padrao,
      coalesce(o.nivel, b.nivel_padrao) AS nivel,
      (o.id IS NOT NULL) AS personalizado,
      NULLIF(btrim(coalesce(o.acao,'')),'') AS acao_salva
    FROM base b
    LEFT JOIN ehs_matriz_risco_classe o
      ON o.company_id = p_company_id AND o.probabilidade = b.probabilidade AND o.severidade = b.severidade
  )
  SELECT jsonb_agg(
           jsonb_build_object(
             'probabilidade', probabilidade, 'severidade', severidade, 'produto', produto,
             'nivel', nivel, 'nivel_padrao', nivel_padrao, 'personalizado', personalizado,
             'acao', coalesce(acao_salva, CASE nivel
               WHEN 'trivial'     THEN 'Risco trivial — monitorar; sem ação adicional necessária.'
               WHEN 'toleravel'   THEN 'Risco tolerável — manter os controles atuais e reavaliar periodicamente.'
               WHEN 'moderado'    THEN 'Risco moderado — definir plano de ação com prazo para reduzir o risco.'
               WHEN 'substancial' THEN 'Risco substancial — ação prioritária; não iniciar/continuar a tarefa até reduzir o risco.'
               ELSE 'Risco intolerável — interromper a atividade até que o risco seja controlado.'
             END)
           ) ORDER BY severidade DESC, probabilidade
         ),
         jsonb_build_object(
           'trivial',     count(*) FILTER (WHERE nivel='trivial'),
           'toleravel',   count(*) FILTER (WHERE nivel='toleravel'),
           'moderado',    count(*) FILTER (WHERE nivel='moderado'),
           'substancial', count(*) FILTER (WHERE nivel='substancial'),
           'intoleravel', count(*) FILTER (WHERE nivel='intoleravel'),
           'personalizadas', count(*) FILTER (WHERE personalizado)
         )
    INTO v, r
  FROM eff;

  RETURN jsonb_build_object('ok', true, 'celulas', coalesce(v,'[]'::jsonb), 'resumo', r);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_matriz_risco_listar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_matriz_risco_listar(uuid) TO authenticated;

-- 3) Personalizar uma célula (nível e/ou ação). Igual ao padrão → remove o override (volta ao calculado).
CREATE OR REPLACE FUNCTION public.fn_ehs_matriz_risco_salvar(p_dados jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE
  v_comp uuid := NULLIF(p_dados->>'company_id','')::uuid;
  v_prob smallint := NULLIF(p_dados->>'probabilidade','')::smallint;
  v_sev  smallint := NULLIF(p_dados->>'severidade','')::smallint;
  v_nivel text := NULLIF(btrim(coalesce(p_dados->>'nivel','')),'');
  v_acao text := NULLIF(btrim(coalesce(p_dados->>'acao','')),'');
  v_padrao text;
  v_produto int;
BEGIN
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'empresa_obrigatoria'); END IF;
  IF NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF v_prob IS NULL OR v_prob < 1 OR v_prob > 5 OR v_sev IS NULL OR v_sev < 1 OR v_sev > 5 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'probabilidade_severidade_de_1_a_5'); END IF;
  IF v_nivel IS NULL OR v_nivel NOT IN ('trivial','toleravel','moderado','substancial','intoleravel') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nivel_invalido'); END IF;

  v_produto := v_prob::int * v_sev::int;
  v_padrao := CASE
    WHEN v_produto <= 2  THEN 'trivial'
    WHEN v_produto <= 4  THEN 'toleravel'
    WHEN v_produto <= 9  THEN 'moderado'
    WHEN v_produto <= 15 THEN 'substancial'
    ELSE 'intoleravel' END;

  -- Se o usuário deixou a célula igual ao padrão (mesmo nível e sem ação própria), não guarda override.
  IF v_nivel = v_padrao AND v_acao IS NULL THEN
    DELETE FROM ehs_matriz_risco_classe
     WHERE company_id = v_comp AND probabilidade = v_prob AND severidade = v_sev;
    RETURN jsonb_build_object('ok', true, 'personalizado', false);
  END IF;

  INSERT INTO ehs_matriz_risco_classe (company_id, probabilidade, severidade, nivel, acao, criado_por)
  VALUES (v_comp, v_prob, v_sev, v_nivel, v_acao, auth.uid())
  ON CONFLICT (company_id, probabilidade, severidade)
  DO UPDATE SET nivel = EXCLUDED.nivel, acao = EXCLUDED.acao,
                atualizado_por = auth.uid(), updated_at = now();
  RETURN jsonb_build_object('ok', true, 'personalizado', true);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_matriz_risco_salvar(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_matriz_risco_salvar(jsonb) TO authenticated;

-- 4) Restaurar a grade padrão (remove todos os overrides da empresa)
CREATE OR REPLACE FUNCTION public.fn_ehs_matriz_risco_restaurar(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
BEGIN
  IF p_company_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'empresa_obrigatoria'); END IF;
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  DELETE FROM ehs_matriz_risco_classe WHERE company_id = p_company_id;
  RETURN jsonb_build_object('ok', true);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_matriz_risco_restaurar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_matriz_risco_restaurar(uuid) TO authenticated;

-- 5) Menu (leaf da área EHS/compliance, espelhando ehs_matriz_risco_setor)
INSERT INTO public.module_catalog
  (id, nome, grupo, icone, rota, ordem, ativo, descricao, is_shared, legacy, subgrupo, surface_in_groups,
   so_demo, so_ps, diferencial, ehs_modulo, rbac_isento, dependencies)
VALUES
  ('ehs_matriz_risco_classe', 'Matriz de classificação de risco', 'compliance', 'LayoutGrid',
   '/dashboard/ehs/matriz/classificacao', 22, true,
   'Grade probabilidade × severidade (5×5) com o nível de risco resultante, configurável por empresa (GRO/PGR, NR-1).',
   true, false, 'incidentes_riscos', ARRAY[]::text[], false, false, false, 'completo', false, ARRAY[]::text[])
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.plan_modules (id, plan_id, module_id, is_default_active, minimum_sla, legacy)
SELECT gen_random_uuid(), 'v15_compliance', 'ehs_matriz_risco_classe', true, 'basic', false
WHERE EXISTS (SELECT 1 FROM public.plan_catalog pc WHERE pc.id = 'v15_compliance')
  AND NOT EXISTS (SELECT 1 FROM public.plan_modules pm WHERE pm.plan_id = 'v15_compliance' AND pm.module_id = 'ehs_matriz_risco_classe');

-- 6) Tela em system_screens (entrega só conta se o usuário a enxerga)
INSERT INTO public.system_screens
  (id, rota, area, titulo, descricao_funcional, estado_real, prioridade_monitoramento, auditavel_robo, motivo_nao_auditavel)
VALUES
  ('dashboard.ehs_matriz_risco_classe', '/dashboard/ehs/matriz/classificacao', 'ehs', 'Matriz de classificação de risco',
   'M2 (GRO/PGR, NR-1): grade probabilidade × severidade (5×5) com o nível de risco resultante (trivial a intolerável), configurável por empresa. Alimenta o grau do inventário de riscos por setor.',
   'parcial', 'alta', true, NULL)
ON CONFLICT (id) DO UPDATE SET descricao_funcional = EXCLUDED.descricao_funcional, estado_real = EXCLUDED.estado_real;

INSERT INTO public.feature_catalog (id, module_id, area, titulo, status, percentual_pronto, prioridade, descricao_executiva, descricao_tecnica)
VALUES ('F.ehs.matriz_risco.classe', 'ehs_matriz_risco_classe', 'compliance', 'Matriz de classificação de risco (probabilidade × severidade)',
        'parcial', 60, 'alta',
        'Grade 5×5 configurável que define o nível de risco por probabilidade × severidade (GRO/PGR, NR-1).',
        'ehs_matriz_risco_classe + fn_ehs_matriz_risco_listar/salvar/restaurar; tela /dashboard/ehs/matriz/classificacao')
ON CONFLICT (id) DO NOTHING;

-- 7) "?" de ajuda (RD-95) — um por campo/ação da tela
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('ehs.matriz_risco.classificacao', '/dashboard/ehs/matriz/classificacao', 'Classificação de risco', 'Matriz de classificação de risco',
   'A grade cruza a probabilidade (chance de acontecer) com a severidade (gravidade do dano) e mostra o nível de risco de cada combinação.',
   'Padroniza como a empresa classifica os riscos do GRO/PGR (NR-1); o nível orienta a prioridade de ação.',
   'Probabilidade 4 × severidade 5 = 20 → risco intolerável.',
   'Classificar cada risco de um jeito: a grade garante o mesmo critério para todos.',
   'compliance', 1, 'publicado'),
  ('ehs.matriz_risco.probabilidade', '/dashboard/ehs/matriz/classificacao', 'Classificação de risco', 'Probabilidade (1–5)',
   'A chance de o evento acontecer, de 1 (raro) a 5 (quase certo). É a coluna da grade.',
   'Entra no cálculo do nível (probabilidade × severidade).',
   '1 = improvável acontecer; 5 = acontece com frequência.',
   'Confundir com severidade: aqui é a chance, não o tamanho do dano.',
   'compliance', 2, 'publicado'),
  ('ehs.matriz_risco.severidade', '/dashboard/ehs/matriz/classificacao', 'Classificação de risco', 'Severidade (1–5)',
   'A gravidade do dano se o evento acontecer, de 1 (leve) a 5 (fatal/incapacitante). É a linha da grade.',
   'Entra no cálculo do nível (probabilidade × severidade).',
   '1 = primeiro socorro simples; 5 = óbito ou invalidez.',
   'Usar sempre 5: calibre pela realidade, senão tudo vira intolerável.',
   'compliance', 3, 'publicado'),
  ('ehs.matriz_risco.nivel', '/dashboard/ehs/matriz/classificacao', 'Classificação de risco', 'Nível de risco',
   'O resultado da célula: trivial, tolerável, moderado, substancial ou intolerável. Vem do cálculo, mas você pode personalizar.',
   'Define a prioridade e a ação: quanto mais alto, mais urgente tratar.',
   'Moderado → plano de ação com prazo; intolerável → parar a atividade.',
   'Rebaixar o nível só para "ficar verde": a classificação precisa refletir o risco real.',
   'compliance', 4, 'publicado'),
  ('ehs.matriz_risco.acao', '/dashboard/ehs/matriz/classificacao', 'Classificação de risco', 'Ação recomendada',
   'O que fazer quando um risco cai nessa célula (resposta/prazo). Em branco, usa o texto padrão do nível.',
   'Transforma a classificação em conduta clara para quem opera.',
   'Substancial → "não iniciar a tarefa até instalar a proteção".',
   'Deixar a ação de um risco alto vaga: a resposta precisa ser acionável.',
   'compliance', 5, 'publicado'),
  ('ehs.matriz_risco.personalizar', '/dashboard/ehs/matriz/classificacao', 'Classificação de risco', 'Personalizar célula',
   'Abre a célula para mudar o nível e a ação daquela combinação de probabilidade × severidade.',
   'Permite adequar a grade à política de risco da empresa sem fugir do cálculo base.',
   'Subir uma célula de moderado para substancial por decisão do responsável técnico.',
   'Personalizar sem registrar o porquê na política: mantenha o critério documentado.',
   'compliance', 6, 'publicado'),
  ('ehs.matriz_risco.restaurar', '/dashboard/ehs/matriz/classificacao', 'Classificação de risco', 'Restaurar padrão',
   'Desfaz todas as personalizações e volta a grade para o cálculo padrão (probabilidade × severidade).',
   'Recomeça de uma base conhecida quando a configuração ficou confusa.',
   'Após testes, restaurar para a grade padrão antes de publicar a política.',
   'Restaurar sem avisar a equipe: as personalizações combinadas são perdidas.',
   'compliance', 7, 'publicado')
ON CONFLICT (chave) DO NOTHING;

-- 8) Seed de demonstração — SÓ na DEMO EHS (…00b), idempotente (nunca dado de cliente): 2 células personalizadas
INSERT INTO public.ehs_matriz_risco_classe (company_id, probabilidade, severidade, nivel, acao)
SELECT d.company_id, d.probabilidade, d.severidade, d.nivel, d.acao
FROM (VALUES
  ('b0700000-0000-4000-a000-00000000000b'::uuid, 3::smallint, 3::smallint, 'substancial',
   'Política PS: toda combinação média/média é tratada como substancial (ação prioritária com prazo).'),
  ('b0700000-0000-4000-a000-00000000000b'::uuid, 2::smallint, 5::smallint, 'intoleravel',
   'Severidade fatal: mesmo com baixa probabilidade, interromper a atividade até controle duplo.')
) AS d(company_id, probabilidade, severidade, nivel, acao)
WHERE EXISTS (SELECT 1 FROM public.companies c WHERE c.id = d.company_id AND c.is_demo = true)
  AND NOT EXISTS (
    SELECT 1 FROM public.ehs_matriz_risco_classe e
     WHERE e.company_id = d.company_id AND e.probabilidade = d.probabilidade AND e.severidade = d.severidade);
