-- P&M · registra a rota /dashboard/pm/biblioteca em system_screens
-- Code: auditor_pdca_1
--
-- Problema (auditor, 29/11): o GAP de /dashboard/pm/biblioteca era "Página não encontrada".
-- A página já existe no código (src/app/dashboard/pm/biblioteca/page.tsx, rota honesta "em breve",
-- casco PaginaPremium + ConteudoEmBreve), mas a rota NÃO tem linha em system_screens: as irmãs de
-- /dashboard/pm/* estão catalogadas e esta ficou de fora, então o auditor não a encontra e o termômetro
-- nunca fecha. Mesma receita da #6674 (portal-cliente) e das #5574/#5575/#6666.
--
-- Catálogo aditivo e idempotente por rota; não toca núcleo, permissão, RLS, menu, dado de cliente nem a
-- Pdois (só insere 1 linha no catálogo interno de telas). A página é placeholder ("em breve"): sem RPC e
-- sem view consumida.
--
-- RD-38: ANTES count(rota)=0 ; DEPOIS count(rota)=1 (demais linhas intactas; re-run não duplica).

INSERT INTO system_screens (
  id, rota, area, modulo, titulo, descricao_funcional,
  estado_real, prioridade_monitoramento, auditavel_robo, criado_em, atualizado_em
)
SELECT
  gen_random_uuid()::text,
  '/dashboard/pm/biblioteca',
  'pm',
  'pm',
  'Biblioteca de ativos',
  'Biblioteca de ativos da P&M (fotos, vídeos e artes aprovadas por cliente). Hoje a rota é honesta "em breve": vai guardar o acervo por cliente separado por trabalho, com marcação automática e busca por descrição, para reaproveitar em vez de produzir de novo. Enquanto isso, o portfólio reúne os trabalhos entregues.',
  'placeholder',
  'media',
  true,
  now(),
  now()
WHERE NOT EXISTS (
  SELECT 1 FROM system_screens
  WHERE rota = '/dashboard/pm/biblioteca'
);
