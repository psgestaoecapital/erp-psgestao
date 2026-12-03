'use client'

// Indústria › Inteligência › Financeiro › aba "DRE gerencial" (CEO 02/12, spec CODE_MANUAL_dre_industria_granular · DRE-2).
// DRE GERENCIAL (não contábil) montado a partir do ATAK, linha a linha, meses nas colunas. Reutiliza o MOTOR do DRE
// (fn_psgc_dre_horizontal, o mesmo do DRE Consolidado) lendo psgc_dre source 'atak' — NÃO cria um segundo plano de contas.
// Esta primeira fatia (DRE-2 · grade): grade mês × linha + regime competência/caixa + total. O drill até o dia e até a
// nota/item, a variação de estoque e os indicadores (ponto de equilíbrio) entram nas fatias DRE-2b/DRE-3/DRE-4.
// Restrito à direção (a porta fn_psgc_dre_horizontal decide). Celular e notebook.
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { Info } from 'lucide-react'
import { fmtMoedaDre, valorComSinalDre, ehNegativoDre, COR_VALOR_NEGATIVO } from '@/lib/formatoMoedaDre'

const C = { esp: '#3D2314', off: '#FAF7F2', gold: '#C8941A', bd: '#E7DED3', m: '#6B5D4F', ok: '#1a8f63', warn: '#b07a12', creme: '#F2EBDF', bg2: '#F0ECE3' }
const ROTA = '/dashboard/inteligencia/financeiro'
const REGIMES = [{ k: 'competencia', rot: 'Competência' }, { k: 'caixa', rot: 'Caixa' }] as const

type Coluna = { ym: string; label: string; projecao?: boolean }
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
                      return (
                        <td key={c.ym} style={{ ...td, fontWeight: bold ? 700 : 400, color: disp != null && ehNegativoDre(disp) ? COR_VALOR_NEGATIVO : C.esp }}>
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
          Valores em reais; deduções, custos e despesas já com sinal; resultados negativos em vermelho. {d?.empresas} CNPJ(s) · {regime === 'caixa' ? 'caixa' : 'competência'}.
        </p>
      )}
    </div>
  )
}
