-- ============================================================
-- PS EHS · M3 Higiene ocupacional (NR-9, NR-15, NR-16, Anexo IV) · onda E8
-- Produtos químicos: inventário com FISPQ (ficha de segurança) por produto e
-- local, com rotulagem GHS (pictogramas, frases H e P).
-- Code: aud8claudeps
-- ============================================================
-- Requisito do blueprint_tela_requisito (vertical 'ehs', tela_num 3):
--   • 85c6fbd4-b522-4eed-9866-94ec81aff760
--     "Produtos químicos: inventário com FISPQ (ficha de segurança) por produto
--      e local, rotulagem..." (ausente)
--
-- ADITIVA (RD-94.1 c): tabela/RPCs NOVOS, RLS por empresa, REVOKE anon/PUBLIC,
-- sem UPDATE/DELETE em dado de cliente. Idempotente. Seed SÓ na DEMO EHS
-- (b0700000-0000-4000-a000-00000000000b, guarda is_demo). Nenhum nome de sistema
-- de terceiro (RD-100) — "fabricante" guarda o fabricante do PRODUTO (valor de
-- cadastro do cliente), não um sistema. Backend (fatia 1): tabela + RPCs +
-- ajuda de campo; a tela do inventário químico entra na fatia 2.
--
-- SEGURANÇA: acesso só pelas RPCs SECURITY DEFINER (guarda por empresa via
-- fn_compliance_assert). anon/PUBLIC/authenticated sem GRANT direto na tabela.

-- ------------------------------------------------------------
-- 1) Tabela: inventário de produtos químicos por empresa
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.compliance_produto_quimico (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id        uuid NOT NULL,
  produto           text NOT NULL,                       -- nome do produto químico
  fabricante        text,                                -- fabricante do produto (cadastro do cliente)
  local             text,                                -- onde fica armazenado/é usado
  estado_fisico     text
                      CHECK (estado_fisico IS NULL OR estado_fisico IN ('solido','liquido','gasoso','aerossol','pasta')),
  quantidade        numeric(14,3),                       -- quantidade em estoque/uso
  unidade           text,                                -- unidade da quantidade (kg, L, un...)
  fispq_url         text,                                -- link da FISPQ/FDS (ficha de segurança)
  fispq_validade    date,                                -- validade/revisão da FISPQ
  classe_ghs        text,                                -- classificação GHS (rotulagem)
  pictogramas_ghs   text,                                -- pictogramas GHS (ex.: GHS02, GHS07)
  frases_perigo     text,                                -- frases de perigo (H) da rotulagem
  frases_precaucao  text,                                -- frases de precaução (P) da rotulagem
  observacoes       text,
  criado_por        uuid,
  criado_em         timestamptz NOT NULL DEFAULT now(),
  atualizado_em     timestamptz NOT NULL DEFAULT now(),
  ativo             boolean NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS ix_compliance_produto_quimico_company
  ON public.compliance_produto_quimico (company_id, ativo, produto);

ALTER TABLE public.compliance_produto_quimico ENABLE ROW LEVEL SECURITY;
DO $mig$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                 WHERE tablename='compliance_produto_quimico'
                   AND policyname='p_compliance_produto_quimico_tenant') THEN
    CREATE POLICY p_compliance_produto_quimico_tenant ON public.compliance_produto_quimico
      FOR ALL TO authenticated
      USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin())
      WITH CHECK (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
  END IF;
END $mig$;
-- Acesso só pelas RPCs SECURITY DEFINER (consistente com o padrão compliance_*).
REVOKE ALL ON public.compliance_produto_quimico FROM anon, PUBLIC;
REVOKE ALL ON public.compliance_produto_quimico FROM authenticated;

-- ------------------------------------------------------------
-- 2) RPCs (SECURITY DEFINER, guarda por empresa via fn_compliance_assert)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_ehs_quimico_listar(p_company_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v jsonb; BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  SELECT COALESCE(jsonb_agg(x ORDER BY (x->>'produto')), '[]'::jsonb) INTO v
  FROM (
    SELECT jsonb_build_object(
      'id', q.id,
      'produto', q.produto,
      'fabricante', q.fabricante,
      'local', q.local,
      'estado_fisico', q.estado_fisico,
      'quantidade', q.quantidade,
      'unidade', q.unidade,
      'fispq_url', q.fispq_url,
      'fispq_validade', q.fispq_validade,
      'fispq_vencida', (q.fispq_validade IS NOT NULL AND q.fispq_validade < current_date),
      'classe_ghs', q.classe_ghs,
      'pictogramas_ghs', q.pictogramas_ghs,
      'frases_perigo', q.frases_perigo,
      'frases_precaucao', q.frases_precaucao,
      'observacoes', q.observacoes
    ) AS x
    FROM public.compliance_produto_quimico q
    WHERE q.company_id = p_company_id AND q.ativo
  ) s;
  RETURN v;
END $fn$;

CREATE OR REPLACE FUNCTION public.fn_ehs_quimico_salvar(
  p_company_id uuid, p_id uuid, p_produto text,
  p_fabricante text DEFAULT NULL, p_local text DEFAULT NULL,
  p_estado_fisico text DEFAULT NULL, p_quantidade numeric DEFAULT NULL,
  p_unidade text DEFAULT NULL, p_fispq_url text DEFAULT NULL,
  p_fispq_validade date DEFAULT NULL, p_classe_ghs text DEFAULT NULL,
  p_pictogramas_ghs text DEFAULT NULL, p_frases_perigo text DEFAULT NULL,
  p_frases_precaucao text DEFAULT NULL, p_observacoes text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v_id uuid; v_estado text;
BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  IF COALESCE(btrim(p_produto),'') = '' THEN
    RAISE EXCEPTION 'Informe o nome do produto químico.'; END IF;
  v_estado := NULLIF(btrim(p_estado_fisico),'');
  IF v_estado IS NOT NULL AND v_estado NOT IN ('solido','liquido','gasoso','aerossol','pasta') THEN
    RAISE EXCEPTION 'Estado físico inválido: use sólido, líquido, gasoso, aerossol ou pasta.'; END IF;
  IF p_quantidade IS NOT NULL AND p_quantidade < 0 THEN
    RAISE EXCEPTION 'A quantidade não pode ser negativa.'; END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.compliance_produto_quimico(
      company_id, produto, fabricante, local, estado_fisico, quantidade, unidade,
      fispq_url, fispq_validade, classe_ghs, pictogramas_ghs, frases_perigo,
      frases_precaucao, observacoes, criado_por)
    VALUES (p_company_id, btrim(p_produto), NULLIF(btrim(p_fabricante),''),
      NULLIF(btrim(p_local),''), v_estado, p_quantidade, NULLIF(btrim(p_unidade),''),
      NULLIF(btrim(p_fispq_url),''), p_fispq_validade, NULLIF(btrim(p_classe_ghs),''),
      NULLIF(btrim(p_pictogramas_ghs),''), NULLIF(btrim(p_frases_perigo),''),
      NULLIF(btrim(p_frases_precaucao),''), NULLIF(btrim(p_observacoes),''), auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.compliance_produto_quimico SET
      produto = btrim(p_produto),
      fabricante = NULLIF(btrim(p_fabricante),''),
      local = NULLIF(btrim(p_local),''),
      estado_fisico = v_estado,
      quantidade = p_quantidade,
      unidade = NULLIF(btrim(p_unidade),''),
      fispq_url = NULLIF(btrim(p_fispq_url),''),
      fispq_validade = p_fispq_validade,
      classe_ghs = NULLIF(btrim(p_classe_ghs),''),
      pictogramas_ghs = NULLIF(btrim(p_pictogramas_ghs),''),
      frases_perigo = NULLIF(btrim(p_frases_perigo),''),
      frases_precaucao = NULLIF(btrim(p_frases_precaucao),''),
      observacoes = NULLIF(btrim(p_observacoes),''),
      atualizado_em = now()
    WHERE id = p_id AND company_id = p_company_id
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'Produto químico não encontrado nesta empresa.'; END IF;
  END IF;
  RETURN v_id;
END $fn$;

CREATE OR REPLACE FUNCTION public.fn_ehs_quimico_inativar(p_company_id uuid, p_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  UPDATE public.compliance_produto_quimico SET ativo = false, atualizado_em = now()
   WHERE id = p_id AND company_id = p_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Produto químico não encontrado nesta empresa.'; END IF;
END $fn$;

REVOKE ALL ON FUNCTION public.fn_ehs_quimico_listar(uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_ehs_quimico_salvar(uuid,uuid,text,text,text,text,numeric,text,text,date,text,text,text,text,text) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_ehs_quimico_inativar(uuid,uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_ehs_quimico_listar(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ehs_quimico_salvar(uuid,uuid,text,text,text,text,numeric,text,text,date,text,text,text,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ehs_quimico_inativar(uuid,uuid) TO authenticated;

-- ------------------------------------------------------------
-- 3) Ajuda de campo (RD-95) — "?" em todo campo da futura tela
-- ------------------------------------------------------------
INSERT INTO public.erp_ajuda_campo
  (chave, rota, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
SELECT v.chave, v.rota, v.rotulo, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum, v.vertical, v.ordem, 1, 'publicado'
FROM (VALUES
  ('ehs.quimico.empresa_alvo', '/dashboard/ehs/produtos-quimicos', 'Empresa',
   'Quando você administra um grupo, escolha a empresa cujo inventário de produtos químicos quer ver e manter.',
   'Garante que o inventário químico é da empresa certa.',
   'EHS Modelo', 'Lançar um produto na empresa errada do grupo.', 'ehs', 0),
  ('ehs.quimico.produto', '/dashboard/ehs/produtos-quimicos', 'Produto',
   'Nome do produto químico como aparece no rótulo e na FISPQ.',
   'Identifica o produto no inventário de higiene ocupacional (NR-9/NR-15).',
   'Hidróxido de sódio 50%', 'Deixar o nome em branco ou usar apelido interno que ninguém reconhece.', 'ehs', 1),
  ('ehs.quimico.fabricante', '/dashboard/ehs/produtos-quimicos', 'Fabricante',
   'Fabricante do produto químico (opcional).',
   'Ajuda a localizar a FISPQ correta e a rastrear lotes.',
   'Indústria Química Modelo', 'Confundir fabricante com fornecedor/distribuidor.', 'ehs', 2),
  ('ehs.quimico.local', '/dashboard/ehs/produtos-quimicos', 'Local',
   'Onde o produto fica armazenado ou é utilizado.',
   'Mostra onde há exposição e orienta a inspeção e o PGR.',
   'Almoxarifado de insumos — prateleira A3', 'Não informar o local, impossibilitando a inspeção.', 'ehs', 3),
  ('ehs.quimico.estado_fisico', '/dashboard/ehs/produtos-quimicos', 'Estado físico',
   'Forma do produto: sólido, líquido, gasoso, aerossol ou pasta.',
   'Influencia a via de exposição e as medidas de controle.',
   'Líquido', 'Marcar o estado errado e subestimar a exposição por vapor.', 'ehs', 4),
  ('ehs.quimico.quantidade', '/dashboard/ehs/produtos-quimicos', 'Quantidade',
   'Quantidade em estoque ou em uso. Deixe em branco se não controlar.',
   'Dimensiona o risco e o plano de emergência químico.',
   '200', 'Informar quantidade negativa ou sem a unidade.', 'ehs', 5),
  ('ehs.quimico.unidade', '/dashboard/ehs/produtos-quimicos', 'Unidade',
   'Unidade da quantidade (kg, L, un, m³...).',
   'Dá sentido ao número da quantidade.',
   'L', 'Misturar unidades (ex.: kg em um item e L em outro sem avisar).', 'ehs', 6),
  ('ehs.quimico.fispq_url', '/dashboard/ehs/produtos-quimicos', 'FISPQ (ficha de segurança)',
   'Link para a FISPQ/FDS do produto (ficha de informações de segurança).',
   'Cumpre a obrigação de manter a FISPQ acessível (NR-26/ABNT NBR 14725).',
   'https://arquivos.suaempresa.com/fispq/hidroxido-sodio.pdf', 'Cadastrar produto perigoso sem anexar a FISPQ.', 'ehs', 7),
  ('ehs.quimico.fispq_validade', '/dashboard/ehs/produtos-quimicos', 'Validade da FISPQ',
   'Data de revisão/validade da FISPQ, para saber quando atualizá-la.',
   'Alerta quando a ficha de segurança está vencida e precisa ser revisada.',
   '31/12/2027', 'Manter uma FISPQ vencida em uso.', 'ehs', 8),
  ('ehs.quimico.classe_ghs', '/dashboard/ehs/produtos-quimicos', 'Classe GHS',
   'Classificação de perigo do GHS conforme a rotulagem do produto.',
   'Padroniza a comunicação de perigo (ABNT NBR 14725 / GHS).',
   'Corrosivo para a pele, categoria 1A', 'Deixar sem classificação um produto que o rótulo já classifica.', 'ehs', 9),
  ('ehs.quimico.pictogramas_ghs', '/dashboard/ehs/produtos-quimicos', 'Pictogramas GHS',
   'Pictogramas de perigo GHS do rótulo (ex.: GHS02 inflamável, GHS07 nocivo).',
   'Comunica visualmente os perigos do produto na rotulagem.',
   'GHS05, GHS07', 'Informar pictograma que não corresponde à FISPQ.', 'ehs', 10),
  ('ehs.quimico.frases_perigo', '/dashboard/ehs/produtos-quimicos', 'Frases de perigo (H)',
   'Frases H da rotulagem GHS que descrevem os perigos do produto.',
   'Registra os perigos para treinamento e plano de emergência.',
   'H314 Provoca queimaduras graves na pele', 'Copiar frases que não são do produto.', 'ehs', 11),
  ('ehs.quimico.frases_precaucao', '/dashboard/ehs/produtos-quimicos', 'Frases de precaução (P)',
   'Frases P da rotulagem GHS com as medidas de precaução no manuseio.',
   'Orienta o uso seguro e os EPIs necessários.',
   'P280 Usar luvas e proteção ocular', 'Não registrar as precauções de manuseio.', 'ehs', 12),
  ('ehs.quimico.observacoes', '/dashboard/ehs/produtos-quimicos', 'Observações',
   'Qualquer informação extra relevante sobre o produto ou seu armazenamento.',
   'Guarda detalhes que não cabem nos outros campos.',
   'Incompatível com ácidos — armazenar separado.', 'Usar o campo para o que já tem campo próprio (classe de perigo, frases H/P, local) — a informação fica fora dos filtros.', 'ehs', 13)
) AS v(chave, rota, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave);

-- ------------------------------------------------------------
-- 4) Seed SÓ na DEMO EHS (idempotente por company_id + produto)
-- ------------------------------------------------------------
DO $seed$
DECLARE
  v_demo uuid := 'b0700000-0000-4000-a000-00000000000b';
  v_is_demo boolean;
BEGIN
  SELECT is_demo INTO v_is_demo FROM public.companies WHERE id = v_demo;
  IF COALESCE(v_is_demo,false) IS DISTINCT FROM true THEN
    RETURN;  -- só semeia se a empresa alvo for DEMO (guarda is_demo)
  END IF;

  INSERT INTO public.compliance_produto_quimico(
    company_id, produto, fabricante, local, estado_fisico, quantidade, unidade,
    fispq_url, fispq_validade, classe_ghs, pictogramas_ghs, frases_perigo, frases_precaucao, observacoes)
  SELECT v_demo, 'Hidróxido de sódio 50%', 'Indústria Química Modelo',
         'Almoxarifado de insumos — prateleira A3', 'liquido', 200, 'L',
         'https://arquivos.exemplo.com/fispq/hidroxido-sodio.pdf', DATE '2027-12-31',
         'Corrosivo para a pele, categoria 1A', 'GHS05',
         'H314 Provoca queimaduras graves na pele e lesões oculares graves',
         'P280 Usar luvas de proteção e proteção ocular', 'Incompatível com ácidos — armazenar separado.'
  WHERE NOT EXISTS (SELECT 1 FROM public.compliance_produto_quimico
                    WHERE company_id = v_demo AND produto ILIKE 'Hidróxido de sódio 50%');

  INSERT INTO public.compliance_produto_quimico(
    company_id, produto, fabricante, local, estado_fisico, quantidade, unidade,
    fispq_url, fispq_validade, classe_ghs, pictogramas_ghs, frases_perigo, frases_precaucao, observacoes)
  SELECT v_demo, 'Álcool isopropílico', 'Indústria Química Modelo',
         'Setor de manutenção — bancada 2', 'liquido', 20, 'L',
         'https://arquivos.exemplo.com/fispq/alcool-isopropilico.pdf', DATE '2027-06-30',
         'Líquido inflamável, categoria 2', 'GHS02, GHS07',
         'H225 Líquido e vapores altamente inflamáveis',
         'P210 Manter afastado de calor, faíscas e chamas abertas', NULL
  WHERE NOT EXISTS (SELECT 1 FROM public.compliance_produto_quimico
                    WHERE company_id = v_demo AND produto ILIKE 'Álcool isopropílico');
END $seed$;
