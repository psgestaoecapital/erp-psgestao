'use client'
// PR-3 · Faixa de pulso do modo TV: só aparece com main vermelha, chamado urgente ou lei crítica perto do prazo.
// Pulsa para ser vista do outro lado da sala. Dado: fn_dev_tv_topo + fn_dev_tv_graficos (regra pura em alertasTv).
import { AlertTriangle, Headset, Scale } from 'lucide-react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { COR, type AlertaTv } from '@/lib/dev/centralTv'

const ICONE = { main: AlertTriangle, chamado: Headset, lei: Scale } as const

export function AlertasTv({ alertas }: { alertas: AlertaTv[] }) {
  if (!alertas.length) return null
  return (
    <section data-testid="tv-alertas" aria-live="polite" className="tv-alertas-grade" style={{ display: 'grid', gap: 'var(--ps-space-3)' }}>
      {alertas.map((a) => {
        const Icone = ICONE[a.tipo]
        return (
          <div key={a.tipo} data-testid={`tv-alerta-${a.tipo}`} className="tv-pulso"
            style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 16px', borderRadius: 'var(--ps-raio-cartao)', minWidth: 0,
              background: `color-mix(in srgb, ${COR.vermelho} 12%, ${COR.superficie})`, border: `2px solid ${COR.vermelho}`, color: COR.texto }}>
            <Icone size={26} aria-hidden style={{ color: COR.vermelho, flexShrink: 0 }} />
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontWeight: 800, fontSize: 'var(--ps-fs-lg)', lineHeight: 1.2 }}>{a.titulo}</div>
              {a.detalhe && <div style={{ fontSize: 'var(--ps-fs-sm)', color: COR.suave, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.detalhe}</div>}
            </div>
            <AjudaCampo chave="dev.tv.alertas" rota="/dashboard/dev" alinhar="fim" />
          </div>
        )
      })}
    </section>
  )
}
