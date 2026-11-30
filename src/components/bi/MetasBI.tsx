'use client'
// IND 02 (CEO 30/11) — Kit BI PS: metas (meta × realizado com semáforo). RD-106 (tokens --ps-*, sem hex solto,
// sem emoji). Semáforo FIXO por token: verde atinge, amarelo perto, vermelho longe. `menorEhMelhor` inverte
// (ex.: custo, atraso). Barra de atingimento + "realizado de meta (x%)". Aditivo, só apresentação.
import { type ReactNode } from 'react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

export type MetaBI = {
  rotulo: string
  realizado: number
  meta: number
  /** formata os números (padrão: pt-BR sem casas) */
  formatar?: (v: number) => ReactNode
  ajudaChave?: string
  /** quando true, menor é melhor (ex.: custo): o semáforo inverte */
  menorEhMelhor?: boolean
}

export type MetasBIProps = {
  metas: MetaBI[]
  titulo?: string
  ajudaChave?: string
  ajudaRota?: string
  /** % da meta a partir do qual fica amarelo (abaixo é vermelho). Padrão: 80. Verde = 100%+ */
  limiarAmarelo?: number
}

const fmtPadrao = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 0 })

function corSemaforo(pct: number, menorEhMelhor: boolean, limiarAmarelo: number): string {
  // pct = atingimento da meta (realizado/meta*100). menorEhMelhor inverte a leitura.
  const bom = menorEhMelhor ? pct <= 100 : pct >= 100
  const perto = menorEhMelhor ? pct <= 100 + (100 - limiarAmarelo) : pct >= limiarAmarelo
  if (bom) return 'var(--ps-verde, #34D399)'
  if (perto) return 'var(--ps-amarelo, #F5C147)'
  return 'var(--ps-vermelho, #F87171)'
}

export function MetasBI({ metas, titulo = 'Metas', ajudaChave, ajudaRota, limiarAmarelo = 80 }: MetasBIProps) {
  if (!metas.length) return null
  return (
    <div
      style={{
        background: 'var(--ps-superficie, #FFFFFF)',
        border: '1px solid var(--ps-borda, #ECE7E1)',
        borderRadius: 'var(--ps-raio-cartao, 12px)',
        padding: 'var(--ps-space-4, 16px)',
        boxShadow: 'var(--ps-sombra, 0 1px 3px rgba(42,30,22,0.08))',
        marginBottom: 'var(--ps-space-4, 16px)',
      }}
    >
      <div className="flex items-center gap-1" style={{ marginBottom: 'var(--ps-space-3, 12px)' }}>
        <span style={{ fontFamily: 'var(--ps-font-title, "Plus Jakarta Sans"), system-ui, sans-serif', fontSize: 'var(--ps-fs-lg, 20px)', fontWeight: 600, color: 'var(--ps-texto, #2A1E16)' }}>{titulo}</span>
        {ajudaChave ? <AjudaCampo chave={ajudaChave} rota={ajudaRota} /> : null}
      </div>
      <div className="grid" style={{ gap: 'var(--ps-space-4, 16px)', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))' }}>
        {metas.map((m, i) => {
          const fmt = m.formatar ?? fmtPadrao
          const pct = m.meta ? (100 * m.realizado / m.meta) : 0
          const cor = corSemaforo(pct, !!m.menorEhMelhor, limiarAmarelo)
          const largura = Math.max(0, Math.min(100, pct))
          return (
            <div key={i} style={{ minWidth: 0 }}>
              <div className="flex items-center gap-1" style={{ marginBottom: 'var(--ps-space-1, 4px)' }}>
                <span className="truncate" style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave, #6B5D50)', fontWeight: 500 }}>{m.rotulo}</span>
                {m.ajudaChave ? <AjudaCampo chave={m.ajudaChave} rota={ajudaRota} /> : null}
              </div>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginBottom: 'var(--ps-space-2, 8px)' }}>
                <span style={{ fontFamily: 'var(--ps-font-title, "Plus Jakarta Sans"), system-ui, sans-serif', fontSize: 'var(--ps-fs-lg, 20px)', fontWeight: 600, color: 'var(--ps-texto, #2A1E16)' }}>{fmt(m.realizado)}</span>
                <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave, #6B5D50)' }}>de {fmt(m.meta)} · {pct.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}%</span>
              </div>
              <div aria-hidden style={{ height: 8, borderRadius: 999, background: 'var(--ps-borda, #ECE7E1)', overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${largura}%`, background: cor, borderRadius: 999 }} />
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export default MetasBI
