-- Conserto (correção de defeito em produção) — P&M · tela 123 · req 3707e140 (Caixa de entrada social).
--
-- DEFEITO (RD-38, provado no dado): a CHECK de permalink da caixa de entrada usa um limite de repetição
-- maior que o máximo do regex do Postgres (RE_DUP_MAX = 255), então o PRÓPRIO regex é inválido e TODA
-- inserção de item COM permalink falha:
--   agency_inbox_item_permalink_chk : permalink ~* '^https?://[^[:space:]]{1,2000}$'  -> 2000 > 255
-- Prova: `SELECT 'https://instagram.com/p/x' ~* '^https?://[^[:space:]]{1,2000}$'` => ERRO
--        "invalid regular expression: invalid repetition count(s)".
--        `pg_get_constraintdef(agency_inbox_item_permalink_chk)` = o regex acima.
-- Efeito: nenhum comentário/mensagem com link (permalink do canal) pode ser gravado em agency_inbox_item —
--        a coleta real (provedor conectado) e a carga SÓ-DEMO com permalink falhariam. É o MESMO defeito já
--        consertado para o SmartLink (migration 20261210150045_pm_smartlink_url_check_fix.sql).
--
-- CORREÇÃO: o teto de tamanho sai do regex (que não suporta {1,2000}) e passa a ser conferido por char_length;
-- o formato (http/https, sem espaços) continua pelo regex, agora com '+'. Mesma intenção (http/https, limite de
-- 2000 caracteres), sem o limite inválido. Permalink NULL continua aceito.
-- DDL de restrição em objeto existente, idempotente (DROP IF EXISTS antes do ADD). Nenhum dado de cliente é
-- tocado (a tabela nunca aceitou item com permalink; itens sem permalink seguem válidos).
-- ROLLBACK: reaplicar a CHECK antiga (que, por ser inválida, bloqueia toda escrita com permalink).

ALTER TABLE public.agency_inbox_item DROP CONSTRAINT IF EXISTS agency_inbox_item_permalink_chk;
ALTER TABLE public.agency_inbox_item
  ADD CONSTRAINT agency_inbox_item_permalink_chk
  CHECK (permalink IS NULL OR (permalink ~* '^https?://[^[:space:]]+$' AND char_length(permalink) <= 2000));
