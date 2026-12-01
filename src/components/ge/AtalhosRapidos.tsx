'use client'

import { useRouter } from 'next/navigation'
import { Receipt, Banknote, TrendingUp, RefreshCw, Import, BarChart3, type LucideIcon } from 'lucide-react'

const ATALHOS: Array<{ Icone: LucideIcon; label: string; rota: string }> = [
  { Icone: Receipt, label: 'Lançamentos', rota: '/dashboard/financeiro/extrato' },
  { Icone: Banknote, label: 'A Pagar', rota: '/dashboard/financeiro/pagar' },
  { Icone: TrendingUp, label: 'A Receber', rota: '/dashboard/financeiro/receber' },
  { Icone: RefreshCw, label: 'Conciliar', rota: '/dashboard/financeiro/conciliacao' },
  { Icone: Import, label: 'Importar', rota: '/dashboard/importar' },
  { Icone: BarChart3, label: 'Relatórios', rota: '/dashboard/dre-divisional' },
]

export default function AtalhosRapidos() {
  const router = useRouter()
  return (
    <div style={{ background: 'var(--ps-superficie, #FFFFFF)', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura, #3D2314) 12%, transparent)', borderRadius: 12, padding: 14, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 8 }}>
      {ATALHOS.map((a) => (
        <button
          key={a.label}
          type="button"
          onClick={() => router.push(a.rota)}
          style={{ background: 'transparent', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura, #3D2314) 12%, transparent)', borderRadius: 8, padding: '12px 8px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, cursor: 'pointer' }}
        >
          <a.Icone size={20} strokeWidth={1.75} color="var(--ps-destaque, #C8941A)" aria-hidden />
          <span style={{ fontSize: 11, color: 'var(--ps-estrutura, #3D2314)', fontWeight: 600 }}>{a.label}</span>
        </button>
      ))}
    </div>
  )
}
