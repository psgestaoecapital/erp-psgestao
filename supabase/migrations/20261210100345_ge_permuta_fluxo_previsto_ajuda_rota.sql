-- HUB-2 fatia 2 (front · CEO 03/12 "Permutas × financeiro: desembolso previsto com botão liga/desliga").
-- A fatia 1 (#7793) cadastrou a ajuda RD-95 da chave 'permutas.fluxo_previsto.incluir' na rota LEGADA
-- /dashboard/projetos/permutas. As permutas, porém, foram movidas para Gestão Empresarial › Financeiro (CEO 27/11),
-- rota viva /dashboard/gestao-empresarial/permutas — a rota antiga só redireciona (308). Como fn_ajuda_campo_listar
-- filtra por rota EXATA, o "?" do botão liga/desliga só aparece se a chave estiver na rota viva.
-- Esta migration corrige a ROTA da chave de ajuda. É aditiva, idempotente e só texto de ajuda: NÃO toca dado de
-- cliente, estrutura (DDL), RLS/permissão nem dinheiro.
UPDATE public.erp_ajuda_campo
   SET rota = '/dashboard/gestao-empresarial/permutas',
       atualizado_em = now()
 WHERE chave = 'permutas.fluxo_previsto.incluir'
   AND rota = '/dashboard/projetos/permutas';
