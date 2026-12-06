-- P&M · Tela 122 · Painel do cliente (white-label) · req 10bb6cf1 · FATIA 2 — Marca do cliente
-- Eng. Chefe (rodada 39, 06/12): a marca do cliente no painel — logo e cor do cadastro do cliente —
-- para o painel ficar de fato white-label (modo apresentação para mostrar ao cliente). Os canais de
-- marketing seguem "conecte sua conta" até haver credencial do cliente (RD-42, fatia posterior).
--
-- 100% ADITIVA e IDEMPOTENTE:
--   - ADD COLUMN IF NOT EXISTS (logo_url, cor_marca) em agency_clientes — nenhuma coluna alterada/removida;
--   - 1 função nova de escrita (SECURITY DEFINER, guarda de empresa) que grava SÓ esses dois campos de marca;
--   - seed SÓ-DEMO (guardado por companies.is_demo) da cor de um cliente da DEMO P&M para a prova RD-38;
--   - INSERT ... ON CONFLICT na ajuda.
-- Nenhum UPDATE/DELETE em dado de cliente real; nada de estrutura alterada; nenhuma rota/RPC renomeada.

-- ============================================================================
-- 1) Campos de marca no cadastro do cliente (aditivos, nuláveis).
--    logo_url: endereço público (https) do logotipo do cliente; cor_marca: cor de destaque (#RRGGBB).
-- ============================================================================
ALTER TABLE public.agency_clientes
  ADD COLUMN IF NOT EXISTS logo_url text,
  ADD COLUMN IF NOT EXISTS cor_marca text;

COMMENT ON COLUMN public.agency_clientes.logo_url IS 'P&M tela 122: URL https do logo do cliente para o painel white-label.';
COMMENT ON COLUMN public.agency_clientes.cor_marca IS 'P&M tela 122: cor de destaque do cliente (#RRGGBB) para o painel white-label.';

-- ============================================================================
-- 2) RPC de escrita (SECURITY DEFINER): grava a marca de UM cliente da própria agência.
--    Valida empresa (fn_agency_assert), valida que o cliente é da empresa, valida formato de cor e de URL.
--    Grava SOMENTE logo_url e cor_marca — jamais toca em nome, fee, contrato ou qualquer outro dado.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_pm_cliente_marca_salvar(
  p_company_id uuid,
  p_cliente_id uuid,
  p_logo_url text,
  p_cor_marca text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_logo text := nullif(btrim(coalesce(p_logo_url, '')), '');
  v_cor  text := nullif(btrim(coalesce(p_cor_marca, '')), '');
  v_existe boolean;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);

  SELECT true INTO v_existe
  FROM public.agency_clientes
  WHERE id = p_cliente_id AND company_id = p_company_id AND excluido_em IS NULL;
  IF v_existe IS NOT TRUE THEN
    RAISE EXCEPTION 'Cliente não encontrado nesta agência.' USING errcode = 'no_data_found';
  END IF;

  -- Cor: aceita vazio (limpa) ou #RRGGBB.
  IF v_cor IS NOT NULL AND v_cor !~ '^#[0-9A-Fa-f]{6}$' THEN
    RAISE EXCEPTION 'A cor da marca precisa estar no formato #RRGGBB (ex.: #2E7D32).' USING errcode = 'check_violation';
  END IF;

  -- Logo: aceita vazio (limpa) ou URL https (evita conteúdo inseguro no painel). Limite de tamanho.
  IF v_logo IS NOT NULL AND (v_logo !~* '^https://[^[:space:]]+$' OR length(v_logo) > 2000) THEN
    RAISE EXCEPTION 'O logo precisa ser um endereço https (ex.: https://.../logo.png).' USING errcode = 'check_violation';
  END IF;

  UPDATE public.agency_clientes
     SET logo_url   = v_logo,
         cor_marca  = lower(v_cor),
         updated_at = now()
   WHERE id = p_cliente_id AND company_id = p_company_id;

  RETURN jsonb_build_object('ok', true, 'logo_url', v_logo, 'cor_marca', lower(v_cor));
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_cliente_marca_salvar(uuid, uuid, text, text) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_cliente_marca_salvar(uuid, uuid, text, text) TO authenticated;

-- ============================================================================
-- 3) Seed SÓ-DEMO (guardado por companies.is_demo) — cor de marca de um cliente da DEMO P&M,
--    para a prova RD-38 do painel white-label. NÃO toca cliente real.
-- ============================================================================
UPDATE public.agency_clientes ac
   SET cor_marca = '#2e7d32'
  FROM public.companies c
 WHERE ac.company_id = c.id
   AND c.is_demo = true
   AND ac.company_id = 'b0700000-0000-4000-a000-000000000002'::uuid
   AND ac.id = '849c2360-501e-4e62-b4d9-879531a5d0ab'::uuid
   AND ac.cor_marca IS NULL;

-- ============================================================================
-- 4) AJUDA DE CAMPO (RD-95) — "?" dos novos controles de marca e do modo apresentação.
-- ============================================================================
INSERT INTO erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.painel_cliente.marca', '/dashboard/pm/painel-cliente', 'Painel do cliente', 'Marca do cliente',
   'O logo e a cor do cliente para o painel ficar com a cara dele (white-label).',
   'Deixa o painel com a identidade visual do cliente na hora de apresentar — logo no topo e a cor de destaque nos títulos.',
   'Logo da Academia Pulso e a cor verde da marca dela.',
   'A marca vale só para este cliente; cada cliente tem a sua.',
   'pm', 8, 'publicado'),
  ('pm.painel_cliente.logo', '/dashboard/pm/painel-cliente', 'Painel do cliente', 'Logo (endereço https)',
   'O endereço (link) https de uma imagem do logo do cliente. Deixe em branco para usar só as iniciais.',
   'Mostra o logo do cliente no topo do painel, no lugar das iniciais.',
   'https://meusite.com/logo-cliente.png',
   'Precisa começar com https:// e apontar direto para a imagem; link de página (não da imagem) pode não aparecer.',
   'pm', 9, 'publicado'),
  ('pm.painel_cliente.cor', '/dashboard/pm/painel-cliente', 'Painel do cliente', 'Cor da marca',
   'A cor de destaque do cliente, no formato #RRGGBB.',
   'Pinta os títulos e a faixa do topo com a cor do cliente, deixando o painel com a identidade dele.',
   '#2E7D32 (um verde).',
   'Use o seletor de cor ou escreva no formato #RRGGBB; outros formatos não são aceitos.',
   'pm', 10, 'publicado'),
  ('pm.painel_cliente.apresentacao', '/dashboard/pm/painel-cliente', 'Painel do cliente', 'Modo apresentação',
   'Não preenche: é um botão que liga/desliga.',
   'Esconde os controles internos (filtros e edição da marca) e amplia o topo, para você mostrar o painel ao cliente sem a parte de uso interno.',
   'Ligar o modo apresentação antes de abrir a tela numa reunião com o cliente.',
   'Para voltar a filtrar ou trocar a marca, desligue o modo apresentação.',
   'pm', 11, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota,
  grupo = EXCLUDED.grupo,
  rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo,
  erro_comum = EXCLUDED.erro_comum,
  vertical = EXCLUDED.vertical,
  ordem = EXCLUDED.ordem,
  status = EXCLUDED.status;
