-- Indústria · Blueprint · Tela 52 (Plano de Ação 5W2H) — corrigir rota_padrao para a rota canônica.
--
-- Contexto (auditoria diária Eng. Chefe 08/12, item 2): a tela 52 do blueprint aponta para
-- /dashboard/industrial/plano-acao, que NÃO renderiza conteúdo próprio — é apenas um redirect.
-- O page.tsx (src/app/dashboard/industrial/plano-acao/page.tsx) faz
-- `redirect('/dashboard/_compartilhado/plano-acao')` porque o 5W2H da Indústria foi unificado no
-- motor compartilhado (ajuste Eng. Chefe 25/11: havia duas entradas pro mesmo erp_plano_acao/
-- fn_plano_acao_*, ficou só a compartilhada; a rota industrial virou redirect, RD-30 nada apagado).
-- A cobertura do blueprint, ao abrir a rota antiga, cai no redirect e não mede a tela real.
-- Aqui apontamos a rota_padrao dos requisitos da tela 52 para a rota canônica que de fato
-- renderiza a tela (/dashboard/_compartilhado/plano-acao).
--
-- Correção pura de referência de configuração (tabela blueprint_tela_requisito, sem dado de
-- cliente). Idempotente: só troca linhas que ainda estão na rota antiga; re-rodar não faz nada.
--
-- RD-38 (prova no dado, antes/depois):
--   ANTES: SELECT rota_padrao, count(*) FROM blueprint_tela_requisito
--          WHERE vertical='industria' AND tela_num=52 GROUP BY rota_padrao;
--     -> {"/dashboard/industrial/plano-acao": 12}
--   DEPOIS (esperado): {"/dashboard/_compartilhado/plano-acao": 12}, 0 na rota antiga,
--          mesma contagem total de 12 requisitos (nenhuma linha criada ou removida).

UPDATE public.blueprint_tela_requisito
   SET rota_padrao = '/dashboard/_compartilhado/plano-acao'
 WHERE vertical  = 'industria'
   AND tela_num  = 52
   AND rota_padrao = '/dashboard/industrial/plano-acao';
