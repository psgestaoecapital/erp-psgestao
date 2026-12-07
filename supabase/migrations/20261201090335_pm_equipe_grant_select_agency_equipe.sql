-- P&M · tela 105 (/dashboard/pm/equipe) — conserta "permission denied for table agency_equipe" (PDCA aud8 82/95).
-- O card "Carga × capacidade" (base do cálculo de margem) lê public.agency_equipe direto via PostgREST como o
-- usuário logado (role authenticated) e o Postgres NEGA antes mesmo de avaliar a RLS, porque faltava o GRANT SELECT.
--
-- RD-38 (prova no dado, antes):
--   • RLS em public.agency_equipe = ENABLED (relrowsecurity = true);
--   • policy de leitura JÁ existe: agency_equipe_ler → USING (company_id IN (SELECT get_user_company_ids()) OR is_admin());
--   • grants de agency_equipe para authenticated: INSERT, UPDATE, DELETE — **sem SELECT**; SELECT só postgres/service_role;
--   • anon: nenhum grant (continua sem acesso).
-- Ou seja: o isolamento por empresa já estava garantido pela policy; faltava só liberar a leitura à role. Dar SELECT a
-- authenticated NÃO expõe dado de outra empresa — a policy agency_equipe_ler filtra cada linha por company_id do usuário.
--
-- Correção mínima e segura (núcleo · permissão): GRANT SELECT para authenticated. ADITIVA e IDEMPOTENTE, não cria/altera
-- policy, não toca dado de cliente, não mexe em anon. A UI passa a mostrar mensagem em linguagem do usuário em vez do
-- erro cru (lado do app). Code: code-desenvolvedor-3.

GRANT SELECT ON TABLE public.agency_equipe TO authenticated;
