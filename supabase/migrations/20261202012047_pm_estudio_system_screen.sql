-- P&M · registra a rota /dashboard/pm/estudio em system_screens
-- Code: auditor_pdca_1
--
-- Problema (auditor, 29/11): o GAP de /dashboard/pm/estudio era "Página não encontrada".
-- A página já existe no código (src/app/dashboard/pm/estudio/page.tsx, rota honesta "em breve",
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
  '/dashboard/pm/estudio',
  'pm',
  'pm',
  'Estúdio de criação com IA',
  'Estúdio de criação com IA da P&M. Hoje a rota é honesta "em breve": vai usar o kit da marca de cada cliente (tom de voz, cores, termos) como fonte única para gerar e revisar peças, com peça-mestre que gera variações por rede, texto/legenda no tom do cliente e custo de IA somado à margem do job. Enquanto isso, o kit já pode ser preenchido e as legendas por rede saem do post do planejamento.',
  'placeholder',
  'media',
  true,
  now(),
  now()
WHERE NOT EXISTS (
  SELECT 1 FROM system_screens
  WHERE rota = '/dashboard/pm/estudio'
);
