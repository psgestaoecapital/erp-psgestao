'use client'
// BENCHMARK INTERNO DA AGÊNCIA (P&M, CEO 31/10). V1 100% INTERNO (sem dado externo, sem API paga):
// compara entre si CLIENTES, SERVIÇOS e MEMBROS da equipe pela mesma régua — margem real, receita/hora,
// horas por entrega, entregas no prazo e retrabalho (rodadas de aprovação). A média da agência é a linha de
// referência; o melhor e o pior de cada período ficam destacados. Benchmark de MERCADO externo é fase futura.
// Fonte única: fn_pm_benchmark (guarda por company_id). RD-95 ("?") / RD-96.
// RD-106 (CEO 28/11): casco PaginaPremium + tokens --ps-* (padrão de tela no banco), sem hex/fonte solta e sem
// emoji como ícone. Code: desenvolvedor_4_g.
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { Trophy, AlertTriangle } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import AjudaCampo from '@/components/ajuda/AjudaCampo'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { EstadoVazio, ErroAmigavel } from '@/components/comum/EstadosTela'

const ROTA = '/dashboard/pm/benchmark'
const TEXTM = 'var(--ps-texto-suave)'; const VERDE = 'var(--ps-verde)'; const AMBAR = 'var(--ps-amarelo)'; const VERMELHO = 'var(--ps-vermelho)'

type Linha = {
  id: string | null; nome: string; jobs: number; receita: number; custo: number
  margem_pct: number | null; receita_hora: number | null; horas: number; entregues: number
  horas_entrega: number | null; prazo_pct: number | null; retrabalho: number
}
type Media = Omit<Linha, 'id' | 'nome'>
type Resp = {
  empty_state?: boolean; vazio_periodo?: boolean; periodo_dias?: number
  media?: Media | null; clientes?: Linha[]; servicos?: Linha[]; membros?: Linha[]
}
type Dim = 'clientes' | 'servicos' | 'membros'

const DIMS: { k: Dim; rot: string }[] = [
  { k: 'clientes', rot: 'Clientes' }, { k: 'servicos', rot: 'Serviços' }, { k: 'membros', rot: 'Equipe' },
]
const PERIODOS = [30, 90, 180, 365]

const COLS: { k: keyof Linha; rot: string; chave: string; tipo: 'rs' | 'pct' | 'num' | 'h'; destaque?: boolean }[] = [
  { k: 'jobs', rot: 'Jobs', chave: 'pm.benchmark.dimensao', tipo: 'num' },
  { k: 'receita', rot: 'Receita', chave: 'pm.benchmark.receita_hora', tipo: 'rs' },
  { k: 'margem_pct', rot: 'Margem', chave: 'pm.benchmark.margem', tipo: 'pct', destaque: true },
  { k: 'receita_hora', rot: 'R$/hora', chave: 'pm.benchmark.receita_hora', tipo: 'rs' },
  { k: 'horas_entrega', rot: 'h/entrega', chave: 'pm.benchmark.horas_entrega', tipo: 'h' },
  { k: 'prazo_pct', rot: 'No prazo', chave: 'pm.benchmark.prazo', tipo: 'pct' },
  { k: 'retrabalho', rot: 'Retrabalho', chave: 'pm.benchmark.retrabalho', tipo: 'num' },
]

const brl = (n: number) => n >= 1000 ? `R$${(n / 1000).toFixed(1).replace('.', ',')}k` : `R$${Math.round(n)}`
function fmt(v: number | null, tipo: 'rs' | 'pct' | 'num' | 'h'): string {
  if (v == null) return '—'
  if (tipo === 'rs') return brl(v)
  if (tipo === 'pct') return `${v}%`
  if (tipo === 'h') return `${v}h`
  return String(v)
}
function corMargem(v: number | null): string {
  if (v == null) return TEXTM
  if (v >= 50) return VERDE
  if (v >= 25) return AMBAR
  return VERMELHO
}

export default function BenchmarkPage() {
  const { companyIds } = useCompanyIds()
  const [dias, setDias] = useState(90)
  const [dim, setDim] = useState<Dim>('clientes')
  const [resp, setResp] = useState<Resp | null>(null)
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    if (!companyIds.length) { setLoading(false); return }
    setLoading(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_pm_benchmark', { p_company_ids: companyIds, p_dias: dias })
    if (error) { setErro(erroAmigavel(error, 'Não foi possível carregar o benchmark. Tente de novo.')); setResp(null) } else { setResp((data ?? {}) as Resp) }
    setLoading(false)
  }, [companyIds, dias])
  useEffect(() => { void carregar() }, [carregar])

  const linhas = useMemo<Linha[]>(() => (resp?.[dim] as Linha[] | undefined) ?? [], [resp, dim])
  const media = resp?.media ?? null
  const melhorId = linhas[0]?.id ?? null
  const piorId = linhas.length > 1 ? linhas[linhas.length - 1].id : null

  if (!companyIds.length) {
    return (
      <PaginaPremium titulo="Benchmark interno" subtitulo="Compare clientes, serviços e equipe pela mesma régua." ajudaChave="pm.benchmark.tela">
        <EstadoVazio titulo="Selecione uma empresa" descricao="Escolha uma empresa no topo para comparar o desempenho da agência." />
      </PaginaPremium>
    )
  }

  return (
    <PaginaPremium
      titulo="Benchmark interno"
      subtitulo="Compare entre si os seus clientes, serviços e a equipe pela mesma régua. A referência é a média da sua agência — quem está acima rende mais, quem está abaixo pede atenção. Sem comparação com o mercado externo (fase futura)."
      ajudaChave="pm.benchmark.tela"
    >
      {/* Controles: período + dimensão */}
      <div className="flex flex-wrap items-center" style={{ gap: 'var(--ps-space-3)', marginBottom: 'var(--ps-space-3)' }}>
        <div className="flex items-center">
          <span style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: TEXTM, marginRight: 4 }}>Período</span>
          <AjudaCampo chave="pm.benchmark.periodo" rota={ROTA} />
          <div className="flex" style={{ gap: 4, marginLeft: 6 }}>
            {PERIODOS.map((p) => (
              <button key={p} onClick={() => setDias(p)} style={chip(dias === p)}>{p}d</button>
            ))}
          </div>
        </div>
        <div className="flex items-center" style={{ marginLeft: 'auto' }}>
          <span style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: TEXTM, marginRight: 4 }}>Comparar por</span>
          <AjudaCampo chave="pm.benchmark.dimensao" rota={ROTA} />
          <div className="flex" style={{ gap: 4, marginLeft: 6 }}>
            {DIMS.map((d) => (
              <button key={d.k} onClick={() => setDim(d.k)} style={chip(dim === d.k)}>{d.rot}</button>
            ))}
          </div>
        </div>
      </div>

      {/* Média da agência (referência) */}
      {media && (
        <section style={{ background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-cartao)', padding: '12px 16px', marginBottom: 'var(--ps-space-3)' }}>
          <div className="flex items-center" style={{ marginBottom: 8 }}>
            <span style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 700 }}>Média da agência</span>
            <AjudaCampo chave="pm.benchmark.media" rota={ROTA} />
            <span style={{ marginLeft: 'auto', fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>{media.jobs} jobs no período</span>
          </div>
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8 }}>
            <Kpi rot="Margem" val={fmt(media.margem_pct, 'pct')} cor={corMargem(media.margem_pct)} />
            <Kpi rot="R$/hora" val={fmt(media.receita_hora, 'rs')} />
            <Kpi rot="h/entrega" val={fmt(media.horas_entrega, 'h')} />
            <Kpi rot="No prazo" val={fmt(media.prazo_pct, 'pct')} />
            <Kpi rot="Retrabalho" val={fmt(media.retrabalho, 'num')} />
          </div>
        </section>
      )}

      {/* Ranking */}
      <section style={{ background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-cartao)', overflow: 'hidden' }}>
        {loading ? <div style={{ padding: 'var(--ps-space-6)', textAlign: 'center', color: TEXTM }}>Carregando…</div>
          : erro ? <ErroAmigavel titulo="Não foi possível carregar o benchmark" descricao={erro} aoTentar={() => void carregar()} />
          : !linhas.length ? <div style={{ padding: 'var(--ps-space-6)' }}><EstadoVazio titulo="Sem jobs neste período" descricao="Troque o período acima para comparar os jobs de outro intervalo." /></div>
          : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--ps-fs-sm)', minWidth: 620 }}>
                <thead>
                  <tr style={{ background: 'var(--ps-fundo)', textAlign: 'left' }}>
                    <th style={{ ...th, position: 'sticky', left: 0, background: 'var(--ps-fundo)' }}>{DIMS.find((d) => d.k === dim)?.rot.replace(/s$/, '')}</th>
                    {COLS.map((c) => (
                      <th key={c.k} style={{ ...th, textAlign: 'right' }}>
                        <span className="inline-flex items-center">{c.rot}<AjudaCampo chave={c.chave} rota={ROTA} alinhar="fim" /></span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {linhas.map((l) => {
                    const melhor = l.id != null && l.id === melhorId
                    const pior = l.id != null && l.id === piorId
                    return (
                      <tr key={l.id ?? l.nome} style={{ borderTop: '1px solid var(--ps-fundo)', background: melhor ? 'color-mix(in srgb, var(--ps-verde) 6%, transparent)' : pior ? 'color-mix(in srgb, var(--ps-vermelho) 6%, transparent)' : 'var(--ps-superficie)' }}>
                        <td style={{ ...td, position: 'sticky', left: 0, background: 'inherit', fontWeight: 700 }}>
                          <span className="inline-flex items-center" style={{ gap: 4 }}>
                            {melhor && <Trophy size={14} strokeWidth={1.75} aria-label="Melhor do período" style={{ color: VERDE }} />}
                            {pior && <AlertTriangle size={14} strokeWidth={1.75} aria-label="Precisa de atenção" style={{ color: VERMELHO }} />}
                            {l.nome}
                          </span>
                        </td>
                        {COLS.map((c) => {
                          const v = l[c.k] as number | null
                          const cor = c.k === 'margem_pct' ? corMargem(v) : 'var(--ps-texto)'
                          return <td key={c.k} style={{ ...td, textAlign: 'right', color: cor, fontWeight: c.destaque ? 700 : 400 }}>{fmt(v, c.tipo)}</td>
                        })}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
      </section>

      <p style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 'var(--ps-space-3)', fontStyle: 'italic' }}>
        Margem = (receita − custo das horas) ÷ receita. Linhas com margem muito alta e sem custo costumam ser jobs cujas
        horas ainda não foram apontadas. O ranking é ordenado pela margem; toque no &ldquo;?&rdquo; de cada coluna para a fórmula e a fonte.
      </p>
    </PaginaPremium>
  )
}

function Kpi({ rot, val, cor }: { rot: string; val: string; cor?: string }) {
  return (
    <div style={{ border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo)', padding: '8px 10px', background: 'var(--ps-fundo)' }}>
      <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>{rot}</div>
      <div style={{ fontSize: 'var(--ps-fs-md)', fontWeight: 700, color: cor ?? 'var(--ps-texto)' }}>{val}</div>
    </div>
  )
}
function chip(ativo: boolean): CSSProperties {
  return { background: ativo ? 'var(--ps-estrutura)' : 'var(--ps-superficie)', color: ativo ? 'var(--ps-contraste, var(--ps-fundo))' : TEXTM, border: `1px solid ${ativo ? 'var(--ps-estrutura)' : 'var(--ps-borda)'}`, borderRadius: 999, padding: '5px 12px', fontSize: 'var(--ps-fs-xs)', fontWeight: 700, cursor: 'pointer' }
}
const th: CSSProperties = { padding: '10px 12px', fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: TEXTM, textTransform: 'uppercase', letterSpacing: 0.3, whiteSpace: 'nowrap' }
const td: CSSProperties = { padding: '10px 12px', whiteSpace: 'nowrap' }
