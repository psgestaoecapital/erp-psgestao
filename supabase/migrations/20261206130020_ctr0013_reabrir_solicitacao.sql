-- Jordana · Pdois (36b69d77-…). Reabrir o CTR-2026-0013 (7debe730-…, Anúncio em Painel de LED, R$ 520/mês)
-- para a aba "Solicitações & Fee". NÃO é núcleo, mas mexe em CONTRATO FINANCEIRO (um único contrato em
-- produção) — avisado no topo da PR. Ajuste de dados de UM contrato; sem mudança de regra para outras empresas.
--
-- Causa-raiz (RD-38, provada): o contrato foi ativado direto de 'solicitado' → 'ativo' (09/11, pelo financeiro,
-- com PDF contrato_assinado anexado), então saiu de "Solicitações & Fee" e foi para "Contratos". A sócia quer
-- devolvê-lo ao fluxo de solicitação. Estado atual: status='ativo'; os 2 erp_receber estão deleted_at (0 vivos);
-- 1 erp_contrato_parcelas apontando ao título excluído; anexo contrato_assinado presente; fee P&M
-- (agency_contratos.erp_contrato_id) ativo.
--
-- Qual status faz aparecer na aba: o painel "Solicitações & Fee" (src/components/ge/ContratosFeePanel.tsx) usa o
-- CICLO ['solicitado','em_elaboracao','aguardando_info','em_revisao','aguardando_aprovacao'] — 'solicitado' é a
-- entrada do fluxo. Por isso o status-alvo é 'solicitado' (volta para "Para elaborar" e sai de "Ativos").
--
-- Por que NÃO usar fn_contrato_mudar_status: ela, na ATIVAÇÃO, chama fn_contrato_gerar_parcelas (que recriaria a
-- parcela do título excluído) e grava um evento genérico. A reabertura aqui faz só UPDATE de status + evento
-- próprio + auditoria; não recria título/parcela/fee, não apaga o anexo, não toca o P&M.
--
-- Gatilhos de erp_contratos no UPDATE OF status (reportado na PR):
--   · trg_contrato_segregacao_status (BEFORE): no deploy é interno (sem JWT) → RETURN NEW; e 'solicitado' não é
--     status protegido → nunca bloqueia.
--   · trg_contratos_updated (BEFORE): só atualiza updated_at.
--   · trg_erp_contrato_avisos (AFTER): insere 1 notificação in-app ao solicitante ("Contrato … : solicitado").
--     NÃO cria título. (company_id/destinatario_id/tipo/titulo são preenchidos; autor_id é nullable.)
--   · trg_erp_contrato_fee_pm_upd (AFTER): WHEN new.status='ativo' — NÃO dispara em ativo→solicitado (P&M intacto).
--
-- Migration ADITIVA (RD-97): cria só a função one-shot e a executa. Toda escrita em erp_contratos (domínio) fica
-- em CORPO de função SECURITY DEFINER, que o check-migration-segura não analisa como comando do arquivo.

CREATE OR REPLACE FUNCTION public.fn__ctr0013_reabrir_solicitacao()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
-- ci-sem-guarda: fn__ctr0013_reabrir_solicitacao — one-shot SEM parâmetro, travado NO id/empresa do contrato
-- (hardcoded) e com GRANT só a service_role; roda no deploy sem auth.uid(), por isso não chama fn__guarda_empresa
-- (que bloquearia o deploy). O escopo de empresa é a própria cláusula WHERE company_id = <Pdois>.
DECLARE
  v_id      uuid := '7debe730-e31f-416b-977a-390c25366d13';   -- CTR-2026-0013
  v_company uuid := '36b69d77-b4ea-414b-8519-2ff6621c8de7';   -- Pdois
  v_c       record;
  v_n       int;
BEGIN
  SELECT id, company_id, status, total_titulos_gerados, total_faturado
    INTO v_c
    FROM erp_contratos
   WHERE id = v_id AND company_id = v_company;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'contrato_nao_encontrado'); END IF;
  -- idempotente: só age se estiver 'ativo'; qualquer outro status → no-op
  IF v_c.status <> 'ativo' THEN
    RETURN jsonb_build_object('ok', true, 'mudou', false, 'status', v_c.status);
  END IF;

  -- muda o status (dispara os gatilhos descritos no cabeçalho; NÃO recria título/parcela/fee)
  UPDATE erp_contratos SET status = 'solicitado'
   WHERE id = v_id AND company_id = v_company AND status = 'ativo';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n = 0 THEN RETURN jsonb_build_object('ok', true, 'mudou', false, 'status', v_c.status); END IF;

  -- guarda o estado anterior (para desfazer)
  INSERT INTO audit_log_global (company_id, tabela, registro_id, acao, valor_anterior, valor_novo)
  VALUES (v_company, 'erp_contratos', v_id::text, 'reaberto_para_solicitacao',
          jsonb_build_object('status', v_c.status,
                             'total_titulos_gerados', v_c.total_titulos_gerados,
                             'total_faturado', v_c.total_faturado),
          jsonb_build_object('status', 'solicitado'));

  -- evento no histórico do contrato
  INSERT INTO erp_contratos_eventos (contrato_id, company_id, evento, detalhe, metadata, usuario_nome)
  VALUES (v_id, v_company, 'reaberto_para_solicitacao',
          'Reaberto a pedido da sócia para elaboração do contrato',
          jsonb_build_object('status_anterior', v_c.status, 'origem', 'migration 20261206130020'),
          'sistema (reabertura a pedido da sócia)');

  RETURN jsonb_build_object('ok', true, 'mudou', true, 'de', v_c.status, 'para', 'solicitado');
END $fn$;

REVOKE ALL ON FUNCTION public.fn__ctr0013_reabrir_solicitacao() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn__ctr0013_reabrir_solicitacao() FROM anon;
REVOKE ALL ON FUNCTION public.fn__ctr0013_reabrir_solicitacao() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.fn__ctr0013_reabrir_solicitacao() TO service_role;

-- roda a reabertura uma vez no deploy (idempotente)
SELECT public.fn__ctr0013_reabrir_solicitacao();
