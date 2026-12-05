'use client'
// PR-2 · Um anel por vertical: % dos essenciais atendidos (meta 95%), empresas reais em uso e versão do documento
// mestre vigente. Vertical sem blueprint (Oficina) mostra "—". Dado: fn_dev_tv_graficos.aneis.
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { COR, META_ESSENCIAIS, corTom, numero, tomEssencial, type Anel } from '@/lib/dev/centralTv'

const R = 40
const C = 2 * Math.PI * R

function UmAnel({ a }: { a: Anel }) {
  const tom = tomEssencial(a.pct)
  const frac = a.pct == null ? 0 : Math.max(0, Math.min(1, a.pct / 100))
  const meta = META_ESSENCIAIS / 100
  // marca da meta no aro: ângulo a partir do topo
  const ang = meta * 2 * Math.PI - Math.PI / 2
  return (
    <div data-testid={`tv-anel-${a.chave}`} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, minWidth: 0 }}>
      <svg viewBox="0 0 100 100" width="100%" style={{ maxWidth: 120 }} role="img" aria-label={`${a.nome}: ${a.pct == null ? 'sem blueprint' : `${numero(a.pct, 1)}% dos essenciais`}`}>
        <circle cx="50" cy="50" r={R} fill="none" stroke={COR.borda} strokeWidth="9" />
        {a.pct != null && (
          <circle cx="50" cy="50" r={R} fill="none" stroke={corTom(tom)} strokeWidth="9" strokeLinecap="round"
            strokeDasharray={`${C * frac} ${C}`} transform="rotate(-90 50 50)" />
        )}
        <line x1={50 + (R - 7) * Math.cos(ang)} y1={50 + (R - 7) * Math.sin(ang)} x2={50 + (R + 7) * Math.cos(ang)} y2={50 + (R + 7) * Math.sin(ang)}
          stroke={COR.texto} strokeWidth="1.5" />
        <text x="50" y="54" textAnchor="middle" fontSize="17" fontWeight="800" fill={COR.texto} style={{ fontVariantNumeric: 'tabular-nums' }}>
          {a.pct == null ? '—' : `${numero(a.pct, 1)}%`}
        </text>
      </svg>
      <div style={{ fontWeight: 700, fontSize: 'var(--ps-fs-sm)', color: COR.texto, textAlign: 'center' }}>{a.nome}</div>
      <div style={{ fontSize: 'var(--ps-fs-xs)', color: COR.suave, textAlign: 'center', lineHeight: 1.35 }}>
        {a.total ? <>{numero(a.atendidos)} de {numero(a.total)} essenciais<br /></> : <>sem blueprint<br /></>}
        {a.clientes == null ? '— clientes' : `${numero(a.clientes)} ${a.clientes === 1 ? 'cliente' : 'clientes'}`}
        {' · '}
        {a.doc_versao == null ? 'doc —' : `doc v${a.doc_versao}${a.doc_status && a.doc_status !== 'aprovado' ? ` (${a.doc_status})` : ''}`}
      </div>
    </div>
  )
}

export function AneisVerticais({ aneis }: { aneis: Anel[] }) {
  return (
    <section data-testid="tv-aneis" style={{ background: COR.superficie, border: `1px solid ${COR.borda}`, borderRadius: 'var(--ps-raio-cartao)', padding: 'var(--ps-space-4)', boxShadow: 'var(--ps-sombra)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 'var(--ps-space-3)' }}>
        <span style={{ fontFamily: 'var(--ps-font-title), system-ui, sans-serif', fontSize: 'var(--ps-fs-lg)', fontWeight: 600 }}>Verticais rumo a {META_ESSENCIAIS}%</span>
        <AjudaCampo chave="dev.tv.aneis" rota="/dashboard/dev" />
      </div>
      <div className="tv-aneis-grade" style={{ display: 'grid', gap: 'var(--ps-space-4)' }}>
        {aneis.map((a) => <UmAnel key={a.chave} a={a} />)}
      </div>
    </section>
  )
}
