'use client'

// Indústria › Inteligência › Financeiro › aba "DRE gerencial" (CEO 02/12, spec CODE_MANUAL_dre_industria_granular · DRE-2).
// DRE GERENCIAL (não contábil) montado a partir do ATAK, linha a linha, meses nas colunas. Reutiliza o MOTOR do DRE
// (fn_psgc_dre_horizontal, o mesmo do DRE Consolidado) lendo psgc_dre source 'atak' — NÃO cria um segundo plano de contas.
// DRE-2 · grade: grade mês × linha + regime competência/caixa + total.
// DRE-2b · drill: clicar no valor de uma CONTA num mês abre o painel lateral "De onde vem este valor"
//   (fn_ind_dre_fato_drill), agrupável por fornecedor/produto/centro de custo/documento, com % e nº de lançamentos.
// O drill até o dia, a nota/item, a variação de estoque e os indicadores (ponto de equilíbrio) entram em DRE-2c/3/4.
// Restrito à direção (a porta fn_psgc_dre_horizontal decide). Celular e notebook.
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { Info } from 'lucide-react'
import { fmtMoedaDre, valorComSinalDre, ehNegativoDre, COR_VALOR_NEGATIVO } from '@/lib/formatoMoedaDre'

const C = { esp: '#3D2314', off: '#FAF7F2', gold: '#C8941A', bd: '#E7DED3', m: '#6B5D4F', ok: '#1a8f63', warn: '#b07a12', creme: '#F2EBDF', bg2: '#F0ECE3' }
const ROTA = '/dashboard/inteligencia/financeiro'
const REGIMES = [{ k: 'competencia', rot: 'Competência' }, { k: 'caixa', rot: 'Caixa' }] as const

type Coluna = { ym: string; label: string; ano?: number; mes?: number; projecao?: boolean }
type Linha = {
  ordem: number
  kind: 'grupo' | 'conta' | 'resultado' | 'fluxo'
  codigo: string
  nome: string
  grupo_ref?: string
  sinal: '+' | '-' | '±' | '='
  nivel: number
  colapsavel: boolean
  valores_mes?: Record<string, number>
}
type Resp = { ok?: boolean; erro?: string; regime: string; empresas: number; meses: Coluna[]; linhas: Linha[] }

// DRE-2b · drill "De onde vem este valor": clica numa conta de um mês e desce ao fornecedor/produto/centro/documento.
type DrillGrupo = { rotulo: string; valor: number; itens: number }
type DrillResp = { status?: string; conta?: string; agrupar?: string; grupos?: DrillGrupo[] }
type DrillCtx = { conta: string; nome: string; ano: number; mes: number; label: string; total: number }
const AGRUPAR = [
  { k: 'fornecedor', rot: 'Fornecedor' },
  { k: 'produto', rot: 'Produto' },
  { k: 'centro_custo', rot: 'Centro de custo' },
  { k: 'documento', rot: 'Documento' },
] as const
type AgruparK = (typeof AGRUPAR)[number]['k']

const pill = (on: boolean): CSSProperties => ({ font: 'inherit', fontSize: 'var(--ps-fs-sm, 14px)', padding: '7px 12px', borderRadius: 999, cursor: 'pointer', border: `1px solid ${on ? C.esp : C.bd}`, background: on ? C.esp : '#fff', color: on ? '#fff' : C.esp })
const th: CSSProperties = { position: 'sticky', top: 0, background: C.creme, textAlign: 'right', fontWeight: 600, color: C.m, padding: '8px 10px', borderBottom: `1px solid ${C.bd}`, whiteSpace: 'nowrap', fontSize: 'var(--ps-fs-xs, 12px)' }
const td: CSSProperties = { textAlign: 'right', padding: '7px 10px', borderBottom: `1px solid ${C.bg2}`, whiteSpace: 'nowrap', fontSize: 'var(--ps-fs-sm, 14px)', fontVariantNumeric: 'tabular-nums' }

export default function DreGerencialIndustria({ companyIds, empresaNome }: { companyIds: string[]; empresaNome: string }) {
  const anoAtual = useMemo(() => new Date().getFullYear(), [])
  const [ano, setAno] = useState<number>(anoAtual)
  const [regime, setRegime] = useState<'competencia' | 'caixa'>('competencia')
  const [d, setD] = useState<Resp | null>(null)
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  const seq = useRef(0)
  const carregar = useCallback(async () => {
    if (!companyIds.length) return
    const minha = ++seq.current
    setCarregando(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_psgc_dre_horizontal', {
      p_company_ids: companyIds, p_mes_ini: `${ano}-01-01`, p_mes_fim: `${ano}-12-01`, p_regime: regime,
    })
    if (minha !== seq.current) return
    setCarregando(false)
    const r = data as Resp | null
    if (error) { setErro('Não foi possível carregar o DRE gerencial. Tente novamente.'); setD(null); return }
    if (!r || r.ok === false) { setErro(r?.erro ?? 'Sem acesso ao DRE gerencial.'); setD(null); return }
    setD(r)
  }, [companyIds, ano, regime])
  useEffect(() => { void carregar() }, [carregar])

  const colunas = useMemo(() => d?.meses ?? [], [d])
  const linhas = useMemo(() => d?.linhas ?? [], [d])
  const totalLinha = useCallback((l: Linha) => colunas.reduce((s, c) => s + (l.valores_mes?.[c.ym] ?? 0), 0), [colunas])
  const vazio = !!d && linhas.length === 0

  // DRE-2b · drill
  const [drill, setDrill] = useState<DrillCtx | null>(null)
  const [agrupar, setAgrupar] = useState<AgruparK>('fornecedor')
  const [drillGrupos, setDrillGrupos] = useState<DrillGrupo[] | null>(null)
  const [drillCarregando, setDrillCarregando] = useState(false)
  const [drillErro, setDrillErro] = useState<string | null>(null)
  const drillSeq = useRef(0)

  const carregarDrill = useCallback(async (ctx: DrillCtx, ag: AgruparK) => {
    if (!companyIds.length) return
    const minha = ++drillSeq.current
    setDrillCarregando(true); setDrillErro(null)
    const resultados = await Promise.all(companyIds.map((cid) =>
      supabase.rpc('fn_ind_dre_fato_drill', { p_company_id: cid, p_ano: ctx.ano, p_mes: ctx.mes, p_conta: ctx.conta, p_agrupar: ag }),
    ))
    if (minha !== drillSeq.current) return
    setDrillCarregando(false)
    if (resultados.some((r) => r.error)) { setDrillErro('Não foi possível detalhar esta conta. Tente novamente.'); setDrillGrupos(null); return }
    // Soma os grupos (mesmo rótulo) entre os CNPJs do grupo, maior valor primeiro.
    const acc = new Map<string, DrillGrupo>()
    for (const r of resultados) {
      for (const g of ((r.data as DrillResp | null)?.grupos ?? [])) {
        const at = acc.get(g.rotulo)
        if (at) { at.valor += g.valor; at.itens += g.itens } else acc.set(g.rotulo, { ...g })
      }
    }
    setDrillGrupos([...acc.values()].sort((a, b) => b.valor - a.valor))
  }, [companyIds])

  const abrirDrill = useCallback((l: Linha, c: Coluna, v: number) => {
    if (l.kind !== 'conta' || c.ano == null || c.mes == null) return
    const ctx: DrillCtx = { conta: l.codigo, nome: l.nome, ano: c.ano, mes: c.mes, label: c.label, total: Math.abs(v) }
    setAgrupar('fornecedor'); setDrill(ctx); setDrillGrupos(null)
    void carregarDrill(ctx, 'fornecedor')
  }, [carregarDrill])

  const trocarAgrupar = useCallback((ag: AgruparK) => {
    setAgrupar(ag); setDrillGrupos(null)
    if (drill) void carregarDrill(drill, ag)
  }, [drill, carregarDrill])

  const somaDrill = useMemo(() => (drillGrupos ?? []).reduce((s, g) => s + g.valor, 0), [drillGrupos])

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div style={{ background: '#fff', border: `1px solid ${C.bd}`, borderRadius: 14, padding: 16, display: 'flex', flexWrap: 'wrap', gap: '10px 22px', alignItems: 'end' }}>
        <div style={{ display: 'grid', gap: 2 }}>
          <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: C.m, display: 'flex', alignItems: 'center', gap: 4 }}>Visão<AjudaCampo chave="ind.dre_ger.regime" rota={ROTA} /></span>
          <div role="group" aria-label="Visão" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {REGIMES.map((x) => <button key={x.k} type="button" onClick={() => setRegime(x.k)} aria-pressed={regime === x.k} style={pill(regime === x.k)}>{x.rot}</button>)}
          </div>
        </div>
        <div style={{ display: 'grid', gap: 2 }}>
          <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: C.m, display: 'flex', alignItems: 'center', gap: 4 }}>Ano<AjudaCampo chave="ind.dre_ger.periodo" rota={ROTA} /></span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button type="button" onClick={() => setAno((a) => Math.max(2024, a - 1))} aria-label="Ano anterior" style={pill(false)}>◂</button>
            <span style={{ fontSize: 'var(--ps-fs-base, 16px)', fontWeight: 600, minWidth: 52, textAlign: 'center' }}>{ano}</span>
            <button type="button" onClick={() => setAno((a) => Math.min(anoAtual, a + 1))} aria-label="Próximo ano" style={pill(false)}>▸</button>
          </div>
        </div>
        <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: C.m, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <Info size={13} strokeWidth={1.5} /> Gerencial, não contábil — montado a partir do ATAK. O oficial é o DRE da Gestão Empresarial.
        </span>
        {carregando && <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: C.m }}>atualizando…</span>}
      </div>

      {erro && <div role="alert" style={{ background: '#fff', border: `1px solid #C0392B`, color: '#C0392B', borderRadius: 14, padding: 16, fontSize: 'var(--ps-fs-sm, 14px)' }}>{erro}</div>}

      {vazio && (
        <div style={{ background: '#fff', border: `1px solid ${C.bd}`, borderLeft: `5px solid ${C.warn}`, borderRadius: 14, padding: 16, display: 'grid', gap: 6 }}>
          <div style={{ fontSize: 'var(--ps-fs-base, 16px)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 4 }}>Ainda sem DRE gerencial para {empresaNome} em {ano}<AjudaCampo chave="ind.dre_ger.grade" rota={ROTA} /></div>
          <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: C.m }}>
            O DRE gerencial é montado a partir das notas e títulos do ATAK (receita, custos, folha). Os números deste ano ainda não foram
            carregados para o painel. Peça à direção para carregar o DRE gerencial do período; assim que carregar, a grade aparece aqui, mês a mês.
          </div>
        </div>
      )}

      {!vazio && linhas.length > 0 && (
        <div style={{ overflowX: 'auto', border: `1px solid ${C.bd}`, borderRadius: 14, background: '#fff' }}>
          <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 720 }}>
            <thead>
              <tr>
                <th style={{ ...th, textAlign: 'left', left: 0, position: 'sticky', zIndex: 3 }}>
                  Conta<AjudaCampo chave="ind.dre_ger.grade" rota={ROTA} />
                </th>
                {colunas.map((c) => <th key={c.ym} style={th}>{c.label}</th>)}
                <th style={{ ...th, right: 0, position: 'sticky', borderLeft: `2px solid ${C.bd}`, zIndex: 3 }}>Total</th>
              </tr>
            </thead>
            <tbody>
              {linhas.map((l) => {
                const bold = l.kind === 'resultado' || l.kind === 'grupo'
                const tot = totalLinha(l)
                const totDisp = valorComSinalDre(tot, l.sinal)
                return (
                  <tr key={`${l.kind}-${l.codigo}-${l.ordem}`} style={{ background: l.kind === 'resultado' ? '#FBF7EF' : '#fff' }}>
                    <td style={{ ...td, textAlign: 'left', whiteSpace: 'normal', position: 'sticky', left: 0, background: l.kind === 'resultado' ? '#FBF7EF' : '#fff', paddingLeft: 12 + l.nivel * 18, fontWeight: bold ? 700 : 500, color: C.esp, zIndex: 1 }}>{l.nome}</td>
                    {colunas.map((c) => {
                      const v = l.valores_mes?.[c.ym]
                      const disp = v != null ? valorComSinalDre(v, l.sinal) : null
                      const drilavel = l.kind === 'conta' && v != null && v !== 0 && c.ano != null && c.mes != null
                      return (
                        <td
                          key={c.ym}
                          onClick={drilavel ? () => abrirDrill(l, c, v as number) : undefined}
                          onKeyDown={drilavel ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrirDrill(l, c, v as number) } } : undefined}
                          role={drilavel ? 'button' : undefined}
                          tabIndex={drilavel ? 0 : undefined}
                          title={drilavel ? `De onde vem: ${l.nome} · ${c.label}` : undefined}
                          style={{ ...td, fontWeight: bold ? 700 : 400, color: disp != null && ehNegativoDre(disp) ? COR_VALOR_NEGATIVO : C.esp, cursor: drilavel ? 'pointer' : 'default', textDecoration: drilavel ? 'underline dotted' : undefined, textDecorationColor: drilavel ? C.bd : undefined, textUnderlineOffset: 3 }}
                        >
                          {disp != null ? fmtMoedaDre(disp) : ''}
                        </td>
                      )
                    })}
                    <td style={{ ...td, position: 'sticky', right: 0, borderLeft: `2px solid ${C.bd}`, background: C.creme, fontWeight: 700, color: ehNegativoDre(totDisp) ? COR_VALOR_NEGATIVO : C.esp, zIndex: 1 }}>{fmtMoedaDre(totDisp)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {!vazio && linhas.length > 0 && (
        <p style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: C.m, margin: 0, fontStyle: 'italic' }}>
          Valores em reais; deduções, custos e despesas já com sinal; resultados negativos em vermelho. Clique no valor de um mês de uma conta para ver de onde ele vem. {d?.empresas} CNPJ(s) · {regime === 'caixa' ? 'caixa' : 'competência'}.
        </p>
      )}

      {drill && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`De onde vem este valor: ${drill.nome}`}
          onClick={() => setDrill(null)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(43,30,20,0.38)', display: 'flex', justifyContent: 'flex-end', zIndex: 60 }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ width: 'min(480px, 100%)', height: '100%', background: C.off, borderLeft: `1px solid ${C.bd}`, boxShadow: '-10px 0 30px rgba(43,30,20,0.18)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
          >
            <div style={{ padding: '16px 18px', borderBottom: `1px solid ${C.bd}`, background: '#fff', display: 'grid', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: C.m }}>DRE › {drill.nome} › {drill.label}</span>
                <button type="button" onClick={() => setDrill(null)} aria-label="Fechar" style={{ ...pill(false), padding: '4px 10px', lineHeight: 1 }}>✕</button>
              </div>
              <div style={{ fontSize: 'var(--ps-fs-base, 16px)', fontWeight: 700, color: C.esp, display: 'flex', alignItems: 'center', gap: 4 }}>
                De onde vem este valor<AjudaCampo chave="ind.dre_ger.drill" rota={ROTA} />
              </div>
              <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: C.m }}>Total da conta no mês: <strong style={{ color: C.esp }}>{fmtMoedaDre(drill.total)}</strong></div>
              <div style={{ display: 'grid', gap: 2 }}>
                <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: C.m, display: 'flex', alignItems: 'center', gap: 4 }}>Agrupar por<AjudaCampo chave="ind.dre_ger.drill_agrupar" rota={ROTA} /></span>
                <div role="group" aria-label="Agrupar por" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {AGRUPAR.map((a) => <button key={a.k} type="button" onClick={() => trocarAgrupar(a.k)} aria-pressed={agrupar === a.k} style={pill(agrupar === a.k)}>{a.rot}</button>)}
                </div>
              </div>
            </div>

            <div style={{ flex: 1, overflowY: 'auto', padding: '12px 18px' }}>
              {drillCarregando && <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: C.m }}>carregando…</p>}
              {!drillCarregando && drillErro && <div role="alert" style={{ color: '#C0392B', fontSize: 'var(--ps-fs-sm, 14px)' }}>{drillErro}</div>}
              {!drillCarregando && !drillErro && drillGrupos && drillGrupos.length === 0 && (
                <div style={{ display: 'grid', gap: 4, padding: '8px 0' }}>
                  <strong style={{ color: C.esp, fontSize: 'var(--ps-fs-sm, 14px)' }}>Nenhum lançamento classificado nesta conta neste mês.</strong>
                  <span style={{ color: C.m, fontSize: 'var(--ps-fs-sm, 14px)' }}>Quando o DRE gerencial do período for carregado, os lançamentos da conta aparecem aqui por {AGRUPAR.find((a) => a.k === agrupar)?.rot.toLowerCase()}.</span>
                </div>
              )}
              {!drillCarregando && !drillErro && drillGrupos && drillGrupos.length > 0 && (
                <div style={{ display: 'grid', gap: 2 }}>
                  {drillGrupos.map((g, i) => {
                    const pct = somaDrill > 0 ? (g.valor / somaDrill) * 100 : 0
                    return (
                      <div key={`${g.rotulo}-${i}`} style={{ display: 'grid', gap: 4, padding: '10px 0', borderBottom: `1px solid ${C.bg2}` }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'baseline' }}>
                          <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: C.esp, overflowWrap: 'anywhere' }}>{g.rotulo}</span>
                          <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 700, color: C.esp, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{fmtMoedaDre(g.valor)}</span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <div style={{ flex: 1, height: 6, background: C.bg2, borderRadius: 999, overflow: 'hidden' }}>
                            <div style={{ width: `${Math.max(2, pct)}%`, height: '100%', background: C.gold }} />
                          </div>
                          <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: C.m, whiteSpace: 'nowrap' }}>{pct.toFixed(1)}% · {g.itens} {g.itens === 1 ? 'lançamento' : 'lançamentos'}</span>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
