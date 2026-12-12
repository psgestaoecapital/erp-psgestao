-- ============================================================
-- PS EHS · EHS-L1 · M5 Riscos psicossociais no PGR (NR-1 cap. 1.5) · RD-107
-- Code: aud8claudeps
-- Norma: erp_conformidade_legal NR-1-PSICOSSOCIAL-ADPF1316
--        (06ecd290-3087-471c-9dea-d13c6b262ef9) · prazo ERP 20/12/2026.
-- Requisito do blueprint (vertical 'ehs', tela 5):
--   42cd59ac-2f60-45c2-8d83-216f5eb55021 — "NR-1 cap. 1.5: questionário
--   psicossocial validado, anonimato por grupo (mínimo 5 respostas…)".
-- ============================================================
-- FATIA 1a (SÓ A CONFIGURAÇÃO DO QUESTIONÁRIO — NENHUM DADO PESSOAL AQUI):
-- esta migração cria SÓ o questionário validado configurável (perguntas e escala
-- como DADO, com base legal citada), que o profissional monta por empresa. A COLETA
-- da resposta (anônima, sem identidade) e a leitura SÓ por grupo com mínimo de 5
-- respostas ficam para a FATIA 2 — lá a regra de anonimato aprovada pelo CEO
-- (12/12, nenhum user_id/e-mail/matrícula/IP; leitura só agregada por GHE) será
-- provada com consulta negativa. Aqui a tabela de perguntas/escala NÃO guarda
-- resposta de trabalhador: é 100% configuração.
--
-- O piso de anonimato (mínimo de respostas por grupo) já entra como PARÂMETRO
-- (minimo_respostas_grupo) com CHECK >= 5: a empresa pode exigir MAIS, nunca menos
-- — a regra do CEO vira parâmetro com base legal, não número cravado no código.
--
-- ADITIVA (RD-94.1 c): tabelas/RPCs NOVOS, RLS por empresa, REVOKE anon/PUBLIC/
-- authenticated (acesso só pelas RPCs SECURITY DEFINER com guarda por empresa),
-- sem UPDATE/DELETE em dado de cliente. Idempotente. Seed SÓ na DEMO EHS
-- (b0700000-0000-4000-a000-00000000000b). Nenhum nome de terceiro (RD-100);
-- genérico para toda vertical que tenha PGR (RD-108).

-- ------------------------------------------------------------
-- 1) Questionário psicossocial (cabeçalho + escala como dado) — CONFIG
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ehs_psicossocial_questionario (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id              uuid NOT NULL,
  titulo                  text NOT NULL,
  descricao               text,
  -- escala de resposta como DADO (ex.: Likert de frequência de 5 pontos)
  escala                  jsonb NOT NULL DEFAULT
                            '[{"valor":1,"rotulo":"Nunca"},{"valor":2,"rotulo":"Raramente"},{"valor":3,"rotulo":"Às vezes"},{"valor":4,"rotulo":"Frequentemente"},{"valor":5,"rotulo":"Sempre"}]'::jsonb,
  base_legal              text,                       -- base citada (NR-1 cap. 1.5 / STF ADPF 1316)
  -- piso de anonimato por grupo (LGPD): nunca lê resultado de grupo com menos
  -- respostas que isto. CHECK >= 5 trava abaixo do mínimo aprovado pelo CEO.
  minimo_respostas_grupo  integer NOT NULL DEFAULT 5 CHECK (minimo_respostas_grupo >= 5),
  ativo                   boolean NOT NULL DEFAULT true,
  criado_por              uuid,
  criado_em               timestamptz NOT NULL DEFAULT now(),
  atualizado_em           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_ehs_psicossocial_questionario_company
  ON public.ehs_psicossocial_questionario (company_id, ativo);

-- ------------------------------------------------------------
-- 2) Perguntas do questionário (texto, fator psicossocial, base) — CONFIG
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ehs_psicossocial_pergunta (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id        uuid NOT NULL,
  questionario_id   uuid NOT NULL REFERENCES public.ehs_psicossocial_questionario(id) ON DELETE CASCADE,
  ordem             integer NOT NULL DEFAULT 0,
  texto             text NOT NULL,
  -- fator de risco psicossocial (NR-1 cap. 1.5): organização do trabalho,
  -- sobrecarga/metas, relações socioprofissionais/assédio, jornada etc.
  fator             text,
  base_legal        text,
  ativo             boolean NOT NULL DEFAULT true,
  criado_em         timestamptz NOT NULL DEFAULT now(),
  atualizado_em     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_ehs_psicossocial_pergunta_questionario
  ON public.ehs_psicossocial_pergunta (questionario_id, ordem);
CREATE INDEX IF NOT EXISTS ix_ehs_psicossocial_pergunta_company
  ON public.ehs_psicossocial_pergunta (company_id, ativo);

-- ------------------------------------------------------------
-- 3) RLS por empresa + sem GRANT direto (acesso só pelas RPCs)
-- ------------------------------------------------------------
ALTER TABLE public.ehs_psicossocial_questionario ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ehs_psicossocial_pergunta     ENABLE ROW LEVEL SECURITY;

DO $mig$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                 WHERE tablename='ehs_psicossocial_questionario'
                   AND policyname='p_ehs_psicossocial_questionario_tenant') THEN
    CREATE POLICY p_ehs_psicossocial_questionario_tenant ON public.ehs_psicossocial_questionario
      FOR ALL TO authenticated
      USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin())
      WITH CHECK (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                 WHERE tablename='ehs_psicossocial_pergunta'
                   AND policyname='p_ehs_psicossocial_pergunta_tenant') THEN
    CREATE POLICY p_ehs_psicossocial_pergunta_tenant ON public.ehs_psicossocial_pergunta
      FOR ALL TO authenticated
      USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin())
      WITH CHECK (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
  END IF;
END $mig$;

REVOKE ALL ON public.ehs_psicossocial_questionario FROM anon, PUBLIC;
REVOKE ALL ON public.ehs_psicossocial_questionario FROM authenticated;
REVOKE ALL ON public.ehs_psicossocial_pergunta     FROM anon, PUBLIC;
REVOKE ALL ON public.ehs_psicossocial_pergunta     FROM authenticated;

-- ------------------------------------------------------------
-- 4) RPCs (SECURITY DEFINER, guarda por empresa via fn_compliance_assert)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_ehs_psicossocial_questionario_listar(p_company_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v jsonb; BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  SELECT COALESCE(jsonb_agg(x ORDER BY (x->>'titulo')), '[]'::jsonb) INTO v
  FROM (
    SELECT jsonb_build_object(
      'id', q.id,
      'titulo', q.titulo,
      'descricao', q.descricao,
      'escala', q.escala,
      'base_legal', q.base_legal,
      'minimo_respostas_grupo', q.minimo_respostas_grupo,
      'ativo', q.ativo,
      'perguntas', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id', p.id, 'ordem', p.ordem, 'texto', p.texto, 'fator', p.fator, 'base_legal', p.base_legal
        ) ORDER BY p.ordem, p.criado_em)
        FROM public.ehs_psicossocial_pergunta p
        WHERE p.questionario_id = q.id AND p.company_id = p_company_id AND p.ativo
      ), '[]'::jsonb)
    ) AS x
    FROM public.ehs_psicossocial_questionario q
    WHERE q.company_id = p_company_id AND q.ativo
  ) s;
  RETURN v;
END $fn$;

CREATE OR REPLACE FUNCTION public.fn_ehs_psicossocial_questionario_salvar(
  p_company_id uuid, p_id uuid, p_titulo text,
  p_descricao text DEFAULT NULL, p_base_legal text DEFAULT NULL,
  p_minimo_respostas_grupo integer DEFAULT 5
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v_id uuid; v_min integer;
BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  IF COALESCE(btrim(p_titulo),'') = '' THEN
    RAISE EXCEPTION 'Informe o título do questionário psicossocial.'; END IF;
  v_min := COALESCE(p_minimo_respostas_grupo, 5);
  IF v_min < 5 THEN
    RAISE EXCEPTION 'O mínimo de respostas por grupo não pode ser menor que 5 (anonimato por grupo · LGPD).'; END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.ehs_psicossocial_questionario(
      company_id, titulo, descricao, base_legal, minimo_respostas_grupo, criado_por)
    VALUES (p_company_id, btrim(p_titulo), NULLIF(btrim(p_descricao),''),
      NULLIF(btrim(p_base_legal),''), v_min, auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.ehs_psicossocial_questionario SET
      titulo = btrim(p_titulo),
      descricao = NULLIF(btrim(p_descricao),''),
      base_legal = NULLIF(btrim(p_base_legal),''),
      minimo_respostas_grupo = v_min,
      atualizado_em = now()
    WHERE id = p_id AND company_id = p_company_id
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'Questionário não encontrado nesta empresa.'; END IF;
  END IF;
  RETURN v_id;
END $fn$;

CREATE OR REPLACE FUNCTION public.fn_ehs_psicossocial_questionario_inativar(p_company_id uuid, p_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  UPDATE public.ehs_psicossocial_questionario SET ativo = false, atualizado_em = now()
   WHERE id = p_id AND company_id = p_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Questionário não encontrado nesta empresa.'; END IF;
END $fn$;

CREATE OR REPLACE FUNCTION public.fn_ehs_psicossocial_pergunta_salvar(
  p_company_id uuid, p_id uuid, p_questionario_id uuid, p_texto text,
  p_ordem integer DEFAULT 0, p_fator text DEFAULT NULL, p_base_legal text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v_id uuid;
BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  IF COALESCE(btrim(p_texto),'') = '' THEN
    RAISE EXCEPTION 'Informe o texto da pergunta.'; END IF;
  -- o questionário tem de ser da MESMA empresa
  IF NOT EXISTS (SELECT 1 FROM public.ehs_psicossocial_questionario q
                 WHERE q.id = p_questionario_id AND q.company_id = p_company_id) THEN
    RAISE EXCEPTION 'Questionário não encontrado nesta empresa.'; END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.ehs_psicossocial_pergunta(
      company_id, questionario_id, ordem, texto, fator, base_legal)
    VALUES (p_company_id, p_questionario_id, COALESCE(p_ordem,0), btrim(p_texto),
      NULLIF(btrim(p_fator),''), NULLIF(btrim(p_base_legal),''))
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.ehs_psicossocial_pergunta SET
      questionario_id = p_questionario_id,
      ordem = COALESCE(p_ordem,0),
      texto = btrim(p_texto),
      fator = NULLIF(btrim(p_fator),''),
      base_legal = NULLIF(btrim(p_base_legal),''),
      atualizado_em = now()
    WHERE id = p_id AND company_id = p_company_id
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'Pergunta não encontrada nesta empresa.'; END IF;
  END IF;
  RETURN v_id;
END $fn$;

CREATE OR REPLACE FUNCTION public.fn_ehs_psicossocial_pergunta_inativar(p_company_id uuid, p_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  UPDATE public.ehs_psicossocial_pergunta SET ativo = false, atualizado_em = now()
   WHERE id = p_id AND company_id = p_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pergunta não encontrada nesta empresa.'; END IF;
END $fn$;

REVOKE ALL ON FUNCTION public.fn_ehs_psicossocial_questionario_listar(uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_ehs_psicossocial_questionario_salvar(uuid,uuid,text,text,text,integer) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_ehs_psicossocial_questionario_inativar(uuid,uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_ehs_psicossocial_pergunta_salvar(uuid,uuid,uuid,text,integer,text,text) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_ehs_psicossocial_pergunta_inativar(uuid,uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_ehs_psicossocial_questionario_listar(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ehs_psicossocial_questionario_salvar(uuid,uuid,text,text,text,integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ehs_psicossocial_questionario_inativar(uuid,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ehs_psicossocial_pergunta_salvar(uuid,uuid,uuid,text,integer,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ehs_psicossocial_pergunta_inativar(uuid,uuid) TO authenticated;

-- ------------------------------------------------------------
-- 5) Ajuda de campo (RD-95) — "?" em todo campo da futura tela
-- ------------------------------------------------------------
INSERT INTO public.erp_ajuda_campo
  (chave, rota, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
SELECT v.chave, v.rota, v.rotulo, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum, v.vertical, v.ordem, 1, 'publicado'
FROM (VALUES
  ('ehs.psicossocial.titulo', '/dashboard/ehs/psicossocial', 'Título do questionário',
   'Dê um nome ao questionário de fatores psicossociais (um por campanha ou período).',
   'Identifica o questionário na lista e nos resultados por grupo.',
   'Avaliação de fatores psicossociais — 2027.1', 'Repetir o mesmo título de um questionário antigo.', 'ehs', 0),
  ('ehs.psicossocial.descricao', '/dashboard/ehs/psicossocial', 'Descrição',
   'Explique, em poucas palavras, o objetivo e o período de aplicação.',
   'Orienta quem aplica e quem lê o resultado.',
   'Aplicado em março/2027 a todos os setores da unidade.', 'Deixar sem contexto do período de aplicação.', 'ehs', 1),
  ('ehs.psicossocial.base_legal', '/dashboard/ehs/psicossocial', 'Base legal',
   'Cite a norma que embasa o questionário. Valor legal não confirmado fica como "a confirmar".',
   'Garante a rastreabilidade legal (RD-107): o questionário tem base citada.',
   'NR-1 cap. 1.5 (fatores psicossociais) · STF ADPF 1316', 'Aplicar sem citar a base legal.', 'ehs', 2),
  ('ehs.psicossocial.minimo_respostas_grupo', '/dashboard/ehs/psicossocial', 'Mínimo de respostas por grupo',
   'Número mínimo de respostas que um grupo (setor/GHE) precisa ter para o resultado aparecer. Nunca menor que 5.',
   'Protege o anonimato (LGPD): abaixo desse mínimo o resultado do grupo não é mostrado.',
   '5', 'Tentar baixar de 5 — o sistema recusa (anonimato por grupo).', 'ehs', 3),
  ('ehs.psicossocial.escala', '/dashboard/ehs/psicossocial', 'Escala de resposta',
   'A escala que o trabalhador usa para responder (ex.: de "Nunca" a "Sempre").',
   'Padroniza as respostas para o cálculo do resultado por fator.',
   'Nunca · Raramente · Às vezes · Frequentemente · Sempre', 'Misturar escalas diferentes no mesmo questionário.', 'ehs', 4),
  ('ehs.psicossocial.pergunta_texto', '/dashboard/ehs/psicossocial', 'Pergunta',
   'Escreva a pergunta como o trabalhador vai ler, em linguagem simples.',
   'É o item respondido; sem texto a pergunta não é salva.',
   'Com que frequência você precisa cumprir metas em prazo curto demais?', 'Pergunta que induz a resposta ou com duplo sentido.', 'ehs', 5),
  ('ehs.psicossocial.pergunta_fator', '/dashboard/ehs/psicossocial', 'Fator psicossocial',
   'A que fator de risco psicossocial a pergunta se refere (organização do trabalho, sobrecarga/metas, relações/assédio, jornada).',
   'Agrupa as perguntas por fator para o resultado do inventário de riscos (PGR).',
   'Sobrecarga e metas', 'Deixar a pergunta sem fator — o resultado não agrupa.', 'ehs', 6),
  ('ehs.psicossocial.pergunta_ordem', '/dashboard/ehs/psicossocial', 'Ordem',
   'Posição da pergunta na sequência do questionário.',
   'Define a ordem em que as perguntas aparecem para o trabalhador.',
   '1', 'Duas perguntas com a mesma ordem.', 'ehs', 7)
) AS v(chave, rota, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave);

-- ------------------------------------------------------------
-- 6) Seed SÓ na DEMO EHS (idempotente; perguntas de EXEMPLO por fator da NR-1)
-- ------------------------------------------------------------
DO $seed$
DECLARE
  v_demo uuid := 'b0700000-0000-4000-a000-00000000000b';
  v_is_demo boolean;
  v_q uuid;
  v_base text := 'NR-1 cap. 1.5 (fatores psicossociais) · STF ADPF 1316';
BEGIN
  SELECT is_demo INTO v_is_demo FROM public.companies WHERE id = v_demo;
  IF COALESCE(v_is_demo,false) IS DISTINCT FROM true THEN
    RETURN;  -- só semeia se a empresa alvo for DEMO (guarda is_demo)
  END IF;

  SELECT id INTO v_q FROM public.ehs_psicossocial_questionario
   WHERE company_id = v_demo AND titulo = 'Avaliação de fatores psicossociais (exemplo)';
  IF v_q IS NULL THEN
    INSERT INTO public.ehs_psicossocial_questionario(company_id, titulo, descricao, base_legal, minimo_respostas_grupo)
    VALUES (v_demo, 'Avaliação de fatores psicossociais (exemplo)',
      'Modelo de exemplo na DEMO — revise as perguntas com o profissional responsável antes de aplicar.',
      v_base, 5)
    RETURNING id INTO v_q;

    INSERT INTO public.ehs_psicossocial_pergunta(company_id, questionario_id, ordem, texto, fator, base_legal)
    VALUES
      (v_demo, v_q, 1, 'Com que frequência você precisa cumprir metas em prazo curto demais?', 'Sobrecarga e metas', v_base),
      (v_demo, v_q, 2, 'Com que frequência a sua jornada avança sobre o seu tempo de descanso?', 'Jornada', v_base),
      (v_demo, v_q, 3, 'Com que frequência você presencia ou sofre tratamento desrespeitoso no trabalho?', 'Relações e assédio', v_base),
      (v_demo, v_q, 4, 'Com que frequência falta clareza sobre o que se espera do seu trabalho?', 'Organização do trabalho', v_base);
  END IF;
END $seed$;
