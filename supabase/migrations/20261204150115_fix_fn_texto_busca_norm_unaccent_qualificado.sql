-- conserto-main (gilberto-esteira): deploy-migrations VERMELHO
--
-- Sintoma: `supabase db push` abortava ao aplicar
--   20261204150120_mecanica_163_mecanico_por_servico.sql
--   com `ERROR: function unaccent(unknown, text) does not exist (SQLSTATE 42883)`.
--
-- Causa provada (RD-38): aquela migration cria um índice funcional
--   `... (item_id, public.fn_texto_busca_norm(mecanico_nome)) WHERE ativo`.
--   A função `public.fn_texto_busca_norm` é SQL IMMUTABLE e é INLINADA na
--   expressão do índice. Ao inlinar durante o CREATE INDEX, o `unaccent(...)`
--   (sem schema e sem `SET search_path` na função) é re-resolvido sob o
--   search_path restrito do runner do `db push` (sem `public`/`extensions`),
--   então nenhum `unaccent` fica visível e o índice não é criado.
--   Reproduzido em BEGIN...ROLLBACK: índice falha com 42883 sob
--   `search_path=pg_catalog`; qualificando `public.unaccent(...)` o índice é
--   criado e o valor retornado é IDÊNTICO (ex.: 'Ação Ótima ñ' -> 'acao otima n').
--
-- Correção: qualificar `public.unaccent` e o dicionário `'public.unaccent'`,
--   deixando a função robusta a qualquer search_path. A SAÍDA NÃO MUDA, logo os
--   índices funcionais existentes que usam esta função permanecem consistentes.
--
-- Versão 20261204150115: fica ANTES de 20261204150120 (ainda não aplicada; o
--   topo do ledger é 20261204150110), de modo que o `db push` aplica a correção
--   e só então o índice — inclusive em reconstruções de ambiente (RD-52).
-- Idempotente (CREATE OR REPLACE).

CREATE OR REPLACE FUNCTION public.fn_texto_busca_norm(p text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
AS $function$ select lower(public.unaccent('public.unaccent'::regdictionary, coalesce(p, ''))) $function$;
