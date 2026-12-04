'use client'
// OFICINA · COMPARATIVO DA OS (rentabilidade). Pedido Jordana (planilha da Mecânica Gean).
// Custo, tributos, taxa de cartão e sobra líquida — por OS e em análise geral. Dado sensível:
// só quem a fn_oficina_pode_ver_custo libera (dono, Master, financeiro). A defesa é no backend (RPC).
import React, { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { useSearchParams } from 'next/navigation'
import { Search, BarChart3, SlidersHorizontal, Download, Lock, AlertTriangle, ChevronLeft } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { parseNumBR } from '@/lib/num'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

const ESP = '#3D2314'; const BG = '#FAF7F2'; const GOLD = '#C8941A'; const LINE = '#E7DECF'
const ESP60 = 'rgba(61,35,20,0.55)'; const OK = '#166534'; const RED = '#991B1B'; const WHITE = '#FFFFFF'
const brl = (n: number | null | undefined) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(n) || 0)
const pct = (n: number | null | undefined) => (n == null ? '—' : `${Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`)
const fmtData = (d: string | null | undefined) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '—')

function useCompanyId(): string | null {
  const [id, setId] = useState<string | null>(null)
  useEffect(() => {
    const read = () => {
      if (typeof window === 'undefined') return null
      const v = localStorage.getItem('ps_empresa_sel')
      if (!v || v === 'consolidado' || v.startsWith('group_')) return null
      return v
    }
    setId(read())
    const h = () => setId(read())
    window.addEventListener('storage', h)
    return () => window.removeEventListener('storage', h)
  }, [])
  return id
}

const inp: CSSProperties = { width: '100%', minHeight: 44, padding: '10px 12px', border: `1px solid ${LINE}`, borderRadius: 8, fontSize: 14, color: ESP, background: WHITE, outline: 'none' }
const lbl: CSSProperties = { display: 'flex', alignItems: 'center', fontSize: 11, color: ESP60, fontWeight: 600, marginBottom: 4 }
const card: CSSProperties = { background: WHITE, border: `1px solid ${LINE}`, borderRadius: 12, padding: 14 }
const th: CSSProperties = { textAlign: 'right', fontSize: 11, color: ESP60, fontWeight: 700, padding: '8px 10px', whiteSpace: 'nowrap' }
const td: CSSProperties = { textAlign: 'right', fontSize: 13, color: ESP, padding: '8px 10px', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }

type Linha = {
  item_id: string; tipo: string; descricao: string; quantidade: number; fornecedor: string | null; codigo: string | null
  nf_entrada: string | null; compra: number; venda: number; diferenca: number; pct_planilha: number | null
  pct_previsto: number | null; margem_venda_pct: number | null; markup_compra_pct: number | null; origem_custo: string
}
type Rodape = Record<string, number | string | null>
type OSResp = { ok: boolean; erro?: string; cabecalho?: Record<string, unknown>; mao_obra?: Record<string, unknown>; linhas?: Linha[]; rodape?: Rodape; avisos?: string[]; incompleto?: boolean }
type GeralRow = { os_id: string; numero: string; cliente: string; status: string; data: string; venda: number; compra: number; diferenca: number; tributos: number; taxa_cartao: number; taxa_origem: string; sobra_liquida: number; incompleto: boolean }
type GeralResp = { ok: boolean; erro?: string; cards?: Record<string, number | null>; rows?: GeralRow[]; total?: number; custo_hora?: number | null; tributos_configurados?: boolean }

const MODOS: Array<[string, string]> = [['patio', 'Pátio (horas do apontamento)'], ['manual', 'Manual (digito as horas)'], ['em_branco', 'Em branco (sem custo de mão de obra)']]
const AVISO_TXT: Record<string, string> = {
  custo_hora_nao_configurado: 'Custo-hora não configurado: o custo de mão de obra saiu zerado. Configure em Parâmetros.',
  configure_aliquota_tributos: 'Configure as alíquotas de imposto (produtos e serviços) em Parâmetros — os tributos estão incompletos.',
  taxa_cartao_sem_parametro: 'Pagamento no cartão sem repasse registrado e sem reserva de taxa: a taxa não pôde ser estimada.',
  divergencia_faturado: 'A venda dos itens aprovados diverge do valor faturado no financeiro — confira.',
}

export default function ComparativoPage() {
  const companyId = useCompanyId()
  const search = useSearchParams()
  const [pode, setPode] = useState<boolean | null>(null)
  const [aba, setAba] = useState<'os' | 'geral' | 'param'>('geral')

  useEffect(() => {
    if (!companyId) { setPode(null); return }
    let alive = true
    void (async () => {
      const { data } = await supabase.rpc('fn_oficina_pode_ver_custo', { p_company_id: companyId })
      if (alive) setPode(data === true)
    })()
    return () => { alive = false }
  }, [companyId])

  useEffect(() => { if (search.get('os')) setAba('os') }, [search])

  if (!companyId) return <Aviso texto="Selecione uma empresa específica para ver o comparativo." />
  if (pode === null) return <Aviso texto="Carregando…" />
  if (pode === false) return (
    <Aviso icone={<Lock size={18} />} texto="Acesso restrito. O comparativo mostra custo e margem — só o dono, o responsável (Master) ou o financeiro podem ver." />
  )

  return (
    <div style={{ minHeight: '100vh', background: BG }}>
      <div style={{ maxWidth: 1100, margin: '0 auto', padding: '20px 16px 48px' }}>
        <div style={{ fontSize: 11, color: ESP60, letterSpacing: 1, textTransform: 'uppercase', fontWeight: 600 }}>Oficina</div>
        <h1 style={{ fontSize: 26, fontWeight: 600, color: ESP, margin: '2px 0 4px' }}>Comparativo da OS</h1>
        <p style={{ fontSize: 13, color: ESP60, maxWidth: 680, margin: '0 0 16px' }}>
          Quanto cada OS realmente deixou: compra, venda, tributos, taxa de cartão e a sobra líquida — por OS e no geral.
        </p>
        <div style={{ display: 'flex', gap: 6, marginBottom: 16, flexWrap: 'wrap' }}>
          <Tab ativo={aba === 'geral'} onClick={() => setAba('geral')} icon={<BarChart3 size={15} />} label="Análise geral" />
          <Tab ativo={aba === 'os'} onClick={() => setAba('os')} icon={<Search size={15} />} label="Por OS" />
          <Tab ativo={aba === 'param'} onClick={() => setAba('param')} icon={<SlidersHorizontal size={15} />} label="Parâmetros" />
        </div>
        {aba === 'os' && <AbaOS companyId={companyId} osInicial={search.get('os')} />}
        {aba === 'geral' && <AbaGeral companyId={companyId} abrirOS={() => setAba('os')} />}
        {aba === 'param' && <AbaParam companyId={companyId} />}
      </div>
    </div>
  )
}

function Aviso({ texto, icone }: { texto: string; icone?: React.ReactNode }) {
  return (
    <div style={{ minHeight: '60vh', background: BG, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      <div style={{ ...card, maxWidth: 440, display: 'flex', gap: 10, alignItems: 'flex-start', color: ESP }}>
        {icone}<span style={{ fontSize: 14 }}>{texto}</span>
      </div>
    </div>
  )
}
function Tab({ ativo, onClick, icon, label }: { ativo: boolean; onClick: () => void; icon: React.ReactNode; label: string }) {
  return (
    <button type="button" onClick={onClick} style={{ display: 'flex', alignItems: 'center', gap: 6, minHeight: 40, padding: '8px 14px', borderRadius: 9, border: `1px solid ${ativo ? GOLD : LINE}`, background: ativo ? GOLD : WHITE, color: ativo ? WHITE : ESP, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
      {icon}{label}
    </button>
  )
}
function AvisosBox({ avisos }: { avisos?: string[] }) {
  if (!avisos || avisos.length === 0) return null
  return (
    <div style={{ background: '#FBF3E3', border: `1px solid ${GOLD}55`, borderRadius: 10, padding: '10px 12px', margin: '10px 0', display: 'flex', flexDirection: 'column', gap: 4 }}>
      {avisos.map((a) => (
        <div key={a} style={{ display: 'flex', gap: 6, fontSize: 12.5, color: '#7A5207' }}><AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 1 }} />{AVISO_TXT[a] ?? a}</div>
      ))}
    </div>
  )
}

// ── Aba A: por OS ─────────────────────────────────────────────────────────
function AbaOS({ companyId, osInicial }: { companyId: string; osInicial: string | null }) {
  const [busca, setBusca] = useState('')
  const [osId, setOsId] = useState<string | null>(osInicial)
  const [resp, setResp] = useState<OSResp | null>(null)
  const [loading, setLoading] = useState(false)
  const [msg, setMsg] = useState('')
  const [modo, setModo] = useState('patio')
  const [horas, setHoras] = useState('')

  const carregar = useCallback(async (id: string) => {
    setLoading(true); setMsg('')
    const { data, error } = await supabase.rpc('fn_oficina_comparativo_os', { p_company_id: companyId, p_os_id: id })
    if (error) { setMsg(erroAmigavel(error, 'Não foi possível carregar o comparativo.')); setLoading(false); return }
    const j = data as OSResp
    setResp(j)
    if (j?.mao_obra) { setModo(String(j.mao_obra.modo ?? 'patio')); setHoras(j.mao_obra.modo === 'manual' && j.mao_obra.horas != null ? String(j.mao_obra.horas).replace('.', ',') : '') }
    setLoading(false)
  }, [companyId])

  useEffect(() => { if (osId) void carregar(osId) }, [osId, carregar])

  async function buscar() {
    const q = busca.trim()
    if (!q) return
    setMsg('')
    const { data } = await supabase.from('erp_os').select('id,numero').eq('company_id', companyId).eq('excluida', false).ilike('numero', `%${q}%`).order('numero', { ascending: false }).limit(1)
    const found = (data ?? [])[0] as { id: string } | undefined
    if (!found) { setMsg('Nenhuma OS encontrada com esse número.'); return }
    setOsId(found.id)
  }

  async function salvarMO() {
    if (!osId) return
    const h = modo === 'manual' ? parseNumBR(horas) : null
    if (modo === 'manual' && (h == null || h < 0)) { setMsg('Informe as horas (modo Manual).'); return }
    const { data, error } = await supabase.rpc('fn_oficina_comparativo_mo_set', { p_company_id: companyId, p_os_id: osId, p_item_id: null, p_modo: modo, p_horas: h })
    if (error || !(data as { ok?: boolean })?.ok) { setMsg(erroAmigavel(error, 'Não foi possível salvar o modo de mão de obra.')); return }
    void carregar(osId)
  }
  async function limparMO() {
    if (!osId) return
    await supabase.rpc('fn_oficina_comparativo_mo_excluir', { p_company_id: companyId, p_os_id: osId, p_item_id: null })
    setModo('patio'); setHoras(''); void carregar(osId)
  }

  const cab = resp?.cabecalho as Record<string, unknown> | undefined
  const r = resp?.rodape

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ ...card, display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 200px' }}>
          <label style={lbl}>Buscar OS pelo número<AjudaCampo chave="oficina.comparativo.filtro_cliente" /></label>
          <input style={inp} value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="ex.: OS-2026-0401" onKeyDown={(e) => { if (e.key === 'Enter') void buscar() }} />
        </div>
        <button type="button" onClick={() => void buscar()} style={{ minHeight: 44, padding: '0 18px', borderRadius: 9, background: GOLD, color: WHITE, border: 'none', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>Abrir</button>
      </div>
      {msg && <div style={{ ...card, color: RED, fontSize: 13 }}>{msg}</div>}
      {loading && <Aviso texto="Carregando…" />}
      {resp && resp.ok === false && <div style={{ ...card, color: RED, fontSize: 13 }}>{resp.erro === 'os_nao_encontrada' ? 'OS não encontrada.' : 'Sem acesso ao custo desta empresa.'}</div>}

      {resp?.ok && r && (
        <>
          <div style={card}>
            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <div style={{ fontSize: 16, fontWeight: 700, color: ESP }}>{String(cab?.numero ?? '')}{resp.incompleto && <span style={{ marginLeft: 8, fontSize: 11, color: RED, border: `1px solid ${RED}55`, borderRadius: 6, padding: '2px 6px' }}>custo incompleto</span>}</div>
                <div style={{ fontSize: 12.5, color: ESP60 }}>{String(cab?.cliente ?? '—')} · {String(cab?.veiculo ?? '—')} {cab?.placa ? `· ${cab.placa}` : ''}</div>
                <div style={{ fontSize: 12, color: ESP60 }}>{fmtData(cab?.data as string)} · {String(cab?.status ?? '')}</div>
              </div>
            </div>
          </div>

          <AvisosBox avisos={resp.avisos} />

          {/* modo de mão de obra (RD-98: incluir/editar/excluir) */}
          <div style={{ ...card, display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 260px' }}>
              <label style={lbl}>Mão de obra<AjudaCampo chave="oficina.comparativo.modo_mo" /></label>
              <select style={inp} value={modo} onChange={(e) => setModo(e.target.value)}>
                {MODOS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>
            {modo === 'manual' && (
              <div style={{ width: 130 }}>
                <label style={lbl}>Horas<AjudaCampo chave="oficina.comparativo.horas_mo" /></label>
                <input style={inp} value={horas} onChange={(e) => setHoras(e.target.value)} inputMode="decimal" placeholder="ex.: 1,5" />
              </div>
            )}
            <button type="button" onClick={() => void salvarMO()} style={{ minHeight: 44, padding: '0 16px', borderRadius: 9, background: GOLD, color: WHITE, border: 'none', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>Salvar</button>
            <button type="button" onClick={() => void limparMO()} style={{ minHeight: 44, padding: '0 12px', borderRadius: 9, background: WHITE, color: ESP60, border: `1px solid ${LINE}`, fontWeight: 600, fontSize: 13, cursor: 'pointer' }}>Limpar</button>
            <div style={{ fontSize: 12, color: ESP60, alignSelf: 'center' }}>Custo MO: <b style={{ color: ESP }}>{brl(Number(r.compra_mao_obra))}</b> {resp.mao_obra?.custo_hora != null ? `(${brl(Number(resp.mao_obra.custo_hora))}/h)` : ''}</div>
          </div>

          <div style={{ ...card, padding: 0, overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 720 }}>
              <thead><tr style={{ borderBottom: `1px solid ${LINE}` }}>
                <th style={{ ...th, textAlign: 'left' }}>Produto/Serviço</th>
                <th style={{ ...th, textAlign: 'left' }}>Fornecedor</th>
                <th style={{ ...th, textAlign: 'left' }}>NF-e entrada</th>
                <th style={th}>Compra</th><th style={th}>Venda</th><th style={th}>Diferença</th>
                <th style={th}>%<AjudaCampo chave="oficina.comparativo.col_pct_previsto" /></th>
                <th style={th}>Previsto</th>
              </tr></thead>
              <tbody>
                {(resp.linhas ?? []).map((l) => (
                  <tr key={l.item_id} style={{ borderBottom: `1px solid ${LINE}55` }}>
                    <td style={{ ...td, textAlign: 'left' }}>{l.descricao} <span style={{ color: ESP60, fontSize: 11 }}>{l.tipo === 'peca' ? `·${l.origem_custo === 'sem_custo' ? ' sem custo' : ''}` : '· serviço'}</span></td>
                    <td style={{ ...td, textAlign: 'left', color: ESP60 }}>{l.fornecedor ?? '—'}</td>
                    <td style={{ ...td, textAlign: 'left', color: ESP60 }}>{l.nf_entrada ?? '—'}</td>
                    <td style={td}>{brl(l.compra)}</td>
                    <td style={td}>{brl(l.venda)}</td>
                    <td style={{ ...td, fontWeight: 600 }}>{brl(l.diferenca)}</td>
                    <td style={td}>{pct(l.pct_planilha)}</td>
                    <td style={td}>{l.pct_previsto == null ? '—' : <Indicador aplicado={l.markup_compra_pct} previsto={l.pct_previsto} />}</td>
                  </tr>
                ))}
                {(resp.linhas ?? []).length === 0 && <tr><td colSpan={8} style={{ ...td, textAlign: 'center', color: ESP60, padding: 20 }}>Nenhum item aprovado nesta OS.</td></tr>}
              </tbody>
            </table>
          </div>

          <div style={{ ...card, display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(130px,1fr))', gap: 10 }}>
            <KPI label="Compra" valor={brl(Number(r.compra))} />
            <KPI label="Venda" valor={brl(Number(r.venda))} />
            <KPI label="Diferença" valor={brl(Number(r.diferenca))} />
            <KPI label={`Tributos${r.imposto_produtos_pct == null ? ' (?)' : ''}`} valor={brl(Number(r.tributos))} ajuda="oficina.comparativo.imposto_produtos" />
            <KPI label={`Taxa cartão (${String(r.taxa_origem) === 'real' ? 'real' : String(r.taxa_origem) === 'estimada' ? 'estimada' : '—'})`} valor={brl(Number(r.taxa_cartao))} />
            <KPI label="Sobra líquida" valor={brl(Number(r.sobra_liquida))} destaque sub={pct(r.margem_liquida_pct as number | null)} ajuda="oficina.comparativo.col_sobra" />
          </div>
        </>
      )}
    </div>
  )
}

function Indicador({ aplicado, previsto }: { aplicado: number | null; previsto: number }) {
  const cor = aplicado == null ? ESP60 : aplicado + 0.5 < previsto ? RED : aplicado > previsto + 0.5 ? OK : GOLD
  const txt = aplicado == null ? '—' : aplicado + 0.5 < previsto ? 'abaixo' : aplicado > previsto + 0.5 ? 'acima' : 'no previsto'
  return <span style={{ color: cor, fontWeight: 600 }}>{pct(previsto)} <span style={{ fontSize: 10 }}>({txt})</span></span>
}
function KPI({ label, valor, sub, destaque, ajuda }: { label: string; valor: string; sub?: string; destaque?: boolean; ajuda?: string }) {
  return (
    <div style={{ background: destaque ? '#F2F7EE' : BG, border: `1px solid ${LINE}`, borderRadius: 10, padding: '10px 12px' }}>
      <div style={{ ...lbl, marginBottom: 2 }}>{label}{ajuda && <AjudaCampo chave={ajuda} />}</div>
      <div style={{ fontSize: 17, fontWeight: 700, color: destaque ? OK : ESP, fontVariantNumeric: 'tabular-nums' }}>{valor}</div>
      {sub && <div style={{ fontSize: 12, color: ESP60 }}>{sub}</div>}
    </div>
  )
}

// ── Aba B: geral ──────────────────────────────────────────────────────────
function AbaGeral({ companyId, abrirOS }: { companyId: string; abrirOS: () => void }) {
  const [ini, setIni] = useState(''); const [fim, setFim] = useState('')
  const [cliente, setCliente] = useState(''); const [status, setStatus] = useState(''); const [forma, setForma] = useState('')
  const [resp, setResp] = useState<GeralResp | null>(null); const [loading, setLoading] = useState(false); const [offset, setOffset] = useState(0)
  const LIM = 50

  const carregar = useCallback(async (off: number) => {
    setLoading(true)
    const { data, error } = await supabase.rpc('fn_oficina_comparativo_geral', {
      p_company_id: companyId, p_data_ini: ini || null, p_data_fim: fim || null,
      p_cliente: cliente.trim() || null, p_status: status || null, p_forma: forma.trim() || null, p_mecanico: null, p_limite: LIM, p_offset: off,
    })
    if (!error) setResp(data as GeralResp)
    setLoading(false)
  }, [companyId, ini, fim, cliente, status, forma])

  useEffect(() => { void carregar(0); setOffset(0) }, [carregar])

  function exportarCSV() {
    const rows = resp?.rows ?? []
    const head = ['OS', 'Cliente', 'Status', 'Data', 'Venda', 'Compra', 'Diferenca', 'Tributos', 'Taxa cartao', 'Taxa origem', 'Sobra liquida']
    const linhas = rows.map((r) => [r.numero, r.cliente, r.status, fmtData(r.data), r.venda, r.compra, r.diferenca, r.tributos, r.taxa_cartao, r.taxa_origem, r.sobra_liquida])
    const csv = [head, ...linhas].map((l) => l.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(';')).join('\n')
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a'); a.href = url; a.download = 'comparativo-os.csv'; a.click(); URL.revokeObjectURL(url)
  }

  const c = resp?.cards
  const rows = resp?.rows ?? []
  const completas = rows.filter((r) => !r.incompleto)
  const incompletas = rows.filter((r) => r.incompleto)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ ...card, display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 10 }}>
        <div><label style={lbl}>De<AjudaCampo chave="oficina.comparativo.filtro_periodo" /></label><input type="date" style={inp} value={ini} onChange={(e) => setIni(e.target.value)} /></div>
        <div><label style={lbl}>Até<AjudaCampo chave="oficina.comparativo.filtro_periodo" /></label><input type="date" style={inp} value={fim} onChange={(e) => setFim(e.target.value)} /></div>
        <div><label style={lbl}>Cliente<AjudaCampo chave="oficina.comparativo.filtro_cliente" /></label><input style={inp} value={cliente} onChange={(e) => setCliente(e.target.value)} placeholder="nome" /></div>
        <div><label style={lbl}>Status<AjudaCampo chave="oficina.comparativo.filtro_status" /></label><input style={inp} value={status} onChange={(e) => setStatus(e.target.value)} placeholder="entregue" /></div>
        <div><label style={lbl}>Forma de pagamento<AjudaCampo chave="oficina.comparativo.filtro_forma" /></label><input style={inp} value={forma} onChange={(e) => setForma(e.target.value)} placeholder="cartao, pix…" /></div>
      </div>

      {c && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(130px,1fr))', gap: 10 }}>
          <KPI label="Venda" valor={brl(c.venda)} />
          <KPI label="Compra" valor={brl(c.compra)} />
          <KPI label="Diferença" valor={brl(c.diferenca)} />
          <KPI label="Tributos" valor={brl(c.tributos)} />
          <KPI label="Taxa cartão" valor={brl(c.taxa_cartao)} />
          <KPI label="Sobra líquida" valor={brl(c.sobra_liquida)} destaque sub={pct(c.margem_liquida_pct)} ajuda="oficina.comparativo.col_sobra" />
        </div>
      )}
      {resp && resp.tributos_configurados === false && <AvisosBox avisos={['configure_aliquota_tributos']} />}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <div style={{ fontSize: 12.5, color: ESP60 }}>{loading ? 'Carregando…' : `${resp?.total ?? 0} OS`}{incompletas.length > 0 ? ` · ${incompletas.length} com custo incompleto` : ''}</div>
        <button type="button" onClick={exportarCSV} disabled={rows.length === 0} style={{ display: 'flex', alignItems: 'center', gap: 6, minHeight: 40, padding: '0 14px', borderRadius: 9, background: WHITE, color: ESP, border: `1px solid ${LINE}`, fontWeight: 600, fontSize: 13, cursor: rows.length === 0 ? 'not-allowed' : 'pointer', opacity: rows.length === 0 ? 0.5 : 1 }}><Download size={15} />Exportar CSV</button>
      </div>

      <TabelaGeral rows={completas} abrirOS={abrirOS} />
      {incompletas.length > 0 && (
        <div>
          <div style={{ fontSize: 12.5, color: RED, fontWeight: 600, margin: '8px 0 4px', display: 'flex', alignItems: 'center', gap: 6 }}><AlertTriangle size={14} />Custo incompleto (margem não confiável)</div>
          <TabelaGeral rows={incompletas} abrirOS={abrirOS} />
        </div>
      )}

      {(resp?.total ?? 0) > LIM && (
        <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
          <button type="button" disabled={offset === 0} onClick={() => { const o = Math.max(0, offset - LIM); setOffset(o); void carregar(o) }} style={{ minHeight: 40, padding: '0 14px', borderRadius: 9, border: `1px solid ${LINE}`, background: WHITE, color: ESP, cursor: offset === 0 ? 'not-allowed' : 'pointer' }}><ChevronLeft size={15} /></button>
          <span style={{ alignSelf: 'center', fontSize: 12.5, color: ESP60 }}>{offset + 1}–{Math.min(offset + LIM, resp?.total ?? 0)} de {resp?.total}</span>
          <button type="button" disabled={offset + LIM >= (resp?.total ?? 0)} onClick={() => { const o = offset + LIM; setOffset(o); void carregar(o) }} style={{ minHeight: 40, padding: '0 14px', borderRadius: 9, border: `1px solid ${LINE}`, background: WHITE, color: ESP, cursor: offset + LIM >= (resp?.total ?? 0) ? 'not-allowed' : 'pointer' }}>Próxima</button>
        </div>
      )}
    </div>
  )
}

function TabelaGeral({ rows, abrirOS }: { rows: GeralRow[]; abrirOS: () => void }) {
  function abrir(osId: string) {
    const u = new URL(window.location.href); u.searchParams.set('os', osId); window.history.pushState({}, '', u.toString()); abrirOS()
  }
  if (rows.length === 0) return <div style={{ ...card, color: ESP60, fontSize: 13, textAlign: 'center' }}>Nenhuma OS no período/filtros.</div>
  return (
    <div style={{ ...card, padding: 0, overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 760 }}>
        <thead><tr style={{ borderBottom: `1px solid ${LINE}` }}>
          <th style={{ ...th, textAlign: 'left' }}>OS</th><th style={{ ...th, textAlign: 'left' }}>Cliente</th>
          <th style={th}>Venda</th><th style={th}>Compra</th><th style={th}>Diferença</th><th style={th}>Tributos</th>
          <th style={th}>Taxa</th><th style={th}>Sobra líq.</th>
        </tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.os_id} onClick={() => abrir(r.os_id)} style={{ borderBottom: `1px solid ${LINE}55`, cursor: 'pointer' }}>
              <td style={{ ...td, textAlign: 'left' }}>{r.numero}<div style={{ fontSize: 11, color: ESP60 }}>{fmtData(r.data)} · {r.status}</div></td>
              <td style={{ ...td, textAlign: 'left', color: ESP60 }}>{r.cliente}</td>
              <td style={td}>{brl(r.venda)}</td><td style={td}>{brl(r.compra)}</td>
              <td style={td}>{brl(r.diferenca)}</td><td style={td}>{brl(r.tributos)}</td>
              <td style={td}>{brl(r.taxa_cartao)}<div style={{ fontSize: 10, color: ESP60 }}>{r.taxa_origem === 'real' ? 'real' : r.taxa_origem === 'estimada' ? 'estim.' : ''}</div></td>
              <td style={{ ...td, fontWeight: 700, color: r.sobra_liquida < 0 ? RED : OK }}>{brl(r.sobra_liquida)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ── Aba C: parâmetros ─────────────────────────────────────────────────────
function AbaParam({ companyId }: { companyId: string }) {
  const [impProd, setImpProd] = useState(''); const [impServ, setImpServ] = useState('')
  const [reserva, setReserva] = useState(''); const [custoHora, setCustoHora] = useState('')
  const [msg, setMsg] = useState(''); const [salvando, setSalvando] = useState(false)

  useEffect(() => {
    let alive = true
    void (async () => {
      const { data } = await supabase.from('erp_oficina_parametros').select('imposto_produtos_pct,imposto_servicos_pct,reserva_taxa_cartao_pct,custo_hora_manual').eq('company_id', companyId).maybeSingle()
      if (!alive || !data) return
      const d = data as Record<string, number | null>
      const f = (n: number | null | undefined) => (n == null ? '' : String(n).replace('.', ','))
      setImpProd(f(d.imposto_produtos_pct)); setImpServ(f(d.imposto_servicos_pct)); setReserva(f(d.reserva_taxa_cartao_pct)); setCustoHora(f(d.custo_hora_manual))
    })()
    return () => { alive = false }
  }, [companyId])

  async function salvar() {
    setSalvando(true); setMsg('')
    const { data, error } = await supabase.rpc('fn_oficina_comparativo_params_set', {
      p_company_id: companyId,
      p_imposto_produtos: impProd.trim() ? parseNumBR(impProd) : null,
      p_imposto_servicos: impServ.trim() ? parseNumBR(impServ) : null,
      p_reserva_taxa_cartao: reserva.trim() ? parseNumBR(reserva) : null,
      p_custo_hora_manual: custoHora.trim() ? parseNumBR(custoHora) : null,
    })
    setSalvando(false)
    if (error || !(data as { ok?: boolean })?.ok) { setMsg(erroAmigavel(error, 'Não foi possível salvar os parâmetros.')); return }
    setMsg('Parâmetros salvos.')
  }

  return (
    <div style={{ ...card, maxWidth: 520, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ fontSize: 13, color: ESP60 }}>Alíquotas e custos usados no comparativo. Acesso restrito a dono, Master e financeiro.</div>
      <div><label style={lbl}>Imposto de produtos (%)<AjudaCampo chave="oficina.comparativo.imposto_produtos" /></label><input style={inp} value={impProd} onChange={(e) => setImpProd(e.target.value)} inputMode="decimal" placeholder="ex.: 8,5" /></div>
      <div><label style={lbl}>Imposto de serviços (%)<AjudaCampo chave="oficina.comparativo.imposto_servicos" /></label><input style={inp} value={impServ} onChange={(e) => setImpServ(e.target.value)} inputMode="decimal" placeholder="ex.: 5" /></div>
      <div><label style={lbl}>Reserva de taxa de cartão (%)<AjudaCampo chave="oficina.comparativo.reserva_taxa_cartao" /></label><input style={inp} value={reserva} onChange={(e) => setReserva(e.target.value)} inputMode="decimal" placeholder="ex.: 3,2" /></div>
      <div><label style={lbl}>Custo-hora manual (R$)<AjudaCampo chave="oficina.comparativo.custo_hora" /></label><input style={inp} value={custoHora} onChange={(e) => setCustoHora(e.target.value)} inputMode="decimal" placeholder="vazio = cálculo automático" /></div>
      {msg && <div style={{ fontSize: 13, color: msg.includes('salvos') ? OK : RED }}>{msg}</div>}
      <button type="button" onClick={() => void salvar()} disabled={salvando} style={{ minHeight: 48, borderRadius: 10, background: GOLD, color: WHITE, border: 'none', fontWeight: 700, fontSize: 14, cursor: salvando ? 'not-allowed' : 'pointer' }}>{salvando ? 'Salvando…' : 'Salvar parâmetros'}</button>
    </div>
  )
}
