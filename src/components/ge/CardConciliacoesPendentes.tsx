'use client'

import { useRouter } from 'next/navigation'
import { AlertTriangle, ArrowRight } from 'lucide-react'

function fmt(n: number | null | undefined): string {
  return Number(n ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

interface Props {
  qtd: number
  valorEstimado: number
}

export default function CardConciliacoesPendentes({ qtd, valorEstimado }: Props) {
  const router = useRouter()
  if (!qtd || qtd <= 0) return null

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => router.push('/dashboard/financeiro/conciliacao')}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); router.push('/dashboard/financeiro/conciliacao') } }}
      style={{
        background: 'color-mix(in srgb, var(--ps-destaque, #C8941A) 10%, var(--ps-superficie, #FFFFFF))',
        border: '1px solid var(--ps-destaque, #C8941A)',
        borderLeft: '4px solid var(--ps-destaque, #C8941A)',
        borderRadius: 12,
        padding: '14px 18px',
        marginBottom: 16,
        display: 'flex',
        alignItems: 'center',
        gap: 14,
        cursor: 'pointer',
        flexWrap: 'wrap',
      }}
    >
      <AlertTriangle size={22} strokeWidth={1.75} color="var(--ps-destaque, #C8941A)" style={{ flexShrink: 0 }} aria-hidden />
      <div style={{ flex: 1, minWidth: 200 }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ps-estrutura, #3D2314)' }}>
          <strong>{qtd}</strong> lançamento{qtd === 1 ? '' : 's'} aguardando conciliação
        </div>
        <div style={{ fontSize: 12, color: 'color-mix(in srgb, var(--ps-estrutura, #3D2314) 65%, transparent)', marginTop: 2, fontVariantNumeric: 'tabular-nums' }}>
          Valor estimado: R$ {fmt(valorEstimado)}
        </div>
      </div>
      <div style={{
        background: 'var(--ps-destaque, #C8941A)',
        color: 'var(--ps-estrutura, #3D2314)',
        padding: '6px 14px',
        borderRadius: 6,
        fontSize: 12,
        fontWeight: 600,
        whiteSpace: 'nowrap',
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
      }}>
        Conciliar agora
        <ArrowRight size={14} strokeWidth={1.75} aria-hidden />
      </div>
    </div>
  )
}
