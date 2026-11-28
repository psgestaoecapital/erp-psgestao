-- RD-106 (CEO 28/11 09:52) — Padrão de Tela PS NO BANCO. Um só padrão de tela, guardado no banco (não no código),
-- aplicado em toda tela; fundo branco por padrão; cada usuário personaliza as cores (ver erp_usuario_preferencia).
-- Esta migration é a FONTE ÚNICA dos tokens do design system PS. O ThemeApplier lê fn_ui_padrao_vigente() e publica
-- tudo como variáveis CSS (--ps-*). O kit premium (PaginaPremium) e o graficoTema só usam essas variáveis.
--
-- Base legal (RD-104): decisão de produto/UX do CEO (RD-106, tier lei). Sem impacto fiscal/tributário.
-- ADITIVA (RD-55): cria tabela e função NOVAS; não toca dado de cliente, financeiro, fiscal nem RLS existente.
-- Faixa de migration :45 (desenvolvedor_4_g). Acima da última da main.
--
-- NÃO afeta: o semáforo (verde/amarelo/vermelho são FIXOS, copiados de globals.css) nem documentos cliente-facing
-- (nota, PDF, portal, @media print) — esses seguem a marca PS, nunca a preferência do usuário.

-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 1) Tabela versionada, UMA linha vigente
-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.ui_padrao_tela (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  versao     integer     NOT NULL,
  vigente    boolean     NOT NULL DEFAULT false,
  tokens     jsonb       NOT NULL,
  notas      text,
  criado_por uuid        DEFAULT auth.uid(),
  criado_em  timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.ui_padrao_tela IS
  'RD-106: padrão de tela PS (tokens do design system) guardado no banco. Uma linha vigente; versões anteriores ficam (RD-30, não deletar). Leitura: authenticated. Escrita: só admin PS.';

-- Garante no máximo UMA linha vigente (índice parcial único).
CREATE UNIQUE INDEX IF NOT EXISTS ui_padrao_tela_vigente_unica
  ON public.ui_padrao_tela (vigente) WHERE vigente;

-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 2) RLS — leitura authenticated; escrita só admin PS (public.is_admin())
-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.ui_padrao_tela ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ui_padrao_tela FROM PUBLIC, anon;
GRANT SELECT ON public.ui_padrao_tela TO authenticated;
GRANT INSERT, UPDATE ON public.ui_padrao_tela TO authenticated;  -- gated pela policy (só admin PS escreve)

DROP POLICY IF EXISTS ui_padrao_tela_sel ON public.ui_padrao_tela;
CREATE POLICY ui_padrao_tela_sel ON public.ui_padrao_tela
  FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS ui_padrao_tela_ins ON public.ui_padrao_tela;
CREATE POLICY ui_padrao_tela_ins ON public.ui_padrao_tela
  FOR INSERT TO authenticated WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS ui_padrao_tela_upd ON public.ui_padrao_tela;
CREATE POLICY ui_padrao_tela_upd ON public.ui_padrao_tela
  FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
-- Sem policy de DELETE (RD-30): versões antigas ficam; a vigência é controlada pelo flag `vigente`.

-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 3) RPC fn_ui_padrao_vigente() — devolve os tokens da linha vigente
-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_ui_padrao_vigente()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT tokens FROM public.ui_padrao_tela WHERE vigente LIMIT 1;
$$;
COMMENT ON FUNCTION public.fn_ui_padrao_vigente() IS
  'RD-106: tokens do padrão de tela vigente (fonte única para o ThemeApplier). SECURITY INVOKER — a RLS de leitura (authenticated) garante o acesso.';
REVOKE ALL ON FUNCTION public.fn_ui_padrao_vigente() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ui_padrao_vigente() TO authenticated;

-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 4) Seed — versão 1 vigente (valores exatos da RD-106; semáforo copiado de src/app/globals.css)
-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
INSERT INTO public.ui_padrao_tela (versao, vigente, notas, tokens)
SELECT 1, true, 'RD-106 seed inicial (CEO 28/11): padrão PS, fundo branco, família Plus Jakarta Sans.',
  jsonb_build_object(
    'cores', jsonb_build_object(
      'fundo',       '#FFFFFF',
      'superficie',  '#FFFFFF',
      'borda',       '#ECE7E1',
      'texto',       '#2A1E16',
      'texto_suave', '#6B5D50',
      'estrutura',   '#3D2314',
      'destaque',    '#C8941A',
      'icone',       '#C8941A',
      -- 8 séries de gráfico, começando por espresso/dourado e seguindo com neutros quentes
      'graficos', jsonb_build_array('#5A3A24','#C8941A','#8B6914','#A8865A','#6B5D50','#3D2314','#B0916A','#9A8F80')
    ),
    -- Semáforo FIXO (RD-106): copiado de globals.css, não muda com a preferência do usuário
    'semaforo', jsonb_build_object('verde','#34D399','amarelo','#FBBF24','vermelho','#F87171'),
    'fontes', jsonb_build_object(
      'titulo', 'Plus Jakarta Sans',
      'texto',  'Plus Jakarta Sans',
      -- escala de 5 tamanhos (px)
      'tamanhos', jsonb_build_object('xs',12,'sm',14,'base',16,'lg',20,'xl',28)
    ),
    'espacamento', jsonb_build_array(4,8,12,16,24,32),
    'larguras', jsonb_build_object(
      'pagina_max',               1440,
      'formulario_max',           720,
      'margem_lateral',           32,
      'margem_lateral_celular',   16
    ),
    'raios', jsonb_build_object('campo',8,'botao',8,'cartao',12),
    'sombra', '0 1px 3px rgba(42,30,22,0.08), 0 1px 2px rgba(42,30,22,0.04)',
    'icones', jsonb_build_object('biblioteca','lucide','tamanho',18,'traco',1.75),
    'campos', jsonb_build_object('altura',40,'rotulo','acima','ajuda','ao_lado_do_rotulo'),
    'botoes', jsonb_build_object('principal_por_area',1)
  )
WHERE NOT EXISTS (SELECT 1 FROM public.ui_padrao_tela WHERE versao = 1);
