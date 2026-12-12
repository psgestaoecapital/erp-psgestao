-- Hub · Quantitativo: liberar a tela para empresa PRESTADORA (CEO/Eng. Chefe 05/12, P0 — Tryo e FC Pisos).
-- A #7729 deixou module_catalog.ramos_aplicaveis do Quantitativo = {hub_construtora, hub_escritorio, hub_pessoa_fisica};
-- prestadora ficava de fora e fn_hub_rota_permitida devolvia false justo para quem pediu o quantitativo das 3 vias.
-- Aditivo e idempotente: só ACRESCENTA 'hub_prestadora' (nunca remove ramo existente; roda duas vezes sem efeito).
-- Prova (produção, leitura): antes fn_hub_rota_permitida(Tryo 918c3ea4…, '/dashboard/projetos/quantitativo') = false;
-- depois (ramos_aplicaveis contém hub_prestadora) o overlap com ramos_da_empresa (= {hub_prestadora}) passa a true.
-- Mesmo para FC Pisos (b202b50f…). Catálogo global, sem dado de cliente.
-- Code: code-desenvolvedor-3
begin;

update public.module_catalog
   set ramos_aplicaveis = array_append(ramos_aplicaveis, 'hub_prestadora')
 where id = 'projetos_quantitativo'
   and not ('hub_prestadora' = any(ramos_aplicaveis));

commit;
