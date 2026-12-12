-- ============================================================
-- PS EHS · EHS-L1 · M5 Fatores psicossociais (NR-1 cap. 1.5) · RD-107
-- Code: aud8claudeps
-- Requisito do blueprint (vertical 'ehs', tela 5):
--   8f9bff68 — "Sinais de alerta: Horas extras, absenteísmo, rotatividade".
-- Norma: erp_conformidade_legal NR-1-PSICOSSOCIAL-ADPF1316
--        (06ecd290-3087-471c-9dea-d13c6b262ef9).
-- ============================================================
-- POR QUÊ: a NR-1 (cap. 1.5) trata os fatores psicossociais como risco a
-- GERIR. Além do questionário (já publicado nas #8961/#8965/#8977), o
-- gerenciamento usa SINAIS INDIRETOS do próprio trabalho — horas extras
-- (sobrecarga/jornada), absenteísmo e rotatividade — monitorados POR GRUPO
-- (setor/GHE) para cruzar com o resultado do questionário e priorizar ação.
--
-- Esta fatia cria SÓ o registro/monitoramento desses sinais por grupo e mês,
-- com um LIMITE por empresa (parâmetro) que acende o alerta. A NR-1 NÃO fixa
-- número para esses sinais: o limite é DEFINIDO PELA EMPRESA (gestão), nunca
-- cravado no código; enquanto o limite não é definido fica "a confirmar" e
-- NENHUM alerta é afirmado (RD-107). Nenhum dado pessoal: o grano é o GRUPO.
--
-- ADITIVA (RD-94.1 c): tabelas/RPCs NOVOS, RLS por empresa, REVOKE anon/
-- PUBLIC/authenticated (acesso só pelas RPCs SECURITY DEFINER com guarda por
-- empresa), sem UPDATE/DELETE em dado de cliente. Idempotente. Seed SÓ na
-- DEMO EHS (b0700000-0000-4000-a000-00000000000b). Sem nome de terceiro
-- (RD-100); genérico para toda vertical com PGR (RD-108).

-- ------------------------------------------------------------
-- 1) Sinais de alerta por grupo e mês (DADO agregado, sem identidade)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ehs_psicossocial_sinal (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id         uuid NOT NULL,
  grupo              text NOT NULL,                 -- setor/GHE (mesmo grano do resultado do questionário)
  referencia_mes     date NOT NULL,                 -- 1º dia do mês de referência
  horas_extras_pct   numeric(6,2),                  -- % de horas extras sobre a jornada do grupo no mês
  absenteismo_pct    numeric(6,2),                  -- % de ausências sobre a jornada prevista
  rotatividade_pct   numeric(6,2),                  -- turnover do grupo no mês (%)
  observacao         text,
  criado_por         uuid,
  criado_em          timestamptz NOT NULL DEFAULT now(),
  atualizado_em      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_ehs_psicossocial_sinal_grupo_mes UNIQUE (company_id, grupo, referencia_mes),
  CONSTRAINT ck_ehs_psicossocial_sinal_pct CHECK (
    (horas_extras_pct IS NULL OR horas_extras_pct >= 0)
    AND (absenteismo_pct IS NULL OR absenteismo_pct >= 0)
    AND (rotatividade_pct IS NULL OR rotatividade_pct >= 0)
  )
);
CREATE INDEX IF NOT EXISTS ix_ehs_psicossocial_sinal_company
  ON public.ehs_psicossocial_sinal (company_id, referencia_mes DESC, grupo);

-- ------------------------------------------------------------
-- 2) Limite por empresa (parâmetro de gestão; NULL = a confirmar)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ehs_psicossocial_sinal_limite (
  company_id          uuid PRIMARY KEY,
  he_limite_pct       numeric(6,2),                 -- NULL = a confirmar (sem alerta afirmado)
  abs_limite_pct      numeric(6,2),
  rot_limite_pct      numeric(6,2),
  atualizado_por      uuid,
  atualizado_em       timestamptz NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------
-- 3) RLS por empresa + sem GRANT direto (acesso só pelas RPCs)
-- ------------------------------------------------------------
ALTER TABLE public.ehs_psicossocial_sinal        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ehs_psicossocial_sinal_limite ENABLE ROW LEVEL SECURITY;

DO $mig$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                 WHERE tablename='ehs_psicossocial_sinal'
                   AND policyname='p_ehs_psicossocial_sinal_tenant') THEN
    CREATE POLICY p_ehs_psicossocial_sinal_tenant ON public.ehs_psicossocial_sinal
      FOR ALL TO authenticated
      USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin())
      WITH CHECK (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                 WHERE tablename='ehs_psicossocial_sinal_limite'
                   AND policyname='p_ehs_psicossocial_sinal_limite_tenant') THEN
    CREATE POLICY p_ehs_psicossocial_sinal_limite_tenant ON public.ehs_psicossocial_sinal_limite
      FOR ALL TO authenticated
      USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin())
      WITH CHECK (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
  END IF;
END $mig$;

REVOKE ALL ON public.ehs_psicossocial_sinal        FROM anon, PUBLIC;
REVOKE ALL ON public.ehs_psicossocial_sinal        FROM authenticated;
REVOKE ALL ON public.ehs_psicossocial_sinal_limite FROM anon, PUBLIC;
REVOKE ALL ON public.ehs_psicossocial_sinal_limite FROM authenticated;

-- ------------------------------------------------------------
-- 4) RPCs (SECURITY DEFINER, guarda por empresa via fn_compliance_assert)
-- ------------------------------------------------------------
-- 4.1) Ler limite + sinais com os alertas já calculados.
--   alerta_X só é TRUE quando o valor E o limite existem e valor >= limite.
--   Limite NULL => "a confirmar" => nenhum alerta afirmado (RD-107).
CREATE OR REPLACE FUNCTION public.fn_ehs_psicossocial_sinal_listar(p_company_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE
  v_lim ehs_psicossocial_sinal_limite%ROWTYPE;
  v_sinais jsonb;
BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);

  SELECT * INTO v_lim FROM public.ehs_psicossocial_sinal_limite WHERE company_id = p_company_id;

  SELECT COALESCE(jsonb_agg(x ORDER BY (x->>'referencia_mes') DESC, (x->>'grupo')), '[]'::jsonb)
    INTO v_sinais
  FROM (
    SELECT jsonb_build_object(
      'id', s.id,
      'grupo', s.grupo,
      'referencia_mes', s.referencia_mes,
      'horas_extras_pct', s.horas_extras_pct,
      'absenteismo_pct', s.absenteismo_pct,
      'rotatividade_pct', s.rotatividade_pct,
      'observacao', s.observacao,
      'alerta_he',  (s.horas_extras_pct IS NOT NULL AND v_lim.he_limite_pct  IS NOT NULL AND s.horas_extras_pct >= v_lim.he_limite_pct),
      'alerta_abs', (s.absenteismo_pct  IS NOT NULL AND v_lim.abs_limite_pct IS NOT NULL AND s.absenteismo_pct  >= v_lim.abs_limite_pct),
      'alerta_rot', (s.rotatividade_pct IS NOT NULL AND v_lim.rot_limite_pct IS NOT NULL AND s.rotatividade_pct >= v_lim.rot_limite_pct)
    ) AS x
    FROM public.ehs_psicossocial_sinal s
    WHERE s.company_id = p_company_id
  ) t;

  RETURN jsonb_build_object(
    'limite', jsonb_build_object(
      'he_limite_pct',  v_lim.he_limite_pct,
      'abs_limite_pct', v_lim.abs_limite_pct,
      'rot_limite_pct', v_lim.rot_limite_pct,
      -- "a confirmar" quando a empresa ainda não definiu o limite
      'he_a_confirmar',  v_lim.he_limite_pct  IS NULL,
      'abs_a_confirmar', v_lim.abs_limite_pct IS NULL,
      'rot_a_confirmar', v_lim.rot_limite_pct IS NULL
    ),
    'sinais', v_sinais
  );
END;
$fn$;

-- 4.2) Salvar (upsert) um sinal de um grupo/mês.
CREATE OR REPLACE FUNCTION public.fn_ehs_psicossocial_sinal_salvar(
  p_company_id       uuid,
  p_id               uuid,
  p_grupo            text,
  p_referencia_mes   date,
  p_horas_extras_pct numeric,
  p_absenteismo_pct  numeric,
  p_rotatividade_pct numeric,
  p_observacao       text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v_id uuid; v_mes date;
BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  IF COALESCE(btrim(p_grupo), '') = '' THEN
    RAISE EXCEPTION 'Informe o grupo (setor/GHE) do sinal.';
  END IF;
  IF p_referencia_mes IS NULL THEN
    RAISE EXCEPTION 'Informe o mês de referência.';
  END IF;
  v_mes := date_trunc('month', p_referencia_mes)::date;

  IF p_id IS NOT NULL THEN
    UPDATE public.ehs_psicossocial_sinal
       SET grupo = btrim(p_grupo),
           referencia_mes = v_mes,
           horas_extras_pct = p_horas_extras_pct,
           absenteismo_pct = p_absenteismo_pct,
           rotatividade_pct = p_rotatividade_pct,
           observacao = NULLIF(btrim(p_observacao), ''),
           atualizado_em = now()
     WHERE id = p_id AND company_id = p_company_id
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'Sinal não encontrado nesta empresa.'; END IF;
    RETURN v_id;
  END IF;

  INSERT INTO public.ehs_psicossocial_sinal
    (company_id, grupo, referencia_mes, horas_extras_pct, absenteismo_pct, rotatividade_pct, observacao, criado_por)
  VALUES
    (p_company_id, btrim(p_grupo), v_mes, p_horas_extras_pct, p_absenteismo_pct, p_rotatividade_pct,
     NULLIF(btrim(p_observacao), ''), auth.uid())
  ON CONFLICT (company_id, grupo, referencia_mes) DO UPDATE
    SET horas_extras_pct = EXCLUDED.horas_extras_pct,
        absenteismo_pct = EXCLUDED.absenteismo_pct,
        rotatividade_pct = EXCLUDED.rotatividade_pct,
        observacao = EXCLUDED.observacao,
        atualizado_em = now()
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$fn$;

-- 4.3) Remover um sinal.
CREATE OR REPLACE FUNCTION public.fn_ehs_psicossocial_sinal_remover(p_company_id uuid, p_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  DELETE FROM public.ehs_psicossocial_sinal WHERE id = p_id AND company_id = p_company_id;
END;
$fn$;

-- 4.4) Definir o limite (parâmetro de gestão) da empresa. NULL = a confirmar.
CREATE OR REPLACE FUNCTION public.fn_ehs_psicossocial_sinal_limite_salvar(
  p_company_id uuid, p_he numeric, p_abs numeric, p_rot numeric
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  INSERT INTO public.ehs_psicossocial_sinal_limite (company_id, he_limite_pct, abs_limite_pct, rot_limite_pct, atualizado_por, atualizado_em)
  VALUES (p_company_id, p_he, p_abs, p_rot, auth.uid(), now())
  ON CONFLICT (company_id) DO UPDATE
    SET he_limite_pct = EXCLUDED.he_limite_pct,
        abs_limite_pct = EXCLUDED.abs_limite_pct,
        rot_limite_pct = EXCLUDED.rot_limite_pct,
        atualizado_por = EXCLUDED.atualizado_por,
        atualizado_em = now();
END;
$fn$;

REVOKE ALL ON FUNCTION public.fn_ehs_psicossocial_sinal_listar(uuid)                          FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_ehs_psicossocial_sinal_salvar(uuid,uuid,text,date,numeric,numeric,numeric,text) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_ehs_psicossocial_sinal_remover(uuid,uuid)                    FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_ehs_psicossocial_sinal_limite_salvar(uuid,numeric,numeric,numeric) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_ehs_psicossocial_sinal_listar(uuid)                          TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ehs_psicossocial_sinal_salvar(uuid,uuid,text,date,numeric,numeric,numeric,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ehs_psicossocial_sinal_remover(uuid,uuid)                    TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ehs_psicossocial_sinal_limite_salvar(uuid,numeric,numeric,numeric) TO authenticated;

-- ------------------------------------------------------------
-- 5) Ajuda de campo (RD-95) — chaves novas do bloco de sinais
-- ------------------------------------------------------------
INSERT INTO public.erp_ajuda_campo
  (chave, rota, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
SELECT v.chave, v.rota, v.rotulo, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum, v.vertical, v.ordem, 1, 'publicado'
FROM (VALUES
  ('ehs.psicossocial.sinais', '/dashboard/ehs/psicossocial', 'Sinais de alerta',
   'Registre, por grupo (setor/GHE) e mês, três sinais indiretos de risco psicossocial: horas extras, absenteísmo e rotatividade. São dados do grupo, nunca de uma pessoa.',
   'A NR-1 (cap. 1.5) trata o risco psicossocial como risco a gerir: estes sinais ajudam a priorizar a ação junto com o resultado do questionário. O alerta acende quando o valor passa do limite definido pela empresa.',
   'Produção · 12/2026 · horas extras 22% · absenteísmo 7% · rotatividade 4%.',
   'Lançar número de uma pessoa — aqui é sempre a média/percentual do grupo.', 'ehs', 20),
  ('ehs.psicossocial.sinal_grupo', '/dashboard/ehs/psicossocial', 'Grupo (setor/GHE)',
   'O grupo do sinal — o mesmo setor/GHE usado no resultado do questionário, para dar para cruzar os dois.',
   'Mantém o sinal no mesmo grano do resultado por grupo (anonimato · LGPD).',
   'Produção · Administrativo · Logística.',
   'Usar nomes diferentes do mesmo setor em meses diferentes — o histórico deixa de casar.', 'ehs', 21),
  ('ehs.psicossocial.sinal_mes', '/dashboard/ehs/psicossocial', 'Mês de referência',
   'O mês a que o sinal se refere. O sistema guarda sempre o 1º dia do mês.',
   'Permite acompanhar a evolução do sinal mês a mês por grupo.',
   '12/2026.',
   'Misturar meses no mesmo lançamento — um registro é de um grupo em um mês.', 'ehs', 22),
  ('ehs.psicossocial.sinal_he', '/dashboard/ehs/psicossocial', 'Horas extras (%)',
   'Percentual de horas extras sobre a jornada prevista do grupo no mês.',
   'Sobrecarga/jornada é um dos fatores psicossociais da NR-1; horas extras altas são sinal de atenção.',
   '22 (= 22%).',
   'Informar horas em vez de percentual — o campo é %.', 'ehs', 23),
  ('ehs.psicossocial.sinal_abs', '/dashboard/ehs/psicossocial', 'Absenteísmo (%)',
   'Percentual de ausências sobre a jornada prevista do grupo no mês.',
   'Absenteísmo em alta pode indicar adoecimento ligado a fatores psicossociais.',
   '7 (= 7%).',
   'Contar afastamento de um único caso como absenteísmo do grupo inteiro.', 'ehs', 24),
  ('ehs.psicossocial.sinal_rot', '/dashboard/ehs/psicossocial', 'Rotatividade (%)',
   'Rotatividade (turnover) do grupo no mês, em percentual.',
   'Rotatividade alta é sinal indireto de clima/organização do trabalho — fator psicossocial.',
   '4 (= 4%).',
   'Confundir admissões do período com rotatividade (turnover considera entradas e saídas).', 'ehs', 25),
  ('ehs.psicossocial.sinal_obs', '/dashboard/ehs/psicossocial', 'Observação',
   'Contexto do mês para o grupo (ex.: pico sazonal, mudança de escala, evento).',
   'Ajuda a interpretar o sinal e a defender a análise crítica do PGR.',
   'Pico de pedidos em dezembro; escala dobrada por 2 semanas.',
   'Escrever nome de pessoa — o registro é do grupo.', 'ehs', 26),
  ('ehs.psicossocial.sinal_limite', '/dashboard/ehs/psicossocial', 'Limite de alerta (definido pela empresa)',
   'Defina a partir de qual valor cada sinal acende o alerta. São limites de GESTÃO da empresa — a NR-1 não fixa número para estes sinais.',
   'Enquanto o limite não é definido fica "a confirmar" e nenhum alerta é afirmado. Depois de definido, o valor acima do limite aparece destacado.',
   'Horas extras 20% · absenteísmo 5% · rotatividade 3%.',
   'Tratar o limite como exigência legal — ele é um parâmetro de gestão da empresa.', 'ehs', 27)
) AS v(chave, rota, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave);

-- ------------------------------------------------------------
-- 6) Seed SÓ na DEMO EHS (b0700000-0000-4000-a000-00000000000b)
--    Limites de exemplo (definidos pela empresa) + sinais de 2 meses, para a
--    demonstração à equipe de saúde. NUNCA toca empresa de cliente.
-- ------------------------------------------------------------
INSERT INTO public.ehs_psicossocial_sinal_limite (company_id, he_limite_pct, abs_limite_pct, rot_limite_pct)
SELECT 'b0700000-0000-4000-a000-00000000000b'::uuid, 20.00, 5.00, 3.00
WHERE NOT EXISTS (
  SELECT 1 FROM public.ehs_psicossocial_sinal_limite
   WHERE company_id = 'b0700000-0000-4000-a000-00000000000b'::uuid
);

INSERT INTO public.ehs_psicossocial_sinal
  (company_id, grupo, referencia_mes, horas_extras_pct, absenteismo_pct, rotatividade_pct, observacao)
SELECT 'b0700000-0000-4000-a000-00000000000b'::uuid, v.grupo, v.mes::date, v.he, v.abs, v.rot, v.obs
FROM (VALUES
  ('Produção',      '2026-11-01', 24.00, 7.50, 4.20, 'Pico sazonal; escala dobrada em 2 semanas.'),
  ('Produção',      '2026-10-01', 18.00, 4.80, 2.90, NULL),
  ('Administrativo','2026-11-01',  6.00, 2.10, 1.50, NULL),
  ('Logística',     '2026-11-01', 15.00, 5.60, 3.40, 'Troca de turno noturno.')
) AS v(grupo, mes, he, abs, rot, obs)
WHERE NOT EXISTS (
  SELECT 1 FROM public.ehs_psicossocial_sinal s
   WHERE s.company_id = 'b0700000-0000-4000-a000-00000000000b'::uuid
     AND s.grupo = v.grupo AND s.referencia_mes = v.mes::date
);
