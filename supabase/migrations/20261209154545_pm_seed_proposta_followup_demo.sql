-- P&M · tela 124 (follow-up) · req 3b85b6cb · fatia 2a · SÓ-DEMO.
-- Prova RD-38 na tela da DEMO P&M do indicador "Aguardando o cliente" (fn_pm_proposta_lembrete_followup):
-- a DEMO não tinha nenhuma proposta ENVIADA e ainda não aceita parada há mais de N dias
-- (a única enviada, PROP-DEMO-002, já tem aceite_em preenchido). Semeia 1 proposta enviada há 8 dias,
-- sem aceite, da DEMO P&M, para o indicador aparecer de forma honesta na lista.
--
-- SEGURANÇA: escrita guardada pelo id da empresa DEMO P&M (b0700000-…-0002); id fixo → idempotente
-- (ON CONFLICT DO NOTHING). Não toca nenhuma empresa real. Não cria estrutura.

INSERT INTO public.agency_propostas
  (id, company_id, cliente_id, numero, titulo, descricao, itens,
   valor_total, valor_final, condicao_pagamento, validade_proposta,
   status, data_envio, created_at, updated_at)
SELECT
  'b0700003-0000-4000-a000-000000000003'::uuid,
  'b0700000-0000-4000-a000-000000000002'::uuid,
  '9c62b44a-c827-48df-9ea4-1037d52909a0'::uuid,  -- Café Serra Azul (cliente DEMO P&M)
  'PROP-DEMO-003',
  'Gestão de redes sociais — plano trimestral',
  'Proposta enviada ao cliente, aguardando aprovação.',
  jsonb_build_array(
    jsonb_build_object('descricao','Gestão de redes sociais (3 meses)','unidade','mes','quantidade',3,
                       'valor_unitario',1800,'valor_total',5400,'tipo_servico','recorrente','horas_estimadas',24),
    jsonb_build_object('descricao','Ensaio de fotos do mês','unidade','un','quantidade',1,
                       'valor_unitario',900,'valor_total',900,'tipo_servico','pontual','horas_estimadas',8)
  ),
  6300.00, 6300.00, '30% na aprovação + saldo mensal',
  ((now() AT TIME ZONE 'America/Sao_Paulo')::date + 7),   -- validade ainda em aberto
  'enviada',
  (now() - interval '8 days'),                            -- enviada há 8 dias (> N padrão = 5)
  (now() - interval '8 days'),
  now()
WHERE EXISTS (SELECT 1 FROM public.companies c
              WHERE c.id='b0700000-0000-4000-a000-000000000002'::uuid)
ON CONFLICT (id) DO NOTHING;
