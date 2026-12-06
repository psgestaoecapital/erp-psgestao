-- P&M · registra a rota /dashboard/pm/portal-cliente em system_screens
-- Code: aud8claudeps
--
-- Problema (auditor, 29/11): o GAP de /dashboard/pm/portal-cliente era "Página não encontrada".
-- A página já existe no código (src/app/dashboard/pm/portal-cliente/page.tsx, rota honesta "em breve"
-- criada na #6633/f3a1f1d), mas a rota NÃO tem linha em system_screens: todas as irmãs de /dashboard/pm/*
-- estão catalogadas e esta ficou de fora, então o auditor não a encontra e o termômetro nunca fecha.
--
-- Mesma receita das PRs #5574/#5575/#6666 (ver 20261124170335). Catálogo aditivo e idempotente por rota;
-- não toca núcleo, permissão, RLS, dado de cliente nem a Pdois (só insere 1 linha no catálogo de telas).
-- A página é um placeholder ("em breve", componente ConteudoEmBreve): sem RPC e sem view consumida.
--
-- RD-38: ANTES count(rota)=0 ; DEPOIS count(rota)=1 (demais linhas intactas; re-run não duplica).

INSERT INTO system_screens (
  id, rota, area, modulo, titulo, descricao_funcional,
  estado_real, prioridade_monitoramento, auditavel_robo, criado_em, atualizado_em
)
SELECT
  gen_random_uuid()::text,
  '/dashboard/pm/portal-cliente',
  'pm',
  'pm',
  'Portal e relatório ao cliente',
  'Portal e relatório ao cliente da P&M. Hoje a rota é honesta "em breve": reúne os atalhos que já funcionam (aprovação de peças e relatório de documentos) e descreve o que vai existir (portal único com pedidos, aprovações e saldo do fee; pedido do cliente que vira rascunho de trabalho; relatório mensal contratado × entregue × resultado).',
  'placeholder',
  'media',
  true,
  now(),
  now()
WHERE NOT EXISTS (
  SELECT 1 FROM system_screens
  WHERE rota = '/dashboard/pm/portal-cliente'
);
