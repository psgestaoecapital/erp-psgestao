'use client'
// FISCAL · TOTAL DE NOTAS EMITIDAS (pedido da sócia) — relatório de leitura para fechar o mês conforme a conta.
// Fonte única: fn_fiscal_total_emitidas (SECURITY DEFINER, guarda de empresa). Só autorizadas de produção entram no
// total; devoluções, canceladas, rejeitadas e processando aparecem à parte. NFC-e ainda sem fonte de dados.
import React, { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronLeft, FileText, Download } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

const ESP = '#3D2314'; const BG = '#FAF7F2'; const GOLD = '#C8941A'; const LINE = '#E7DECF'; const ESP60 = 'rgba(61,35,20,0.55)'; const OK = '#166534'; const RED = '#B91C1C'; const AMBER = '#92400E'
const brl = (n: number | null | undefined) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(n) || 0)
const dataBR = (s: string | null) => (s ? new Date(s + 'T12:00:00').toLocaleDateString('pt-BR') : '—')

type QV = { quantidade: number; valor: number }
type BlocoNfe = { fonte_disponivel: boolean; autorizadas: QV; devolucoes: QV; liquido_apos_devolucoes: number; processando: QV; rejeitada: QV; cancelada: QV }
type BlocoNfse = { fonte_disponivel: boolean; autorizadas: QV & { valor_retencoes: number; valor_iss_retido: number; valor_liquido: number }; processando: QV; rejeitada: QV; cancelada: QV }
type BlocoNfce = { fonte_disponivel: boolean; autorizadas: QV; processando: QV; rejeitada: QV; cancelada: QV }
type Resp = { ok?: boolean; erro?: string; total_emitido?: number; tipos?: { nfe: boolean; nfse: boolean; nfce: boolean }
  nfe?: BlocoNfe; nfse?: BlocoNfse; nfce?: BlocoNfce; por_dia?: Array<{ dia: string; quantidade: number; valor: number }> }
type Tipo = 'nfe' | 'nfse' | 'nfce'

function useCompanyId(): string | null {
  const [id, setId] = useState<string | null>(null)
  useEffect(() => {
    const read = () => { if (typeof window === 'undefined') return null; const v = localStorage.getItem('ps_empresa_sel'); if (!v || v === 'consolidado' || v.startsWith('group_')) return null; return v }
    setId(read()); const t = setInterval(() => { const v = read(); setId((p) => (p === v ? p : v)) }, 800); return () => clearInterval(t)
  }, [])
  return id
}
function iso(d: Date) { return d.toISOString().slice(0, 10) }
function esteMes(): [string, string] { const d = new Date(); return [iso(new Date(d.getFullYear(), d.getMonth(), 1)), iso(new Date(d.getFullYear(), d.getMonth() + 1, 0))] }
function mesAnterior(): [string, string] { const d = new Date(); return [iso(new Date(d.getFullYear(), d.getMonth() - 1, 1)), iso(new Date(d.getFullYear(), d.getMonth(), 0))] }

export default function TotalEmitidasPage() {
  const router = useRouter()
  const companyId = useCompanyId()
  const [[ini0, fim0]] = useState(esteMes)
  const [ini, setIni] = useState(ini0)
  const [fim, setFim] = useState(fim0)
  const [tipos, setTipos] = useState<Tipo[]>(['nfe', 'nfse', 'nfce'])
  const [dados, setDados] = useState<Resp | null>(null)
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  const buscar = useCallback(async () => {
    if (!companyId) { setDados(null); return }
    setCarregando(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_fiscal_total_emitidas', { p_company_id: companyId, p_ini: ini, p_fim: fim, p_tipos: tipos })
    setCarregando(false)
    if (error) { setErro(error.message); return }
    const r = data as Resp | null
    if (r?.ok === false) { setErro(r.erro ?? 'Não foi possível gerar o relatório.'); return }
    setDados(r)
  }, [companyId, ini, fim, tipos])

  useEffect(() => { void buscar() }, [companyId]) // eslint-disable-line react-hooks/exhaustive-deps

  function toggleTipo(t: Tipo) { setTipos((p) => (p.includes(t) ? p.filter((x) => x !== t) : [...p, t])) }

  function exportarCsv() {
    const linhas = dados?.por_dia ?? []
    const csv = ['Dia;Quantidade;Valor', ...linhas.map((l) => `${dataBR(l.dia)};${l.quantidade};${String(l.valor).replace('.', ',')}`)].join('\n')
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' })
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `notas-emitidas_${ini}_a_${fim}.csv`; a.click(); URL.revokeObjectURL(a.href)
  }

  const lbl: CSSProperties = { display: 'flex', alignItems: 'center', fontSize: 11, color: ESP60, fontWeight: 600, marginBottom: 4 }
  const inp: CSSProperties = { minHeight: 42, padding: '8px 10px', border: `1px solid ${LINE}`, borderRadius: 8, fontSize: 14, color: ESP, background: '#fff' }
  const card: CSSProperties = { background: '#fff', border: `1px solid ${LINE}`, borderRadius: 10, padding: 14 }
  const TIPO_LABEL: Record<Tipo, string> = { nfe: 'NF-e', nfse: 'NFS-e', nfce: 'NFC-e' }
  const porDia = useMemo(() => dados?.por_dia ?? [], [dados])

  return (
    <div style={{ minHeight: '100dvh', background: BG, padding: 16, maxWidth: 880, margin: '0 auto' }}>
      <button onClick={() => router.push('/dashboard/fiscal')} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: 'none', border: 'none', color: ESP60, cursor: 'pointer', fontSize: 13, marginBottom: 8 }}>
        <ChevronLeft size={16} /> Fiscal
      </button>
      <h1 style={{ fontSize: 20, fontWeight: 800, color: ESP, margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: 8 }}>
        <FileText size={20} /> Total de notas emitidas
      </h1>
      <p style={{ fontSize: 12.5, color: ESP60, margin: '0 0 16px' }}>
        O valor das notas <b>autorizadas</b> (produção) no período, por tipo, para fechar o mês com a movimentação da conta. Rejeitadas, canceladas, processando, devoluções e homologação ficam à parte.
      </p>

      {!companyId ? (
        <div style={{ ...card, textAlign: 'center', padding: 40, color: ESP60, fontSize: 13 }}>Selecione uma empresa específica no menu superior.</div>
      ) : (
        <>
          <div style={{ ...card, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 14 }}>
            <label style={{ display: 'block' }}><span style={lbl}>De<AjudaCampo chave="fiscal.total.periodo" /></span>
              <input type="date" value={ini} onChange={(e) => setIni(e.target.value)} data-testid="fiscal-de" style={inp} /></label>
            <label style={{ display: 'block' }}><span style={lbl}>Até<AjudaCampo chave="fiscal.total.periodo" /></span>
              <input type="date" value={fim} onChange={(e) => setFim(e.target.value)} data-testid="fiscal-ate" style={inp} /></label>
            <div style={{ display: 'flex', gap: 6 }}>
              <button onClick={() => { const [a, b] = esteMes(); setIni(a); setFim(b) }} style={{ ...inp, cursor: 'pointer', fontSize: 12 }}>Este mês</button>
              <button onClick={() => { const [a, b] = mesAnterior(); setIni(a); setFim(b) }} style={{ ...inp, cursor: 'pointer', fontSize: 12 }}>Mês anterior</button>
            </div>
            <div style={{ display: 'block' }}>
              <span style={lbl}>Tipo de nota<AjudaCampo chave="fiscal.total.tipo" /></span>
              <div style={{ display: 'flex', gap: 6 }}>
                {(['nfe', 'nfse', 'nfce'] as Tipo[]).map((t) => {
                  const on = tipos.includes(t)
                  return <button key={t} onClick={() => toggleTipo(t)} data-testid={`fiscal-tipo-${t}`}
                    style={{ minHeight: 42, padding: '0 12px', borderRadius: 8, border: `1px solid ${on ? GOLD : LINE}`, background: on ? '#FDF7E8' : '#fff', color: on ? ESP : ESP60, fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>{TIPO_LABEL[t]}</button>
                })}
              </div>
            </div>
            <button onClick={() => void buscar()} disabled={carregando} data-testid="fiscal-gerar"
              style={{ minHeight: 42, padding: '0 18px', borderRadius: 8, background: carregando ? LINE : GOLD, color: carregando ? ESP60 : '#fff', border: 'none', fontWeight: 700, cursor: carregando ? 'wait' : 'pointer' }}>
              {carregando ? 'Gerando…' : 'Gerar'}
            </button>
          </div>

          {erro && <div role="alert" style={{ fontSize: 13, color: RED, background: '#FEE2E2', borderRadius: 8, padding: 10, marginBottom: 12 }}>{erro}</div>}

          {dados && (
            <>
              {/* Total principal */}
              <div style={{ ...card, marginBottom: 12, textAlign: 'center', background: '#FFFDF7' }}>
                <div style={{ fontSize: 12, color: ESP60, display: 'inline-flex', alignItems: 'center' }}>Total emitido no período<AjudaCampo chave="fiscal.total.total_emitido" /></div>
                <div style={{ fontSize: 30, fontWeight: 800, color: OK, marginTop: 2 }} data-testid="fiscal-total">{brl(dados.total_emitido)}</div>
                <div style={{ fontSize: 11, color: ESP60 }}>{dataBR(ini)} a {dataBR(fim)} · {tipos.map((t) => TIPO_LABEL[t]).join(' + ') || 'nenhum tipo'}</div>
              </div>

              {/* Por tipo */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12, marginBottom: 12 }}>
                {tipos.includes('nfe') && dados.nfe && (
                  <div style={card} data-testid="fiscal-bloco-nfe">
                    <div style={{ fontWeight: 700, color: ESP, marginBottom: 6 }}>NF-e (produto)</div>
                    <Linha k="Autorizadas" q={dados.nfe.autorizadas.quantidade} v={dados.nfe.autorizadas.valor} forte />
                    <Linha k="Devoluções" q={dados.nfe.devolucoes.quantidade} v={dados.nfe.devolucoes.valor} ajuda="fiscal.total.devolucoes" />
                    <div style={{ fontSize: 12, color: ESP60, borderTop: `1px solid ${LINE}`, marginTop: 6, paddingTop: 6 }}>Líquido após devoluções: <b style={{ color: ESP }}>{brl(dados.nfe.liquido_apos_devolucoes)}</b></div>
                    <NaoAut p={dados.nfe.processando} r={dados.nfe.rejeitada} c={dados.nfe.cancelada} />
                  </div>
                )}
                {tipos.includes('nfse') && dados.nfse && (
                  <div style={card} data-testid="fiscal-bloco-nfse">
                    <div style={{ fontWeight: 700, color: ESP, marginBottom: 6 }}>NFS-e (serviço)</div>
                    <Linha k="Autorizadas (bruto)" q={dados.nfse.autorizadas.quantidade} v={dados.nfse.autorizadas.valor} forte />
                    <div style={{ fontSize: 12, color: ESP60, display: 'flex', alignItems: 'center' }}>Retenções: <b style={{ color: ESP, marginLeft: 4 }}>{brl(dados.nfse.autorizadas.valor_retencoes)}</b><AjudaCampo chave="fiscal.total.nfse_liquido" /></div>
                    <div style={{ fontSize: 12, color: ESP60 }}>Líquido: <b style={{ color: ESP }}>{brl(dados.nfse.autorizadas.valor_liquido)}</b></div>
                    <NaoAut p={dados.nfse.processando} r={dados.nfse.rejeitada} c={dados.nfse.cancelada} />
                  </div>
                )}
                {tipos.includes('nfce') && (
                  <div style={card} data-testid="fiscal-bloco-nfce">
                    <div style={{ fontWeight: 700, color: ESP, marginBottom: 6 }}>NFC-e (cupom)</div>
                    <div style={{ fontSize: 12.5, color: AMBER, background: '#FFF8E1', borderRadius: 8, padding: 8 }}>O ERP ainda não emite NFC-e para esta empresa.</div>
                  </div>
                )}
              </div>

              {/* Por dia + CSV */}
              <div style={card}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <div style={{ fontWeight: 700, color: ESP, display: 'inline-flex', alignItems: 'center' }}>Detalhe por dia<AjudaCampo chave="fiscal.total.por_dia" /></div>
                  <button onClick={exportarCsv} disabled={porDia.length === 0} data-testid="fiscal-csv"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 36, padding: '0 12px', borderRadius: 8, border: `1px solid ${LINE}`, background: '#fff', color: ESP, fontWeight: 600, fontSize: 12, cursor: porDia.length ? 'pointer' : 'not-allowed', opacity: porDia.length ? 1 : 0.5 }}>
                    <Download size={14} /> Exportar CSV
                  </button>
                </div>
                {porDia.length === 0 ? (
                  <div style={{ fontSize: 13, color: ESP60, padding: '12px 0' }}>Sem notas autorizadas no período.</div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column' }}>
                    {porDia.map((l) => (
                      <div key={l.dia} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '5px 0', borderTop: `1px solid ${LINE}55` }}>
                        <span style={{ color: ESP }}>{dataBR(l.dia)}</span>
                        <span style={{ color: ESP60 }}>{l.quantidade} {l.quantidade === 1 ? 'nota' : 'notas'}</span>
                        <b style={{ color: ESP }}>{brl(l.valor)}</b>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </>
      )}
    </div>
  )
}

function Linha({ k, q, v, forte, ajuda }: { k: string; q: number; v: number; forte?: boolean; ajuda?: string }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13, padding: '3px 0' }}>
      <span style={{ color: ESP60, display: 'inline-flex', alignItems: 'center' }}>{k}{ajuda ? <AjudaCampo chave={ajuda} /> : null}</span>
      <span><span style={{ color: ESP60, fontSize: 11, marginRight: 6 }}>{q}</span><b style={{ color: forte ? OK : ESP }}>{brl(v)}</b></span>
    </div>
  )
}
function NaoAut({ p, r, c }: { p: QV; r: QV; c: QV }) {
  const nada = p.quantidade + r.quantidade + c.quantidade === 0
  return (
    <div style={{ borderTop: `1px solid ${LINE}`, marginTop: 6, paddingTop: 6 }}>
      <div style={{ fontSize: 10.5, color: ESP60, display: 'inline-flex', alignItems: 'center', marginBottom: 2 }}>Não entram no total<AjudaCampo chave="fiscal.total.nao_autorizadas" /></div>
      {nada ? <div style={{ fontSize: 12, color: ESP60 }}>—</div> : (
        <div style={{ fontSize: 12, color: ESP60, display: 'flex', flexDirection: 'column', gap: 1 }}>
          {p.quantidade > 0 && <span>Processando: {p.quantidade} · {brl(p.valor)}</span>}
          {r.quantidade > 0 && <span style={{ color: RED }}>Rejeitadas: {r.quantidade} · {brl(r.valor)}</span>}
          {c.quantidade > 0 && <span>Canceladas: {c.quantidade} · {brl(c.valor)}</span>}
        </div>
      )}
    </div>
  )
}
