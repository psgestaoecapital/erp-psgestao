'use client'

// CUSTO DE FOLHA POR SETOR + TURNOVER (Industrial B2 · BI de Gente).
// Fonte: fn_custo_folha_setor / fn_turnover_periodo (folha_competencia × ind_pessoa,
// security_invoker → escopo por empresa, Pilar 2). 100% agregado, sem nomes.
// RD-51: ⚠️ SEM SETOR e PRÓ-LABORE sempre visíveis (cor neutra), nunca diluídos.
// Competência e custo podem ser CONTROLADOS pelo pai (props comp/competencias/custo): quando o pai
// informa a competência, o seletor interno some — uma única competência manda na tela (RD-52, fonte única).
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Banknote, RefreshCw } from 'lucide-react'
import SeloFrescor from '@/components/comum/SeloFrescor'
import { supabase } from '@/lib/supabase'

// RD-106: cores do design system (tokens --ps-*), sem hex cravado.
const ESP = 'var(--ps-estrutura)'
const BG = 'var(--ps-fundo)'
const GOLD = 'var(--ps-destaque)'
const CREAM = 'color-mix(in srgb, var(--ps-destaque) 10%, var(--ps-superficie))' // trilho da barra (cream claro)
const LINE = 'var(--ps-borda)'
const MUT = 'var(--ps-texto-suave)'
const NEU = 'var(--ps-texto-suave)'    // neutro (SEM SETOR / pró-labore) — não é semáforo
const WHITE = 'var(--ps-superficie)'

const brl = (n: number) => (n ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const inp: React.CSSProperties = { padding: '8px 11px', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura) 25%, transparent)', borderRadius: 6, fontSize: 13, color: ESP, background: WHITE }
const compLabel = (iso: string) => { const [y, m] = iso.slice(0, 7).split('-'); return `${m}/${y}` }

type LinhaCusto = { setor: string; colaboradores: number; custo_total: number; remuneracao_base: number; pct: number }
type Turn = { competencia: string; desligamentos: number; headcount: number; turnover_pct: number; artefato_rebuild: boolean }
const ESPECIAL = (s: string) => s === '⚠️ SEM SETOR' || s.startsWith('PRÓ-LABORE')

export default function CustoFolhaSetor({ companyId, comp: compProp, competencias: compsProp, custo: custoProp }: {
  companyId: string | null
  comp?: string | null            // controlado pelo pai — some o seletor interno
  competencias?: string[]         // controlado pelo pai
  custo?: LinhaCusto[] | null     // controlado pelo pai (mesma fonte da faixa) — evita RPC duplicada
}) {
  const compControlado = compProp !== undefined
  const custoControlado = custoProp !== undefined
  const [competenciasI, setCompetenciasI] = useState<string[]>([])
  const [compI, setCompI] = useState<string | null>(null)
  const [custoI, setCustoI] = useState<LinhaCusto[] | null>(null)
  const [turnover, setTurnover] = useState<Turn[]>([])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)

  const competencias = compControlado ? (compsProp ?? []) : competenciasI
  const comp = compControlado ? (compProp ?? null) : compI
  const custo = custoControlado ? (custoProp ?? null) : custoI

  // competências disponíveis (RLS escopa por empresa) — só quando NÃO é controlado pelo pai
  useEffect(() => {
    if (compControlado || !companyId) return
    void (async () => {
      // 1 linha por competência, agregada no banco (o select solto parava em 1.000 linhas e perdia meses)
      const { data, error } = await supabase.rpc('fn_folha_competencias_resumo', { p_company_id: companyId })
      if (error && error.code !== '42501') { setErro(error.message); setLoading(false); return }
      const uniq = ((data ?? []) as { competencia: string }[]).map((r) => r.competencia)
      setCompetenciasI(uniq)
      setCompI((c) => c ?? uniq[0] ?? null)
      if (uniq.length === 0) setLoading(false)
    })()
  }, [companyId, compControlado])

  const carregar = useCallback(async () => {
    if (!companyId || !comp) { if (custoControlado) setLoading(false); return }
    setLoading(true); setErro(null)
    // custo: usa a fonte do pai (controlado) ou busca a mesma RPC (fn_custo_folha_setor)
    const [c, t] = await Promise.all([
      custoControlado ? Promise.resolve(null) : supabase.rpc('fn_custo_folha_setor', { p_company_id: companyId, p_competencia: comp }),
      Promise.all(competencias.map((k) => supabase.rpc('fn_turnover_periodo', { p_company_id: companyId, p_competencia: k }))),
    ])
    if (c && c.error) { setErro(c.error.message); setCustoI(null); setLoading(false); return }
    if (c) setCustoI((c.data as LinhaCusto[]) ?? [])
    const linhas = t.map((r) => ((r.data as Turn[]) ?? [])[0]).filter(Boolean) as Turn[]
    setTurnover(linhas.sort((a, b) => a.competencia.localeCompare(b.competencia)))
    setLoading(false)
  }, [companyId, comp, competencias, custoControlado])

  useEffect(() => { void carregar() }, [carregar])

  const total = useMemo(() => (custo ?? []).reduce((s, l) => s + Number(l.custo_total), 0), [custo])
  const maxCusto = useMemo(() => Math.max(1, ...(custo ?? []).map((l) => Number(l.custo_total))), [custo])

  if (!companyId) return null

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {/* ═══ Card A · Custo de Folha por Setor ═══ */}
      <section style={{ background: WHITE, border: `0.5px solid ${LINE}`, borderRadius: 12, padding: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 4 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13.5, fontWeight: 700, color: ESP }}>
            <Banknote size={15} aria-hidden /> Custo de Folha por Setor
          </span>
          {comp && <SeloFrescor fonte="folha" competencia={comp} />}
          {/* Seletor só quando NÃO controlado pelo pai (RD-52: uma competência manda na tela toda). */}
          {!compControlado && (
            <select value={comp ?? ''} onChange={(e) => setCompI(e.target.value)} style={{ ...inp, marginLeft: 'auto' }}>
              {competencias.map((k) => <option key={k} value={k}>competência {compLabel(k)}</option>)}
            </select>
          )}
        </div>
        <div style={{ fontSize: 11, color: MUT, marginBottom: 12, fontStyle: 'italic' }}>
          Folha do provedor (folha_competencia) cruzada com o setor de cada matrícula (ind_pessoa). Base do custo: <b>total_geral</b> (com encargos). Pró-labore de sócios e sem-setor ficam separados, nunca diluídos.
        </div>

        {loading || custo === null ? (
          <div style={{ padding: 36, textAlign: 'center', color: MUT, fontSize: 13 }}>Carregando…</div>
        ) : erro ? (
          <div style={{ fontSize: 13, color: 'var(--ps-vermelho)' }}>Não foi possível carregar: {erro}</div>
        ) : custo.length === 0 ? (
          <div style={{ padding: 36, textAlign: 'center', color: MUT, fontSize: 13, border: `1px dashed ${LINE}`, borderRadius: 10 }}>Sem folha para a competência.</div>
        ) : (
          <>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {custo.map((l) => {
                const esp = ESPECIAL(l.setor)
                const cor = esp ? NEU : GOLD
                return (
                  <div key={l.setor} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '4px 0' }}>
                    <span style={{ fontSize: 12.5, fontWeight: esp ? 700 : 600, color: esp ? MUT : ESP, minWidth: 190, maxWidth: 190, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={l.setor}>{l.setor}</span>
                    <div style={{ flex: 1, minWidth: 80, height: 14, background: CREAM, borderRadius: 4, overflow: 'hidden' }}>
                      <div style={{ width: `${Math.max(2, Number(l.custo_total) / maxCusto * 100)}%`, height: '100%', background: cor, borderRadius: 4 }} />
                    </div>
                    <span style={{ fontSize: 12.5, fontWeight: 700, color: ESP, minWidth: 108, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{brl(Number(l.custo_total))}</span>
                    <span style={{ fontSize: 11, color: MUT, minWidth: 42, textAlign: 'right' }}>{Number(l.pct).toFixed(1)}%</span>
                    <span style={{ fontSize: 11, color: MUT, minWidth: 34, textAlign: 'right' }}>{l.colaboradores}p</span>
                  </div>
                )
              })}
            </div>
            <div style={{ borderTop: `1px solid ${LINE}`, marginTop: 10, paddingTop: 8, display: 'flex', justifyContent: 'space-between', fontSize: 12, color: MUT }}>
              <span>Total: <b style={{ color: ESP }}>{brl(total)}</b> · base: total_geral da folha</span>
              <span>{comp ? `competência ${compLabel(comp)}` : ''}</span>
            </div>
          </>
        )}
      </section>

      {/* ═══ Card B · Turnover ═══ */}
      <section style={{ background: WHITE, border: `0.5px solid ${LINE}`, borderRadius: 12, padding: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 4 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13.5, fontWeight: 700, color: ESP }}>
            <RefreshCw size={15} aria-hidden /> Turnover
          </span>
          <SeloFrescor fonte="ind_pessoa" temDados={turnover.length > 0} semDadosTexto="sem base de desligamento" dataAte={turnover.length ? turnover[turnover.length - 1].competencia : null} />
        </div>
        <div style={{ fontSize: 11, color: MUT, marginBottom: 12, fontStyle: 'italic' }}>
          Base: <b>desligamento</b> ÷ headcount da competência (ind_pessoa, sem pró-labore). Não usa "entrada" — admissão pode vir de rebuild da base.
        </div>
        {loading ? (
          <div style={{ padding: 24, textAlign: 'center', color: MUT, fontSize: 13 }}>Carregando…</div>
        ) : turnover.length === 0 ? (
          <div style={{ padding: 24, textAlign: 'center', color: MUT, fontSize: 13, border: `1px dashed ${LINE}`, borderRadius: 10 }}>Sem base de desligamento no período.</div>
        ) : (
          <div style={{ overflowX: 'auto', border: `0.5px solid ${LINE}`, borderRadius: 8 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 420 }}>
              <thead style={{ background: BG }}>
                <tr>
                  <th style={{ textAlign: 'left', padding: '8px 12px', fontSize: 10, fontWeight: 700, textTransform: 'uppercase', color: MUT }}>Competência</th>
                  <th style={{ textAlign: 'right', padding: '8px 12px', fontSize: 10, fontWeight: 700, textTransform: 'uppercase', color: MUT }}>Desligamentos</th>
                  <th style={{ textAlign: 'right', padding: '8px 12px', fontSize: 10, fontWeight: 700, textTransform: 'uppercase', color: MUT }}>Headcount</th>
                  <th style={{ textAlign: 'right', padding: '8px 12px', fontSize: 10, fontWeight: 700, textTransform: 'uppercase', color: MUT }}>Turnover</th>
                </tr>
              </thead>
              <tbody>
                {turnover.map((t) => (
                  <tr key={t.competencia} style={{ borderTop: `0.5px solid ${LINE}` }}>
                    <td style={{ padding: '8px 12px', color: ESP, fontWeight: 600 }}>
                      {compLabel(t.competencia)}{t.artefato_rebuild && <span style={{ color: GOLD }}> *</span>}
                    </td>
                    <td style={{ padding: '8px 12px', textAlign: 'right', color: ESP, fontVariantNumeric: 'tabular-nums' }}>{t.desligamentos}</td>
                    <td style={{ padding: '8px 12px', textAlign: 'right', color: MUT, fontVariantNumeric: 'tabular-nums' }}>{t.headcount}</td>
                    <td style={{ padding: '8px 12px', textAlign: 'right', fontWeight: 700, color: ESP, fontVariantNumeric: 'tabular-nums' }}>{Number(t.turnover_pct).toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {turnover.some((t) => t.artefato_rebuild) && (
          <div style={{ fontSize: 11, color: MUT, marginTop: 8, fontStyle: 'italic' }}>
            <span style={{ color: GOLD, fontWeight: 700 }}>*</span> admissões desse mês vêm do rebuild da base — turnover por <b>entrada</b> é inválido; aqui a base é <b>desligamento</b>, que segue válido.
          </div>
        )}
      </section>
    </div>
  )
}
