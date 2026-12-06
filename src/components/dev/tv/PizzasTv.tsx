'use client'
// PR-2 · Rosquinhas: publicado por vertical (30 d), chamados por carteira, situação das PRs. Dado: fn_dev_tv_graficos.
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts'
import { CardGrafico } from '@/components/comum/CardGrafico'
import { corSerie } from '@/theme/grafico-tema'
import { COR, numero, type Fatia, type Graficos } from '@/lib/dev/centralTv'
import { DICA } from './estiloGrafico'

function Rosquinha({ titulo, fatias, testid, extra }: { titulo: string; fatias: Fatia[]; testid: string; extra?: (f: Fatia) => string | null }) {
  const total = fatias.reduce((a, f) => a + f.n, 0)
  return (
    <div data-testid={testid} style={{ minWidth: 0 }}>
      <CardGrafico titulo={titulo} subtitulo={`${numero(total)} no total`} ajudaChave="dev.tv.pizzas" altura={250} vazio={total === 0}>
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.1fr)', alignItems: 'center', height: '100%', gap: 8 }}>
          <div style={{ position: 'relative', height: '100%', minWidth: 0 }}>
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={fatias} dataKey="n" nameKey="nome" innerRadius="58%" outerRadius="90%" paddingAngle={1.5} stroke={COR.superficie} isAnimationActive={false}>
                  {fatias.map((f, i) => <Cell key={f.nome} fill={corSerie(i)} />)}
                </Pie>
                <Tooltip {...DICA} />
              </PieChart>
            </ResponsiveContainer>
            <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none', fontSize: 'var(--ps-fs-xl)', fontWeight: 800, color: COR.texto, fontVariantNumeric: 'tabular-nums' }}>
              {numero(total)}
            </div>
          </div>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--ps-fs-sm)', minWidth: 0 }}>
            {fatias.map((f, i) => (
              <li key={f.nome} style={{ display: 'flex', alignItems: 'baseline', gap: 6, minWidth: 0 }}>
                <span aria-hidden style={{ width: 10, height: 10, borderRadius: 3, background: corSerie(i), flexShrink: 0, alignSelf: 'center' }} />
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: COR.texto }}>{f.nome}</span>
                <b style={{ color: COR.texto, fontVariantNumeric: 'tabular-nums' }}>{numero(f.n)}</b>
                {extra?.(f) && <span style={{ color: COR.suave, fontSize: 'var(--ps-fs-xs)' }}>{extra(f)}</span>}
              </li>
            ))}
          </ul>
        </div>
      </CardGrafico>
    </div>
  )
}

export function PizzasTv({ g }: { g: Graficos }) {
  return (
    <div className="tv-pizzas" style={{ display: 'grid', gap: 'var(--ps-space-4)' }}>
      <Rosquinha testid="tv-pizza-vertical" titulo="Publicado por vertical · 30 d" fatias={g.pizzas.publicado_por_vertical} />
      <Rosquinha testid="tv-pizza-carteira" titulo="Chamados abertos por carteira" fatias={g.pizzas.chamados_por_carteira}
        extra={(f) => (f.esperando_ps ? `${f.esperando_ps} esperando a PS` : null)} />
      <Rosquinha testid="tv-pizza-situacao" titulo="Situação das PRs abertas" fatias={g.pizzas.situacao_prs} />
    </div>
  )
}
