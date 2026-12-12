import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  // Build-id exposto ao cliente (mesma fonte do service worker: SHA do commit). Inlined no
  // bundle -> a guarda anti-loop do ChunkReloadGuard chaveia por ele: muda a cada deploy (novo
  // deploy libera um reload de recuperacao) e nao muda no mesmo build (chunk sumido nao insiste).
  env: {
    NEXT_PUBLIC_BUILD_ID:
      process.env.VERCEL_GIT_COMMIT_SHA || process.env.VERCEL_DEPLOYMENT_ID || 'dev',
  },
  // playwright-core + chromium-min sao binarios nativos —
  // nao podem ser bundlados pelo Turbopack (PR M.A.7.5.2)
  // Consultor IA (sqlGuard): o parser SQL (pgsql-parser → libpg-query) carrega libpg-query.wasm por __dirname.
  // Bundlado pelo Turbopack, o __dirname vira /ROOT/... e o .wasm não existe → TODA consulta caía em "SQL inválido".
  serverExternalPackages: ['playwright-core', '@sparticuz/chromium-min', 'pgsql-parser', 'libpg-query'],
  // FIX 28/05: @vercel/nft nao detecta browsers.json (leitura dinamica do
  // playwright-core registry) · forcar inclusao no deployment das rotas Playwright.
  // Sem isso: "Cannot find module .../playwright-core/browsers.json" no boot.
  outputFileTracingIncludes: {
    '/api/screen-watcher/playwright': ['./node_modules/playwright-core/**/*'],
    '/api/gold/auditar-rota': ['./node_modules/playwright-core/**/*'],
    // o .wasm é lido em runtime (fs), o nft não enxerga sozinho
    '/api/consultor-ia': ['./node_modules/libpg-query/wasm/**/*'],
    // manuais (.md) lidos por fs na rota — só edita o .md para atualizar o manual
    '/api/manuais/[slug]': ['./src/content/manuais/**/*'],
  },
  async headers() {
    return [{
      source: '/(.*)',
      headers: [
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-XSS-Protection', value: '1; mode=block' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
      ],
    }]
  },
  images: {
    remotePatterns: [{ protocol: 'https', hostname: '*.supabase.co' }],
  },
  // Vercel: build de produção morrendo por FALTA DE MEMÓRIA (8 GB) de forma intermitente — 3 de ~20 deploys da main em
  // 12/12 (#8086, #8898, #8903: "Build Failed (out of memory)"). Medida do guia oficial (docs/01-app/02-guides/
  // memory-usage.md): a checagem de tipos sai SÓ do build da Vercel — ela já roda no build-pr (GitHub Actions, sem a
  // variável VERCEL), que a fila exige verde antes de publicar; nada chega à main sem tipos conferidos. Sem source maps de
  // servidor no build (também do guia). Eng. Chefe 12/12/2026.
  typescript: { ignoreBuildErrors: process.env.VERCEL === '1' },
  experimental: { serverSourceMaps: false },
  poweredByHeader: false,
  compress: true,
  // FIX-NAV-COMMERCE-EM-GE-v1 · redirects 308 permanentes pras rotas canonicas
  // Next.js redirects() preserva query string automaticamente.
  async redirects() {
    return [
      // CEO 27/11: Permutas saiu do Hub e passou para Gestão Empresarial › Financeiro (mudança de grupo no
      // module_catalog). 308 oficial do caminho antigo; o stub em /dashboard/hub/permutas é defesa em profundidade.
      {
        source: '/dashboard/hub/permutas',
        destination: '/dashboard/gestao-empresarial/permutas',
        permanent: true,
      },
      {
        source: '/dashboard/compras',
        destination: '/dashboard/commerce/compras',
        permanent: true,
      },
      {
        source: '/dashboard/estoque',
        destination: '/dashboard/commerce/estoque',
        permanent: true,
      },
      // RD-100 (CEO 01/11): rota visível com nome de terceiro renomeada, com redirect do caminho antigo.
      {
        source: '/dashboard/pm/importar-siga',
        destination: '/dashboard/pm/importar-sistema-anterior',
        permanent: true,
      },
      // PDCA GE (Princ.3 menu limpo): /dashboard/produtos era DUPLICATA da tela canônica de produtos
      // (/dashboard/cadastros/produtos, a única no menu). Consolidado: a canônica absorve o deep-link ?busca
      // e esta rota passa a redirecionar (query preservada automaticamente).
      {
        source: '/dashboard/produtos',
        destination: '/dashboard/cadastros/produtos',
        permanent: true,
      },
      // PDCA GE (Princ.3 menu limpo · auditor_pdca_2 08/11): /dashboard/cadastros/linhas-negocio renderizava
      // EXATAMENTE o mesmo <LinhasNegocioList/> que /dashboard/cadastros/divisoes (mesma entidade business_lines),
      // porém órfã (fora do module_catalog). Consolidado na rota canônica do menu (Divisões); query preservada.
      {
        source: '/dashboard/cadastros/linhas-negocio',
        destination: '/dashboard/cadastros/divisoes',
        permanent: true,
      },
      // PDCA GE (Princ.3 menu limpo · auditor): /dashboard/fornecedores era uma SEGUNDA tela de fornecedores
      // (CRUD inline, 555 linhas) sobre a MESMA entidade erp_fornecedores, porém órfã (fora do module_catalog).
      // A tela do menu é /dashboard/cadastros/fornecedores (PessoasList). Consolidado na rota canônica do menu;
      // o deep-link ?busca= (vindo de remessa-pagamento) é preservado automaticamente.
      {
        source: '/dashboard/fornecedores',
        destination: '/dashboard/cadastros/fornecedores',
        permanent: true,
      },
      // PDCA GE (Princ.3 menu limpo · RD-98 p1 · auditor_pdca_2 15/11): /dashboard/services/nfse era um
      // PLACEHOLDER "em construção" (ModuloEmConstrucao) duplicando no menu a tela REAL de NFS-e. A tela do
      // menu é /dashboard/fiscal/nfse ("NFS-e Emitidas", emissão via NFSeEmitirGovModal). Entrada morta
      // desativada no module_catalog; esta rota redireciona para a canônica (query string preservada).
      {
        source: '/dashboard/services/nfse',
        destination: '/dashboard/fiscal/nfse',
        permanent: true,
      },
      // Renomeação Compliance → EHS (CEO 14/11, Fase 2). A vertical passa a viver em /dashboard/ehs/*;
      // o caminho antigo /dashboard/compliance/* vira redirect 308 permanente, então links salvos,
      // favoritos e convites já enviados continuam abrindo (query string preservada automaticamente).
      {
        source: '/dashboard/compliance/:path*',
        destination: '/dashboard/ehs/:path*',
        permanent: true,
      },
      {
        source: '/dashboard/compliance',
        destination: '/dashboard/ehs',
        permanent: true,
      },
      // GE · P0 rota-fantasma do Onboarding (FILA VIVA GE item 1): a tela "PR #140" em
      // /dashboard/onboarding/gestao-empresarial foi refatorada para o Guia de Implantação em
      // /dashboard/gestao-empresarial/implantacao (conserto #4117). A rota antiga não tem mais página
      // (404 → system_screens 'quebrada'); este redirect 308 preserva bookmarks e links velhos.
      {
        source: '/dashboard/onboarding/gestao-empresarial',
        destination: '/dashboard/gestao-empresarial/implantacao',
        permanent: true,
      },
      // PDCA GE (Princ.3 menu limpo · auditor_pdca · consolidar-clientes): /dashboard/clientes era uma
      // SEGUNDA tela de clientes (CRUD inline com ClienteForm) sobre a MESMA entidade erp_clientes, porém
      // órfã (fora do module_catalog) e já marcada [LEGACY] em system_screens. A tela do menu é
      // /dashboard/cadastros/clientes (PessoasList, DRY · BrasilAPI). Consolidado na rota canônica do menu;
      // query string preservada automaticamente.
      {
        source: '/dashboard/clientes',
        destination: '/dashboard/cadastros/clientes',
        permanent: true,
      },
      // Auditoria do Eng. Chefe 10/12 (404 do menu · tarefa e8d35714): as telas COMPARTILHADAS
      // moravam em /dashboard/_compartilhado/*, mas no App Router do Next uma pasta com "_" é
      // PRIVADA e nunca vira rota — os itens de menu (module_catalog) caíam em 404. As rotas
      // públicas canônicas passam a ser /dashboard/compartilhado/* (mesma tela; RD-30: a pasta
      // privada e o gate que a lê continuam intactos). 308 do caminho antigo preserva o menu,
      // a sidebar, os links do Planejamento e o redirect de /dashboard/industrial/plano-acao.
      {
        source: '/dashboard/_compartilhado/plano-acao',
        destination: '/dashboard/compartilhado/plano-acao',
        permanent: true,
      },
      {
        source: '/dashboard/_compartilhado/divergencias',
        destination: '/dashboard/compartilhado/divergencias',
        permanent: true,
      },
    ]
  },
}

export default nextConfig
