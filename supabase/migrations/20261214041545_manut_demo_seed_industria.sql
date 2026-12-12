-- Seed SÓ-DEMO do módulo de Manutenção na empresa "Indústria Modelo - DEMO".
--
-- Motivo (D1-03, Eng. Chefe 30/11): o BI de Manutenção
-- (/dashboard/inteligencia/manutencao) precisa de dado para ser demonstrável e
-- provável (RD-38), mas hoje manut_ativo/manut_ordem só têm linhas na empresa
-- REAL (vindas do conector Produttivo). Sem dado em DEMO não dá para construir
-- nem auditar a tela sem tocar empresa de cliente.
--
-- Natureza: ADITIVA e IDEMPOTENTE. Não altera estrutura, não toca grants, RLS,
-- segurança nem dado de cliente. Só INSERT ... ON CONFLICT DO NOTHING na empresa
-- DEMO, com origem='demo' (nunca 'produttivo'), isolando a semente do que o
-- conector real grava. Re-rodar a migration não duplica nem sobrescreve.
--
-- Guarda SÓ-DEMO: um bloco confere companies.is_demo = true antes de qualquer
-- escrita; se a empresa não for DEMO, o seed é ignorado (nunca escreve em real).
--
-- Dados genéricos de indústria (equipamentos de utilidades/produção/expedição),
-- sem nada "bovino" cravado — a mesma estrutura serve qualquer planta.

DO $$
DECLARE
  v_company uuid := 'b0700000-0000-4000-a000-000000000005'; -- Indústria Modelo - DEMO
BEGIN
  -- SÓ-DEMO: nunca toca empresa real.
  IF NOT EXISTS (SELECT 1 FROM public.companies WHERE id = v_company AND is_demo = true) THEN
    RAISE NOTICE 'Empresa % não é DEMO — seed de manutenção ignorado.', v_company;
    RETURN;
  END IF;

  -- Ativos (equipamentos) da planta demonstração.
  INSERT INTO public.manut_ativo
    (company_id, origem, id_externo, nome, caminho, area_produtiva, ativo, importado_em)
  VALUES
    (v_company,'demo','demo-ativo-01','Compressor de Amônia 01','Planta Modelo / Utilidades','Utilidades',  true, now()),
    (v_company,'demo','demo-ativo-02','Câmara Fria 01',          'Planta Modelo / Armazenagem','Armazenagem',true, now()),
    (v_company,'demo','demo-ativo-03','Esteira Transportadora 01','Planta Modelo / Produção','Produção',     true, now()),
    (v_company,'demo','demo-ativo-04','Caldeira a Vapor 01',     'Planta Modelo / Utilidades','Utilidades',  true, now()),
    (v_company,'demo','demo-ativo-05','Empilhadeira Elétrica 01','Planta Modelo / Expedição','Expedição',    true, now()),
    (v_company,'demo','demo-ativo-06','Painel Elétrico Geral',   'Planta Modelo / Utilidades','Utilidades',  true, now())
  ON CONFLICT (company_id, origem, id_externo) DO NOTHING;

  -- Ordens de serviço: mix de status (pendente/andamento/finalizada/revisada),
  -- tipo (preventiva × corretiva), prazo (algumas atrasadas), e tempos de
  -- execução para tempo médio e plano preventivo. Datas relativas a now().
  INSERT INTO public.manut_ordem
    (company_id, origem, id_externo, numero, titulo, tipo, status_origem, status,
     ativo_id_externo, planejado_inicio, planejado_fim, iniciada_em, finalizada_em,
     criada_externo_em, recorrente, detalhes, importado_em)
  VALUES
    -- FINALIZADAS (15) — alimentam tempo médio de execução e preventivas cumpridas
    (v_company,'demo','demo-os-001',1001,'Troca de óleo do compressor','preventiva','finished','finalizada','demo-ativo-01', now()-interval'40 day', now()-interval'39 day', now()-interval'40 day', now()-interval'39 day 22 hour', now()-interval'42 day', true,  'Preventiva mensal conforme plano.', now()),
    (v_company,'demo','demo-os-002',1002,'Reparo de vazamento na linha de amônia','corretiva','finished','finalizada','demo-ativo-01', now()-interval'35 day', now()-interval'35 day', now()-interval'35 day', now()-interval'34 day 20 hour', now()-interval'36 day', false, 'Vazamento identificado na inspeção.', now()),
    (v_company,'demo','demo-os-003',1003,'Limpeza de serpentina da câmara fria','preventiva','finished','finalizada','demo-ativo-02', now()-interval'30 day', now()-interval'29 day', now()-interval'30 day', now()-interval'29 day 21 hour', now()-interval'32 day', true,  'Preventiva trimestral.', now()),
    (v_company,'demo','demo-os-004',1004,'Substituição de rolamento da esteira','corretiva','finished','finalizada','demo-ativo-03', now()-interval'28 day', now()-interval'28 day', now()-interval'28 day', now()-interval'27 day 19 hour', now()-interval'29 day', false, 'Ruído anormal no rolamento.', now()),
    (v_company,'demo','demo-os-005',1005,'Inspeção de pressão da caldeira','preventiva','finished','finalizada','demo-ativo-04', now()-interval'26 day', now()-interval'25 day', now()-interval'26 day', now()-interval'25 day 23 hour', now()-interval'27 day', true,  'Preventiva de segurança NR-13.', now()),
    (v_company,'demo','demo-os-006',1006,'Troca de contator do painel','corretiva','finished','finalizada','demo-ativo-06', now()-interval'24 day', now()-interval'24 day', now()-interval'24 day', now()-interval'23 day 22 hour', now()-interval'25 day', false, 'Contator com desgaste.', now()),
    (v_company,'demo','demo-os-007',1007,'Carga da bateria da empilhadeira','preventiva','finished','finalizada','demo-ativo-05', now()-interval'22 day', now()-interval'22 day', now()-interval'22 day', now()-interval'21 day 20 hour', now()-interval'23 day', true,  'Rotina semanal.', now()),
    (v_company,'demo','demo-os-008',1008,'Reaperto geral do compressor','corretiva','finished','finalizada','demo-ativo-01', now()-interval'20 day', now()-interval'20 day', now()-interval'20 day', now()-interval'19 day 21 hour', now()-interval'21 day', false, 'Vibração acima do normal.', now()),
    (v_company,'demo','demo-os-009',1009,'Descongelamento programado da câmara','preventiva','finished','finalizada','demo-ativo-02', now()-interval'18 day', now()-interval'18 day', now()-interval'18 day', now()-interval'17 day 23 hour', now()-interval'19 day', true,  'Preventiva mensal.', now()),
    (v_company,'demo','demo-os-010',1010,'Alinhamento da esteira','corretiva','finished','finalizada','demo-ativo-03', now()-interval'16 day', now()-interval'16 day', now()-interval'16 day', now()-interval'15 day 22 hour', now()-interval'17 day', false, 'Desalinhamento após parada.', now()),
    (v_company,'demo','demo-os-011',1011,'Teste de válvula de segurança','preventiva','finished','finalizada','demo-ativo-04', now()-interval'14 day', now()-interval'14 day', now()-interval'14 day', now()-interval'13 day 23 hour', now()-interval'15 day', true,  'Preventiva NR-13.', now()),
    (v_company,'demo','demo-os-012',1012,'Troca de fusíveis do painel','corretiva','finished','finalizada','demo-ativo-06', now()-interval'12 day', now()-interval'12 day', now()-interval'12 day', now()-interval'11 day 22 hour', now()-interval'13 day', false, 'Queima por sobrecarga.', now()),
    (v_company,'demo','demo-os-013',1013,'Lubrificação da empilhadeira','preventiva','finished','finalizada','demo-ativo-05', now()-interval'10 day', now()-interval'10 day', now()-interval'10 day', now()-interval'9 day 21 hour', now()-interval'11 day', true,  'Rotina quinzenal.', now()),
    (v_company,'demo','demo-os-014',1014,'Reparo de solenoide do compressor','corretiva','finished','finalizada','demo-ativo-01', now()-interval'8 day', now()-interval'8 day', now()-interval'8 day', now()-interval'7 day 20 hour', now()-interval'9 day', false, 'Solenoide travada.', now()),
    (v_company,'demo','demo-os-015',1015,'Inspeção termográfica do painel','preventiva','finished','finalizada','demo-ativo-06', now()-interval'6 day', now()-interval'6 day', now()-interval'6 day', now()-interval'5 day 23 hour', now()-interval'7 day', true,  'Preventiva trimestral.', now()),
    -- EM ANDAMENTO (3)
    (v_company,'demo','demo-os-016',1016,'Revisão geral da caldeira','corretiva','started','em_andamento','demo-ativo-04', now()-interval'2 day', now()+interval'1 day', now()-interval'1 day', NULL, now()-interval'3 day', false, 'Parada programada.', now()),
    (v_company,'demo','demo-os-017',1017,'Troca de correia da esteira','corretiva','started','em_andamento','demo-ativo-03', now()-interval'1 day', now()+interval'1 day', now()-interval'12 hour', NULL, now()-interval'2 day', false, 'Correia desgastada.', now()),
    (v_company,'demo','demo-os-018',1018,'Manutenção preventiva da câmara fria','preventiva','started','em_andamento','demo-ativo-02', now()-interval'1 day', now()+interval'2 day', now()-interval'6 hour', NULL, now()-interval'2 day', true, 'Preventiva mensal em curso.', now()),
    -- ABERTAS NO PRAZO (2)
    (v_company,'demo','demo-os-019',1019,'Inspeção preventiva do compressor','preventiva','not_started','aberta','demo-ativo-01', now()+interval'1 day', now()+interval'3 day', NULL, NULL, now()-interval'1 day', true, 'Preventiva mensal agendada.', now()),
    (v_company,'demo','demo-os-020',1020,'Calibração do painel elétrico','preventiva','not_started','aberta','demo-ativo-06', now()+interval'2 day', now()+interval'5 day', NULL, NULL, now()-interval'1 day', true, 'Preventiva trimestral agendada.', now()),
    -- ABERTAS ATRASADAS (3) — planejado_fim no passado e não finalizada
    (v_company,'demo','demo-os-021',1021,'Reparo da empilhadeira','corretiva','not_started','aberta','demo-ativo-05', now()-interval'5 day', now()-interval'3 day', NULL, NULL, now()-interval'6 day', false, 'Pane elétrica — aguardando peça.', now()),
    (v_company,'demo','demo-os-022',1022,'Troca de válvula da caldeira','corretiva','not_started','aberta','demo-ativo-04', now()-interval'7 day', now()-interval'4 day', NULL, NULL, now()-interval'8 day', false, 'Válvula com folga.', now()),
    (v_company,'demo','demo-os-023',1023,'Preventiva atrasada da esteira','preventiva','not_started','aberta','demo-ativo-03', now()-interval'10 day', now()-interval'2 day', NULL, NULL, now()-interval'11 day', true, 'Preventiva mensal não executada no prazo.', now()),
    -- REVISADA (1)
    (v_company,'demo','demo-os-024',1024,'Auditoria do plano preventivo','preventiva','reviewed','revisada','demo-ativo-01', now()-interval'4 day', now()-interval'3 day', now()-interval'4 day', now()-interval'3 day 22 hour', now()-interval'5 day', true, 'Revisão do plano preventivo mensal.', now())
  ON CONFLICT (company_id, origem, id_externo) DO NOTHING;
END $$;
