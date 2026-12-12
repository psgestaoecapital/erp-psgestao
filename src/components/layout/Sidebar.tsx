'use client'

import { Suspense, useEffect } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { useSidebarState } from '@/lib/menu/sidebar-state'
import { useSidebarModulos } from '@/lib/menu/useSidebarModulos'
import SidebarHeader from './SidebarHeader'
import SidebarModule from './SidebarModule'
import SidebarFooter from './SidebarFooter'

export default function Sidebar() {
  // FIX-ESTOQUE-DEEPLINK-ABAS-v1 · useSearchParams forca CSR bailout;
  // wrap interno em Suspense pra nao quebrar prerender.
  return (
    <Suspense fallback={<SidebarShell />}>
      <SidebarInner />
    </Suspense>
  )
}

function SidebarShell() {
  return (
    <aside className="hidden md:flex flex-col fixed left-0 top-0 h-screen w-[220px] bg-[var(--ps-estrutura)] text-[var(--ps-estrutura-texto)] border-r border-[var(--ps-ouro,#C8941A)] z-30">
      <SidebarHeader />
    </aside>
  )
}

function SidebarInner() {
  const pathname = usePathname() || ''
  const searchParams = useSearchParams()
  const currentTab = searchParams?.get('tab') ?? null
  const { expandedModule, toggleModule, setActiveModule, isHydrated } = useSidebarState()
  const { modulos, loading, mode } = useSidebarModulos()

  // Auto-expandir modulo pai do item ativo (respeita matchPaths)
  useEffect(() => {
    if (!isHydrated) return
    // exact (landing id===area): só a rota-raiz casa — evita que o landing sequestre
    // o auto-expand pra a seção 1 em todas as sub-rotas da área (FIX-MENU-WEALTH-LANDING).
    const matches = (p: string, href?: string, extra?: string[], exact?: boolean) => {
      if (exact) return (extra?.some((m) => p === m) ?? false) || (!!href && p === href)
      if (extra?.some((m) => p === m || p.startsWith(m + '/'))) return true
      return !!href && (p === href || p.startsWith(href + '/'))
    }
    const moduleAtivo = modulos.find(
      (m) =>
        m.items?.some((s) => matches(pathname, s.href, s.matchPaths, s.exact)) ||
        matches(pathname, m.href, m.matchPaths, m.exact)
    )
    if (moduleAtivo && moduleAtivo.id !== expandedModule && moduleAtivo.items) {
      setActiveModule(moduleAtivo.id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, isHydrated, modulos])

  const modulosPrincipais = modulos.filter((m) => !m.separator)
  const modulosRodape = modulos.filter((m) => m.separator)

  return (
    <aside
      data-testid="menu-lateral"
      className="hidden md:flex flex-col fixed left-0 top-0 h-screen w-[220px] bg-[var(--ps-estrutura)] text-[var(--ps-estrutura-texto)] border-r border-[var(--ps-ouro,#C8941A)] z-30"
    >
      <SidebarHeader />
      <nav className="flex-1 overflow-y-auto py-2">
        {loading && (
          <div className="px-4 py-3 text-[12px] text-[#FAF7F2]/60">Carregando menu…</div>
        )}
        {!loading && mode === 'rpc-empty' && (
          <div className="px-4 py-4 text-[12px] text-[#FAF7F2]/70 leading-relaxed">
            <div className="font-semibold text-[#FAF7F2]/90 mb-1">Sem plano ativo nesta área</div>
            Esta empresa não tem plano contratado para os módulos desta área. Selecione outra empresa no menu superior ou fale com a PS Capital.
          </div>
        )}
        {modulosPrincipais.map((modulo) => (
          <SidebarModule
            key={modulo.id}
            modulo={modulo}
            pathname={pathname}
            currentTab={currentTab}
            isExpanded={expandedModule === modulo.id}
            onToggle={() => toggleModule(modulo.id)}
          />
        ))}
      </nav>
      <SidebarFooter
        modulos={modulosRodape}
        pathname={pathname}
        currentTab={currentTab}
        expandedModule={expandedModule}
        onToggle={toggleModule}
      />
    </aside>
  )
}
