-- ============================================================
-- PS EHS · M4 Ergonomia (NR-17 e NR-36) · Rodízio e pausas ergonômicas
-- Code: aud8claudeps
-- Blueprint (vertical 'ehs', tela 4):
--   19db9e20 — "Rodízio e pausas ergonômicas: Programação e prova".
-- FATIA DE BACKEND (foundation): cria a PROGRAMAÇÃO (o que deve acontecer:
-- pausa ou rodízio, por setor/posto, com frequência e duração) e a PROVA
-- (registro datado de que foi cumprido, para a fiscalização). A tela premium
-- entra na fatia 2 de UI; por isso esta fatia NÃO declara "Atende: req"
-- (o requisito só fecha com a tela). O requisito é citado como referência.
--
-- ADITIVA (RD-94.1 c): tabelas/RPCs NOVOS, RLS por empresa, REVOKE anon/
-- PUBLIC/authenticated (acesso só pelas RPCs SECURITY DEFINER com guarda por
-- empresa via fn_compliance_assert), sem UPDATE/DELETE em dado de cliente.
-- Idempotente. Seed SÓ na DEMO EHS (b0700000-0000-4000-a000-00000000000b),
-- guardado por is_demo. Genérico para toda vertical com SST/ergonomia (RD-108);
-- nenhum nome de terceiro (RD-100). Base legal citada, nunca cravada (RD-107).
-- ============================================================

-- ------------------------------------------------------------
-- 1) Programação de rodízio / pausas (o que deve acontecer no posto/setor)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ehs_ergonomia_pausa (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL,
  setor         text,                            -- setor / GHE
  posto         text,                            -- posto de trabalho (opcional)
  tipo          text NOT NULL DEFAULT 'pausa'
                  CHECK (tipo IN ('pausa','rodizio')),
  frequencia    text,                            -- ex.: "a cada 50 min de trabalho"
  duracao_min   integer,                         -- duração em minutos (pausa) / janela do rodízio
  descricao     text,                            -- o que o trabalhador deve fazer
  base_legal    text,                            -- NR-17 (organização do trabalho) / NR-36
  ativo         boolean NOT NULL DEFAULT true,   -- exclusão rastreável (RD-98): soft-delete
  criado_por    uuid,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_ehs_ergonomia_pausa_company
  ON public.ehs_ergonomia_pausa (company_id, ativo, setor);

-- ------------------------------------------------------------
-- 2) Prova de cumprimento (registro datado — para a fiscalização)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ehs_ergonomia_pausa_prova (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   uuid NOT NULL,
  pausa_id     uuid NOT NULL REFERENCES public.ehs_ergonomia_pausa(id) ON DELETE CASCADE,
  data_prova   date NOT NULL DEFAULT current_date,
  cumprido     boolean NOT NULL DEFAULT true,     -- se a pausa/rodízio foi cumprido no período
  responsavel  text,                              -- quem registrou a prova
  observacao   text,
  criado_em    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_ehs_ergonomia_pausa_prova_pausa
  ON public.ehs_ergonomia_pausa_prova (pausa_id, data_prova DESC);
CREATE INDEX IF NOT EXISTS ix_ehs_ergonomia_pausa_prova_company
  ON public.ehs_ergonomia_pausa_prova (company_id);

-- ------------------------------------------------------------
-- 3) RLS por empresa + sem GRANT direto (acesso só pelas RPCs)
-- ------------------------------------------------------------
ALTER TABLE public.ehs_ergonomia_pausa       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ehs_ergonomia_pausa_prova ENABLE ROW LEVEL SECURITY;

DO $mig$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                 WHERE tablename='ehs_ergonomia_pausa'
                   AND policyname='p_ehs_ergonomia_pausa_tenant') THEN
    CREATE POLICY p_ehs_ergonomia_pausa_tenant ON public.ehs_ergonomia_pausa
      FOR ALL TO authenticated
      USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin())
      WITH CHECK (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                 WHERE tablename='ehs_ergonomia_pausa_prova'
                   AND policyname='p_ehs_ergonomia_pausa_prova_tenant') THEN
    CREATE POLICY p_ehs_ergonomia_pausa_prova_tenant ON public.ehs_ergonomia_pausa_prova
      FOR ALL TO authenticated
      USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin())
      WITH CHECK (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
  END IF;
END $mig$;

REVOKE ALL ON public.ehs_ergonomia_pausa       FROM anon, PUBLIC;
REVOKE ALL ON public.ehs_ergonomia_pausa       FROM authenticated;
REVOKE ALL ON public.ehs_ergonomia_pausa_prova FROM anon, PUBLIC;
REVOKE ALL ON public.ehs_ergonomia_pausa_prova FROM authenticated;

-- ------------------------------------------------------------
-- 4) RPCs (SECURITY DEFINER, guarda por empresa via fn_compliance_assert)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_ehs_ergonomia_pausa_listar(p_company_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v jsonb; BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  SELECT COALESCE(jsonb_agg(x ORDER BY (x->>'setor'), (x->>'posto')), '[]'::jsonb) INTO v
  FROM (
    SELECT jsonb_build_object(
      'id', p.id,
      'setor', p.setor,
      'posto', p.posto,
      'tipo', p.tipo,
      'frequencia', p.frequencia,
      'duracao_min', p.duracao_min,
      'descricao', p.descricao,
      'base_legal', p.base_legal,
      'provas', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id', r.id, 'data_prova', r.data_prova, 'cumprido', r.cumprido,
          'responsavel', r.responsavel, 'observacao', r.observacao
        ) ORDER BY r.data_prova DESC, r.criado_em DESC)
        FROM public.ehs_ergonomia_pausa_prova r
        WHERE r.pausa_id = p.id AND r.company_id = p_company_id
      ), '[]'::jsonb)
    ) AS x
    FROM public.ehs_ergonomia_pausa p
    WHERE p.company_id = p_company_id AND p.ativo
  ) s;
  RETURN v;
END $fn$;

CREATE OR REPLACE FUNCTION public.fn_ehs_ergonomia_pausa_salvar(
  p_company_id uuid, p_id uuid,
  p_tipo text DEFAULT 'pausa', p_setor text DEFAULT NULL, p_posto text DEFAULT NULL,
  p_frequencia text DEFAULT NULL, p_duracao_min integer DEFAULT NULL,
  p_descricao text DEFAULT NULL, p_base_legal text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v_id uuid;
BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  IF COALESCE(p_tipo,'pausa') NOT IN ('pausa','rodizio') THEN
    RAISE EXCEPTION 'Tipo inválido (use pausa ou rodizio).'; END IF;
  IF COALESCE(btrim(p_setor),'') = '' AND COALESCE(btrim(p_posto),'') = '' THEN
    RAISE EXCEPTION 'Informe ao menos o setor ou o posto da programação.'; END IF;
  IF p_duracao_min IS NOT NULL AND p_duracao_min < 0 THEN
    RAISE EXCEPTION 'A duração não pode ser negativa.'; END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.ehs_ergonomia_pausa(
      company_id, setor, posto, tipo, frequencia, duracao_min, descricao, base_legal, criado_por)
    VALUES (p_company_id, NULLIF(btrim(p_setor),''), NULLIF(btrim(p_posto),''),
      COALESCE(p_tipo,'pausa'), NULLIF(btrim(p_frequencia),''), p_duracao_min,
      NULLIF(btrim(p_descricao),''), NULLIF(btrim(p_base_legal),''), auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.ehs_ergonomia_pausa SET
      setor = NULLIF(btrim(p_setor),''),
      posto = NULLIF(btrim(p_posto),''),
      tipo = COALESCE(p_tipo, tipo),
      frequencia = NULLIF(btrim(p_frequencia),''),
      duracao_min = p_duracao_min,
      descricao = NULLIF(btrim(p_descricao),''),
      base_legal = NULLIF(btrim(p_base_legal),''),
      atualizado_em = now()
    WHERE id = p_id AND company_id = p_company_id AND ativo
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'Programação não encontrada nesta empresa.'; END IF;
  END IF;
  RETURN v_id;
END $fn$;

CREATE OR REPLACE FUNCTION public.fn_ehs_ergonomia_pausa_inativar(p_company_id uuid, p_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  UPDATE public.ehs_ergonomia_pausa SET ativo = false, atualizado_em = now()
   WHERE id = p_id AND company_id = p_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Programação não encontrada nesta empresa.'; END IF;
END $fn$;

CREATE OR REPLACE FUNCTION public.fn_ehs_ergonomia_pausa_prova_registrar(
  p_company_id uuid, p_id uuid, p_pausa_id uuid,
  p_data_prova date DEFAULT NULL, p_cumprido boolean DEFAULT true,
  p_responsavel text DEFAULT NULL, p_observacao text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v_id uuid;
BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  -- a programação tem de ser da MESMA empresa e estar ativa
  IF NOT EXISTS (SELECT 1 FROM public.ehs_ergonomia_pausa p
                 WHERE p.id = p_pausa_id AND p.company_id = p_company_id AND p.ativo) THEN
    RAISE EXCEPTION 'Programação não encontrada nesta empresa.'; END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.ehs_ergonomia_pausa_prova(
      company_id, pausa_id, data_prova, cumprido, responsavel, observacao)
    VALUES (p_company_id, p_pausa_id, COALESCE(p_data_prova, current_date),
      COALESCE(p_cumprido, true), NULLIF(btrim(p_responsavel),''), NULLIF(btrim(p_observacao),''))
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.ehs_ergonomia_pausa_prova SET
      pausa_id = p_pausa_id,
      data_prova = COALESCE(p_data_prova, data_prova),
      cumprido = COALESCE(p_cumprido, cumprido),
      responsavel = NULLIF(btrim(p_responsavel),''),
      observacao = NULLIF(btrim(p_observacao),'')
    WHERE id = p_id AND company_id = p_company_id
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'Registro de prova não encontrado nesta empresa.'; END IF;
  END IF;
  RETURN v_id;
END $fn$;

CREATE OR REPLACE FUNCTION public.fn_ehs_ergonomia_pausa_prova_excluir(p_company_id uuid, p_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  DELETE FROM public.ehs_ergonomia_pausa_prova
   WHERE id = p_id AND company_id = p_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Registro de prova não encontrado nesta empresa.'; END IF;
END $fn$;

REVOKE ALL ON FUNCTION public.fn_ehs_ergonomia_pausa_listar(uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_ehs_ergonomia_pausa_salvar(uuid,uuid,text,text,text,text,integer,text,text) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_ehs_ergonomia_pausa_inativar(uuid,uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_ehs_ergonomia_pausa_prova_registrar(uuid,uuid,uuid,date,boolean,text,text) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_ehs_ergonomia_pausa_prova_excluir(uuid,uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_ehs_ergonomia_pausa_listar(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ehs_ergonomia_pausa_salvar(uuid,uuid,text,text,text,text,integer,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ehs_ergonomia_pausa_inativar(uuid,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ehs_ergonomia_pausa_prova_registrar(uuid,uuid,uuid,date,boolean,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ehs_ergonomia_pausa_prova_excluir(uuid,uuid) TO authenticated;

-- ------------------------------------------------------------
-- 5) Ajuda de campo (RD-95) — "?" em todo campo da futura tela
-- ------------------------------------------------------------
INSERT INTO public.erp_ajuda_campo
  (chave, rota, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
SELECT v.chave, v.rota, v.rotulo, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum, v.vertical, v.ordem, 1, 'publicado'
FROM (VALUES
  ('ehs.ergonomia.pausa.tipo', '/dashboard/ehs/ergonomia', 'Tipo',
   'Se a programação é uma pausa ergonômica ou um rodízio de posto.',
   'Separa as pausas (parar o trabalho) dos rodízios (trocar de atividade) no plano da NR-17.',
   'Pausa', 'Marcar rodízio quando na verdade é só uma pausa.', 'ehs', 20),
  ('ehs.ergonomia.pausa.setor', '/dashboard/ehs/ergonomia', 'Setor / GHE',
   'Setor ou grupo homogêneo de exposição (GHE) a que a programação se aplica.',
   'Define onde a pausa/rodízio vale. Informe o setor ou o posto.',
   'Produção', 'Deixar sem setor e sem posto — a programação não tem alvo.', 'ehs', 21),
  ('ehs.ergonomia.pausa.posto', '/dashboard/ehs/ergonomia', 'Posto de trabalho',
   'Posto específico da programação (opcional, quando a pausa/rodízio é de um posto).',
   'Detalha o alvo da programação quando não é o setor inteiro.',
   'Montagem — esteira 2', 'Repetir o setor no posto sem necessidade.', 'ehs', 22),
  ('ehs.ergonomia.pausa.frequencia', '/dashboard/ehs/ergonomia', 'Frequência',
   'Com que frequência a pausa/rodízio deve acontecer.',
   'Documenta a regra da pausa para a fiscalização e para a equipe.',
   'A cada 50 min de trabalho', 'Deixar a frequência vaga ("de vez em quando").', 'ehs', 23),
  ('ehs.ergonomia.pausa.duracao_min', '/dashboard/ehs/ergonomia', 'Duração (min)',
   'Duração da pausa em minutos (ou a janela do rodízio).',
   'Mostra quanto tempo a pausa deve durar segundo a programação.',
   '10', 'Registrar a duração em horas no campo de minutos.', 'ehs', 24),
  ('ehs.ergonomia.pausa.descricao', '/dashboard/ehs/ergonomia', 'Descrição',
   'O que o trabalhador deve fazer na pausa ou no rodízio.',
   'Orienta a equipe sobre como cumprir a programação.',
   'Parar a atividade e alongar punhos e ombros.', 'Descrição genérica que não orienta.', 'ehs', 25),
  ('ehs.ergonomia.pausa.base_legal', '/dashboard/ehs/ergonomia', 'Base legal',
   'Cite a norma que embasa a pausa/rodízio. Valor legal não confirmado fica "a confirmar".',
   'Garante a rastreabilidade legal (RD-107) da programação.',
   'NR-17 (organização do trabalho) · NR-36', 'Programar a pausa sem citar a base legal.', 'ehs', 26),
  ('ehs.ergonomia.pausa.prova_data', '/dashboard/ehs/ergonomia', 'Data da prova',
   'Data em que a pausa/rodízio foi cumprido (ou não) no período.',
   'Forma o histórico de cumprimento — a prova para a fiscalização.',
   '10/03/2027', 'Registrar a prova com a data errada.', 'ehs', 27),
  ('ehs.ergonomia.pausa.prova_cumprido', '/dashboard/ehs/ergonomia', 'Cumprido',
   'Marque se a pausa/rodízio foi cumprido no período registrado.',
   'Separa o que foi cumprido do que ficou pendente, posto a posto.',
   'Sim', 'Marcar cumprido sem ter verificado no posto.', 'ehs', 28),
  ('ehs.ergonomia.pausa.prova_responsavel', '/dashboard/ehs/ergonomia', 'Responsável pela prova',
   'Quem registrou a prova de cumprimento.',
   'Registra a autoria da prova para rastreabilidade.',
   'Líder de turno', 'Deixar a prova sem responsável.', 'ehs', 29),
  ('ehs.ergonomia.pausa.prova_observacao', '/dashboard/ehs/ergonomia', 'Observação da prova',
   'Anote o contexto do registro (por que não foi cumprido, o que mudou).',
   'Dá contexto para a auditoria da pausa/rodízio.',
   'Pausa reduzida por pico de demanda — ajustar escala.', 'Repetir a descrição da programação.', 'ehs', 30)
) AS v(chave, rota, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave);

-- ------------------------------------------------------------
-- 6) Seed SÓ na DEMO EHS (idempotente; uma programação de exemplo + prova)
-- ------------------------------------------------------------
DO $seed$
DECLARE
  v_demo uuid := 'b0700000-0000-4000-a000-00000000000b';
  v_is_demo boolean;
  v_p uuid;
  v_base text := 'NR-17 (organização do trabalho) · NR-36 (frigoríficos)';
BEGIN
  SELECT is_demo INTO v_is_demo FROM public.companies WHERE id = v_demo;
  IF COALESCE(v_is_demo,false) IS DISTINCT FROM true THEN
    RETURN;  -- só semeia se a empresa alvo for DEMO (guarda is_demo)
  END IF;

  SELECT id INTO v_p FROM public.ehs_ergonomia_pausa
   WHERE company_id = v_demo AND setor = 'Produção' AND posto = 'Montagem — esteira 2 (exemplo)';
  IF v_p IS NULL THEN
    INSERT INTO public.ehs_ergonomia_pausa(
      company_id, setor, posto, tipo, frequencia, duracao_min, descricao, base_legal)
    VALUES (v_demo, 'Produção', 'Montagem — esteira 2 (exemplo)', 'pausa',
      'A cada 50 min de trabalho', 10,
      'Parar a atividade e alongar punhos, ombros e pescoço.', v_base)
    RETURNING id INTO v_p;

    INSERT INTO public.ehs_ergonomia_pausa_prova(company_id, pausa_id, data_prova, cumprido, responsavel, observacao)
    VALUES (v_demo, v_p, current_date, true, 'Líder de turno (exemplo)',
      'Exemplo na DEMO — registre a prova real do cumprimento no posto.');
  END IF;
END $seed$;
