-- CEO 12/12/2026 08:29 ("deixa essa como padrão"): o padrão da casa do estilo ultra premium passa a ser
-- barra Verde petróleo · ouro Mel · paleta Pastel premium (antes: Verde inglês · Ouro velho · Grafite e ouro).
-- Só atualiza o EXEMPLO dos textos de ajuda (catálogo global, sem dado de cliente). Idempotente.
UPDATE public.erp_ajuda_campo SET exemplo = 'Verde petróleo (padrão), Grafite, Azul marinho, Café espresso…'
 WHERE chave = 'configuracoes.estilo_barra' AND exemplo IS DISTINCT FROM 'Verde petróleo (padrão), Grafite, Azul marinho, Café espresso…';
UPDATE public.erp_ajuda_campo SET exemplo = 'Mel (padrão), Ouro velho, Ouro clássico, Champanhe…'
 WHERE chave = 'configuracoes.estilo_ouro' AND exemplo IS DISTINCT FROM 'Mel (padrão), Ouro velho, Ouro clássico, Champanhe…';
UPDATE public.erp_ajuda_campo SET exemplo = 'Pastel premium (padrão), Grafite e ouro, Joias, Oceano…'
 WHERE chave = 'configuracoes.estilo_paleta' AND exemplo IS DISTINCT FROM 'Pastel premium (padrão), Grafite e ouro, Joias, Oceano…';
