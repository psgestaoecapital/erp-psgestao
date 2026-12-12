'use client'

import { Suspense, useEffect } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { useSidebarState } from '@/lib/menu/sidebar-state'
import { useSidebarModulos } from '@/lib/menu/useSidebarModulos'
import SidebarHeader from './SidebarHeader'
import SidebarModule, { moduloAtivoId } from './SidebarModule'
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
    // CEO 12/12: expande o módulo de casamento MAIS ESPECÍFICO (o mesmo que fica marcado em ouro). Antes, a página
    // inicial da área (prefixo de todas as rotas) era achada primeiro e o módulo certo nunca abria (Financeiro › Permutas).
    const idAtivo = moduloAtivoId(modulos, pathname, currentTab)
    const moduleAtivo = modulos.find((m) => m.id === idAtivo)
    if (moduleAtivo && moduleAtivo.id !== expandedModule && moduleAtivo.items) {
      setActiveModule(moduleAtivo.id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, isHydrated, modulos])

  // um único módulo marcado: o de casamento mais específico com a rota atual (CEO 12/12)
  const ativoId = moduloAtivoId(modulos, pathname, currentTab)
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
            ativoId={ativoId}
          />
        ))}
      </nav>
      <SidebarFooter
        modulos={modulosRodape}
        pathname={pathname}
        currentTab={currentTab}
        expandedModule={expandedModule}
        onToggle={toggleModule}
        ativoId={ativoId}
      />
    </aside>
  )
}
