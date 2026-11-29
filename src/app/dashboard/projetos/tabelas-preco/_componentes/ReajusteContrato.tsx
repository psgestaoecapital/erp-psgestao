'use client'

// Hub · Tabela de preço (tela 329) — GAP 1 do PDCA: REAJUSTE POR ÍNDICE e VERSÕES com diferença visível.
// Reajusta todas as faixas do contrato por um índice econômico (IGP-M, INCC, IPCA…) ou por um percentual à mão,
// gravando uma versão com o antes/depois de cada faixa (diff visível). O histórico aparece para quem só consulta;
// aplicar o reajuste fica com quem pode gravar. Regra no banco (fn_tabela_preco_reajustar / fn_tabela_preco_versoes).
import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { parseNumBR } from '@/lib/num'

const ESP = '#3D2314', GOLD = '#C8941A', LINE = '#E7DECF', MUT = 'rgba(61,35,20,0.55)', OKV = '#0F7B3B', VERM = '#B91C1C'
const fmtPreco = (v: number) => `R$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const fmtData = (d: string | null) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('pt-BR') : '—')
const fmtComp = (d: string | null) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('pt-BR', { month: '2-digit', year: 'numeric' }) : '—')

type ItemDiff = { servico_ref: string; servico_nome: string; faixa_de: number | null; faixa_ate: number | null; preco_antigo: number; preco_novo: number }
type Versao = { id: string; versao: number; indice: string | null; competencia_base: string | null; competencia_novo: string | null; percentual: number; motivo: string | null; vigencia_inicio: string; itens_afetados: number; criado_em: string; itens: ItemDiff[] }

export function ReajusteContrato({ tabelaId, companyId, podeGravar, onAplicado }: { tabelaId: string; companyId: string; podeGravar: boolean; onAplicado: () => void }) {
  const [versoes, setVersoes] = useState<Versao[]>([])
  const [indices, setIndices] = useState<string[]>([])
  const [abrir, setAbrir] = useState(false)
  const [aberta, setAberta] = useState<string | null>(null)
  const [msg, setMsg] = useState('')
  const [erro, setErro] = useState(false)
  const [salvando, setSalvando] = useState(false)
  // modo: 'indice' usa a série econômica (duas competências); 'manual' usa o % digitado
  const [modo, setModo] = useState<'indice' | 'manual'>('indice')
  const [fm, setFm] = useState({ indice: '', base: '', novo: '', pct: '', motivo: '', vig: '' })
  const setF = (k: keyof typeof fm, v: string) => setFm(f => ({ ...f, [k]: v }))

  const carregarVersoes = useCallback(async () => {
    const { data } = await supabase.rpc('fn_tabela_preco_versoes', { p_tabela_id: tabelaId })
    setVersoes((Array.isArray(data) ? data : []) as Versao[])
  }, [tabelaId])

  useEffect(() => { carregarVersoes() }, [carregarVersoes])
  useEffect(() => {
    // índices já lançados na empresa (série econômica) para o seletor
    supabase.from('indice_economico_serie').select('indice').eq('company_id', companyId).is('deleted_at', null)
      .then(({ data }) => {
        const us = [...new Set(((data ?? []) as { indice: string }[]).map(x => x.indice))].sort()
        setIndices(us)
        setModo(us.length ? 'indice' : 'manual')
      })
  }, [companyId])

  // input month (YYYY-MM) → 1º dia do mês (date), que é o formato da competência na série
  const compDate = (ym: string) => (ym && /^\d{4}-\d{2}$/.test(ym) ? `${ym}-01` : null)

  const aplicar = async () => {
    setMsg(''); setErro(false)
    const args: Record<string, unknown> = { p_tabela_id: tabelaId, p_motivo: fm.motivo || null, p_vigencia_inicio: fm.vig || null }
    if (modo === 'indice') {
      args.p_indice = fm.indice
      args.p_competencia_base = compDate(fm.base)
      args.p_competencia_novo = compDate(fm.novo)
    } else {
      args.p_percentual = parseNumBR(fm.pct)
    }
    setSalvando(true)
    const { data, error } = await supabase.rpc('fn_tabela_preco_reajustar', args)
    setSalvando(false)
    if (error || (data && (data as { ok?: boolean }).ok === false)) {
      setErro(true); setMsg(erroAmigavel(error, 'Não foi possível aplicar o reajuste. Confira o índice/competências ou o percentual.')); return
    }
    const d = data as { versao?: number; percentual?: number; itens?: number }
    setMsg(`Reajuste aplicado: versão ${d.versao}, ${d.percentual}% em ${d.itens} faixa(s).`)
    setFm({ indice: fm.indice, base: '', novo: '', pct: '', motivo: '', vig: '' })
    setAbrir(false)
    await carregarVersoes()
    onAplicado()
  }

  const podeAplicar = useMemo(() => {
    if (salvando) return false
    if (modo === 'indice') return !!fm.indice && !!compDate(fm.base) && !!compDate(fm.novo)
    return parseNumBR(fm.pct) != null
  }, [modo, fm, salvando])

  const campo: React.CSSProperties = { display: 'block', width: '100%', padding: 10, border: `1px solid ${LINE}`, borderRadius: 8, fontSize: 15, background: '#fff', color: ESP }
  const rot: React.CSSProperties = { fontSize: 13, color: MUT, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }
  const variacao = (v: Versao) => `${v.percentual > 0 ? '+' : ''}${Number(v.percentual).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`

  return (
    <section data-testid="tp-reajuste" style={{ background: '#fff', border: `1px solid ${LINE}`, borderRadius: 12, padding: 16, marginTop: 16 }}>
      <h2 style={{ fontSize: 17, margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: 6 }}>
        Reajuste e versões do contrato <AjudaCampo chave="hub.tabela_preco.reajuste" />
      </h2>
      <p style={{ fontSize: 13, color: MUT, margin: '0 0 12px' }}>
        Atualize o preço de todas as faixas por um índice (IGP-M, INCC…) ou um percentual; cada reajuste vira uma versão com o antes/depois. Nenhuma faixa é apagada.
      </p>

      {podeGravar && (
        <div style={{ marginBottom: 14 }}>
          <button type="button" data-testid="tp-reajuste-abrir" onClick={() => { setAbrir(v => !v); setMsg('') }}
            style={{ minHeight: 44, padding: '0 18px', fontWeight: 700, background: abrir ? '#fff' : GOLD, color: abrir ? ESP : '#fff', border: abrir ? `1px solid ${GOLD}` : 'none', borderRadius: 8, cursor: 'pointer' }}>
            {abrir ? 'Cancelar' : 'Reajustar contrato'}
          </button>
          {abrir && (
            <div data-testid="tp-reajuste-form" style={{ display: 'grid', gap: 12, marginTop: 12, borderTop: `1px solid ${LINE}`, paddingTop: 12 }}>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 14, cursor: 'pointer' }}>
                  <input type="radio" name="tp-modo" data-testid="tp-reajuste-modo-indice" checked={modo === 'indice'} onChange={() => setModo('indice')} disabled={!indices.length} /> Por índice
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 14, cursor: 'pointer' }}>
                  <input type="radio" name="tp-modo" data-testid="tp-reajuste-modo-manual" checked={modo === 'manual'} onChange={() => setModo('manual')} /> Percentual à mão
                </label>
              </div>
              {modo === 'indice' ? (
                <>
                  <label><span style={rot}>Índice <AjudaCampo chave="hub.tabela_preco.reajuste_indice" /></span>
                    <select data-testid="tp-reajuste-indice" style={campo} value={fm.indice} onChange={e => setF('indice', e.target.value)}>
                      <option value="">Escolha o índice…</option>
                      {indices.map(i => <option key={i} value={i}>{i}</option>)}
                    </select></label>
                  {!indices.length && <p style={{ fontSize: 13, color: MUT, margin: 0 }}>Nenhum índice econômico lançado nesta empresa. Use o percentual à mão ou cadastre a série do índice.</p>}
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <label style={{ flex: '1 1 140px' }}><span style={rot}>Competência base <AjudaCampo chave="hub.tabela_preco.reajuste_competencia_base" /></span>
                      <input type="month" data-testid="tp-reajuste-base" style={campo} value={fm.base} onChange={e => setF('base', e.target.value)} /></label>
                    <label style={{ flex: '1 1 140px' }}><span style={rot}>Competência nova <AjudaCampo chave="hub.tabela_preco.reajuste_competencia_novo" /></span>
                      <input type="month" data-testid="tp-reajuste-novo" style={campo} value={fm.novo} onChange={e => setF('novo', e.target.value)} /></label>
                  </div>
                </>
              ) : (
                <label><span style={rot}>Percentual (%) <AjudaCampo chave="hub.tabela_preco.reajuste_percentual" /></span>
                  <input data-testid="tp-reajuste-pct" inputMode="decimal" style={campo} value={fm.pct} onChange={e => setF('pct', e.target.value)} placeholder="7,5 para +7,5%" /></label>
              )}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <label style={{ flex: '2 1 200px' }}><span style={rot}>Motivo <AjudaCampo chave="hub.tabela_preco.reajuste_motivo" /></span>
                  <input data-testid="tp-reajuste-motivo" style={campo} value={fm.motivo} onChange={e => setF('motivo', e.target.value)} placeholder="Reajuste anual IGP-M, cláusula 7ª" /></label>
                <label style={{ flex: '1 1 140px' }}><span style={rot}>Vigência a partir de <AjudaCampo chave="hub.tabela_preco.reajuste_vigencia" /></span>
                  <input type="date" data-testid="tp-reajuste-vig" style={campo} value={fm.vig} onChange={e => setF('vig', e.target.value)} /></label>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button type="button" data-testid="tp-reajuste-aplicar" onClick={aplicar} disabled={!podeAplicar}
                  style={{ minHeight: 44, padding: '0 18px', fontWeight: 700, background: podeAplicar ? GOLD : '#E7DECF', color: podeAplicar ? '#fff' : MUT, border: 'none', borderRadius: 8, cursor: podeAplicar ? 'pointer' : 'not-allowed' }}>
                  {salvando ? 'Aplicando…' : 'Aplicar reajuste'}
                </button>
                <AjudaCampo chave="hub.tabela_preco.reajuste_aplicar" />
              </div>
            </div>
          )}
        </div>
      )}

      {msg && <p role="status" data-testid="tp-reajuste-msg" style={{ margin: '0 0 12px', fontSize: 14, color: erro ? VERM : OKV, fontWeight: 600 }}>{msg}</p>}

      <div style={{ borderTop: `1px solid ${LINE}`, paddingTop: 12 }}>
        <div style={{ ...rot, marginBottom: 8 }}>Histórico de versões <AjudaCampo chave="hub.tabela_preco.versoes" /></div>
        {versoes.length === 0 ? (
          <p data-testid="tp-versoes-vazio" style={{ fontSize: 13, color: MUT, margin: 0 }}>
            Ainda sem reajuste. {podeGravar ? 'Quando aplicar o primeiro, a versão com o antes/depois aparece aqui.' : 'O histórico de reajustes do contrato aparece aqui quando houver.'}
          </p>
        ) : (
          <div style={{ display: 'grid', gap: 8 }} data-testid="tp-versoes-lista">
            {versoes.map(v => (
              <div key={v.id} data-testid="tp-versao" style={{ border: `1px solid ${LINE}`, borderRadius: 10, padding: 10 }}>
                <button type="button" data-testid="tp-versao-cabecalho" onClick={() => setAberta(a => (a === v.id ? null : v.id))}
                  style={{ width: '100%', background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left', color: ESP, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 14 }}>
                  <span style={{ fontWeight: 700 }}>{aberta === v.id ? '▾' : '▸'} Versão {v.versao}</span>
                  <span style={{ fontWeight: 700, color: v.percentual >= 0 ? OKV : VERM }}>{variacao(v)}</span>
                  <span style={{ color: MUT }}>
                    {v.indice ? `${v.indice} (${fmtComp(v.competencia_base)} → ${fmtComp(v.competencia_novo)})` : 'percentual à mão'} · {v.itens_afetados} faixa(s) · vigência {fmtData(v.vigencia_inicio)}
                  </span>
                </button>
                {v.motivo && <div style={{ fontSize: 13, color: MUT, marginTop: 4 }}>{v.motivo}</div>}
                {aberta === v.id && (
                  <div style={{ overflowX: 'auto', marginTop: 8 }}>
                    <table data-testid="tp-versao-diff" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                      <thead><tr style={{ textAlign: 'left', color: MUT }}>
                        <th style={{ padding: '4px 6px' }}>Serviço</th><th style={{ padding: '4px 6px' }}>Faixa</th>
                        <th style={{ padding: '4px 6px', textAlign: 'right' }}>Antes</th><th style={{ padding: '4px 6px', textAlign: 'right' }}>Depois</th>
                      </tr></thead>
                      <tbody>
                        {v.itens.map((it, idx) => (
                          <tr key={idx} style={{ borderTop: `1px solid ${LINE}` }}>
                            <td style={{ padding: '4px 6px' }}>{it.servico_nome}</td>
                            <td style={{ padding: '4px 6px', whiteSpace: 'nowrap' }}>{it.faixa_de ?? 0}–{it.faixa_ate ?? 'em diante'}</td>
                            <td style={{ padding: '4px 6px', textAlign: 'right', color: MUT, textDecoration: 'line-through' }}>{fmtPreco(Number(it.preco_antigo))}</td>
                            <td style={{ padding: '4px 6px', textAlign: 'right', fontWeight: 700 }}>{fmtPreco(Number(it.preco_novo))}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  )
}
