-- P&M · Tela 121 · Vagas futuras e alocação provisória · fatia 3 (banco)
-- Fecha a parte "vagas futuras e alocação provisória" do requisito da tela 121 (/dashboard/pm/equipe):
-- a agência planeja as vagas que pretende abrir (habilidade desejada + mês previsto) e pode, enquanto a
-- pessoa não existe, apontar provisoriamente um trabalho (job) a essa vaga, para enxergar a capacidade futura.
-- 100% ADITIVO: tabela NOVA + 3 RPCs NOVAS + chaves de ajuda NOVAS. Nada de UPDATE/DELETE/backfill em
-- linha existente; não toca em dado da Pdois (PRIORIDADE 00). INDEPENDENTE das fatias 1 e 2 (habilidade é texto).
-- Segurança: RLS por company_id, REVOKE anon/PUBLIC, guarda de empresa (fn_agency_assert), soft-delete (RD-98).

-- 1) Vagas futuras planejadas pela agência
CREATE TABLE IF NOT EXISTS public.agency_vaga_futura (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      uuid NOT NULL,
  titulo          text NOT NULL,
  habilidade      text,                           -- habilidade desejada (texto livre, casa com a fatia 2)
  nivel_desejado  smallint CHECK (nivel_desejado IS NULL OR nivel_desejado BETWEEN 1 AND 3),
  data_prevista   date,                           -- quando a vaga deve estar preenchida
  status          text NOT NULL DEFAULT 'planejada'
                    CHECK (status IN ('planejada','aberta','preenchida','cancelada')),
  job_id          uuid REFERENCES public.agency_jobs (id),  -- alocação provisória (opcional)
  observacao      text,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  criado_por      uuid,
  atualizado_em   timestamptz NOT NULL DEFAULT now(),
  excluido_em     timestamptz,
  excluido_por    uuid,
  excluido_motivo text,
  CONSTRAINT agency_vaga_futura_titulo_ok CHECK (btrim(titulo) <> '')
);

CREATE INDEX IF NOT EXISTS agency_vaga_futura_company
  ON public.agency_vaga_futura (company_id, data_prevista) WHERE excluido_em IS NULL;
CREATE INDEX IF NOT EXISTS agency_vaga_futura_company_job
  ON public.agency_vaga_futura (company_id, job_id) WHERE excluido_em IS NULL AND job_id IS NOT NULL;

-- RLS: leitura só da própria empresa; escrita só pelas RPCs SECURITY DEFINER (sem policy de escrita)
ALTER TABLE public.agency_vaga_futura ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agency_vaga_futura FROM anon;
REVOKE ALL ON public.agency_vaga_futura FROM PUBLIC;
GRANT SELECT ON public.agency_vaga_futura TO authenticated;
DROP POLICY IF EXISTS agency_vaga_futura_sel ON public.agency_vaga_futura;
CREATE POLICY agency_vaga_futura_sel ON public.agency_vaga_futura
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()));

-- 2) Salvar (incluir/editar) uma vaga futura — avisos dizem POR QUE não salvou (CEO 01/12 + RD-95 'f')
CREATE OR REPLACE FUNCTION public.fn_agency_vaga_salvar(
  p_company_id    uuid,
  p_titulo        text,
  p_habilidade    text DEFAULT NULL,
  p_nivel_desejado smallint DEFAULT NULL,
  p_data_prevista date DEFAULT NULL,
  p_status        text DEFAULT 'planejada',
  p_job_id        uuid DEFAULT NULL,
  p_observacao    text DEFAULT NULL,
  p_id            uuid DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_tit    text := NULLIF(btrim(p_titulo), '');
  v_hab    text := NULLIF(btrim(p_habilidade), '');
  v_status text := COALESCE(NULLIF(btrim(p_status), ''), 'planejada');
  v_obs    text := NULLIF(btrim(p_observacao), '');
  v_id     uuid;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);

  IF v_tit IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'titulo_obrigatorio', 'campo', 'titulo'); END IF;
  IF char_length(v_tit) > 120 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'titulo_muito_longo', 'campo', 'titulo', 'limite', 120); END IF;
  IF v_status NOT IN ('planejada','aberta','preenchida','cancelada') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'status_invalido', 'campo', 'status'); END IF;
  IF p_nivel_desejado IS NOT NULL AND p_nivel_desejado NOT BETWEEN 1 AND 3 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nivel_invalido', 'campo', 'nivel_desejado'); END IF;

  -- a alocação provisória só pode apontar um job da PRÓPRIA empresa
  IF p_job_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.agency_jobs j
        WHERE j.id = p_job_id AND j.company_id = p_company_id AND j.excluido_em IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'job_invalido', 'campo', 'job_id'); END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.agency_vaga_futura
      (company_id, titulo, habilidade, nivel_desejado, data_prevista, status, job_id, observacao, criado_por)
    VALUES
      (p_company_id, v_tit, v_hab, p_nivel_desejado, p_data_prevista, v_status, p_job_id, v_obs, v_uid)
    RETURNING id INTO v_id;
    RETURN jsonb_build_object('ok', true, 'id', v_id, 'criado', true);
  END IF;

  UPDATE public.agency_vaga_futura
     SET titulo = v_tit, habilidade = v_hab, nivel_desejado = p_nivel_desejado,
         data_prevista = p_data_prevista, status = v_status, job_id = p_job_id,
         observacao = v_obs, atualizado_em = now()
   WHERE id = p_id AND company_id = p_company_id AND excluido_em IS NULL
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'vaga_nao_encontrada'); END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'criado', false);
END $$;

-- 3) Listar as vagas futuras vivas da empresa (opcionalmente por status)
CREATE OR REPLACE FUNCTION public.fn_agency_vaga_listar(
  p_company_id uuid,
  p_status     text DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_status text := NULLIF(btrim(p_status), '');
  v_rows   jsonb;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);
  SELECT COALESCE(jsonb_agg(x ORDER BY x.data_prevista NULLS LAST, x.titulo), '[]'::jsonb) INTO v_rows
  FROM (
    SELECT v.id, v.titulo, v.habilidade, v.nivel_desejado, v.data_prevista, v.status,
           v.job_id, j.titulo AS job_titulo, v.observacao
      FROM public.agency_vaga_futura v
      LEFT JOIN public.agency_jobs j ON j.id = v.job_id
     WHERE v.company_id = p_company_id
       AND v.excluido_em IS NULL
       AND (v_status IS NULL OR v.status = v_status)
  ) x;
  RETURN jsonb_build_object('ok', true, 'vagas', v_rows);
END $$;

-- 4) Excluir (soft-delete rastreável, RD-98)
CREATE OR REPLACE FUNCTION public.fn_agency_vaga_excluir(
  p_id     uuid,
  p_motivo text DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_company uuid;
BEGIN
  SELECT company_id INTO v_company FROM public.agency_vaga_futura
   WHERE id = p_id AND excluido_em IS NULL;
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'vaga_nao_encontrada'); END IF;
  PERFORM public.fn_agency_assert(v_company);

  UPDATE public.agency_vaga_futura
     SET excluido_em = now(), excluido_por = v_uid, excluido_motivo = NULLIF(btrim(p_motivo), '')
   WHERE id = p_id AND excluido_em IS NULL;
  RETURN jsonb_build_object('ok', true, 'id', p_id);
END $$;

-- grants das RPCs: sem anon/PUBLIC; só usuário logado
REVOKE ALL ON FUNCTION public.fn_agency_vaga_salvar(uuid, text, text, smallint, date, text, uuid, text, uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_agency_vaga_listar(uuid, text) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_agency_vaga_excluir(uuid, text) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_agency_vaga_salvar(uuid, text, text, smallint, date, text, uuid, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_agency_vaga_listar(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_agency_vaga_excluir(uuid, text) TO authenticated;

-- 5) Ajuda "?" (RD-95) dos campos/ações da fatia de UI (tela 121), semeada aqui para a PR da tela usar
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('pm.equipe.vaga_titulo', '/dashboard/pm/equipe', 'Vagas futuras', 'Título da vaga',
  'O nome do cargo/função que a agência pretende abrir.',
  'Deixa visível a capacidade que ainda vai existir, para planejar contratação e carga futura.',
  'Designer Pleno; Social Media Jr.',
  'Deixar o título em branco: ele é obrigatório para salvar a vaga.', 'pm', 60, 1, 'publicado'),
 ('pm.equipe.vaga_habilidade', '/dashboard/pm/equipe', 'Vagas futuras', 'Habilidade desejada',
  'A principal habilidade que a vaga precisa cobrir (casa com as habilidades da equipe).',
  'Liga a vaga à sugestão de alocação: ajuda a ver qual habilidade está em falta na equipe.',
  'Design; Tráfego pago.',
  'Usar um nome diferente do que você cadastrou nas habilidades da equipe dificulta cruzar os dois.', 'pm', 61, 1, 'publicado'),
 ('pm.equipe.vaga_data_prevista', '/dashboard/pm/equipe', 'Vagas futuras', 'Data prevista',
  'Quando a vaga deve estar preenchida (o mês/data que você planeja).',
  'Posiciona a vaga na linha do tempo da capacidade futura.',
  'Preencher até 01/03/2027.',
  'Deixar sem data: a vaga fica no fim da lista, sem posição no tempo.', 'pm', 62, 1, 'publicado'),
 ('pm.equipe.vaga_status', '/dashboard/pm/equipe', 'Vagas futuras', 'Situação da vaga',
  'Planejada (ideia), Aberta (recrutando), Preenchida (contratada) ou Cancelada.',
  'Mostra em que ponto está cada vaga e some das pendências quando preenchida ou cancelada.',
  'Mudar de "Planejada" para "Aberta" ao começar a recrutar.',
  'Usar uma situação diferente das quatro previstas: só valem planejada, aberta, preenchida e cancelada.', 'pm', 63, 1, 'publicado'),
 ('pm.equipe.vaga_alocacao_provisoria', '/dashboard/pm/equipe', 'Vagas futuras', 'Alocação provisória (trabalho)',
  'Opcional: aponte um trabalho que, por enquanto, essa vaga cobriria.',
  'Enquanto a pessoa não existe, mostra que trabalho depende dessa contratação futura.',
  'Vincular provisoriamente a vaga "Designer Pleno" à campanha de março.',
  'A alocação provisória só aceita trabalhos da sua própria agência.', 'pm', 64, 1, 'publicado'),
 ('pm.equipe.vaga_acao_salvar', '/dashboard/pm/equipe', 'Vagas futuras', 'Salvar vaga',
  'Registra ou atualiza a vaga futura com os dados informados.',
  'Passa a considerar a vaga no planejamento de capacidade futura.',
  'Preenche título, habilidade e data e clica em "Salvar vaga".',
  'Sem o título a vaga não salva; os demais campos são opcionais.', 'pm', 65, 1, 'publicado'),
 ('pm.equipe.vaga_acao_excluir', '/dashboard/pm/equipe', 'Vagas futuras', 'Excluir vaga',
  'Remove a vaga futura, mantendo o histórico (livro rastreável, RD-98).',
  'Use quando a vaga foi lançada por engano ou o plano de contratação mudou.',
  'Excluir uma vaga que não será mais aberta.',
  'A exclusão guarda quem removeu e o motivo; prefira marcar como "Cancelada" se quiser manter na lista.', 'pm', 66, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
