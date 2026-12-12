'use client'

import Link from 'next/link'
import type { SidebarSubItemNode } from '@/lib/menu/sidebar-config'
import { useEhEquipePS } from '@/lib/menu/equipe-ps'

interface Props {
  item: SidebarSubItemNode
  isActive: boolean
  onNavigate?: () => void
}

export default function SidebarSubItem({ item, isActive, onNavigate }: Props) {
  const emBreve = item.status === 'em_breve'
  // selo de estado ("em breve") é dado interno da PS — cliente não vê selo nenhum (CEO 01/10)
  const ps = useEhEquipePS()
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={isActive ? 'page' : undefined}
      className={[
        'flex items-center justify-between',
        'pl-3 pr-3 py-2 text-[12.5px] mx-1.5 rounded-md',
        'transition-colors',
        isActive
          ? 'bg-white/10 text-[var(--ps-estrutura-texto)] font-semibold'
          : 'text-[var(--ps-estrutura-texto)]/75 hover:bg-white/8 hover:text-[var(--ps-estrutura-texto)]',
        emBreve ? 'opacity-60' : '',
      ].join(' ')}
    >
      <span className="flex items-center gap-2 min-w-0">
        {/* subitem da tela atual: ponto de ouro antes do nome (CEO 12/12) */}
        <span aria-hidden className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${isActive ? 'bg-[var(--ps-ouro,#C8941A)]' : 'bg-transparent'}`} />
        <span className="truncate" title={item.label}>{item.label}</span>
        {item.badge && (
          <span className="text-[11px] px-1.5 py-0.5 bg-[var(--ps-ouro,#C8941A)]/30 text-[var(--ps-estrutura-texto)] rounded uppercase tracking-wider flex-shrink-0" data-testid="menu-selo">
            {item.badge}
          </span>
        )}
        {ps && emBreve && (
          <span className="text-[11px] text-[var(--ps-estrutura-texto)]/60 italic flex-shrink-0">em breve</span>
        )}
      </span>
    </Link>
  )
}
