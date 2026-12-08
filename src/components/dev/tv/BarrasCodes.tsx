'use client'
// PR-2 · Uma barra por Code: PRs abertas contra o limite (vermelho acima), estado (rodando / parado / voltou), o que
// está fazendo agora e quantas publicou hoje. Inclui Codes dos sócios, revisor e esteira. Dado: fn_dev_tv_graficos.codes.
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { COR, corTom, diaHora, numero, tomAbertas, tomEstado, type BarraCode } from '@/lib/dev/centralTv'

export function BarrasCodes({ codes, limite }: { codes: BarraCode[]; limite: number }) {
  const max = Math.max(limite * 1.5, ...codes.map((c) => c.abertas))
  const pctLimite = (limite / max) * 100
  return (
    <section data-testid="tv-codes" style={{ background: COR.superficie, border: `1px solid ${COR.borda}`, borderRadius: 'var(--ps-raio-cartao)', padding: 'var(--ps-space-4)', boxShadow: 'var(--ps-sombra)', minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 'var(--ps-space-1)' }}>
        <span style={{ fontFamily: 'var(--ps-font-title), system-ui, sans-serif', fontSize: 'var(--ps-fs-lg)', fontWeight: 600 }}>Codes</span>
        <AjudaCampo chave="dev.tv.codes" rota="/dashboard/dev" />
      </div>
      <div style={{ fontSize: 'var(--ps-fs-xs)', color: COR.suave, marginBottom: 'var(--ps-space-3)' }}>
        PRs abertas por Code · limite {limite} (linha vertical) · publicadas hoje à direita
      </div>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
        {codes.map((c) => {
          const tA = tomAbertas(c.abertas, limite)
          const tE = tomEstado(c.estado, c.pausado)
          return (
            <li key={c.agente} data-testid={`tv-code-${c.agente}`} style={{ opacity: c.pausado ? 0.55 : 1, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--ps-fs-sm)', minWidth: 0 }}>
                <span style={{ fontWeight: 700, color: COR.texto, whiteSpace: 'nowrap' }}>{c.nome}</span>
                <span style={{ fontSize: 'var(--ps-fs-xs)', padding: '1px 8px', borderRadius: 999, border: `1px solid ${corTom(tE)}`, color: corTom(tE), whiteSpace: 'nowrap' }}>
                  {c.pausado ? 'pausado' : c.estado}
                </span>
                <span style={{ flex: 1 }} />
                <span title="publicadas hoje" style={{ color: COR.suave, whiteSpace: 'nowrap', fontSize: 'var(--ps-fs-xs)' }}>
                  hoje <b style={{ color: COR.texto, fontSize: 'var(--ps-fs-sm)' }}>{numero(c.publicadas_hoje)}</b>
                </span>
              </div>
              <div style={{ position: 'relative', height: 14, marginTop: 4, background: COR.borda, borderRadius: 999, overflow: 'hidden' }}
                role="img" aria-label={`${c.nome}: ${c.abertas} PRs abertas de limite ${limite}`}>
                <div style={{ width: `${(c.abertas / max) * 100}%`, height: '100%', background: corTom(tA), borderRadius: 999 }} />
                <div aria-hidden style={{ position: 'absolute', top: 0, bottom: 0, left: `${pctLimite}%`, width: 2, background: COR.texto }} />
                <span style={{ position: 'absolute', right: 6, top: -1, fontSize: 11, fontWeight: 800, color: COR.texto, fontVariantNumeric: 'tabular-nums' }}>{numero(c.abertas)}</span>
              </div>
              <div style={{ fontSize: 'var(--ps-fs-xs)', color: COR.suave, marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {c.fazendo ? c.fazendo : c.ultima_exec ? `última rodada ${diaHora(c.ultima_exec)}` : 'sem rodada registrada nos últimos 7 dias'}
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
