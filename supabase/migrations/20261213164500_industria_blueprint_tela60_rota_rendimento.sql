-- Indústria · Blueprint · tela 60 "Rendimento por origem e por corte (árvore de desmontagem)"
-- CORREÇÃO DE METADADO (aditiva/idempotente): o rota_padrao dos 8 requisitos essenciais da
-- tela 60 apontava para /dashboard/produtividade/mapa, que é a tela "Mapa do fluxo" (fluxograma
-- de ponta a ponta), NÃO a de rendimento. A tela de Rendimento por origem e por corte existe no
-- código em src/app/dashboard/produtividade/rendimento/page.tsx ("Rendimento por ORIGEM e por
-- CORTE, calculado pelo MIX de entrada", fn_prod_rendimento_mix). Apontar a tela 60 para a rota
-- certa faz a varredura automática de telas (robô de cobertura) auditar a tela correta e não o
-- Mapa do fluxo. Não altera dado de cliente, não cria/remove estrutura, não toca RLS.
--
-- RD-38 (prova antes/depois):
--   ANTES: tela 60 -> 8 linhas em /dashboard/produtividade/mapa ; tela 82 -> 1 em /rendimento.
--   DEPOIS: tela 60 -> 8 linhas em /dashboard/produtividade/rendimento ; tela 82 inalterada.
--   Mesma contagem de linhas (nada criado/apagado), só o rota_padrao da tela 60 corrigido.
--
-- Observação para o Eng. Chefe: existem DUAS telas com o nome "Rendimento por origem e por corte"
-- no blueprint da indústria — a 60 (árvore de desmontagem, 8 reqs) e a 82 (1 req). Esta migration
-- NÃO consolida as duas (decisão de estrutura); só corrige a rota claramente errada da 60.

UPDATE public.blueprint_tela_requisito
   SET rota_padrao = '/dashboard/produtividade/rendimento'
 WHERE vertical = 'industria'
   AND tela_num = 60
   AND rota_padrao = '/dashboard/produtividade/mapa';
