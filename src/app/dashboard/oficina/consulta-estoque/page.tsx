'use client'
// OFICINA · CONSULTA DE ESTOQUE (pedido Jordana) — SOMENTE consulta. Itens, saldo, venda e (para quem pode) custo/
// margem, sem sair da oficina. Movimentar/ajustar/inventariar é só na GE. Fonte única: fn_oficina_estoque_consultar
// (SECURITY DEFINER, guarda de empresa; custo só p/ quem pode ver — a proteção é na função, a tela só esconde a coluna).
import React, { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronLeft, Boxes, Download, ExternalLink } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

const ESP = '#3D2314'; const BG = '#FAF7F2'; const GOLD = '#C8941A'; const LINE = '#E7DECF'; const ESP60 = 'rgba(61,35,20,0.55)'; const OK = '#166534'; const AMBER = '#92400E'; const RED = '#B91C1C'
const brl = (n: number | null | undefined) => (n == null ? '—' : new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(n)))
const num = (n: number | null | undefined) => (n == null ? '—' : new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 }).format(Number(n)))
const PAG = 50

type Item = { codigo: string | null; nome: string; marca: string | null; unidade: string | null; categoria: string | null; localizacao: string | null
  estoque_atual: number | null; estoque_minimo: number | null; status_estoque: string | null; preco_venda: number | null
  preco_custo: number | null; preco_custo_medio: number | null; margem_pct: number | null }
type Resp = { ok?: boolean; erro?: string; pode_ver_custo?: boolean; total?: number; itens?: Item[]; categorias?: string[] }

function useCompanyId(): string | null {
  const [id, setId] = useState<string | null>(null)
  useEffect(() => {
    const read = () => { if (typeof window === 'undefined') return null; const v = localStorage.getItem('ps_empresa_sel'); if (!v || v === 'consolidado' || v.startsWith('group_')) return null; return v }
    setId(read()); const t = setInterval(() => { const v = read(); setId((p) => (p === v ? p : v)) }, 800); return () => clearInterval(t)
  }, [])
  return id
}

const SITU: Array<[string, string]> = [['todos', 'Todos'], ['com_saldo', 'Com saldo'], ['abaixo_minimo', 'Abaixo do mínimo'], ['zerado', 'Zerado']]
const COR_SIT: Record<string, { c: string; bg: string }> = { ok: { c: OK, bg: '#ECFDF5' }, baixo: { c: AMBER, bg: '#FFF8E1' }, zerado: { c: RED, bg: '#FEE2E2' } }

export default function ConsultaEstoquePage() {
  const router = useRouter()
  const companyId = useCompanyId()
  const [termo, setTermo] = useState('')
  // #oficina (pedido Jordana): modo de busca Contendo/Exato, lembrado por usuário (conveniência; try/catch).
  const [modo, setModo] = useState<'contendo' | 'exato'>('contendo')
  useEffect(() => { try { if (localStorage.getItem('ps_oficina_busca_modo') === 'exato') setModo('exato') } catch { /* conveniência */ } }, [])
  const escolherModo = (m: 'contendo' | 'exato') => { setModo(m); try { localStorage.setItem('ps_oficina_busca_modo', m) } catch { /* conveniência */ } }
  const [situacao, setSituacao] = useState('todos')
  const [categoria, setCategoria] = useState('')
  const [pag, setPag] = useState(0)
  const [dados, setDados] = useState<Resp | null>(null)
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [exportando, setExportando] = useState(false)

  const buscar = useCallback(async (deslocamento = 0) => {
    if (!companyId) { setDados(null); return }
    setCarregando(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_oficina_estoque_consultar', {
      p_company_id: companyId, p_termo: termo || null, p_situacao: situacao, p_categoria: categoria || null, p_limite: PAG, p_deslocamento: deslocamento, p_modo: modo })
    setCarregando(false)
    if (error) { setErro(error.message); return }
    const r = data as Resp | null
    if (r?.ok === false) { setErro(r.erro ?? 'Não foi possível consultar.'); return }
    setDados(r); setPag(Math.floor(deslocamento / PAG))
  }, [companyId, termo, situacao, categoria, modo])

  useEffect(() => { void buscar(0) }, [companyId]) // eslint-disable-line react-hooks/exhaustive-deps

  const podeCusto = !!dados?.pode_ver_custo
  const total = dados?.total ?? 0
  const itens = dados?.itens ?? []
  const totPags = Math.max(1, Math.ceil(total / PAG))

  async function exportarCsv() {
    if (!companyId) return
    setExportando(true)
    const { data } = await supabase.rpc('fn_oficina_estoque_consultar', {
      p_company_id: companyId, p_termo: termo || null, p_situacao: situacao, p_categoria: categoria || null, p_limite: 1000, p_deslocamento: 0, p_modo: modo })
    setExportando(false)
    const r = data as Resp | null
    const lista = r?.itens ?? []
    const cab = ['Codigo', 'Nome', 'Marca', 'Unidade', 'Categoria', 'Localizacao', 'Saldo', 'Minimo', 'Situacao', 'Venda', ...(podeCusto ? ['Custo', 'Custo medio', 'Margem %'] : [])]
    const linhas = lista.map((i) => [i.codigo ?? '', i.nome, i.marca ?? '', i.unidade ?? '', i.categoria ?? '', i.localizacao ?? '',
      i.estoque_atual ?? '', i.estoque_minimo ?? '', i.status_estoque ?? '', String(i.preco_venda ?? '').replace('.', ','),
      ...(podeCusto ? [String(i.preco_custo ?? '').replace('.', ','), String(i.preco_custo_medio ?? '').replace('.', ','), String(i.margem_pct ?? '').replace('.', ',')] : [])
    ].map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';'))
    const csv = [cab.join(';'), ...linhas].join('\n')
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' })
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'estoque.csv'; a.click(); URL.revokeObjectURL(a.href)
  }

  const inp: CSSProperties = { minHeight: 40, padding: '8px 10px', border: `1px solid ${LINE}`, borderRadius: 8, fontSize: 13, color: ESP, background: '#fff' }
  const lbl: CSSProperties = { display: 'flex', alignItems: 'center', fontSize: 11, color: ESP60, fontWeight: 600, marginBottom: 4 }
  const th: CSSProperties = { textAlign: 'left', fontSize: 10.5, color: ESP60, fontWeight: 700, padding: '6px 8px', whiteSpace: 'nowrap' }
  const td: CSSProperties = { fontSize: 12.5, color: ESP, padding: '6px 8px', borderTop: `1px solid ${LINE}55`, whiteSpace: 'nowrap' }

  return (
    <div style={{ minHeight: '100dvh', background: BG, padding: 16, maxWidth: 1040, margin: '0 auto' }}>
      <button onClick={() => router.push('/dashboard/oficina')} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: 'none', border: 'none', color: ESP60, cursor: 'pointer', fontSize: 13, marginBottom: 8 }}>
        <ChevronLeft size={16} /> Oficina
      </button>
      <h1 style={{ fontSize: 20, fontWeight: 800, color: ESP, margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: 8 }}><Boxes size={20} /> Consulta de estoque</h1>

      {/* aviso fixo (RD-95) */}
      <div style={{ fontSize: 12, color: AMBER, background: '#FFF8E1', border: `1px solid ${LINE}`, borderRadius: 8, padding: '8px 10px', margin: '6px 0 14px', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <span>Consulta. Para movimentar, ajustar ou fazer inventário, use o módulo de Gestão (GE).</span>
        <AjudaCampo chave="oficina.estoque.consulta" rota="/dashboard/oficina/consulta-estoque" />
        <a href="/dashboard/cadastros/produtos" style={{ marginLeft: 'auto', color: GOLD, fontWeight: 700, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          Abrir no cadastro de Produtos <ExternalLink size={13} />
        </a>
      </div>

      {!companyId ? (
        <div style={{ textAlign: 'center', padding: 40, color: ESP60, fontSize: 13, background: '#fff', borderRadius: 10, border: `1px solid ${LINE}` }}>Selecione uma empresa específica no menu superior.</div>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 12, background: '#fff', border: `1px solid ${LINE}`, borderRadius: 10, padding: 12 }}>
            <label style={{ display: 'block', flex: 1, minWidth: 180 }}>
              <span style={lbl}>Buscar<AjudaCampo chave="oficina.estoque.busca" rota="/dashboard/oficina/consulta-estoque" /></span>
              <input value={termo} onChange={(e) => setTermo(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void buscar(0) }} placeholder="nome, código, código de barras ou descrição" data-testid="est-busca" style={{ ...inp, width: '100%' }} />
            </label>
            {/* #oficina (pedido Jordana): Contendo × Exato */}
            <label style={{ display: 'block' }}>
              <span style={lbl}>Tipo de busca<AjudaCampo chave="oficina.busca.modo" rota="/dashboard/oficina/consulta-estoque" /></span>
              <select value={modo} onChange={(e) => escolherModo(e.target.value as 'contendo' | 'exato')} data-testid="est-modo" style={inp}>
                <option value="contendo">Contendo</option>
                <option value="exato">Exato</option>
              </select>
            </label>
            <label style={{ display: 'block' }}>
              <span style={lbl}>Situação<AjudaCampo chave="oficina.estoque.situacao" rota="/dashboard/oficina/consulta-estoque" /></span>
              <select value={situacao} onChange={(e) => setSituacao(e.target.value)} data-testid="est-situacao" style={inp}>{SITU.map(([k, r]) => <option key={k} value={k}>{r}</option>)}</select>
            </label>
            <label style={{ display: 'block' }}>
              <span style={lbl}>Categoria<AjudaCampo chave="oficina.estoque.categoria" rota="/dashboard/oficina/consulta-estoque" /></span>
              <select value={categoria} onChange={(e) => setCategoria(e.target.value)} data-testid="est-categoria" style={inp}>
                <option value="">Todas</option>{(dados?.categorias ?? []).map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            <button onClick={() => void buscar(0)} disabled={carregando} data-testid="est-buscar" style={{ minHeight: 40, padding: '0 16px', borderRadius: 8, background: carregando ? LINE : GOLD, color: carregando ? ESP60 : '#fff', border: 'none', fontWeight: 700, cursor: carregando ? 'wait' : 'pointer' }}>{carregando ? 'Buscando…' : 'Buscar'}</button>
            <button onClick={() => void exportarCsv()} disabled={exportando || total === 0} data-testid="est-csv" style={{ minHeight: 40, padding: '0 12px', borderRadius: 8, border: `1px solid ${LINE}`, background: '#fff', color: ESP, fontWeight: 600, fontSize: 12, cursor: total ? 'pointer' : 'not-allowed', opacity: total ? 1 : 0.5, display: 'inline-flex', alignItems: 'center', gap: 6 }}><Download size={14} /> {exportando ? 'Exportando…' : 'CSV'}</button>
          </div>

          {erro && <div role="alert" style={{ fontSize: 13, color: RED, background: '#FEE2E2', borderRadius: 8, padding: 10, marginBottom: 12 }}>{erro}</div>}

          <div style={{ background: '#fff', border: `1px solid ${LINE}`, borderRadius: 10, overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 760 }}>
              <thead>
                <tr style={{ background: '#FBF7F0' }}>
                  <th style={th}><span style={{ display: 'inline-flex', alignItems: 'center' }}>Código<AjudaCampo chave="oficina.estoque.codigo" rota="/dashboard/oficina/consulta-estoque" /></span></th>
                  <th style={th}><span style={{ display: 'inline-flex', alignItems: 'center' }}>Nome<AjudaCampo chave="oficina.estoque.nome" rota="/dashboard/oficina/consulta-estoque" /></span></th>
                  <th style={th}><span style={{ display: 'inline-flex', alignItems: 'center' }}>Marca<AjudaCampo chave="oficina.estoque.marca" rota="/dashboard/oficina/consulta-estoque" /></span></th>
                  <th style={th}><span style={{ display: 'inline-flex', alignItems: 'center' }}>Un.<AjudaCampo chave="oficina.estoque.unidade" rota="/dashboard/oficina/consulta-estoque" /></span></th>
                  <th style={th}><span style={{ display: 'inline-flex', alignItems: 'center' }}>Categoria<AjudaCampo chave="oficina.estoque.categoria" rota="/dashboard/oficina/consulta-estoque" /></span></th>
                  <th style={th}><span style={{ display: 'inline-flex', alignItems: 'center' }}>Local<AjudaCampo chave="oficina.estoque.local" rota="/dashboard/oficina/consulta-estoque" /></span></th>
                  <th style={th}><span style={{ display: 'inline-flex', alignItems: 'center' }}>Saldo<AjudaCampo chave="oficina.estoque.saldo" rota="/dashboard/oficina/consulta-estoque" /></span></th>
                  <th style={th}><span style={{ display: 'inline-flex', alignItems: 'center' }}>Mín.<AjudaCampo chave="oficina.estoque.minimo" rota="/dashboard/oficina/consulta-estoque" /></span></th>
                  <th style={th}><span style={{ display: 'inline-flex', alignItems: 'center' }}>Situação<AjudaCampo chave="oficina.estoque.situacao" rota="/dashboard/oficina/consulta-estoque" /></span></th>
                  <th style={th}><span style={{ display: 'inline-flex', alignItems: 'center' }}>Venda<AjudaCampo chave="oficina.estoque.venda" rota="/dashboard/oficina/consulta-estoque" /></span></th>
                  {podeCusto && <><th style={th}><span style={{ display: 'inline-flex', alignItems: 'center' }}>Custo<AjudaCampo chave="oficina.estoque.custo" rota="/dashboard/oficina/consulta-estoque" /></span></th><th style={th}><span style={{ display: 'inline-flex', alignItems: 'center' }}>Margem<AjudaCampo chave="oficina.estoque.margem" rota="/dashboard/oficina/consulta-estoque" /></span></th></>}
                </tr>
              </thead>
              <tbody>
                {itens.length === 0 && !carregando ? (
                  <tr><td style={{ ...td, textAlign: 'center', color: ESP60, padding: 24 }} colSpan={podeCusto ? 12 : 10}>Nenhum item com esses filtros.</td></tr>
                ) : itens.map((i, idx) => {
                  const sit = COR_SIT[i.status_estoque ?? ''] ?? { c: ESP60, bg: '#F0ECE3' }
                  return (
                    <tr key={(i.codigo ?? '') + idx} data-testid="est-linha">
                      <td style={{ ...td, fontFamily: 'monospace', fontSize: 11 }}>{i.codigo ?? '—'}</td>
                      <td style={{ ...td, whiteSpace: 'normal', fontWeight: 600 }}>{i.nome}</td>
                      <td style={td}>{i.marca ?? '—'}</td><td style={td}>{i.unidade ?? '—'}</td><td style={td}>{i.categoria ?? '—'}</td><td style={td}>{i.localizacao ?? '—'}</td>
                      <td style={{ ...td, textAlign: 'right' }}>{num(i.estoque_atual)}</td>
                      <td style={{ ...td, textAlign: 'right', color: ESP60 }}>{num(i.estoque_minimo)}</td>
                      <td style={td}><span style={{ fontSize: 10.5, fontWeight: 700, color: sit.c, background: sit.bg, borderRadius: 999, padding: '2px 8px' }}>{i.status_estoque ?? '—'}</span></td>
                      <td style={{ ...td, textAlign: 'right', fontWeight: 600 }}>{brl(i.preco_venda)}</td>
                      {podeCusto && <><td style={{ ...td, textAlign: 'right' }}>{brl(i.preco_custo_medio ?? i.preco_custo)}</td><td style={{ ...td, textAlign: 'right' }}>{i.margem_pct != null ? `${i.margem_pct}%` : '—'}</td></>}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {/* paginação */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 10, fontSize: 12, color: ESP60 }}>
            <span>{total} {total === 1 ? 'item' : 'itens'} · página {pag + 1} de {totPags}</span>
            <span style={{ display: 'flex', gap: 6 }}>
              <button onClick={() => void buscar((pag - 1) * PAG)} disabled={pag <= 0 || carregando} data-testid="est-prev" style={{ minHeight: 34, padding: '0 12px', borderRadius: 8, border: `1px solid ${LINE}`, background: '#fff', color: pag <= 0 ? ESP60 : ESP, cursor: pag <= 0 ? 'not-allowed' : 'pointer' }}>‹ Anterior</button>
              <button onClick={() => void buscar((pag + 1) * PAG)} disabled={pag + 1 >= totPags || carregando} data-testid="est-next" style={{ minHeight: 34, padding: '0 12px', borderRadius: 8, border: `1px solid ${LINE}`, background: '#fff', color: pag + 1 >= totPags ? ESP60 : ESP, cursor: pag + 1 >= totPags ? 'not-allowed' : 'pointer' }}>Próxima ›</button>
            </span>
          </div>
        </>
      )}
    </div>
  )
}
