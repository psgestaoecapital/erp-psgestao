-- P&M · registra a rota /dashboard/pm/midia em system_screens
-- Code: auditor_pdca_1
--
-- Problema (auditor, 29/11): o GAP de /dashboard/pm/midia era "Página não encontrada".
-- A página já existe no código (src/app/dashboard/pm/midia/page.tsx, rota honesta "em breve",
-- casco PaginaPremium + ConteudoEmBreve), mas a rota NÃO tem linha em system_screens, então o auditor
-- não a encontra e o termômetro nunca fecha. Mesma receita da #6674 (portal-cliente).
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
  '/dashboard/pm/midia',
  'pm',
  'pm',
  'Mídia (PI)',
  'Mídia / PI (plano de inserção) da P&M. Hoje a rota é honesta "em breve": vai tratar o PI e a veiculação ponta a ponta — PI conforme as normas-padrão do mercado com autorização que cria o título no financeiro, exportação no formato de meios do mercado, comprovante de veiculação e elo do PI com a campanha (custo e resultado por campanha). Enquanto isso, a parte comercial do trabalho já pode ser feita nas propostas e nos contratos.',
  'placeholder',
  'media',
  true,
  now(),
  now()
WHERE NOT EXISTS (
  SELECT 1 FROM system_screens
  WHERE rota = '/dashboard/pm/midia'
);
