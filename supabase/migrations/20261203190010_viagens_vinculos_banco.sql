-- Viagens amarradas: pessoas e equipes (Mão de obra) + veículo e km (Frota) + vínculo financeiro.
-- Banco (PR1 de 2). TUDO ADITIVO, exceto backfills seguros (A2: projetos_equipe_membro.funcionario_id;
-- B4: erp_viagem/erp_viagem_lancamento.veiculo_id) — só match único e exato, nunca sobrescreve valor já preenchido.
-- NÃO mexe em v_viagem_custo_obra nem no Resultado/DRE. A tela (quem vai, seletor de frota, km automático,
-- "Lançar despesa" no topo, ajuda RD-95) vem na PR2.
--
-- Decisões de segurança (RD-38, "nunca derrubar produção"):
--  · Os leitores da Frota passam a ler "por veículo com retorno pela placa": a placa de casamento vira
--    COALESCE(placa do veículo vinculado, placa do registro). Para o dado de hoje (veiculo_id nulo) e para o
--    backfillado (veiculo_id = veículo de placa igual) o resultado é IDÊNTICO — zero regressão.
--  · O espelho do abastecimento/manutenção da viagem entra em erp_hub_frota_custo (origem='viagem') só para a
--    ficha/custos do veículo; TODA agregação de custo da Frota passa a EXCLUIR origem='viagem', porque o mesmo
--    gasto já é contado direto de erp_viagem_lancamento (sem dupla contagem). Como nenhuma empresa tem linha
--    origem='viagem' hoje, a exclusão não muda nada do que já existe.

BEGIN;

-- ============================================================================
-- A · PARTICIPANTES (pessoas da Mão de obra / equipes) + responsável e motorista
-- ============================================================================

-- A2 · vínculo do membro de equipe à pessoa da Mão de obra (para "quem vai" por equipe puxar as pessoas)
ALTER TABLE public.projetos_equipe_membro
  ADD COLUMN IF NOT EXISTS funcionario_id uuid REFERENCES public.compliance_funcionarios(id);

-- backfill SÓ match único e exato por nome, na mesma empresa (nunca ambíguo)
UPDATE public.projetos_equipe_membro m SET funcionario_id = f.id
FROM public.compliance_funcionarios f
WHERE m.funcionario_id IS NULL AND NULLIF(btrim(m.nome_pessoa), '') IS NOT NULL
  AND f.company_id = m.company_id AND COALESCE(f.ativo, true)
  AND public.unaccent(lower(btrim(f.nome_completo))) = public.unaccent(lower(btrim(m.nome_pessoa)))
  AND (SELECT count(*) FROM public.compliance_funcionarios f2
         WHERE f2.company_id = m.company_id AND COALESCE(f2.ativo, true)
           AND public.unaccent(lower(btrim(f2.nome_completo))) = public.unaccent(lower(btrim(m.nome_pessoa)))) = 1;

-- A1 · participantes da viagem
CREATE TABLE IF NOT EXISTS public.erp_viagem_participante (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL,
  viagem_id      uuid NOT NULL REFERENCES public.erp_viagem(id),
  funcionario_id uuid REFERENCES public.compliance_funcionarios(id),
  equipe_id      uuid REFERENCES public.projetos_equipe(id),
  nome           text NOT NULL,
  papel          text NOT NULL DEFAULT 'passageiro' CHECK (papel IN ('responsavel', 'motorista', 'passageiro')),
  criado_em      timestamptz NOT NULL DEFAULT now(),
  criado_por     uuid DEFAULT auth.uid(),
  excluido_em    timestamptz,
  excluido_por   uuid,
  CONSTRAINT erp_viagem_participante_pessoa_ou_equipe CHECK (funcionario_id IS NOT NULL OR equipe_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS erp_viagem_participante_viagem_idx
  ON public.erp_viagem_participante (viagem_id) WHERE excluido_em IS NULL;
-- um só responsável e um só motorista por viagem (passageiros à vontade)
CREATE UNIQUE INDEX IF NOT EXISTS erp_viagem_participante_responsavel_uniq
  ON public.erp_viagem_participante (viagem_id) WHERE papel = 'responsavel' AND excluido_em IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS erp_viagem_participante_motorista_uniq
  ON public.erp_viagem_participante (viagem_id) WHERE papel = 'motorista' AND excluido_em IS NULL;
-- não repetir a mesma pessoa / a mesma equipe viva na mesma viagem
CREATE UNIQUE INDEX IF NOT EXISTS erp_viagem_participante_func_uniq
  ON public.erp_viagem_participante (viagem_id, funcionario_id) WHERE funcionario_id IS NOT NULL AND excluido_em IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS erp_viagem_participante_equipe_uniq
  ON public.erp_viagem_participante (viagem_id, equipe_id) WHERE equipe_id IS NOT NULL AND excluido_em IS NULL;

ALTER TABLE public.erp_viagem_participante ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.erp_viagem_participante TO authenticated, service_role;
-- leitura pela empresa (igual a erp_viagem); escrita só pela RPC SECURITY DEFINER (não há policy de escrita)
DROP POLICY IF EXISTS erp_viagem_participante_ler ON public.erp_viagem_participante;
CREATE POLICY erp_viagem_participante_ler ON public.erp_viagem_participante FOR SELECT
  USING (public.is_admin() OR (company_id IN (SELECT public.get_user_company_ids())));

-- ============================================================================
-- B · VEÍCULO da Frota, km automático e espelho do abastecimento na Frota
-- ============================================================================

ALTER TABLE public.erp_viagem
  ADD COLUMN IF NOT EXISTS veiculo_id uuid REFERENCES public.erp_hub_frota_veiculo(id);
ALTER TABLE public.erp_viagem_lancamento
  ADD COLUMN IF NOT EXISTS veiculo_id uuid REFERENCES public.erp_hub_frota_veiculo(id);

-- B4 · backfill veiculo_id SÓ match único por placa canônica, na mesma empresa
UPDATE public.erp_viagem e SET veiculo_id = v.id
FROM public.erp_hub_frota_veiculo v
WHERE e.veiculo_id IS NULL AND e.placa IS NOT NULL
  AND v.company_id = e.company_id AND v.excluido_em IS NULL
  AND public.fn_frota_placa_canonica(v.placa) = public.fn_frota_placa_canonica(e.placa)
  AND public.fn_frota_placa_canonica(e.placa) IS NOT NULL
  AND (SELECT count(*) FROM public.erp_hub_frota_veiculo v2
         WHERE v2.company_id = e.company_id AND v2.excluido_em IS NULL
           AND public.fn_frota_placa_canonica(v2.placa) = public.fn_frota_placa_canonica(e.placa)) = 1;

-- lançamento herda o veículo da viagem quando a placa bate (ou o lançamento não tem placa própria)
UPDATE public.erp_viagem_lancamento l SET veiculo_id = e.veiculo_id
FROM public.erp_viagem e
WHERE l.veiculo_id IS NULL AND e.id = l.viagem_id AND e.veiculo_id IS NOT NULL
  AND (l.placa IS NULL OR public.fn_frota_placa_canonica(l.placa) = public.fn_frota_placa_canonica(e.placa));
-- e, para o resto, match único pela placa do próprio lançamento
UPDATE public.erp_viagem_lancamento l SET veiculo_id = v.id
FROM public.erp_hub_frota_veiculo v
WHERE l.veiculo_id IS NULL AND l.placa IS NOT NULL
  AND v.company_id = l.company_id AND v.excluido_em IS NULL
  AND public.fn_frota_placa_canonica(v.placa) = public.fn_frota_placa_canonica(l.placa)
  AND public.fn_frota_placa_canonica(l.placa) IS NOT NULL
  AND (SELECT count(*) FROM public.erp_hub_frota_veiculo v2
         WHERE v2.company_id = l.company_id AND v2.excluido_em IS NULL
           AND public.fn_frota_placa_canonica(v2.placa) = public.fn_frota_placa_canonica(l.placa)) = 1;

-- histórico de km do veículo (leituras vindas das viagens e, no futuro, de outras fontes)
CREATE TABLE IF NOT EXISTS public.erp_hub_frota_km_evento (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL,
  veiculo_id  uuid NOT NULL REFERENCES public.erp_hub_frota_veiculo(id),
  km          numeric NOT NULL,
  data        date NOT NULL DEFAULT CURRENT_DATE,
  origem      text NOT NULL DEFAULT 'viagem',
  origem_id   uuid,
  observacao  text,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  criado_por  uuid DEFAULT auth.uid()
);
CREATE INDEX IF NOT EXISTS erp_hub_frota_km_evento_veic_idx ON public.erp_hub_frota_km_evento (veiculo_id, data);
-- idempotência: uma leitura por (empresa, origem, origem_id)
CREATE UNIQUE INDEX IF NOT EXISTS erp_hub_frota_km_evento_origem_uniq
  ON public.erp_hub_frota_km_evento (company_id, origem, origem_id) WHERE origem_id IS NOT NULL;
ALTER TABLE public.erp_hub_frota_km_evento ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.erp_hub_frota_km_evento TO authenticated, service_role;
DROP POLICY IF EXISTS erp_hub_frota_km_evento_ler ON public.erp_hub_frota_km_evento;
CREATE POLICY erp_hub_frota_km_evento_ler ON public.erp_hub_frota_km_evento FOR SELECT
  USING (public.is_admin() OR (company_id IN (SELECT public.get_user_company_ids())));

-- idempotência do espelho na Frota: uma linha de custo por lançamento de viagem
CREATE UNIQUE INDEX IF NOT EXISTS erp_hub_frota_custo_viagem_ref_uniq
  ON public.erp_hub_frota_custo (company_id, ref_externa) WHERE origem = 'viagem';

COMMIT;

-- ============================================================================
-- Helpers (SECURITY DEFINER internos) — km do veículo e espelho do custo
-- ============================================================================

-- Registra a leitura de km do veículo: histórico sempre; km_informado só sobe (nunca retrocede).
CREATE OR REPLACE FUNCTION public.fn__frota_km_registrar(
  p_company_id uuid, p_veiculo_id uuid, p_km numeric, p_data date, p_origem text, p_origem_id uuid)
  RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $kmreg$
DECLARE v_v public.erp_hub_frota_veiculo%ROWTYPE;
BEGIN
  IF p_veiculo_id IS NULL OR p_km IS NULL THEN RETURN; END IF;
  PERFORM public.fn__guarda_empresa(p_company_id);
  SELECT * INTO v_v FROM public.erp_hub_frota_veiculo
   WHERE id = p_veiculo_id AND company_id = p_company_id AND excluido_em IS NULL;
  IF NOT FOUND THEN RETURN; END IF;

  INSERT INTO public.erp_hub_frota_km_evento (company_id, veiculo_id, km, data, origem, origem_id)
  VALUES (p_company_id, p_veiculo_id, p_km, COALESCE(p_data, CURRENT_DATE), COALESCE(p_origem, 'viagem'), p_origem_id)
  ON CONFLICT (company_id, origem, origem_id) WHERE origem_id IS NOT NULL
  DO UPDATE SET km = EXCLUDED.km, data = EXCLUDED.data;

  -- km_informado é correção explícita: só avança (nunca abaixo do já conhecido)
  IF p_km > GREATEST(COALESCE(v_v.km_informado, 0), COALESCE(v_v.km_inicial, 0)) THEN
    UPDATE public.erp_hub_frota_veiculo
       SET km_informado = p_km, km_informado_em = COALESCE(p_data, CURRENT_DATE), atualizado_em = now()
     WHERE id = p_veiculo_id;
  END IF;
END $kmreg$;
REVOKE ALL ON FUNCTION public.fn__frota_km_registrar(uuid, uuid, numeric, date, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn__frota_km_registrar(uuid, uuid, numeric, date, text, uuid) TO service_role;

-- Espelha (cria/atualiza/retira) a linha de custo da Frota a partir de um lançamento de viagem.
-- Só espelha abastecimento (→ combustível) e manutenção (tipo_despesa ~ "manuten") QUANDO há veículo vinculado.
CREATE OR REPLACE FUNCTION public.fn__viagem_lancamento_espelhar(p_lancamento_id uuid)
  RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $esp$
DECLARE
  v_l    public.erp_viagem_lancamento%ROWTYPE;
  v_veic uuid;
  v_cat  text;
  v_placa text;
  v_num  integer;
  v_existe uuid;
  v_deve boolean;
BEGIN
  SELECT * INTO v_l FROM public.erp_viagem_lancamento WHERE id = p_lancamento_id;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM public.fn__guarda_empresa(v_l.company_id);

  v_veic := COALESCE(v_l.veiculo_id, (SELECT e.veiculo_id FROM public.erp_viagem e WHERE e.id = v_l.viagem_id));
  v_cat  := CASE
              WHEN v_l.tipo = 'abastecimento' OR v_l.tipo_despesa = 'combustivel' THEN 'combustivel'
              WHEN COALESCE(v_l.tipo_despesa, '') ~* 'manuten' THEN 'manutencao'
              ELSE NULL END;
  v_deve := v_l.excluido_em IS NULL AND v_veic IS NOT NULL AND v_cat IS NOT NULL;

  SELECT id INTO v_existe FROM public.erp_hub_frota_custo
   WHERE company_id = v_l.company_id AND origem = 'viagem' AND ref_externa = p_lancamento_id::text;

  IF v_deve THEN
    SELECT numero INTO v_num FROM public.erp_viagem WHERE id = v_l.viagem_id;
    v_placa := COALESCE((SELECT w.placa FROM public.erp_hub_frota_veiculo w WHERE w.id = v_veic), upper(btrim(v_l.placa)));
    IF v_existe IS NULL THEN
      INSERT INTO public.erp_hub_frota_custo (company_id, veiculo_id, categoria, descricao, valor, fornecedor_nome,
             data_custo, documento, anexo_path, litros, hodometro, origem, ref_externa, placa_texto, sugerido,
             entra_base_fiscal, criado_por)
      VALUES (v_l.company_id, v_veic, v_cat,
             COALESCE(NULLIF(btrim(v_l.descricao), ''), format('Viagem %s', COALESCE(v_num::text, '—'))),
             v_l.valor, v_l.fornecedor_nome, v_l.data, v_l.documento, v_l.anexo_path, v_l.litros, v_l.hodometro,
             'viagem', p_lancamento_id::text, v_placa, false, false, COALESCE(v_l.criado_por, auth.uid()));
    ELSE
      UPDATE public.erp_hub_frota_custo
         SET veiculo_id = v_veic, categoria = v_cat,
             descricao = COALESCE(NULLIF(btrim(v_l.descricao), ''), format('Viagem %s', COALESCE(v_num::text, '—'))),
             valor = v_l.valor, fornecedor_nome = v_l.fornecedor_nome, data_custo = v_l.data,
             documento = v_l.documento, anexo_path = v_l.anexo_path, litros = v_l.litros, hodometro = v_l.hodometro,
             placa_texto = v_placa, excluido_em = NULL, excluido_por = NULL
       WHERE id = v_existe;
    END IF;
  ELSIF v_existe IS NOT NULL THEN
    UPDATE public.erp_hub_frota_custo SET excluido_em = now(), excluido_por = auth.uid()
     WHERE id = v_existe AND excluido_em IS NULL;
  END IF;
END $esp$;
REVOKE ALL ON FUNCTION public.fn__viagem_lancamento_espelhar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn__viagem_lancamento_espelhar(uuid) TO service_role;

-- ============================================================================
-- A3 · RPC: salvar participantes (substitui o conjunto vivo) e sincronizar responsável/motorista
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_viagem_participantes_salvar(p_viagem_id uuid, p_itens jsonb)
  RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $part$
DECLARE
  v_v        public.erp_viagem%ROWTYPE;
  v_item     jsonb;
  v_func     uuid;
  v_equipe   uuid;
  v_papel    text;
  v_nome     text;
  v_resp_nome text;
  v_resp_func uuid;
  v_n_resp   int := 0;
  v_n_moto   int := 0;
  v_erros    text[] := ARRAY[]::text[];
BEGIN
  SELECT * INTO v_v FROM public.erp_viagem WHERE id = p_viagem_id FOR UPDATE;
  IF NOT FOUND OR v_v.excluido_em IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Viagem não encontrada'); END IF;
  PERFORM public.fn__guarda_empresa(v_v.company_id);
  IF NOT public.fn_viagem_pode_gravar(v_v.company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Perfil de consulta não altera viagens');
  END IF;
  IF v_v.status <> 'aberta' THEN RETURN jsonb_build_object('ok', false, 'erro', 'Viagem fechada não se altera'); END IF;
  IF p_itens IS NULL OR jsonb_typeof(p_itens) <> 'array' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Envie a lista de participantes');
  END IF;

  -- valida antes de gravar
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_itens) LOOP
    v_func   := NULLIF(v_item->>'funcionario_id', '')::uuid;
    v_equipe := NULLIF(v_item->>'equipe_id', '')::uuid;
    v_papel  := COALESCE(NULLIF(v_item->>'papel', ''), 'passageiro');
    IF v_func IS NULL AND v_equipe IS NULL THEN v_erros := array_append(v_erros, 'participante sem pessoa nem equipe'); END IF;
    IF v_papel NOT IN ('responsavel', 'motorista', 'passageiro') THEN v_erros := array_append(v_erros, 'papel inválido'); END IF;
    IF v_func IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.compliance_funcionarios f WHERE f.id = v_func AND f.company_id = v_v.company_id) THEN
      v_erros := array_append(v_erros, 'pessoa de outra empresa'); END IF;
    IF v_equipe IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.projetos_equipe q WHERE q.id = v_equipe AND q.company_id = v_v.company_id) THEN
      v_erros := array_append(v_erros, 'equipe de outra empresa'); END IF;
    IF v_papel = 'responsavel' THEN v_n_resp := v_n_resp + 1; END IF;
    IF v_papel = 'motorista'   THEN v_n_moto := v_n_moto + 1; END IF;
  END LOOP;
  IF v_n_resp > 1 THEN v_erros := array_append(v_erros, 'só um responsável por viagem'); END IF;
  IF v_n_moto > 1 THEN v_erros := array_append(v_erros, 'só um motorista por viagem'); END IF;
  IF array_length(v_erros, 1) > 0 THEN RETURN jsonb_build_object('ok', false, 'erros', to_jsonb(v_erros)); END IF;

  -- substitui o conjunto vivo
  UPDATE public.erp_viagem_participante SET excluido_em = now(), excluido_por = auth.uid()
   WHERE viagem_id = p_viagem_id AND excluido_em IS NULL;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_itens) LOOP
    v_func   := NULLIF(v_item->>'funcionario_id', '')::uuid;
    v_equipe := NULLIF(v_item->>'equipe_id', '')::uuid;
    v_papel  := COALESCE(NULLIF(v_item->>'papel', ''), 'passageiro');
    v_nome   := COALESCE(NULLIF(btrim(v_item->>'nome'), ''),
                  (SELECT f.nome_completo FROM public.compliance_funcionarios f WHERE f.id = v_func),
                  (SELECT q.nome FROM public.projetos_equipe q WHERE q.id = v_equipe), '—');
    INSERT INTO public.erp_viagem_participante (company_id, viagem_id, funcionario_id, equipe_id, nome, papel, criado_por)
    VALUES (v_v.company_id, p_viagem_id, v_func, v_equipe, v_nome, v_papel, auth.uid());
    IF v_papel = 'responsavel' AND v_func IS NOT NULL THEN v_resp_func := v_func; v_resp_nome := v_nome; END IF;
  END LOOP;

  -- responsável (pessoa) vira o colaborador da viagem (snapshot), sem apagar o que já havia se não houver responsável
  IF v_resp_func IS NOT NULL THEN
    UPDATE public.erp_viagem SET funcionario_id = v_resp_func, colaborador_nome = v_resp_nome, atualizado_em = now()
     WHERE id = p_viagem_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'viagem_id', p_viagem_id,
    'participantes', (SELECT count(*) FROM public.erp_viagem_participante WHERE viagem_id = p_viagem_id AND excluido_em IS NULL));
END $part$;
REVOKE ALL ON FUNCTION public.fn_viagem_participantes_salvar(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_viagem_participantes_salvar(uuid, jsonb) TO authenticated, service_role;

-- ============================================================================
-- B · fn_viagem_salvar — aceita veiculo_id (snapshot da placa) e registra km do veículo no salvar
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_viagem_salvar(p_company_id uuid, p_id uuid, p_dados jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_v        public.erp_viagem%ROWTYPE;
  v_obra     uuid := NULLIF(p_dados->>'obra_id', '')::uuid;
  v_carga    text := NULLIF(btrim(p_dados->>'carga'), '');
  v_ini      date := NULLIF(p_dados->>'periodo_inicio', '')::date;
  v_fim      date := NULLIF(p_dados->>'periodo_fim', '')::date;
  v_colab    text := NULLIF(btrim(p_dados->>'colaborador_nome'), '');
  v_func     uuid := NULLIF(p_dados->>'funcionario_id', '')::uuid;
  v_veic     uuid := NULLIF(p_dados->>'veiculo_id', '')::uuid;
  v_placa    text := upper(NULLIF(btrim(p_dados->>'placa'), ''));
  v_kmf      numeric := NULLIF(p_dados->>'km_final', '')::numeric;
  v_numero   integer := NULLIF(p_dados->>'numero', '')::integer;
  v_id       uuid;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF v_colab IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Informe o colaborador'); END IF;
  IF v_ini IS NULL OR v_fim IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Informe o período (saída e volta)'); END IF;
  IF v_fim < v_ini THEN RETURN jsonb_build_object('ok', false, 'erro', 'A volta não pode ser antes da saída'); END IF;
  -- Vínculo: carga (Indústria) OU obra (Hub). Carga tem precedência; sem carga, a obra é obrigatória como hoje.
  IF v_carga IS NULL THEN
    IF v_obra IS NULL OR NOT EXISTS (SELECT 1 FROM public.projetos_obras o WHERE o.id = v_obra AND o.company_id = p_company_id) THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'Escolha uma obra desta empresa (cadastre a obra antes) ou informe a carga');
    END IF;
  ELSE
    v_obra := NULL;   -- viagem de carga (Indústria) não se liga a obra
  END IF;
  IF v_func IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.compliance_funcionarios f WHERE f.id = v_func AND f.company_id = p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Colaborador de outra empresa');
  END IF;
  -- veículo da frota (opcional): valida e, sem placa digitada, puxa a placa do veículo (snapshot)
  IF v_veic IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.erp_hub_frota_veiculo v WHERE v.id = v_veic AND v.company_id = p_company_id AND v.excluido_em IS NULL) THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'Veículo de outra empresa');
    END IF;
    IF v_placa IS NULL THEN v_placa := (SELECT upper(btrim(v.placa)) FROM public.erp_hub_frota_veiculo v WHERE v.id = v_veic); END IF;
  END IF;

  IF p_id IS NULL THEN
    -- número: o informado (se a empresa numera) ou o próximo da empresa
    IF v_numero IS NULL THEN
      PERFORM pg_advisory_xact_lock(hashtext('erp_viagem_numero:' || p_company_id::text));
      SELECT COALESCE(max(numero), 0) + 1 INTO v_numero FROM public.erp_viagem WHERE company_id = p_company_id;
    ELSIF EXISTS (SELECT 1 FROM public.erp_viagem WHERE company_id = p_company_id AND numero = v_numero) THEN
      RETURN jsonb_build_object('ok', false, 'erro', format('Já existe a viagem nº %s', v_numero));
    END IF;
    INSERT INTO public.erp_viagem (company_id, numero, colaborador_nome, funcionario_id, veiculo_id, placa, obra_id, carga, periodo_inicio, periodo_fim,
                                   origem, destino, km_inicial, km_final, adiantamento, origem_registro, observacao, criado_por)
    VALUES (p_company_id, v_numero, v_colab, v_func, v_veic, v_placa, v_obra, v_carga, v_ini, v_fim,
            NULLIF(btrim(p_dados->>'origem'), ''), NULLIF(btrim(p_dados->>'destino'), ''),
            NULLIF(p_dados->>'km_inicial', '')::numeric, v_kmf,
            COALESCE(NULLIF(p_dados->>'adiantamento', '')::numeric, 0),
            COALESCE(NULLIF(p_dados->>'origem_registro', ''), 'administrativo'),
            NULLIF(btrim(p_dados->>'observacao'), ''), auth.uid())
    RETURNING id INTO v_id;
    IF v_veic IS NOT NULL AND v_kmf IS NOT NULL THEN
      PERFORM public.fn__frota_km_registrar(p_company_id, v_veic, v_kmf, v_fim, 'viagem', v_id);
    END IF;
    RETURN jsonb_build_object('ok', true, 'id', v_id, 'numero', v_numero);
  END IF;

  SELECT * INTO v_v FROM public.erp_viagem WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR v_v.company_id <> p_company_id OR v_v.excluido_em IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Viagem não encontrada');
  END IF;
  IF v_v.status <> 'aberta' THEN RETURN jsonb_build_object('ok', false, 'erro', 'Viagem fechada não se altera'); END IF;
  -- lançamentos já feitos precisam continuar dentro do novo período
  IF EXISTS (SELECT 1 FROM public.erp_viagem_lancamento l WHERE l.viagem_id = p_id AND l.excluido_em IS NULL AND (l.data < v_ini OR l.data > v_fim)) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Há lançamentos fora do novo período');
  END IF;
  UPDATE public.erp_viagem SET colaborador_nome = v_colab, funcionario_id = v_func, veiculo_id = v_veic, placa = v_placa,
         obra_id = v_obra, carga = v_carga, periodo_inicio = v_ini, periodo_fim = v_fim,
         origem = NULLIF(btrim(p_dados->>'origem'), ''), destino = NULLIF(btrim(p_dados->>'destino'), ''),
         km_inicial = NULLIF(p_dados->>'km_inicial', '')::numeric, km_final = v_kmf,
         adiantamento = COALESCE(NULLIF(p_dados->>'adiantamento', '')::numeric, 0),
         observacao = NULLIF(btrim(p_dados->>'observacao'), ''), atualizado_em = now()
   WHERE id = p_id;
  IF v_veic IS NOT NULL AND v_kmf IS NOT NULL THEN
    PERFORM public.fn__frota_km_registrar(p_company_id, v_veic, v_kmf, v_fim, 'viagem', p_id);
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', p_id, 'numero', v_v.numero);
END $function$;
REVOKE ALL ON FUNCTION public.fn_viagem_salvar(uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_viagem_salvar(uuid, uuid, jsonb) TO authenticated, service_role;

-- ============================================================================
-- B · fn_viagem_lancamento_salvar — aceita veiculo_id e espelha na Frota (abastecimento/manutenção)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_viagem_lancamento_salvar(p_viagem_id uuid, p_id uuid, p_dados jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_v      public.erp_viagem%ROWTYPE;
  v_cfg    public.erp_viagem_config%ROWTYPE;
  v_tipo   text := COALESCE(NULLIF(p_dados->>'tipo', ''), 'despesa');
  v_data   date := NULLIF(p_dados->>'data', '')::date;
  v_forn   text := NULLIF(btrim(p_dados->>'fornecedor_nome'), '');
  v_cat    text := NULLIF(btrim(p_dados->>'categoria'), '');
  v_forma  text := NULLIF(btrim(p_dados->>'forma_pagamento'), '');
  v_valor  numeric := NULLIF(p_dados->>'valor', '')::numeric;
  v_obra   uuid := NULLIF(p_dados->>'obra_id', '')::uuid;
  v_carga  text;
  v_hod    numeric := NULLIF(p_dados->>'hodometro', '')::numeric;
  v_litros numeric := NULLIF(p_dados->>'litros', '')::numeric;
  v_veic   uuid := NULLIF(p_dados->>'veiculo_id', '')::uuid;
  v_erros  text[] := ARRAY[]::text[];
  v_id     uuid;
BEGIN
  SELECT * INTO v_v FROM public.erp_viagem WHERE id = p_viagem_id;
  IF NOT FOUND OR v_v.excluido_em IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Viagem não encontrada'); END IF;
  PERFORM public.fn__guarda_empresa(v_v.company_id);
  IF v_v.status <> 'aberta' THEN RETURN jsonb_build_object('ok', false, 'erro', 'Viagem fechada não recebe lançamento'); END IF;
  SELECT * INTO v_cfg FROM public.erp_viagem_config WHERE company_id = v_v.company_id;
  -- veículo: o do lançamento (se houver) ou o da viagem
  v_veic := COALESCE(v_veic, v_v.veiculo_id);
  IF v_veic IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.erp_hub_frota_veiculo v WHERE v.id = v_veic AND v.company_id = v_v.company_id AND v.excluido_em IS NULL) THEN
    v_erros := array_append(v_erros, 'veículo: não é desta empresa'::text);
  END IF;

  IF v_tipo NOT IN ('despesa', 'abastecimento') THEN v_erros := array_append(v_erros, 'tipo: despesa ou abastecimento'::text); END IF;
  IF v_data IS NULL OR v_data < v_v.periodo_inicio OR v_data > v_v.periodo_fim THEN v_erros := array_append(v_erros, 'data: fora do período da viagem'::text); END IF;
  IF v_forn IS NULL THEN v_erros := array_append(v_erros, 'fornecedor: obrigatório'::text); END IF;
  IF v_tipo = 'abastecimento' AND v_cat IS NULL THEN v_cat := COALESCE(v_cfg.cat_combustivel, '2.06'); END IF;
  IF v_cat IS NULL OR NOT EXISTS (SELECT 1 FROM public.erp_plano_contas c WHERE c.company_id = v_v.company_id AND c.codigo = v_cat AND COALESCE(c.ativo, true)) THEN
    v_erros := array_append(v_erros, 'categoria: não é uma categoria da empresa'::text);
  END IF;
  IF v_forma IS NULL OR v_forma NOT IN ('dinheiro', 'cartao_empresa', 'cartao_proprio', 'pix', 'a_prazo') THEN v_erros := array_append(v_erros, 'forma de pagamento: fora da lista'::text); END IF;
  IF v_valor IS NULL OR v_valor <= 0 THEN v_erros := array_append(v_erros, 'valor: maior que zero'::text); END IF;
  -- Vínculo herdado da viagem: obra (Hub) ou carga (Indústria). Viagem de carga ⇒ lançamento sem obra.
  IF v_v.obra_id IS NULL THEN
    v_obra  := NULL;
    v_carga := v_v.carga;   -- herda a carga da viagem
  ELSE
    v_obra  := COALESCE(v_obra, v_v.obra_id);
    v_carga := NULL;
    IF NOT EXISTS (SELECT 1 FROM public.projetos_obras o WHERE o.id = v_obra AND o.company_id = v_v.company_id) THEN v_erros := array_append(v_erros, 'obra: não é desta empresa'::text); END IF;
  END IF;
  IF v_tipo = 'abastecimento' THEN
    IF v_litros IS NULL OR v_litros <= 0 THEN v_erros := array_append(v_erros, 'litros: maior que zero'::text); END IF;
    IF v_hod IS NULL THEN v_erros := array_append(v_erros, 'hodômetro: obrigatório'::text);
    ELSIF (v_v.km_inicial IS NOT NULL AND v_hod < v_v.km_inicial) OR (v_v.km_final IS NOT NULL AND v_hod > v_v.km_final) THEN
      v_erros := array_append(v_erros, 'hodômetro: fora do km inicial/final da viagem'::text);
    END IF;
  END IF;
  IF array_length(v_erros, 1) > 0 THEN RETURN jsonb_build_object('ok', false, 'erros', to_jsonb(v_erros)); END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.erp_viagem_lancamento (company_id, viagem_id, tipo, data, fornecedor_nome, documento, tipo_despesa, categoria, descricao,
       forma_pagamento, pago_colaborador, valor, obra_id, carga, placa, veiculo_id, hodometro, litros, tanque_cheio, anexo_path, origem_registro, criado_por)
    VALUES (v_v.company_id, v_v.id, v_tipo, v_data, v_forn, NULLIF(btrim(p_dados->>'documento'), ''), NULLIF(btrim(p_dados->>'tipo_despesa'), ''),
       v_cat, NULLIF(btrim(p_dados->>'descricao'), ''), v_forma, COALESCE((p_dados->>'pago_colaborador')::boolean, false), round(v_valor, 2),
       v_obra, v_carga, upper(NULLIF(btrim(COALESCE(p_dados->>'placa', v_v.placa)), '')), v_veic, v_hod, v_litros, (p_dados->>'tanque_cheio')::boolean,
       NULLIF(btrim(p_dados->>'anexo_path'), ''), COALESCE(NULLIF(p_dados->>'origem_registro', ''), v_v.origem_registro), auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.erp_viagem_lancamento SET tipo = v_tipo, data = v_data, fornecedor_nome = v_forn, documento = NULLIF(btrim(p_dados->>'documento'), ''),
           tipo_despesa = NULLIF(btrim(p_dados->>'tipo_despesa'), ''), categoria = v_cat, descricao = NULLIF(btrim(p_dados->>'descricao'), ''),
           forma_pagamento = v_forma, pago_colaborador = COALESCE((p_dados->>'pago_colaborador')::boolean, false), valor = round(v_valor, 2),
           obra_id = v_obra, carga = v_carga, placa = upper(NULLIF(btrim(COALESCE(p_dados->>'placa', v_v.placa)), '')), veiculo_id = v_veic, hodometro = v_hod, litros = v_litros,
           tanque_cheio = (p_dados->>'tanque_cheio')::boolean, anexo_path = COALESCE(NULLIF(btrim(p_dados->>'anexo_path'), ''), anexo_path)
     WHERE id = p_id AND viagem_id = v_v.id AND excluido_em IS NULL
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Lançamento não encontrado nesta viagem'); END IF;
  END IF;
  PERFORM public.fn__viagem_lancamento_espelhar(v_id);
  UPDATE public.erp_viagem SET atualizado_em = now() WHERE id = v_v.id;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $function$;
REVOKE ALL ON FUNCTION public.fn_viagem_lancamento_salvar(uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_viagem_lancamento_salvar(uuid, uuid, jsonb) TO authenticated, service_role;

-- excluir/restaurar espelham a retirada/volta do custo na Frota
CREATE OR REPLACE FUNCTION public.fn_viagem_lancamento_excluir(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_l public.erp_viagem_lancamento%ROWTYPE; v_status text;
BEGIN
  SELECT * INTO v_l FROM public.erp_viagem_lancamento WHERE id = p_id;
  IF NOT FOUND OR v_l.excluido_em IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Lançamento não encontrado'); END IF;
  PERFORM public.fn__guarda_empresa(v_l.company_id);
  SELECT status INTO v_status FROM public.erp_viagem WHERE id = v_l.viagem_id;
  IF v_status <> 'aberta' THEN RETURN jsonb_build_object('ok', false, 'erro', 'Viagem fechada não se altera'); END IF;
  UPDATE public.erp_viagem_lancamento SET excluido_em = now(), excluido_por = auth.uid() WHERE id = p_id;
  PERFORM public.fn__viagem_lancamento_espelhar(p_id);
  INSERT INTO public.audit_log_global (company_id, user_id, tabela, registro_id, acao, valor_anterior, valor_novo)
    VALUES (v_l.company_id, auth.uid(), 'erp_viagem_lancamento', p_id::text, 'excluir',
            jsonb_build_object('viagem_id', v_l.viagem_id), jsonb_build_object('excluido_em', now()));
  RETURN jsonb_build_object('ok', true);
END $function$;
REVOKE ALL ON FUNCTION public.fn_viagem_lancamento_excluir(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_viagem_lancamento_excluir(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_viagem_lancamento_restaurar(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_l public.erp_viagem_lancamento%ROWTYPE; v_status text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Entre no sistema para desfazer'); END IF;
  SELECT * INTO v_l FROM public.erp_viagem_lancamento WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR v_l.excluido_em IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Lançamento não está excluído'); END IF;
  PERFORM public.fn__guarda_empresa(v_l.company_id);
  IF NOT public.fn_viagem_pode_gravar(v_l.company_id) THEN RETURN jsonb_build_object('ok', false, 'erro', 'Perfil de consulta não altera viagens'); END IF;
  IF v_l.excluido_por IS DISTINCT FROM auth.uid() THEN RETURN jsonb_build_object('ok', false, 'erro', 'Só quem excluiu pode desfazer'); END IF;
  IF v_l.excluido_em < now() - interval '15 minutes' THEN RETURN jsonb_build_object('ok', false, 'erro', 'Passou o prazo de 15 minutos para desfazer'); END IF;
  SELECT status INTO v_status FROM public.erp_viagem WHERE id = v_l.viagem_id;
  IF v_status <> 'aberta' THEN RETURN jsonb_build_object('ok', false, 'erro', 'Viagem fechada não se altera'); END IF;
  UPDATE public.erp_viagem_lancamento SET excluido_em = NULL, excluido_por = NULL WHERE id = p_id;
  PERFORM public.fn__viagem_lancamento_espelhar(p_id);
  RETURN jsonb_build_object('ok', true);
END $function$;
REVOKE ALL ON FUNCTION public.fn_viagem_lancamento_restaurar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_viagem_lancamento_restaurar(uuid) TO authenticated, service_role;

-- fechar: ao encerrar, registra o km de volta no veículo (histórico + km_informado só sobe)
CREATE OR REPLACE FUNCTION public.fn_viagem_fechar(p_viagem_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_v public.erp_viagem%ROWTYPE; v_res jsonb;
BEGIN
  SELECT * INTO v_v FROM public.erp_viagem WHERE id = p_viagem_id FOR UPDATE;
  IF NOT FOUND OR v_v.excluido_em IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Viagem não encontrada'); END IF;
  PERFORM public.fn__guarda_empresa(v_v.company_id);
  IF v_v.status <> 'aberta' THEN RETURN jsonb_build_object('ok', false, 'erro', 'Viagem já fechada ou cancelada'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.erp_viagem_lancamento WHERE viagem_id = p_viagem_id AND excluido_em IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Lance ao menos uma despesa ou abastecimento antes de fechar');
  END IF;
  v_res := public.fn_viagem_resumo(p_viagem_id);
  UPDATE public.erp_viagem SET status = 'fechada', fechada_em = now(), fechada_por = auth.uid(), atualizado_em = now() WHERE id = p_viagem_id;
  IF v_v.veiculo_id IS NOT NULL AND v_v.km_final IS NOT NULL THEN
    PERFORM public.fn__frota_km_registrar(v_v.company_id, v_v.veiculo_id, v_v.km_final, COALESCE(v_v.periodo_fim, CURRENT_DATE), 'viagem', v_v.id);
  END IF;
  INSERT INTO public.erp_viagem_evento (company_id, viagem_id, tipo, payload, criado_por)
  VALUES (v_v.company_id, p_viagem_id, 'viagem_fechada', jsonb_build_object(
    'numero', v_v.numero, 'colaborador', v_v.colaborador_nome, 'resumo', v_res,
    'lancamentos', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'data', l.data, 'fornecedor', l.fornecedor_nome, 'categoria', l.categoria,
        'valor', l.valor, 'obra_id', l.obra_id, 'forma_pagamento', l.forma_pagamento, 'pago_colaborador', l.pago_colaborador) ORDER BY l.data)
      FROM public.erp_viagem_lancamento l WHERE l.viagem_id = p_viagem_id AND l.excluido_em IS NULL), '[]'::jsonb)), auth.uid());
  RETURN jsonb_build_object('ok', true, 'resumo', v_res);
END $function$;
REVOKE ALL ON FUNCTION public.fn_viagem_fechar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_viagem_fechar(uuid) TO authenticated, service_role;

-- ============================================================================
-- C · FINANCEIRO
-- ============================================================================

-- C1 · a fonte de custos da Frota (GE) NÃO reconta o que a viagem já lançou no Contas a Pagar (ref_externa_sistema='viagem').
CREATE OR REPLACE FUNCTION public.fn_frota_despesas_fonte(p_company_id uuid, p_de date, p_ate date)
 RETURNS TABLE(data date, fornecedor text, descricao text, valor numeric, litros numeric, hodometro numeric, placa_texto text, categoria text, origem text, ref text, veiculo_id uuid)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_fonte text;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  v_fonte := public.fn_frota_fonte_financeiro(p_company_id);
  IF p_de IS NULL OR p_ate IS NULL OR p_ate < p_de THEN RAISE EXCEPTION 'Informe o período (de / até).'; END IF;
  RETURN QUERY
  -- Ramo ATAK: abastecimentos das notas de entrada (T130/T132), produto combustível/ARLA. Placa e KM vêm da observação
  -- que o posto imprime na nota ("PLACA: RXL0D29 KM: 889441 …").
  SELECT left(f.raw->>'DATA_MOVTO', 10)::date,
         nullif(btrim(f.raw->>'NOME_CADASTRO'), ''),
         concat_ws(' · ', nullif(btrim(f.raw->>'DESC_PRODUTO_EST'), ''), 'NF ' || nullif(f.raw->>'NUM_DOCTO', '')),
         nullif(f.raw->>'VALOR_LIQUIDO_ITEM', '')::numeric,
         nullif(f.raw->>'QTDE_PRI', '')::numeric,
         CASE WHEN x.km_txt IS NOT NULL AND length(x.km_txt) BETWEEN 3 AND 8 THEN x.km_txt::numeric END,
         coalesce(public.fn__frota_placa_literal(f.raw->>'PLACA1'), public.fn__frota_placa_literal(f.raw->>'OBSERVACAO')),
         'combustivel'::text, 'atak'::text, f.chave_fato, NULL::uuid
    FROM public.ind_atak_fato f
    CROSS JOIN LATERAL (SELECT replace((regexp_match(upper(coalesce(f.raw->>'OBSERVACAO', '')),
                          '(?:^|[^A-Z])(?:KM|QUILOMETRAGEM)\s*:\s*([0-9][0-9.]*)'))[1], '.', '') AS km_txt) x
   WHERE v_fonte = 'atak'
     AND f.company_id = p_company_id AND f.dominio = 'compra_gado'
     AND f.raw->>'COD_TIPO_MV' IN ('T130', 'T132')
     AND f.raw->>'DATA_MOVTO' >= p_de::text AND f.raw->>'DATA_MOVTO' < (p_ate + 1)::text
     AND upper(coalesce(f.raw->>'DESC_PRODUTO_EST', '')) ~ '^(OLEO )?DIESEL|^GASOLINA|^ARLA|^ETANOL'
     AND coalesce(f.raw->>'STATUS', '') <> 'C'
  UNION ALL
  -- Ramo GE: contas a pagar das categorias de frota (combustível, manutenção de veículos, pneus) ou cujo fornecedor casa
  -- com frota_custo_regra. Lançamento feito pela tela de Frota (erp_hub_frota_custo.pagar_id) não entra de novo; e o que a
  -- VIAGEM lançou (ref_externa_sistema='viagem') já é contado pela própria viagem — não reconta aqui.
  SELECT g.dt, g.fornecedor_nome, g.descricao, g.valor, NULL::numeric, NULL::numeric,
         coalesce(public.fn__frota_placa_literal(g.descricao), public.fn__frota_placa_literal(g.observacoes)),
         g.cat, 'ge'::text, g.id::text, g.vid
    FROM (
      SELECT p.id, coalesce(p.data_competencia, p.data_emissao, p.data_vencimento) AS dt, p.fornecedor_nome::text,
             p.descricao::text, p.valor, p.observacoes,
             (SELECT v.id FROM public.erp_hub_frota_veiculo v WHERE v.id = p.veiculo_id AND v.company_id = p_company_id) AS vid,
             CASE
               WHEN coalesce(pc.descricao, p.categoria) ~* 'combust|diesel|gasolin|etanol|arla' THEN 'combustivel'
               WHEN coalesce(pc.descricao, p.categoria) ~* 'pneu' THEN 'pneu'
               WHEN coalesce(pc.descricao, p.categoria) ~* 'manuten[cç][aã]o\s+(de\s+)?(ve[ií]cul|frota|caminh|autom|moto)' THEN 'manutencao'
               ELSE (SELECT r.categoria FROM public.frota_custo_regra r
                      WHERE r.ativo AND (r.company_id IS NULL OR r.company_id = p_company_id)
                        AND (CASE r.campo WHEN 'documento' THEN p.numero_documento ELSE p.fornecedor_nome END) ~* r.padrao
                      ORDER BY (r.company_id IS NULL), r.ordem LIMIT 1)
             END AS cat
        FROM public.erp_pagar p
        LEFT JOIN public.erp_plano_contas pc ON pc.company_id = p.company_id AND pc.codigo = p.categoria
       WHERE v_fonte = 'ge'
         AND p.company_id = p_company_id AND p.deleted_at IS NULL
         AND coalesce(p.status, '') NOT IN ('cancelado', 'cancelada', 'estornado')
         AND coalesce(p.ref_externa_sistema, '') <> 'viagem'
         AND coalesce(p.data_competencia, p.data_emissao, p.data_vencimento) BETWEEN p_de AND p_ate
         AND NOT EXISTS (SELECT 1 FROM public.erp_hub_frota_custo c WHERE c.pagar_id = p.id)
    ) g
   WHERE g.cat IS NOT NULL AND g.cat <> 'excluir';
END
$function$;
REVOKE ALL ON FUNCTION public.fn_frota_despesas_fonte(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_frota_despesas_fonte(uuid, date, date) TO authenticated, service_role;

-- C2/C3 · ao lançar no GE: favorecido do reembolso = parceiro do responsável (por CPF) quando existir; e a linha
--         espelhada na Frota recebe o pagar_id. NÃO altera valores — a conferência 1:1 por obra segue intacta.
CREATE OR REPLACE FUNCTION public.fn_viagem_lancar_ge(p_viagem_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_v        public.erp_viagem%ROWTYPE;
  v_uid      uuid := auth.uid();
  v_cobrir   numeric;          -- quanto do gasto do colaborador o adiantamento ainda cobre
  v_pago_col numeric;
  v_fech     date;
  v_parte    numeric;
  v_resto    numeric;
  v_pagar    uuid;
  v_forn_resp uuid;            -- parceiro (erp_fornecedores) do responsável, achado por CPF
  v_titulos  integer := 0;
  v_total    numeric := 0;
  v_reemb    numeric := 0;
  v_aprazo   numeric := 0;
  v_dif      integer;
  r          record;
BEGIN
  IF v_uid IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Entre com o seu usuário para lançar no GE'); END IF;
  SELECT * INTO v_v FROM public.erp_viagem WHERE id = p_viagem_id FOR UPDATE;
  IF NOT FOUND OR v_v.excluido_em IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Viagem não encontrada'); END IF;
  PERFORM public.fn__guarda_empresa(v_v.company_id);
  IF NOT public.fn_viagem_pode_gravar(v_v.company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Perfil de consulta não lança no GE');
  END IF;
  IF v_v.status <> 'fechada' THEN RETURN jsonb_build_object('ok', false, 'erro', 'Feche a viagem antes de lançar no GE'); END IF;
  IF EXISTS (SELECT 1 FROM public.erp_viagem_ge_titulo WHERE viagem_id = p_viagem_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Viagem já lançada no GE',
      'titulos', (SELECT count(*) FROM public.erp_viagem_ge_titulo WHERE viagem_id = p_viagem_id));
  END IF;
  IF EXISTS (SELECT 1 FROM public.erp_viagem_lancamento l JOIN public.projetos_obras o ON o.id = l.obra_id
              WHERE l.viagem_id = p_viagem_id AND l.excluido_em IS NULL AND o.centro_custo_id IS NULL)
     OR EXISTS (SELECT 1 FROM public.erp_viagem_obra x JOIN public.projetos_obras o ON o.id = x.obra_id
              WHERE x.viagem_id = p_viagem_id AND x.excluido_em IS NULL AND o.centro_custo_id IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Obra da viagem sem centro de custo: cadastre o centro na obra');
  END IF;

  -- favorecido do responsável: parceiro com o mesmo CPF do funcionário da viagem (quando houver)
  SELECT ff.id INTO v_forn_resp
    FROM public.compliance_funcionarios f
    JOIN public.erp_fornecedores ff ON ff.company_id = v_v.company_id AND COALESCE(ff.ativo, true)
      AND regexp_replace(COALESCE(ff.cpf_cnpj, ff.cnpj_cpf, ''), '\D', '', 'g')
          = regexp_replace(COALESCE(f.cpf, ''), '\D', '', 'g')
   WHERE f.id = v_v.funcionario_id
     AND NULLIF(regexp_replace(COALESCE(f.cpf, ''), '\D', '', 'g'), '') IS NOT NULL
   ORDER BY ff.ativo DESC NULLS LAST, ff.created_at
   LIMIT 1;

  SELECT COALESCE(sum(valor), 0) INTO v_pago_col FROM public.erp_viagem_lancamento
   WHERE viagem_id = p_viagem_id AND excluido_em IS NULL AND pago_colaborador;
  v_cobrir := LEAST(v_v.adiantamento, v_pago_col);
  v_fech   := COALESCE(v_v.fechada_em::date, CURRENT_DATE);

  -- pedaços (cupom × obra): mesma conta da v_viagem_custo_obra
  FOR r IN
    WITH l AS (
      SELECT x.* FROM public.erp_viagem_lancamento x WHERE x.viagem_id = p_viagem_id AND x.excluido_em IS NULL
    ),
    p AS (
      SELECT o.obra_id, o.peso, sum(o.peso) OVER () AS peso_total,
             row_number() OVER (ORDER BY o.peso DESC, o.obra_id) AS ordem
        FROM public.erp_viagem_obra o WHERE o.viagem_id = p_viagem_id AND o.excluido_em IS NULL
    ),
    pedaco AS (
      SELECT l.id, l.obra_id, l.valor AS cota, 1::bigint AS ordem
        FROM l WHERE NOT l.rateio OR NOT EXISTS (SELECT 1 FROM p)
      UNION ALL
      SELECT l.id, p.obra_id, round(l.valor * p.peso / p.peso_total, 2), p.ordem
        FROM l JOIN p ON true WHERE l.rateio
    ),
    acerto AS (
      SELECT pd.id, pd.obra_id,
             pd.cota + CASE WHEN pd.ordem = 1 THEN l.valor - sum(pd.cota) OVER (PARTITION BY pd.id) ELSE 0 END AS valor
        FROM pedaco pd JOIN l ON l.id = pd.id
    )
    SELECT a.obra_id, a.valor AS cota, l.id AS lancamento_id, l.data, l.fornecedor_nome, l.categoria, l.documento,
           l.forma_pagamento, l.pago_colaborador, o.numero AS obra_numero, o.centro_custo_id
      FROM acerto a JOIN l ON l.id = a.id JOIN public.projetos_obras o ON o.id = a.obra_id
     WHERE a.valor > 0
     ORDER BY l.data, l.criado_em, l.id, a.obra_id
  LOOP
    IF r.forma_pagamento = 'a_prazo' AND NOT r.pago_colaborador THEN
      INSERT INTO public.erp_pagar (company_id, fornecedor_nome, descricao, categoria, valor, data_emissao, data_competencia,
             data_vencimento, status, forma_pagamento, numero_documento, centro_custo_id, observacoes,
             ref_externa_sistema, ref_externa_id)
      VALUES (v_v.company_id, r.fornecedor_nome, format('Viagem %s · %s · obra %s', v_v.numero, r.fornecedor_nome, r.obra_numero),
             r.categoria, r.cota, r.data, r.data, r.data + 30, 'aberto', r.forma_pagamento, r.documento, r.centro_custo_id,
             format('Cupom a prazo da viagem %s (%s). Vencimento sugerido: 30 dias; ajuste aqui se o prazo for outro.', v_v.numero, v_v.colaborador_nome),
             'viagem', format('%s:%s:a_prazo', r.lancamento_id, r.obra_id))
      RETURNING id INTO v_pagar;
      INSERT INTO public.erp_viagem_ge_titulo (company_id, viagem_id, lancamento_id, obra_id, situacao, valor, pagar_id, criado_por)
      VALUES (v_v.company_id, p_viagem_id, r.lancamento_id, r.obra_id, 'a_prazo', r.cota, v_pagar, v_uid);
      v_titulos := v_titulos + 1; v_aprazo := v_aprazo + r.cota;
    ELSIF NOT r.pago_colaborador THEN
      INSERT INTO public.erp_pagar (company_id, fornecedor_nome, descricao, categoria, valor, valor_pago, data_emissao, data_competencia,
             data_vencimento, data_pagamento, status, forma_pagamento, numero_documento, centro_custo_id, origem_baixa, baixado_por,
             observacoes, ref_externa_sistema, ref_externa_id)
      VALUES (v_v.company_id, r.fornecedor_nome, format('Viagem %s · %s · obra %s', v_v.numero, r.fornecedor_nome, r.obra_numero),
             r.categoria, r.cota, r.cota, r.data, r.data, r.data, r.data, 'pago', r.forma_pagamento, r.documento, r.centro_custo_id,
             'manual', v_uid, format('Pago pela empresa na viagem %s (%s).', v_v.numero, v_v.colaborador_nome),
             'viagem', format('%s:%s:pago_empresa', r.lancamento_id, r.obra_id))
      RETURNING id INTO v_pagar;
      INSERT INTO public.erp_viagem_ge_titulo (company_id, viagem_id, lancamento_id, obra_id, situacao, valor, pagar_id, criado_por)
      VALUES (v_v.company_id, p_viagem_id, r.lancamento_id, r.obra_id, 'pago_empresa', r.cota, v_pagar, v_uid);
      v_titulos := v_titulos + 1;
    ELSE
      -- pago pelo colaborador: primeiro o que o adiantamento cobre (já pago), depois o reembolso em aberto
      v_parte := LEAST(v_cobrir, r.cota);
      v_resto := r.cota - v_parte;
      v_cobrir := v_cobrir - v_parte;
      IF v_parte > 0 THEN
        INSERT INTO public.erp_pagar (company_id, fornecedor_nome, descricao, categoria, valor, valor_pago, data_emissao, data_competencia,
               data_vencimento, data_pagamento, status, forma_pagamento, numero_documento, centro_custo_id, origem_baixa, baixado_por,
               observacoes, ref_externa_sistema, ref_externa_id)
        VALUES (v_v.company_id, r.fornecedor_nome, format('Viagem %s · %s · obra %s', v_v.numero, r.fornecedor_nome, r.obra_numero),
               r.categoria, v_parte, v_parte, r.data, r.data, r.data, r.data, 'pago', r.forma_pagamento, r.documento, r.centro_custo_id,
               'manual', v_uid, format('Pago pelo colaborador %s com o adiantamento da viagem %s.', v_v.colaborador_nome, v_v.numero),
               'viagem', format('%s:%s:coberto_adiantamento', r.lancamento_id, r.obra_id))
        RETURNING id INTO v_pagar;
        INSERT INTO public.erp_viagem_ge_titulo (company_id, viagem_id, lancamento_id, obra_id, situacao, valor, pagar_id, criado_por)
        VALUES (v_v.company_id, p_viagem_id, r.lancamento_id, r.obra_id, 'coberto_adiantamento', v_parte, v_pagar, v_uid);
        v_titulos := v_titulos + 1;
      END IF;
      IF v_resto > 0 THEN
        INSERT INTO public.erp_pagar (company_id, fornecedor_id, fornecedor_nome, descricao, categoria, valor, data_emissao, data_competencia,
               data_vencimento, status, forma_pagamento, numero_documento, centro_custo_id, observacoes,
               ref_externa_sistema, ref_externa_id)
        VALUES (v_v.company_id, v_forn_resp, v_v.colaborador_nome, format('Viagem %s · reembolso a %s · %s · obra %s', v_v.numero, v_v.colaborador_nome, r.fornecedor_nome, r.obra_numero),
               r.categoria, v_resto, r.data, r.data, v_fech, 'aberto', 'pix', r.documento, r.centro_custo_id,
               format('Reembolso do acerto da viagem %s: o colaborador pagou além do adiantamento.', v_v.numero),
               'viagem', format('%s:%s:reembolso_colaborador', r.lancamento_id, r.obra_id))
        RETURNING id INTO v_pagar;
        INSERT INTO public.erp_viagem_ge_titulo (company_id, viagem_id, lancamento_id, obra_id, situacao, valor, pagar_id, criado_por)
        VALUES (v_v.company_id, p_viagem_id, r.lancamento_id, r.obra_id, 'reembolso_colaborador', v_resto, v_pagar, v_uid);
        v_titulos := v_titulos + 1; v_reemb := v_reemb + v_resto;
      END IF;
    END IF;
    v_total := v_total + r.cota;
  END LOOP;

  -- C2: a linha espelhada na Frota (origem='viagem') recebe o pagar_id do título correspondente (dedup/rastro).
  UPDATE public.erp_hub_frota_custo c SET pagar_id = (
      SELECT pp.id FROM public.erp_pagar pp
       WHERE pp.company_id = c.company_id AND pp.ref_externa_sistema = 'viagem'
         AND split_part(pp.ref_externa_id, ':', 1) = c.ref_externa
       ORDER BY pp.valor DESC, pp.id LIMIT 1)
   WHERE c.company_id = v_v.company_id AND c.origem = 'viagem' AND c.excluido_em IS NULL AND c.pagar_id IS NULL
     AND c.ref_externa IN (SELECT id::text FROM public.erp_viagem_lancamento WHERE viagem_id = p_viagem_id AND excluido_em IS NULL);

  -- conferência 1:1: Σ dos títulos por obra = custo de viagem da obra na fonte única (a mesma do Resultado)
  SELECT count(*) INTO v_dif FROM (
    SELECT COALESCE(t.obra_id, c.obra_id) AS obra_id
      FROM (SELECT obra_id, sum(valor) AS v FROM public.erp_viagem_ge_titulo WHERE viagem_id = p_viagem_id GROUP BY obra_id) t
      FULL JOIN (SELECT obra_id, custo_total AS v FROM public.v_viagem_custo_obra WHERE viagem_id = p_viagem_id) c ON c.obra_id = t.obra_id
     WHERE COALESCE(t.v, 0) <> COALESCE(c.v, 0)) d;
  IF v_dif > 0 THEN
    RAISE EXCEPTION 'Lançamento da viagem % não confere com o custo por obra (% obra(s) divergentes); nada foi gravado', v_v.numero, v_dif;
  END IF;

  RETURN jsonb_build_object('ok', true, 'viagem', v_v.numero, 'titulos', v_titulos, 'total', round(v_total, 2),
    'a_prazo', round(v_aprazo, 2), 'reembolso_colaborador', round(v_reemb, 2),
    'a_devolver', round(GREATEST(v_v.adiantamento - v_pago_col, 0), 2),
    'obras', COALESCE((SELECT jsonb_agg(jsonb_build_object('obra_id', obra_id, 'valor', v) ORDER BY v DESC)
               FROM (SELECT obra_id, sum(valor) AS v FROM public.erp_viagem_ge_titulo WHERE viagem_id = p_viagem_id GROUP BY obra_id) s), '[]'::jsonb));
END $function$;
REVOKE ALL ON FUNCTION public.fn_viagem_lancar_ge(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_viagem_lancar_ge(uuid) TO authenticated, service_role;

-- ============================================================================
-- B · Leitores da Frota: por veículo (com retorno pela placa) e SEM dupla contagem do espelho (origem='viagem')
--     A placa de casamento vira COALESCE(placa do veículo vinculado, placa do registro): para o dado de hoje
--     (veiculo_id nulo) e o backfillado (veículo de placa igual) o resultado é idêntico — zero regressão.
--     As agregações de erp_hub_frota_custo passam a EXCLUIR origem='viagem' (o gasto já vem direto da viagem).
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_hub_frota_indicadores(p_company_id uuid, p_veiculo_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_fonte text;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  v_fonte := public.fn_frota_fonte_financeiro(p_company_id);
  RETURN (
    WITH v AS (
      SELECT x.*, upper(regexp_replace(x.placa, '[^A-Za-z0-9]', '', 'g')) AS placa_n
        FROM public.erp_hub_frota_veiculo x
       WHERE x.company_id = p_company_id AND x.excluido_em IS NULL AND (p_veiculo_id IS NULL OR x.id = p_veiculo_id)
    ),
    viag AS (
      SELECT upper(regexp_replace(COALESCE((SELECT w.placa FROM public.erp_hub_frota_veiculo w WHERE w.id = e.veiculo_id AND w.company_id = p_company_id AND w.excluido_em IS NULL), e.placa), '[^A-Za-z0-9]', '', 'g')) AS placa_n,
             e.km_inicial, e.km_final, coalesce(e.periodo_fim, e.periodo_inicio)::date AS dia
        FROM public.erp_viagem e
       WHERE e.company_id = p_company_id AND e.excluido_em IS NULL AND (e.placa IS NOT NULL OR e.veiculo_id IS NOT NULL)
    ),
    km_viag AS (
      SELECT placa_n,
             max(GREATEST(km_inicial, km_final)) AS km_max, max(dia) AS dia,
             sum(CASE WHEN km_inicial IS NOT NULL AND km_final IS NOT NULL AND km_final >= km_inicial
                      THEN km_final - km_inicial END) AS km_perc
        FROM viag GROUP BY placa_n
    ),
    abast AS (
      SELECT upper(regexp_replace(COALESCE((SELECT w.placa FROM public.erp_hub_frota_veiculo w WHERE w.id = l.veiculo_id AND w.company_id = p_company_id AND w.excluido_em IS NULL), l.placa), '[^A-Za-z0-9]', '', 'g')) AS placa_n,
             l.hodometro, l.litros, l.valor, l.data
        FROM public.erp_viagem_lancamento l
       WHERE l.company_id = p_company_id AND l.excluido_em IS NULL AND (l.placa IS NOT NULL OR l.veiculo_id IS NOT NULL)
         AND (l.tipo = 'abastecimento' OR l.tipo_despesa = 'combustivel')
    ),
    km_abast AS (
      SELECT placa_n, max(hodometro) AS km_max, max(data) FILTER (WHERE hodometro IS NOT NULL) AS dia,
             sum(litros) AS litros, sum(valor) AS custo_comb FROM abast GROUP BY placa_n
    ),
    km_reg AS (
      SELECT veiculo_id, max(km_na_manutencao) AS km_max, max(data) AS dia
        FROM public.erp_hub_frota_manutencao_registro
       WHERE company_id = p_company_id AND excluido_em IS NULL GROUP BY veiculo_id
    ),
    -- custos por veículo: sugeridos (placa parecida, aguardando confirmação) ainda NÃO são do veículo; e o espelho
    -- da viagem (origem='viagem') NÃO entra aqui (o mesmo gasto já vem de erp_viagem_lancamento acima)
    custos AS (
      SELECT veiculo_id,
             sum(valor) FILTER (WHERE categoria <> 'combustivel') AS custo_manut,
             sum(valor) FILTER (WHERE categoria = 'combustivel') AS custo_comb,
             sum(litros) FILTER (WHERE categoria = 'combustivel') AS litros
        FROM public.erp_hub_frota_custo
       WHERE company_id = p_company_id AND excluido_em IS NULL AND veiculo_id IS NOT NULL AND NOT sugerido
         AND coalesce(origem, '') <> 'viagem'
       GROUP BY veiculo_id
    ),
    hod AS (SELECT * FROM public.fn__frota_hodometros_validos(p_company_id)),
    tr AS (SELECT * FROM public.fn__frota_trechos(p_company_id)),
    -- km rodado pelos abastecimentos = soma dos trechos entre abastecimentos seguidos (nunca último − primeiro:
    -- uma leitura errada no posto inflava o km do ano inteiro)
    hod_tot AS (SELECT t.veiculo_id, sum(t.km) AS km_span_total FROM tr t GROUP BY t.veiculo_id),
    hod_ult AS (
      SELECT DISTINCT ON (veiculo_id) veiculo_id, hodometro AS km, data AS dia FROM hod ORDER BY veiculo_id, data DESC, hodometro DESC
    ),
    -- consumo nos últimos 120 dias: km dos trechos ÷ litros que fecharam esses trechos (tanque cheio a tanque cheio)
    lit_cons AS (
      SELECT t.veiculo_id, sum(t.km) AS km_span, sum(t.litros) AS litros
        FROM tr t WHERE t.data >= current_date - 120 GROUP BY t.veiculo_id
    ),
    gps AS (SELECT * FROM public.fn__frota_km_gps(p_company_id)),
    -- todas as leituras de km com data; a BASE é a mais recente (empate: km informado, depois o maior km)
    leituras AS (
      SELECT v.id AS veiculo_id, v.km_inicial AS km, v.criado_em::date AS dia, 'inicial'::text AS fonte FROM v
      UNION ALL SELECT v.id, v.km_informado, coalesce(v.km_informado_em, v.atualizado_em::date), 'informado' FROM v WHERE v.km_informado IS NOT NULL
      UNION ALL SELECT v.id, kv.km_max, kv.dia, 'viagem' FROM v JOIN km_viag kv ON kv.placa_n = v.placa_n WHERE kv.km_max IS NOT NULL AND kv.dia IS NOT NULL
      UNION ALL SELECT v.id, ka.km_max, ka.dia, 'abastecimento' FROM v JOIN km_abast ka ON ka.placa_n = v.placa_n WHERE ka.km_max IS NOT NULL AND ka.dia IS NOT NULL
      UNION ALL SELECT hu.veiculo_id, hu.km, hu.dia, 'abastecimento' FROM hod_ult hu
      UNION ALL SELECT kr.veiculo_id, kr.km_max, kr.dia, 'manutencao' FROM km_reg kr WHERE kr.km_max IS NOT NULL
    ),
    -- km atual = a maior entre (leitura + km do rastreador depois da data da leitura). Sem rastreador = a maior leitura
    -- (igual a antes). O km informado é correção explícita: leituras ANTERIORES a ele deixam de valer.
    cand AS (
      SELECT l.veiculo_id, l.km, l.dia, l.fonte,
             coalesce((SELECT sum(g.km) FROM gps g WHERE g.veiculo_id = l.veiculo_id AND g.dia > l.dia), 0) AS gps_depois
        FROM leituras l
        JOIN v ON v.id = l.veiculo_id
       WHERE l.km IS NOT NULL
         AND (v.km_informado IS NULL OR l.dia >= coalesce(v.km_informado_em, v.atualizado_em::date))
    ),
    melhor AS (
      SELECT DISTINCT ON (veiculo_id) veiculo_id, km + gps_depois AS km_atual, dia, fonte, gps_depois
        FROM cand
       ORDER BY veiculo_id, km + gps_depois DESC, dia DESC, (fonte = 'informado') DESC
    ),
    km_calc AS (
      SELECT v.id,
             mk.km_atual, mk.dia AS base_dia, mk.fonte AS base_fonte, coalesce(mk.gps_depois, 0) AS km_gps,
             (SELECT max(g.dia) FROM gps g WHERE g.veiculo_id = v.id) AS gps_dia,
             (SELECT sum(g.km) FROM gps g WHERE g.veiculo_id = v.id) AS gps_total,
             kv.km_perc, ka.litros AS litros_viag, ka.custo_comb AS comb_viag,
             cu.custo_manut, cu.custo_comb AS comb_custo, cu.litros AS litros_custo,
             lc.km_span, lc.litros AS litros_span, ht.km_span_total
        FROM v
        LEFT JOIN melhor mk ON mk.veiculo_id = v.id
        LEFT JOIN km_viag kv ON kv.placa_n = v.placa_n
        LEFT JOIN km_abast ka ON ka.placa_n = v.placa_n
        LEFT JOIN km_reg kr ON kr.veiculo_id = v.id
        LEFT JOIN custos cu ON cu.veiculo_id = v.id
        LEFT JOIN lit_cons lc ON lc.veiculo_id = v.id
        LEFT JOIN hod_tot ht ON ht.veiculo_id = v.id
    ),
    base AS (
      SELECT v.id, v.placa, v.modelo, v.marca, v.ano, v.tipo, v.combustivel, v.km_inicial, v.km_informado, v.km_informado_em,
             v.capacidade_kg, v.valor_aquisicao, v.data_entrada, v.vida_util_anos, v.valor_residual, v.uso,
             v.financiamento_parcela, v.financiamento_fim,
             coalesce(k.km_atual, v.km_inicial) AS km_atual,
             CASE WHEN k.km_gps > 0 THEN 'rastreador' ELSE coalesce(k.base_fonte, 'inicial') END AS km_fonte,
             CASE WHEN k.km_gps > 0 THEN GREATEST(k.base_dia, k.gps_dia) ELSE k.base_dia END AS km_atualizado_em,
             coalesce(k.km_perc, 0) + CASE WHEN coalesce(k.km_span_total, 0) > 0 THEN k.km_span_total ELSE coalesce(k.gps_total, 0) END AS km_percorrido,
             coalesce(k.litros_viag, 0) + coalesce(k.litros_custo, 0) AS litros,
             coalesce(k.comb_viag, 0) + coalesce(k.comb_custo, 0) AS custo_combustivel,
             coalesce(k.custo_manut, 0) AS custo_manutencao,
             CASE WHEN coalesce(k.litros_viag, 0) > 0 THEN round(coalesce(k.km_perc, 0) / k.litros_viag, 2)
                  WHEN coalesce(k.litros_span, 0) > 0 AND k.km_span > 0 THEN round(k.km_span / k.litros_span, 2) END AS consumo_km_l
        FROM v
        JOIN km_calc k ON k.id = v.id
    ),
    pl0 AS (
      SELECT p.*, b.km_atual,
             CASE WHEN p.intervalo_km IS NOT NULL THEN p.ultimo_km + p.intervalo_km END AS proxima_km,
             CASE WHEN p.intervalo_km IS NOT NULL THEN (p.ultimo_km + p.intervalo_km) - b.km_atual END AS km_para,
             CASE WHEN p.intervalo_dias IS NOT NULL THEN coalesce(p.ultimo_data, p.criado_em::date) + p.intervalo_dias END AS proxima_data
        FROM public.erp_hub_frota_manutencao_plano p
        JOIN base b ON b.id = p.veiculo_id
       WHERE p.company_id = p_company_id AND p.excluido_em IS NULL
    ),
    pl1 AS (
      SELECT pl0.*, (pl0.proxima_data - current_date) AS dias_para,
             CASE WHEN pl0.km_para <= 0 OR (pl0.proxima_data - current_date) <= 0 THEN 'vermelho'
                  WHEN pl0.km_para <= 0.2 * pl0.intervalo_km OR (pl0.proxima_data - current_date) <= 0.2 * pl0.intervalo_dias THEN 'amarelo'
                  ELSE 'verde' END AS status,
             -- ordem: o que vence antes (km e dias na mesma régua: fração do intervalo que falta)
             LEAST(coalesce(pl0.km_para / nullif(pl0.intervalo_km, 0), 99),
                   coalesce((pl0.proxima_data - current_date)::numeric / nullif(pl0.intervalo_dias, 0), 99)) AS urgencia
        FROM pl0
    ),
    pl AS (
      SELECT veiculo_id,
             jsonb_agg(jsonb_build_object(
               'id', id, 'tipo', tipo, 'intervalo_km', intervalo_km, 'ultimo_km', ultimo_km,
               'proxima_km', proxima_km, 'km_para_proxima', km_para, 'status', status,
               'especificacao', especificacao, 'intervalo_dias', intervalo_dias,
               'ultimo_data', ultimo_data, 'proxima_data', proxima_data, 'dias_para_proxima', dias_para
             ) ORDER BY urgencia, tipo) AS planos,
             count(*) FILTER (WHERE status = 'vermelho') AS vencidos,
             count(*) FILTER (WHERE status = 'amarelo') AS amarelos
        FROM pl1 GROUP BY veiculo_id
    ),
    docs AS (
      SELECT d.veiculo_id,
             jsonb_agg(jsonb_build_object(
               'id', d.id, 'tipo', d.tipo, 'vencimento', d.vencimento, 'valor', d.valor, 'anexo_path', d.anexo_path,
               'dias', d.vencimento - current_date,
               'status', CASE WHEN d.vencimento < current_date THEN 'vermelho'
                              WHEN d.vencimento <= current_date + 30 THEN 'amarelo'
                              ELSE 'verde' END
             ) ORDER BY d.vencimento) AS documentos,
             count(*) FILTER (WHERE d.vencimento < current_date) AS docs_vencidos,
             count(*) FILTER (WHERE d.vencimento >= current_date AND d.vencimento <= current_date + 30) AS docs_amarelos,
             array_agg(DISTINCT d.tipo) AS tipos
        FROM public.erp_hub_frota_documento d
       WHERE d.company_id = p_company_id AND d.excluido_em IS NULL
       GROUP BY d.veiculo_id
    ),
    veic AS (
      SELECT b.*, pl.planos, coalesce(pl.vencidos, 0) AS vencidos, coalesce(pl.amarelos, 0) AS amarelos,
             CASE WHEN coalesce(pl.vencidos, 0) > 0 THEN 'vermelho'
                  WHEN coalesce(pl.amarelos, 0) > 0 THEN 'amarelo'
                  WHEN pl.planos IS NOT NULL THEN 'verde'
                  ELSE 'sem_plano' END AS status_geral,
             dc.documentos, coalesce(dc.docs_vencidos, 0) AS docs_vencidos, coalesce(dc.docs_amarelos, 0) AS docs_amarelos,
             CASE WHEN coalesce(dc.docs_vencidos, 0) > 0 THEN 'vermelho'
                  WHEN coalesce(dc.docs_amarelos, 0) > 0 THEN 'amarelo'
                  WHEN dc.documentos IS NOT NULL THEN 'verde'
                  ELSE 'sem_doc' END AS status_docs,
             (b.custo_manutencao + b.custo_combustivel) AS custo_total,
             CASE WHEN b.km_percorrido > 0 THEN round((b.custo_manutencao + b.custo_combustivel) / b.km_percorrido, 2) END AS custo_por_km,
             -- ficha (1.4): o que falta para os alertas e o custo funcionarem
             (SELECT jsonb_agg(jsonb_build_object('chave', f.chave, 'rotulo', f.rotulo, 'ok', f.ok) ORDER BY f.ordem)
                FROM (VALUES
                  (1, 'km', 'Km atualizado nos últimos 60 dias', b.km_atualizado_em IS NOT NULL AND b.km_atualizado_em >= current_date - 60),
                  (2, 'plano', 'Plano de manutenção', pl.planos IS NOT NULL),
                  (3, 'ipva', 'IPVA', coalesce('ipva' = ANY (dc.tipos), false)),
                  (4, 'licenciamento', 'Licenciamento', coalesce('licenciamento' = ANY (dc.tipos), false)),
                  (5, 'seguro', 'Seguro', coalesce('seguro' = ANY (dc.tipos), false)),
                  (6, 'valor_vida', 'Valor de aquisição e vida útil', b.valor_aquisicao IS NOT NULL AND b.vida_util_anos IS NOT NULL),
                  (7, 'capacidade', 'Capacidade de carga', CASE WHEN b.uso = 'entrega' THEN b.capacidade_kg IS NOT NULL END)
                ) AS f(ordem, chave, rotulo, ok)
               WHERE f.ok IS NOT NULL) AS ficha_itens
        FROM base b
        LEFT JOIN pl ON pl.veiculo_id = b.id
        LEFT JOIN docs dc ON dc.veiculo_id = b.id
    ),
    soltos AS (
      SELECT coalesce(sum(valor) FILTER (WHERE veiculo_id IS NULL), 0) AS sem_veiculo,
             coalesce(sum(valor) FILTER (WHERE sugerido), 0) AS valor_sugerido,
             count(*) FILTER (WHERE sugerido) AS sugeridos,
             count(DISTINCT placa_texto) FILTER (WHERE sugerido) AS placas_sugeridas
        FROM public.erp_hub_frota_custo
       WHERE company_id = p_company_id AND excluido_em IS NULL AND p_veiculo_id IS NULL AND coalesce(origem, '') <> 'viagem'
    )
    SELECT jsonb_build_object(
      'resumo', jsonb_build_object(
        'total_veiculos', (SELECT count(*) FROM veic),
        'veiculos_vencidos', (SELECT count(*) FROM veic WHERE vencidos > 0),
        'documentos_vencidos', (SELECT count(*) FROM veic WHERE docs_vencidos > 0),
        'consumo_medio_frota', (SELECT round(sum(km_percorrido) / nullif(sum(litros), 0), 2) FROM veic WHERE litros > 0 AND km_percorrido > 0),
        'custo_total_frota', (SELECT coalesce(sum(custo_total), 0) FROM veic) + (SELECT sem_veiculo + valor_sugerido FROM soltos),
        'custo_por_km_frota', (SELECT round(sum(custo_total) / nullif(sum(km_percorrido), 0), 2) FROM veic WHERE km_percorrido > 0),
        'custo_sem_veiculo', (SELECT sem_veiculo FROM soltos),
        'custos_sugeridos', (SELECT sugeridos FROM soltos),
        'placas_sugeridas', (SELECT placas_sugeridas FROM soltos),
        'fonte_custos', v_fonte
      ),
      'veiculos', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'id', x.id, 'placa', x.placa, 'modelo', x.modelo, 'marca', x.marca, 'ano', x.ano, 'tipo', x.tipo,
          'km_atual', x.km_atual, 'km_percorrido', x.km_percorrido, 'litros', x.litros, 'consumo_km_l', x.consumo_km_l,
          'custo_manutencao', x.custo_manutencao, 'custo_combustivel', x.custo_combustivel,
          'custo_total', x.custo_total, 'custo_por_km', x.custo_por_km,
          'status_geral', x.status_geral, 'vencidos', x.vencidos, 'amarelos', x.amarelos,
          'planos', coalesce(x.planos, '[]'::jsonb),
          'status_docs', x.status_docs, 'docs_vencidos', x.docs_vencidos, 'docs_amarelos', x.docs_amarelos,
          'documentos', coalesce(x.documentos, '[]'::jsonb),
          'km_fonte', x.km_fonte, 'km_atualizado_em', x.km_atualizado_em,
          'km_inicial', x.km_inicial, 'km_informado', x.km_informado, 'km_informado_em', x.km_informado_em,
          'combustivel', x.combustivel, 'capacidade_kg', x.capacidade_kg, 'valor_aquisicao', x.valor_aquisicao,
          'data_entrada', x.data_entrada, 'vida_util_anos', x.vida_util_anos, 'valor_residual', x.valor_residual,
          'uso', x.uso, 'financiamento_parcela', x.financiamento_parcela, 'financiamento_fim', x.financiamento_fim,
          'ficha_pct', CASE WHEN jsonb_array_length(coalesce(x.ficha_itens, '[]'::jsonb)) > 0 THEN
                         round(100.0 * (SELECT count(*) FROM jsonb_array_elements(x.ficha_itens) e WHERE (e->>'ok')::boolean)
                               / jsonb_array_length(x.ficha_itens)) END,
          'ficha', coalesce(x.ficha_itens, '[]'::jsonb)
        ) ORDER BY x.vencidos DESC, x.amarelos DESC, x.docs_vencidos DESC, x.placa)
        FROM veic x
      ), '[]'::jsonb)
    )
  );
END
$function$;
REVOKE ALL ON FUNCTION public.fn_hub_frota_indicadores(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_hub_frota_indicadores(uuid, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_hub_frota_relatorio_consumo(p_company_id uuid, p_de date, p_ate date, p_veiculo_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  RETURN (
    WITH v AS (
      SELECT id, placa, modelo, upper(regexp_replace(placa, '[^A-Za-z0-9]', '', 'g')) AS pn
        FROM public.erp_hub_frota_veiculo
       WHERE company_id = p_company_id AND excluido_em IS NULL AND (p_veiculo_id IS NULL OR id = p_veiculo_id)
    ),
    km_viag AS (
      SELECT upper(regexp_replace(COALESCE((SELECT w.placa FROM public.erp_hub_frota_veiculo w WHERE w.id = e.veiculo_id AND w.company_id = p_company_id AND w.excluido_em IS NULL), e.placa), '[^A-Za-z0-9]', '', 'g')) AS pn,
             date_trunc('month', e.periodo_inicio)::date AS mes,
             sum(e.km_final - e.km_inicial) AS km
        FROM public.erp_viagem e
       WHERE e.company_id = p_company_id AND e.excluido_em IS NULL AND e.status <> 'cancelada'
         AND (e.placa IS NOT NULL OR e.veiculo_id IS NOT NULL) AND e.km_inicial IS NOT NULL AND e.km_final >= e.km_inicial
         AND (p_de IS NULL OR e.periodo_inicio >= p_de) AND (p_ate IS NULL OR e.periodo_inicio <= p_ate)
       GROUP BY 1, 2
    ),
    km_gps AS (
      SELECT v.pn, date_trunc('month', g.dia)::date AS mes, sum(g.km) AS km
        FROM public.fn__frota_km_gps(p_company_id) g JOIN v ON v.id = g.veiculo_id
       WHERE (p_de IS NULL OR g.dia >= p_de) AND (p_ate IS NULL OR g.dia <= p_ate)
       GROUP BY 1, 2
    ),
    km_hod AS (  -- soma dos trechos entre abastecimentos seguidos, no mês em que o trecho fechou
      SELECT v.pn, date_trunc('month', t.data)::date AS mes, sum(t.km) AS km
        FROM public.fn__frota_trechos(p_company_id) t JOIN v ON v.id = t.veiculo_id
       GROUP BY 1, 2
    ),
    km AS (
      -- por veículo e mês: viagens; sem viagem, o rastreador; sem os dois, o hodômetro dos abastecimentos
      SELECT coalesce(a.pn, b.pn, c.pn) AS pn, coalesce(a.mes, b.mes, c.mes) AS mes,
             coalesce(a.km, b.km, c.km) AS km
        FROM km_viag a
        FULL JOIN km_gps b ON b.pn = a.pn AND b.mes = a.mes
        FULL JOIN (SELECT * FROM km_hod WHERE (p_de IS NULL OR mes >= date_trunc('month', p_de)::date)
                                          AND (p_ate IS NULL OR mes <= p_ate)) c
               ON c.pn = coalesce(a.pn, b.pn) AND c.mes = coalesce(a.mes, b.mes)
    ),
    lit AS (
      SELECT pn, mes, sum(litros) AS litros FROM (
        SELECT upper(regexp_replace(COALESCE((SELECT w.placa FROM public.erp_hub_frota_veiculo w WHERE w.id = l.veiculo_id AND w.company_id = p_company_id AND w.excluido_em IS NULL), l.placa), '[^A-Za-z0-9]', '', 'g')) AS pn,
               date_trunc('month', l.data)::date AS mes, l.litros
          FROM public.erp_viagem_lancamento l
         WHERE l.company_id = p_company_id AND l.excluido_em IS NULL AND (l.placa IS NOT NULL OR l.veiculo_id IS NOT NULL) AND l.litros > 0
           AND (l.tipo = 'abastecimento' OR l.tipo_despesa = 'combustivel')
           AND (p_de IS NULL OR l.data >= p_de) AND (p_ate IS NULL OR l.data <= p_ate)
        UNION ALL
        SELECT v.pn, date_trunc('month', c.data_custo)::date, c.litros
          FROM public.erp_hub_frota_custo c JOIN v ON v.id = c.veiculo_id
         WHERE c.company_id = p_company_id AND c.excluido_em IS NULL AND NOT c.sugerido AND c.categoria = 'combustivel' AND c.litros > 0
           AND coalesce(c.origem, '') <> 'viagem'
           AND (p_de IS NULL OR c.data_custo >= p_de) AND (p_ate IS NULL OR c.data_custo <= p_ate)
      ) s GROUP BY 1, 2
    ),
    mensal AS (
      SELECT COALESCE(k.pn, t.pn) AS pn, COALESCE(k.mes, t.mes) AS mes,
             COALESCE(k.km, 0) AS km, COALESCE(t.litros, 0) AS litros
        FROM km k FULL JOIN lit t ON t.pn = k.pn AND t.mes = k.mes
    ),
    por_veic AS (
      SELECT v.id, v.placa, v.modelo, COALESCE(sum(m.km), 0) AS km, COALESCE(sum(m.litros), 0) AS litros
        FROM v LEFT JOIN mensal m ON m.pn = v.pn
       GROUP BY v.id, v.placa, v.modelo
    )
    SELECT jsonb_build_object(
      'de', p_de, 'ate', p_ate,
      'total', (SELECT jsonb_build_object('km', sum(km), 'litros', sum(litros),
                                          'consumo_km_l', round(sum(km) / NULLIF(sum(litros), 0), 2))
                  FROM por_veic),
      'veiculos', COALESCE((SELECT jsonb_agg(jsonb_build_object('veiculo_id', id, 'placa', placa, 'modelo', modelo,
                                 'km', km, 'litros', litros, 'consumo_km_l', round(km / NULLIF(litros, 0), 2))
                                 ORDER BY placa)
                              FROM por_veic), '[]'::jsonb),
      'serie', COALESCE((SELECT jsonb_agg(jsonb_build_object('mes', to_char(m.mes, 'YYYY-MM'), 'placa', v.placa,
                                 'km', m.km, 'litros', m.litros, 'consumo_km_l', round(m.km / NULLIF(m.litros, 0), 2))
                                 ORDER BY m.mes, v.placa)
                              FROM mensal m JOIN v ON v.pn = m.pn), '[]'::jsonb)
    )
  );
END
$function$;
REVOKE ALL ON FUNCTION public.fn_hub_frota_relatorio_consumo(uuid, date, date, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_hub_frota_relatorio_consumo(uuid, date, date, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_hub_frota_relatorio_rodagem(p_company_id uuid, p_de date, p_ate date, p_agrupar text DEFAULT 'motorista'::text, p_veiculo_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF p_agrupar NOT IN ('motorista', 'viagem', 'veiculo', 'periodo') THEN
    RAISE EXCEPTION 'Agrupamento inválido: use motorista, viagem, veiculo ou periodo.';
  END IF;
  RETURN (
    WITH v AS (
      SELECT id, upper(regexp_replace(placa, '[^A-Za-z0-9]', '', 'g')) AS pn
        FROM public.erp_hub_frota_veiculo
       WHERE company_id = p_company_id AND excluido_em IS NULL AND (p_veiculo_id IS NULL OR id = p_veiculo_id)
    ),
    vg AS (
      SELECT e.numero,
             COALESCE((SELECT pt.nome FROM public.erp_viagem_participante pt WHERE pt.viagem_id = e.id AND pt.papel = 'motorista' AND pt.excluido_em IS NULL LIMIT 1), e.colaborador_nome) AS motorista,
             COALESCE((SELECT w.placa FROM public.erp_hub_frota_veiculo w WHERE w.id = e.veiculo_id AND w.company_id = p_company_id AND w.excluido_em IS NULL), e.placa) AS placa,
             e.periodo_inicio,
             (e.km_final - e.km_inicial) AS km
        FROM public.erp_viagem e
       WHERE e.company_id = p_company_id AND e.excluido_em IS NULL AND e.status <> 'cancelada'
         AND e.km_inicial IS NOT NULL AND e.km_final >= e.km_inicial
         AND (p_de IS NULL OR e.periodo_inicio >= p_de) AND (p_ate IS NULL OR e.periodo_inicio <= p_ate)
         AND (p_veiculo_id IS NULL OR upper(regexp_replace(COALESCE((SELECT w.placa FROM public.erp_hub_frota_veiculo w WHERE w.id = e.veiculo_id AND w.company_id = p_company_id AND w.excluido_em IS NULL), e.placa), '[^A-Za-z0-9]', '', 'g')) IN (SELECT pn FROM v))
    ),
    base AS (
      SELECT CASE p_agrupar
               WHEN 'motorista' THEN vg.motorista
               WHEN 'veiculo' THEN COALESCE(vg.placa, 'Sem placa')
               WHEN 'periodo' THEN to_char(date_trunc('month', vg.periodo_inicio), 'YYYY-MM')
               ELSE vg.numero::text
             END AS chave,
             CASE p_agrupar
               WHEN 'viagem' THEN 'Viagem ' || vg.numero || ' · ' || vg.motorista || ' · ' || COALESCE(vg.placa, 'sem placa')
               ELSE NULL
             END AS rotulo_viagem,
             vg.km, vg.motorista, vg.placa, vg.periodo_inicio
        FROM vg
    ),
    linhas AS (
      SELECT chave, MIN(rotulo_viagem) AS rotulo, sum(km) AS km, count(*) AS viagens
        FROM base GROUP BY chave
    )
    SELECT jsonb_build_object(
      'agrupar', p_agrupar, 'de', p_de, 'ate', p_ate,
      'total_km', COALESCE((SELECT sum(km) FROM vg), 0),
      'viagens', COALESCE((SELECT count(*) FROM vg), 0),
      'linhas', COALESCE((SELECT jsonb_agg(jsonb_build_object('chave', chave,
                                 'rotulo', COALESCE(rotulo, chave), 'km', km, 'viagens', viagens)
                                 ORDER BY km DESC, chave)
                            FROM linhas), '[]'::jsonb),
      'serie', COALESCE((SELECT jsonb_agg(jsonb_build_object('mes', mes, 'chave', serie_chave, 'km', km)
                                 ORDER BY mes, serie_chave)
                           FROM (
                             SELECT to_char(date_trunc('month', vg.periodo_inicio), 'YYYY-MM') AS mes,
                                    CASE p_agrupar
                                      WHEN 'motorista' THEN vg.motorista
                                      WHEN 'veiculo' THEN COALESCE(vg.placa, 'Sem placa')
                                      ELSE 'Total'
                                    END AS serie_chave,
                                    sum(vg.km) AS km
                               FROM vg
                              GROUP BY 1, 2
                           ) s), '[]'::jsonb)
    )
  );
END
$function$;
REVOKE ALL ON FUNCTION public.fn_hub_frota_relatorio_rodagem(uuid, date, date, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_hub_frota_relatorio_rodagem(uuid, date, date, text, uuid) TO authenticated, service_role;
