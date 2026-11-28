-- P&M (CEO aprovou 28/11 10:08) — retirar da equipe da AGÊNCIA PILOTO (empresa REAL, não DEMO) os 3 registros
-- fictícios "[DEMO]" que vazaram para agency_equipe e estavam contando na capacidade. Soft-delete RASTREÁVEL (RD-98):
-- ativo=false + excluido_em/motivo + trilha em audit_log_global. NUNCA DELETE físico — reversível (RD-30/RD-55).
--
-- Empresa: 36b69d77-b4ea-414b-8519-2ff6621c8de7 (confirmado is_demo=false). Ids: Ana Designer, Bruno Social, Carla Tráfego.
-- Prova RD-38 (antes): empresa_is_demo=false; os 3 ativos, user_id=null; 0 serviços ligados (agency_servico.responsavel_padrao_id);
-- sem horas (agency_timesheet é por user_id, que é null nos 3). Nenhum vínculo → seguro desativar.
-- Base legal (RD-104): RD-69/LGPD — dado fictício não pode constar como pessoa real em empresa de cliente; decisão do CEO.
-- Faixa de migration :45 (desenvolvedor_4_g). Acima da última da main. ESCOPO: só estes 3 ids, só nesta empresa, só se "[DEMO]".

-- Guarda dura: se por qualquer motivo a empresa não for real, aborta sem tocar em nada.
DO $$
BEGIN
  IF (SELECT is_demo FROM public.companies WHERE id = '36b69d77-b4ea-414b-8519-2ff6621c8de7') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Abortado: empresa 36b69d77 não é real (is_demo <> false). Não se remove [DEMO] de empresa de demonstração.';
  END IF;
END $$;

WITH alvo AS (
  SELECT id, company_id, nome
  FROM public.agency_equipe
  WHERE id IN (
          'e8dd4d6e-bcfe-4a73-9dd4-9e14dcac4316',  -- [DEMO] Ana Designer
          'a0350ea5-e4e4-495b-8670-1497ed91cc77',  -- [DEMO] Bruno Social
          '50ee684b-0705-42e2-9fd3-834cffa12e19'   -- [DEMO] Carla Tráfego
        )
    AND company_id = '36b69d77-b4ea-414b-8519-2ff6621c8de7'
    AND nome LIKE '[DEMO]%'          -- não toca quem não é fictício
    AND excluido_em IS NULL          -- idempotente: re-rodar não refaz nem duplica
),
upd AS (
  UPDATE public.agency_equipe e
     SET excluido_em    = now(),
         excluido_por   = NULL,      -- migração (sem auth.uid()); autoria vai no motivo e no audit_log
         excluido_motivo = 'dado fictício em empresa real — CEO 28/11 (soft-delete rastreável, desenvolvedor_4_g)',
         ativo          = false,
         updated_at     = now()
  FROM alvo
  WHERE e.id = alvo.id
  RETURNING e.id, e.company_id, e.nome
)
INSERT INTO public.audit_log_global (company_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
SELECT company_id,
       'desenvolvedor_4_g · CEO 28/11 10:08',
       'agency_equipe', id, 'excluir',
       jsonb_build_object('ativo', true,  'excluido_em', null),
       jsonb_build_object('ativo', false, 'excluido_em', now(), 'nome', nome,
                          'motivo', 'dado fictício em empresa real — CEO 28/11')
FROM upd;
