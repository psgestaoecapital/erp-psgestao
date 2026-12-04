-- ============================================================================
-- Oficina modelo tablet (Gean): OS de execução com conferência de itens + trava do status "Pronta"
-- Empresa: Gean Auto Mecânica (a462e13f-0f51-4c54-abe8-4474b591633b). Por parâmetro da empresa,
-- padrão DESLIGADO. A trava é um gatilho em erp_os (tabela de todas as oficinas): só age onde o
-- parâmetro está ligado e para OS criadas a partir do corte. Vianz, Triches e a 163 não mudam.
--
-- (1) parâmetros exige_conferencia_execucao + conferencia_execucao_desde (ligados só na Gean).
-- (2) erp_os_diagnostico_item: executado_em/por/mecanico_nome (aditivos).
-- (3) erp_os: auditoria da liberação do master (pronta_liberada_*).
-- (4) fn_oficina_item_marcar_feito / _desmarcar_feito (guarda, REVOKE anon, idempotentes).
-- (5) fn_oficina_os_pronta_com_justificativa (só master = fn_oficina_pode_ver_custo; just >= 10).
-- (6) gatilho BEFORE UPDATE OF status em erp_os: trava →pronta com pendência e →entregue fora de pronta.
--
-- Aditiva e idempotente. Faixa de segundos 20 (Jordana).
-- ============================================================================

-- (1) parâmetros
ALTER TABLE public.erp_oficina_parametros
  ADD COLUMN IF NOT EXISTS exige_conferencia_execucao boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS conferencia_execucao_desde timestamptz;
COMMENT ON COLUMN public.erp_oficina_parametros.exige_conferencia_execucao IS
  'Quando true, a OS só fica "pronta" com todos os itens aprovados marcados como feitos (modelo tablet).';
COMMENT ON COLUMN public.erp_oficina_parametros.conferencia_execucao_desde IS
  'Corte: a trava de conferência só vale para OS criadas a partir deste momento (OS antigas não são bloqueadas).';

-- liga só para a Gean, com o corte no momento da implantação (idempotente: não re-marca o corte)
UPDATE public.erp_oficina_parametros
   SET exige_conferencia_execucao = true,
       conferencia_execucao_desde = COALESCE(conferencia_execucao_desde, now()),
       alterado_em = now()
 WHERE company_id = 'a462e13f-0f51-4c54-abe8-4474b591633b'
   AND exige_conferencia_execucao IS DISTINCT FROM true;

-- (2) campos de execução por item (aditivos)
ALTER TABLE public.erp_os_diagnostico_item
  ADD COLUMN IF NOT EXISTS executado_em            timestamptz,
  ADD COLUMN IF NOT EXISTS executado_por           uuid,
  ADD COLUMN IF NOT EXISTS executado_mecanico_nome text;

-- (3) auditoria da liberação pelo master (aditiva, na própria OS)
ALTER TABLE public.erp_os
  ADD COLUMN IF NOT EXISTS pronta_liberada_por             uuid,
  ADD COLUMN IF NOT EXISTS pronta_liberada_por_nome        text,
  ADD COLUMN IF NOT EXISTS pronta_liberada_em              timestamptz,
  ADD COLUMN IF NOT EXISTS pronta_liberada_justificativa   text,
  ADD COLUMN IF NOT EXISTS pronta_liberada_itens_pendentes jsonb;

-- ----------------------------------------------------------------------------
-- (4) marcar / desmarcar item feito
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_oficina_item_marcar_feito(
  p_company_id uuid, p_os_id uuid, p_item_id uuid,
  p_mecanico_nome text DEFAULT NULL, p_mecanico_id uuid DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_item record; v_exec_id uuid; v_exec_nome text; v_ap uuid;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem acesso a esta empresa');
  END IF;
  SELECT i.id, i.tipo, i.aprovado, i.executado_em, i.servico_id, i.descricao
    INTO v_item FROM erp_os_diagnostico_item i
    WHERE i.id = p_item_id AND i.os_id = p_os_id AND i.company_id = p_company_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'item nao encontrado nesta OS'); END IF;
  IF v_item.aprovado IS DISTINCT FROM true THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'item nao foi aprovado pelo cliente');
  END IF;
  IF v_item.executado_em IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'item_id', p_item_id, 'ja_feito', true);  -- idempotente
  END IF;

  -- executor: NUNCA o clicker (auth.uid()). Mesmo esquema do apontamento_iniciar.
  v_exec_id := p_mecanico_id; v_exec_nome := nullif(btrim(coalesce(p_mecanico_nome,'')), '');
  IF v_exec_id IS NULL THEN
    SELECT m.mecanico_id, coalesce(v_exec_nome, m.mecanico_nome) INTO v_exec_id, v_exec_nome
      FROM erp_os_mecanico m
      WHERE m.os_id = p_os_id AND m.company_id = p_company_id
        AND coalesce(m.ativo, true) = true AND m.mecanico_id IS NOT NULL
      ORDER BY (m.papel = 'responsavel') DESC, m.entrou_em ASC NULLS LAST LIMIT 1;
  END IF;
  IF v_exec_nome IS NULL AND v_exec_id IS NOT NULL THEN
    SELECT coalesce(nullif(btrim(u.full_name),''), u.email) INTO v_exec_nome FROM users u WHERE u.id = v_exec_id;
  END IF;

  -- serviço: fecha o apontamento em andamento (se houver) pelo relógio — sem tempo falso quando não houve início
  IF v_item.tipo = 'servico' THEN
    SELECT id INTO v_ap FROM erp_os_apontamento
      WHERE diagnostico_item_id = p_item_id AND company_id = p_company_id AND status = 'em_andamento'
      ORDER BY created_at DESC LIMIT 1;
    IF v_ap IS NOT NULL THEN
      PERFORM public.fn_oficina_apontamento_concluir(p_company_id, v_ap, NULL, v_exec_nome, NULL);
    END IF;
  END IF;
  -- peça: NÃO mexe no estoque (a baixa segue pelo faturamento, como hoje)

  UPDATE erp_os_diagnostico_item
     SET executado_em = now(), executado_por = v_exec_id, executado_mecanico_nome = v_exec_nome
   WHERE id = p_item_id AND company_id = p_company_id;

  RETURN jsonb_build_object('ok', true, 'item_id', p_item_id, 'ja_feito', false,
    'executado_mecanico_nome', v_exec_nome, 'executor_identificado', (v_exec_id IS NOT NULL));
END $function$;
REVOKE ALL ON FUNCTION public.fn_oficina_item_marcar_feito(uuid, uuid, uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_oficina_item_marcar_feito(uuid, uuid, uuid, text, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_oficina_item_desmarcar_feito(
  p_company_id uuid, p_os_id uuid, p_item_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_status text; v_item record;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem acesso a esta empresa');
  END IF;
  SELECT status INTO v_status FROM erp_os WHERE id = p_os_id AND company_id = p_company_id;
  IF v_status IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'OS nao encontrada'); END IF;
  IF v_status IN ('pronta','entregue','cancelada') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'A OS já está ' || v_status || '; não dá para desmarcar itens.');
  END IF;
  SELECT i.id, i.executado_em INTO v_item FROM erp_os_diagnostico_item i
    WHERE i.id = p_item_id AND i.os_id = p_os_id AND i.company_id = p_company_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'item nao encontrado nesta OS'); END IF;
  IF v_item.executado_em IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'item_id', p_item_id, 'ja_desmarcado', true);  -- idempotente
  END IF;
  UPDATE erp_os_diagnostico_item
     SET executado_em = NULL, executado_por = NULL, executado_mecanico_nome = NULL
   WHERE id = p_item_id AND company_id = p_company_id;
  RETURN jsonb_build_object('ok', true, 'item_id', p_item_id, 'ja_desmarcado', false);
END $function$;
REVOKE ALL ON FUNCTION public.fn_oficina_item_desmarcar_feito(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_oficina_item_desmarcar_feito(uuid, uuid, uuid) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- (5) exceção do master: liberar como pronta com justificativa
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_oficina_os_pronta_com_justificativa(
  p_company_id uuid, p_os_id uuid, p_justificativa text)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_just text; v_os record; v_pend jsonb; v_n int; v_nome text;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem acesso a esta empresa');
  END IF;
  -- só o master (quem pode ver custo: dono/admin/sócio) libera
  IF NOT public.fn_oficina_pode_ver_custo(p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Só o responsável (master) pode liberar a OS como pronta com justificativa.');
  END IF;
  v_just := btrim(coalesce(p_justificativa, ''));
  IF length(v_just) < 10 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Escreva a justificativa (mínimo de 10 caracteres).');
  END IF;
  SELECT id, status INTO v_os FROM erp_os WHERE id = p_os_id AND company_id = p_company_id;
  IF v_os.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'OS nao encontrada'); END IF;
  IF v_os.status IN ('pronta','entregue','cancelada') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'A OS já está ' || v_os.status || '.');
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('item_id', i.id, 'descricao', i.descricao, 'tipo', i.tipo)
           ORDER BY i.ordem, i.descricao), '[]'::jsonb)
    INTO v_pend FROM erp_os_diagnostico_item i
   WHERE i.os_id = p_os_id AND i.company_id = p_company_id AND i.aprovado IS TRUE AND i.executado_em IS NULL;
  v_n := jsonb_array_length(v_pend);
  SELECT coalesce(nullif(btrim(u.full_name), ''), u.email) INTO v_nome FROM users u WHERE u.id = auth.uid();

  -- o gatilho reconhece a liberação (pronta_liberada_em novo + master) e deixa passar
  UPDATE erp_os
     SET status = 'pronta',
         pronta_liberada_por = auth.uid(), pronta_liberada_por_nome = v_nome, pronta_liberada_em = now(),
         pronta_liberada_justificativa = v_just, pronta_liberada_itens_pendentes = v_pend,
         updated_at = now()
   WHERE id = p_os_id AND company_id = p_company_id;

  INSERT INTO audit_log_global (company_id, user_id, tabela, registro_id, acao, valor_novo)
    VALUES (p_company_id, auth.uid(), 'erp_os', p_os_id::text, 'OS_PRONTA_COM_JUSTIFICATIVA',
            jsonb_build_object('justificativa', v_just, 'itens_pendentes', v_n));
  RETURN jsonb_build_object('ok', true, 'os_id', p_os_id, 'itens_pendentes', v_n);
END $function$;
REVOKE ALL ON FUNCTION public.fn_oficina_os_pronta_com_justificativa(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_oficina_os_pronta_com_justificativa(uuid, uuid, text) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- (6) gatilho: trava no banco (independe da tela)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_trg_oficina_conferencia_pronta()
 RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_exige boolean; v_desde timestamptz; v_guard boolean; v_pend int;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
  IF NEW.status NOT IN ('pronta','entregue') THEN RETURN NEW; END IF;

  SELECT exige_conferencia_execucao, conferencia_execucao_desde
    INTO v_exige, v_desde FROM erp_oficina_parametros WHERE company_id = NEW.company_id;
  -- só trava com o parâmetro ligado, com corte definido e OS criada a partir do corte
  v_guard := coalesce(v_exige, false) AND v_desde IS NOT NULL
             AND NEW.created_at IS NOT NULL AND NEW.created_at >= v_desde;
  IF NOT v_guard THEN RETURN NEW; END IF;
  -- OS sem itens aprovados não é bloqueada
  IF NOT EXISTS (SELECT 1 FROM erp_os_diagnostico_item i
                  WHERE i.os_id = NEW.id AND i.company_id = NEW.company_id AND i.aprovado IS TRUE) THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'pronta' THEN
    -- liberação do master NESTA atualização (pronta_liberada_em novo) + quem libera é master de fato
    IF NEW.pronta_liberada_em IS NOT NULL
       AND NEW.pronta_liberada_em IS DISTINCT FROM OLD.pronta_liberada_em
       AND public.fn_oficina_pode_ver_custo(NEW.company_id) THEN
      RETURN NEW;
    END IF;
    SELECT count(*) INTO v_pend FROM erp_os_diagnostico_item i
      WHERE i.os_id = NEW.id AND i.company_id = NEW.company_id
        AND i.aprovado IS TRUE AND i.executado_em IS NULL;
    IF v_pend > 0 THEN
      RAISE EXCEPTION 'Faltam % item(ns) para marcar como feito. A OS só fica pronta com todos os itens feitos.', v_pend;
    END IF;
  ELSIF NEW.status = 'entregue' THEN
    IF OLD.status IS DISTINCT FROM 'pronta' THEN
      RAISE EXCEPTION 'A OS precisa estar Pronta (com todos os itens feitos) antes de ir para Entregue.';
    END IF;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.fn_trg_oficina_conferencia_pronta() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS trg_oficina_conferencia_pronta ON public.erp_os;
CREATE TRIGGER trg_oficina_conferencia_pronta
  BEFORE UPDATE OF status ON public.erp_os
  FOR EACH ROW WHEN (NEW.status IS DISTINCT FROM OLD.status)
  EXECUTE FUNCTION public.fn_trg_oficina_conferencia_pronta();

-- ----------------------------------------------------------------------------
-- (7) ajuda RD-95 dos campos novos
-- ----------------------------------------------------------------------------
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, status)
VALUES
 ('oficina.param.exige_conferencia_execucao', '/dashboard/oficina/tempario', 'Oficina', 'oficina',
  'Conferência de execução',
  'Ligue para exigir que todos os itens aprovados sejam marcados como "feitos" antes da OS ficar pronta.',
  'No modelo tablet, o mecânico confere cada serviço e peça na OS de execução; a OS só fica pronta com tudo feito.',
  'Ligado: uma OS com 4 itens só fica pronta quando os 4 estiverem marcados como feitos.',
  'Esquecer o corte: a trava vale só para OS criadas a partir da data de início; as antigas seguem como hoje.', 1, 'publicado'),
 ('oficina.param.conferencia_execucao_desde', '/dashboard/oficina/tempario', 'Oficina', 'oficina',
  'Conferência vale a partir de',
  'Data e hora em que a conferência passou a valer. OS criadas antes disso não são bloqueadas.',
  'Protege o histórico: só as OS novas exigem a conferência; as antigas continuam podendo ficar prontas.',
  'Definida automaticamente quando você liga a conferência.',
  'Mudar o corte para o passado alcançaria OS antigas sem itens marcados — evite.', 2, 'publicado'),
 ('oficina.execucao.item_feito', '/dashboard/oficina/patio', 'Oficina', 'oficina',
  'Feito',
  'Toque quando terminar o serviço ou colocar a peça. Dá para desfazer enquanto a OS não estiver pronta.',
  'Conta no "X de Y feitos" e registra quem fez e quando. Peça marcada não baixa estoque (a baixa é no faturamento).',
  'Marcou "Troca de óleo" → aparece feito, com o mecânico e a hora.',
  'Marcar por engano: use Desfazer enquanto a OS não estiver pronta.', 3, 'publicado'),
 ('oficina.execucao.liberar_justificativa', '/dashboard/oficina/patio', 'Oficina', 'oficina',
  'Liberar como pronta (justificativa)',
  'Só o responsável (master). Escreva o porquê de liberar a OS como pronta mesmo com item pendente (mínimo 10 letras).',
  'Registra quem liberou, quando, a justificativa e quais itens ficaram pendentes.',
  'Ex.: "Cliente levou o carro antes de terminar a revisão; faltou trocar o filtro.".',
  'Justificativa curta demais: o sistema exige pelo menos 10 caracteres.', 4, 'publicado')
ON CONFLICT (chave) DO NOTHING;
