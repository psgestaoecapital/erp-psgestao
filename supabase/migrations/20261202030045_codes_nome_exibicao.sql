-- Aba "Codes" da Central de Desenvolvimento (CEO 29/11/2026): a aba mostra o NOME DE EXIBIÇÃO de cada Code
-- ("Dev 1".."Dev 6" / "Revisor" / "Esteira") no lugar do identificador técnico. O front-end (src/components/dev/
-- PainelCodes.tsx) já chama a RPC fn_codes_nomes() e usa nomeCode(code, nomes) — porém a coluna e a função nunca
-- foram criadas, então a RPC dava erro e o apelido caía no identificador. Esta migration ACRESCENTA a fonte da verdade.
--
-- Aditiva e idempotente: só adiciona coluna + preenche o apelido dos 8 Codes ATIVOS + cria a função de leitura.
-- Não toca dado de cliente, não altera RLS/permissão, não mexe em dinheiro/fiscal. erp_agente_papel é infraestrutura
-- de agentes (sem company_id). Code: auditor_pdca_1.

-- 1) Coluna do nome de exibição (NULL = sem apelido, a aba cai no identificador — comportamento atual preservado).
ALTER TABLE public.erp_agente_papel
  ADD COLUMN IF NOT EXISTS nome_exibicao text;

COMMENT ON COLUMN public.erp_agente_papel.nome_exibicao IS
  'Nome de exibição do Code na aba Codes (CEO 29/11): Dev 1..6 / Revisor / Esteira. NULL cai no identificador técnico.';

-- 2) Apelido dos 8 Codes ativos (CEO 29/11/2026: os três ex-auditores viraram desenvolvedores). Idempotente:
--    reaplica sempre o mesmo valor; não apaga apelido de agente fora desta lista.
UPDATE public.erp_agente_papel AS p
   SET nome_exibicao = v.nome
  FROM (VALUES
    ('desenvolvedor_4_g',    'Dev 1'),
    ('auditor_pdca_1',       'Dev 2'),
    ('code-desenvolvedor-3', 'Dev 3'),
    ('auditor_pdca_2',       'Dev 4'),
    ('desenvolvedor_5_g',    'Dev 5'),
    ('aud8claudeps',         'Dev 6'),
    ('gilberto-revisor',     'Revisor'),
    ('gilberto-esteira',     'Esteira')
  ) AS v(agente, nome)
 WHERE p.agente = v.agente
   AND p.nome_exibicao IS DISTINCT FROM v.nome;

-- 3) Leitura dos apelidos pela aba. SECURITY DEFINER: devolve só rótulos públicos (não-sensíveis) sem depender da
--    RLS da tabela de infraestrutura. Sem parâmetro e sem id — dicionário global de rótulos.
CREATE OR REPLACE FUNCTION public.fn_codes_nomes()
RETURNS TABLE(agente text, nome_exibicao text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT agente, nome_exibicao
    FROM public.erp_agente_papel
   WHERE nome_exibicao IS NOT NULL
$$;

COMMENT ON FUNCTION public.fn_codes_nomes() IS
  'Aba Codes (CEO 29/11): mapa agente → nome_exibicao (Dev 1..6 / Revisor / Esteira). Lido por PainelCodes.tsx.';

REVOKE ALL ON FUNCTION public.fn_codes_nomes() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_codes_nomes() TO authenticated, service_role;
