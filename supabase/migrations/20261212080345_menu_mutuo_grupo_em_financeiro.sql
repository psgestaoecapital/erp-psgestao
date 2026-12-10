-- fix(menu · mútuo): "Empréstimos entre empresas" vai para a seção FINANCEIRO (CEO 09/12, com o cliente)
-- Estava em ANÁLISES & RELATÓRIOS (subgrupo 'analises', ordem 43); o CEO e a cliente procuram em FINANCEIRO.
-- Passa para subgrupo 'financeiro', ordem 77 (logo depois de Permutas, 76). Só o item do menu; nenhum dado de cliente.
-- Idempotente: o WHERE só pega a linha se ainda não estiver no lugar novo.
UPDATE public.module_catalog
   SET subgrupo = 'financeiro', ordem = 77
 WHERE id = 'mutuo_grupo'
   AND (subgrupo IS DISTINCT FROM 'financeiro' OR ordem IS DISTINCT FROM 77);
