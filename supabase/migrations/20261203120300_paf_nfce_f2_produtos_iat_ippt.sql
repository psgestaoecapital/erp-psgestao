-- PAF-NFC-e SC · F2 (produtos) — Req VII/VIII do Anexo II (Ato DIAT 54/2026): IAT, IPPT, "SEM GTIN" e validação do
-- produto antes de vender pelo PAF. ADITIVA: colunas novas (nullable, sem backfill — nenhum DML em dado de cliente) +
-- funções novas + ajuda. A tela de venda e o DAV vêm nas próximas fatias de F2.
ALTER TABLE public.erp_produtos ADD COLUMN IF NOT EXISTS iat  char(1);  -- A = arredondamento · T = truncamento (Req VII, VIII)
ALTER TABLE public.erp_produtos ADD COLUMN IF NOT EXISTS ippt char(1);  -- P = produção própria · T = de terceiros (Req VII, IX)
ALTER TABLE public.erp_produtos DROP CONSTRAINT IF EXISTS erp_produtos_iat_chk;
ALTER TABLE public.erp_produtos ADD CONSTRAINT erp_produtos_iat_chk  CHECK (iat  IS NULL OR iat  IN ('A','T'));
ALTER TABLE public.erp_produtos DROP CONSTRAINT IF EXISTS erp_produtos_ippt_chk;
ALTER TABLE public.erp_produtos ADD CONSTRAINT erp_produtos_ippt_chk CHECK (ippt IS NULL OR ippt IN ('P','T'));

-- GTIN vazio/ausente sai como "SEM GTIN" (Req VII/VIII). Determinística; usada na montagem do item do DF-e.
CREATE OR REPLACE FUNCTION public.fn_gtin_ou_sem(p_gtin text)
RETURNS text LANGUAGE sql IMMUTABLE AS $fn$
  SELECT CASE WHEN p_gtin IS NULL OR btrim(p_gtin) = '' THEN 'SEM GTIN' ELSE btrim(p_gtin) END
$fn$;

-- Campos OBRIGATÓRIOS do Req VII validados ANTES de vender pelo PAF. Devolve a lista do que falta (vazio = pronto),
-- com rótulo em linguagem do usuário para a tela mostrar "qual produto está incompleto". CEST não entra (só para ST).
CREATE OR REPLACE FUNCTION public.fn_produto_paf_incompleto(p_produto_id uuid)
RETURNS text[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp' AS $fn$
DECLARE p record; faltam text[] := '{}';
BEGIN
  SELECT * INTO p FROM public.erp_produtos WHERE id = p_produto_id;
  IF NOT FOUND THEN RETURN ARRAY['produto não encontrado']; END IF;
  -- SECURITY DEFINER: só pode consultar produto da PRÓPRIA empresa (senão vaza existência/checagem de outra empresa).
  PERFORM public.fn__guarda_empresa(p.company_id);
  IF COALESCE(btrim(p.codigo), '') = '' THEN faltam := array_append(faltam, 'código'); END IF;
  IF COALESCE(btrim(p.nome), '') = '' THEN faltam := array_append(faltam, 'descrição/nome'); END IF;
  IF COALESCE(btrim(p.unidade), '') = '' THEN faltam := array_append(faltam, 'unidade de medida'); END IF;
  IF COALESCE(p.preco_venda, 0) <= 0 THEN faltam := array_append(faltam, 'valor unitário de referência'); END IF;
  IF length(regexp_replace(COALESCE(p.ncm, ''), '\D', '', 'g')) <> 8 THEN faltam := array_append(faltam, 'NCM (8 dígitos)'); END IF;
  IF COALESCE(btrim(p.cst_icms), '') = '' THEN faltam := array_append(faltam, 'CST/CSOSN do ICMS'); END IF;
  IF p.aliquota_icms IS NULL THEN faltam := array_append(faltam, 'alíquota do ICMS'); END IF;
  IF p.iat IS NULL OR p.iat NOT IN ('A','T') THEN faltam := array_append(faltam, 'IAT (arredondamento/truncamento)'); END IF;
  IF p.ippt IS NULL OR p.ippt NOT IN ('P','T') THEN faltam := array_append(faltam, 'IPPT (produção própria/terceiros)'); END IF;
  RETURN faltam;
END $fn$;
REVOKE ALL ON FUNCTION public.fn_produto_paf_incompleto(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_produto_paf_incompleto(uuid) TO authenticated, service_role;

-- Ajuda "?" dos campos novos (RD-95).
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status) VALUES
 ('cadastros.produtos.iat', '/dashboard/cadastros/produtos', 'Fiscal', 'IAT (arredondamento/truncamento)',
  'Como o imposto do item é fechado no centavo: A = arredonda, T = trunca (corta).',
  'Exigência do cupom fiscal (PAF-NFC-e de SC): define o indicador IAT de cada mercadoria.',
  'A', 'Deixar em branco: o produto não pode ser vendido no cupom fiscal sem o IAT.', 'comum', 10, 'publicado'),
 ('cadastros.produtos.ippt', '/dashboard/cadastros/produtos', 'Fiscal', 'IPPT (produção própria/terceiros)',
  'Quem fabricou a mercadoria: P = produção própria, T = de terceiros.',
  'Exigência do cupom fiscal (PAF-NFC-e de SC): define o indicador IPPT de cada mercadoria.',
  'T', 'Deixar em branco: o produto não pode ser vendido no cupom fiscal sem o IPPT.', 'comum', 20, 'publicado')
ON CONFLICT (chave) DO NOTHING;
