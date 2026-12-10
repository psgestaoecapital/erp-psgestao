-- Conserto (correção de defeito em produção) — req f556f98f (SmartLink, tela 123).
--
-- DEFEITO (RD-38, provado no dado): as CHECK de URL do SmartLink usam um limite de repetição
-- maior que o máximo do regex do Postgres (RE_DUP_MAX = 255), então o PRÓPRIO regex é inválido
-- e TODA inserção de botão/página falha:
--   agency_smartlink_item_url_chk : url      ~* '^https?://[^[:space:]]{1,2000}$'  -> 2000 > 255
--   agency_smartlink_logo_chk     : logo_url ~* '^https?://[^[:space:]]{1,500}$'   ->  500 > 255
-- Prova: `SELECT 'https://x.com' ~* '^https?://[^[:space:]]{1,2000}$'` => ERRO
--        "invalid regular expression: invalid repetition count(s)".
--        agency_smartlink = 0 linhas, agency_smartlink_item = 0 linhas (nunca aceitou escrita).
-- Efeito: o recurso SmartLink está inteiramente travado — nenhum botão nem página pode ser salvo
-- pela tela (fn_pm_smartlink_salvar / fn_pm_smartlink_item_salvar), e a prova SÓ-DEMO falharia.
--
-- CORREÇÃO: o teto de tamanho sai do regex (que não suporta {1,2000}) e passa a ser conferido por
-- char_length; o formato (http/https, sem espaços) continua pelo regex, agora com '+'. Mesma
-- intenção (http/https, limite de 2000/500 caracteres), sem o limite inválido.
-- ADITIVA em comportamento (só torna a regra aplicável); DDL de restrição em objeto existente,
-- idempotente (DROP IF EXISTS antes do ADD). Nenhum dado de cliente é tocado (tabelas vazias).
-- ROLLBACK: reaplicar as CHECK antigas (que, por serem inválidas, bloqueiam toda escrita).

ALTER TABLE public.agency_smartlink_item DROP CONSTRAINT IF EXISTS agency_smartlink_item_url_chk;
ALTER TABLE public.agency_smartlink_item
  ADD CONSTRAINT agency_smartlink_item_url_chk
  CHECK (url ~* '^https?://[^[:space:]]+$' AND char_length(url) <= 2000);

ALTER TABLE public.agency_smartlink DROP CONSTRAINT IF EXISTS agency_smartlink_logo_chk;
ALTER TABLE public.agency_smartlink
  ADD CONSTRAINT agency_smartlink_logo_chk
  CHECK (logo_url IS NULL OR (logo_url ~* '^https?://[^[:space:]]+$' AND char_length(logo_url) <= 500));
