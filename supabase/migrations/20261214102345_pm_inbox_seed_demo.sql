-- P&M · tela 123 (Gestão de social media) · req 3707e140 · fatia 3 (SÓ-DEMO) — carga de exemplo da CAIXA DE ENTRADA
--
-- Semeia a caixa de entrada social da empresa DEMO P&M (Agência (P&M) - DEMO,
-- b0700000-0000-4000-a000-000000000002) com dados de EXEMPLO para a jornada ser vista de ponta a ponta:
-- 5 itens em 2 canais, com sentimentos e situações variados, 2 marcações e alguns vínculos.
--
-- SÓ-DEMO comprovado: TODA escrita é guardada por companies.is_demo = true (o bloco só roda se a empresa for
-- DEMO) e restrita ao id fixo da DEMO P&M. Não toca dado de cliente real, não cria/altera estrutura (nenhum DDL),
-- não mexe em fiscal/financeiro/RLS/permissão. ADITIVA e IDEMPOTENTE: itens por externo_ref (ON CONFLICT),
-- marcações por nome (WHERE NOT EXISTS) e vínculos por PK (ON CONFLICT). Re-rodar não duplica nada.
-- Nomes/handles são rótulos de exemplo fictícios — nenhuma pessoa real.

DO $$
DECLARE
  v_comp uuid := 'b0700000-0000-4000-a000-000000000002';
  v_m_elogio uuid;
  v_m_reclama uuid;
BEGIN
  -- Guarda SÓ-DEMO: só semeia se a empresa for realmente DEMO.
  IF NOT EXISTS (SELECT 1 FROM public.companies WHERE id = v_comp AND is_demo = true) THEN
    RAISE NOTICE 'pm_inbox_seed_demo: empresa % nao e DEMO (is_demo<>true); seed ignorado.', v_comp;
    RETURN;
  END IF;

  -- 1) Marcações de exemplo (idempotente por nome dentro da empresa) -----------------------------------------
  INSERT INTO public.agency_inbox_marcacao (company_id, nome, cor)
  SELECT v_comp, 'Elogio', '#2E7D32'
  WHERE NOT EXISTS (SELECT 1 FROM public.agency_inbox_marcacao WHERE company_id = v_comp AND lower(nome) = lower('Elogio'));

  INSERT INTO public.agency_inbox_marcacao (company_id, nome, cor)
  SELECT v_comp, 'Reclamação', '#C62828'
  WHERE NOT EXISTS (SELECT 1 FROM public.agency_inbox_marcacao WHERE company_id = v_comp AND lower(nome) = lower('Reclamação'));

  SELECT id INTO v_m_elogio  FROM public.agency_inbox_marcacao WHERE company_id = v_comp AND lower(nome) = lower('Elogio');
  SELECT id INTO v_m_reclama FROM public.agency_inbox_marcacao WHERE company_id = v_comp AND lower(nome) = lower('Reclamação');

  -- 2) Itens de exemplo em 2 canais, sentimentos e situações variados (idempotente por externo_ref) ----------
  INSERT INTO public.agency_inbox_item
    (company_id, canal, tipo, autor_nome, autor_handle, conteudo, sentimento, status, permalink, externo_ref, recebido_em)
  VALUES
    (v_comp, 'instagram', 'comentario', 'Seguidora de exemplo', '@seguidora_demo',
     'Amei a campanha nova, ficou linda! Parabéns pelo trabalho.', 'positivo', 'respondido',
     'https://instagram.com/p/demo-1', 'demo-seed-1', now() - interval '3 hour'),
    (v_comp, 'instagram', 'comentario', 'Visitante de exemplo', '@visitante_demo',
     'O link da bio está quebrado, não consigo abrir a loja.', 'negativo', 'em_andamento',
     'https://instagram.com/p/demo-2', 'demo-seed-2', now() - interval '2 hour'),
    (v_comp, 'instagram', 'mencao', 'Parceiro de exemplo', '@parceiro_demo',
     'Vocês fazem gestão de redes para pequenas empresas? Queria um orçamento.', 'neutro', 'novo',
     'https://instagram.com/p/demo-3', 'demo-seed-3', now() - interval '1 hour'),
    (v_comp, 'whatsapp', 'mensagem', 'Cliente de exemplo', NULL,
     'Bom dia! Quando sai a aprovação das artes desta semana?', 'nao_avaliado', 'novo',
     NULL, 'demo-seed-4', now() - interval '40 minute'),
    (v_comp, 'whatsapp', 'mensagem', 'Cliente de exemplo', NULL,
     'O atendimento de vocês é muito rápido, obrigado pelo suporte de ontem!', 'positivo', 'novo',
     NULL, 'demo-seed-5', now() - interval '20 minute')
  ON CONFLICT (company_id, canal, externo_ref) WHERE externo_ref IS NOT NULL DO NOTHING;

  -- 3) Vínculos item ↔ marcação (idempotente por PK) ---------------------------------------------------------
  --   "demo-seed-1" (elogio) e "demo-seed-5" (elogio) -> Elogio ; "demo-seed-2" (link quebrado) -> Reclamação
  INSERT INTO public.agency_inbox_item_marcacao (item_id, marcacao_id, company_id)
  SELECT i.id, v_m_elogio, v_comp
    FROM public.agency_inbox_item i
   WHERE i.company_id = v_comp AND i.externo_ref IN ('demo-seed-1', 'demo-seed-5') AND v_m_elogio IS NOT NULL
  ON CONFLICT (item_id, marcacao_id) DO NOTHING;

  INSERT INTO public.agency_inbox_item_marcacao (item_id, marcacao_id, company_id)
  SELECT i.id, v_m_reclama, v_comp
    FROM public.agency_inbox_item i
   WHERE i.company_id = v_comp AND i.externo_ref = 'demo-seed-2' AND v_m_reclama IS NOT NULL
  ON CONFLICT (item_id, marcacao_id) DO NOTHING;
END $$;
