'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { RodapeMutuo } from '@/components/financeiro/RodapeMutuo'
import { useCompanyIds } from '@/lib/useCompanyIds'
import GerarSegundoPlanoButton from '@/components/relatorios/GerarSegundoPlanoButton'
import AjudaCampo from '@/components/ajuda/AjudaCampo'
import { erroAmigavel } from '@/lib/erroAmigavel'

const ROTA_AJUDA = '/dashboard/financeiro/extrato'

interface Linha {
  id: string
  data: string
  tipo: 'despesa' | 'receita' | string
  sinal: number
  valor: number
  status: string
  categoria: string | null
  descricao: string | null
  nome_pessoa: string | null
  forma_pagamento: string | null
  saldo_acumulado: number
  numero_documento: string | null
  parcela: string | null
}

interface Extrato {
  periodo: { inicio: string; fim: string }
  resultados: Linha[]
  total_linhas?: number
  totalizadores: {
    saldo_anterior: number
    saldo_atual: number
    total_entradas: number
    total_saidas: number
    saldo_base?: number
    data_ancora?: string | null
  }
}

interface Conta {
  id: string
  nome: string
  saldo_atual?: number | null
  saldo_inicial?: number | null
  limite_credito?: number | null
}

function fmt(n: number | null | undefined): string {
  return Number(n ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function fmtDate(s: string): string {
  if (!s) return '—'
  const [y, m, d] = s.split('-')
  return `${d}/${m}/${y}`
}

function isoMinus(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() - days)
  return d.toISOString().split('T')[0]
}

function isoToday(): string {
  return new Date().toISOString().split('T')[0]
}

function toISO(d: Date): string {
  const yyyy = d.getFullYear()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

const CATEGORIA_PALETTE = [
  { bg: '#FCE4E4', fg: '#7A2929' },
  { bg: '#E4F0FC', fg: '#1F4A7A' },
  { bg: '#E4FCEA', fg: '#1F6B3A' },
  { bg: '#FCF5E4', fg: '#7A5A1F' },
  { bg: '#F0E4FC', fg: '#4A1F7A' },
  { bg: '#E4FCF8', fg: '#1F6B6B' },
  { bg: '#FCE4F4', fg: '#7A1F5A' },
  { bg: '#EEFCE4', fg: '#3A6B1F' },
]

function hashColor(s: string): { bg: string; fg: string } {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0
  return CATEGORIA_PALETTE[h % CATEGORIA_PALETTE.length]
}

type Tipo = 'todos' | 'entradas' | 'saidas'

export default function ExtratoPage() {
  const router = useRouter()
  const { companyIds, selInfo } = useCompanyIds()
  const empresaUnica = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : null

  const [contas, setContas] = useState<Conta[]>([])
  const [contaId, setContaId] = useState<string>('')
  const [dataInicio, setDataInicio] = useState<string>(isoMinus(30))
  const [dataFim, setDataFim] = useState<string>(isoToday())
  const [tipo, setTipo] = useState<Tipo>('todos')
  const [busca, setBusca] = useState<string>('')
  const [buscaDebounced, setBuscaDebounced] = useState<string>('')
  const [pageSize, setPageSize] = useState<number>(50)
  const [pagina, setPagina] = useState<number>(1)

  const [extrato, setExtrato] = useState<Extrato | null>(null)
  const [totalLinhas, setTotalLinhas] = useState<number>(0)
  const [loading, setLoading] = useState(true)
  const [exportando, setExportando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [semPlano, setSemPlano] = useState(false)

  // Busca com atraso: evita uma ida ao servidor por tecla. Volta sempre à página 1.
  useEffect(() => {
    const t = setTimeout(() => { setBuscaDebounced(busca.trim()); setPagina(1) }, 300)
    return () => clearTimeout(t)
  }, [busca])

  // Mudou empresa, conta, período ou tipo → volta à página 1 (a paginação é do servidor).
  useEffect(() => { setPagina(1) }, [empresaUnica, contaId, dataInicio, dataFim, tipo])

  useEffect(() => {
    let ignore = false
    if (!empresaUnica) return
    ;(async () => {
      const { data } = await supabase
        .from('erp_banco_contas').select('id, nome, saldo_atual, saldo_inicial, limite_credito')
        .eq('company_id', empresaUnica).eq('ativo', true)
        .order('nome')
      if (!ignore) setContas((data ?? []) as Conta[])
    })()
    return () => { ignore = true }
  }, [empresaUnica])

  // A paginação e os filtros (tipo/busca) rodam NO SERVIDOR: a tela baixa só a página pedida.
  // Antes a RPC devolvia TODAS as linhas num JSON (ex.: 11.110 linhas = ~4 MB) e estourava o tempo
  // da requisição; agora o payload por página é de alguns KB. #extrato-timeout.
  useEffect(() => {
    let ignore = false
    if (!empresaUnica) return
    ;(async () => {
      setLoading(true)
      const { data, error } = await supabase.rpc('fn_ge_extrato_conta', {
        p_company_id: empresaUnica,
        p_conta_id: contaId || null,
        p_data_inicio: dataInicio,
        p_data_fim: dataFim,
        p_tipo: tipo,
        p_busca: buscaDebounced || null,
        p_limit: pageSize,
        p_offset: (pagina - 1) * pageSize,
      })
      if (!ignore) {
        if (error) {
          // BUG3: antes o erro era ignorado e a tela mostrava "Nenhum movimento" (falha disfarçada de vazio).
          setErro(erroAmigavel(error, 'Não foi possível carregar o extrato. Tente de novo.'))
          setExtrato(null); setTotalLinhas(0); setSemPlano(false)
        } else if (data && (data as { sem_plano?: boolean }).sem_plano) {
          // BUG1: a RPC devolve { sem_plano:true } SEM 'resultados'; tratar sem crashar (TELA BRANCA).
          setSemPlano(true); setExtrato(null); setTotalLinhas(0); setErro(null)
        } else {
          const ext = data as Extrato
          setExtrato(ext); setTotalLinhas(ext.total_linhas ?? (ext.resultados?.length ?? 0))
          setSemPlano(false); setErro(null)
        }
        setLoading(false)
      }
    })()
    return () => { ignore = true }
  }, [empresaUnica, contaId, dataInicio, dataFim, tipo, buscaDebounced, pageSize, pagina])

  const totalPaginas = Math.max(1, Math.ceil(totalLinhas / pageSize))
  const paginaAtual = Math.min(pagina, totalPaginas)
  const linhasPagina = extrato?.resultados ?? []

  async function exportarCSV() {
    // Export baixa TODAS as linhas do período (com os filtros atuais), não só a página na tela.
    if (!empresaUnica || exportando) return
    setExportando(true)
    const { data, error } = await supabase.rpc('fn_ge_extrato_conta', {
      p_company_id: empresaUnica,
      p_conta_id: contaId || null,
      p_data_inicio: dataInicio,
      p_data_fim: dataFim,
      p_tipo: tipo,
      p_busca: buscaDebounced || null,
      p_limit: null,
      p_offset: 0,
    })
    setExportando(false)
    if (error || !data || (data as { sem_plano?: boolean }).sem_plano) {
      setErro(erroAmigavel(error, 'Não foi possível exportar o extrato agora. Tente de novo.'))
      return
    }
    const linhas = ((data as Extrato).resultados ?? [])
    const head = ['Data', 'Descrição', 'Categoria', 'Pessoa', 'Valor', 'Saldo Acumulado', 'Status', 'Documento']
    const rows = linhas.map((l) => [
      fmtDate(l.data),
      (l.descricao ?? '').replace(/"/g, '""'),
      (l.categoria ?? '').replace(/"/g, '""'),
      (l.nome_pessoa ?? '').replace(/"/g, '""'),
      l.sinal.toFixed(2).replace('.', ','),
      l.saldo_acumulado.toFixed(2).replace('.', ','),
      l.status,
      l.numero_documento ?? '',
    ])
    const csv = [head, ...rows].map((r) => r.map((c) => `"${c}"`).join(';')).join('\n')
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `extrato_${dataInicio}_a_${dataFim}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  function drilldown(l: Linha) {
    const destino = l.sinal < 0 ? `/dashboard/financeiro/pagar` : `/dashboard/financeiro/receber`
    router.push(`${destino}?q=${encodeURIComponent(l.descricao ?? '')}`)
  }

  if (!empresaUnica) {
    return <div style={infoBox}>Selecione uma empresa para ver o extrato.</div>
  }

  const total = extrato?.totalizadores

  return (
    <div style={{ background: '#FAF7F2', minHeight: '100vh', padding: '24px 16px' }}>
      <div style={{ maxWidth: 1200, margin: '0 auto' }}>
        <button onClick={() => router.push('/dashboard/gestao-empresarial')} style={backLink}>
          ← Painel Gestão Empresarial
        </button>

        <h1 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 28, fontWeight: 400, color: 'var(--ps-estrutura,#3D2314)', margin: '0 0 6px' }}>
          Extrato Conta Corrente
        </h1>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap', marginBottom: 24 }}>
          <p style={{ color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 65%, transparent)', fontSize: 13, margin: 0 }}>
            {extrato ? `${fmtDate(extrato.periodo.inicio)} a ${fmtDate(extrato.periodo.fim)} · ${totalLinhas} lançamentos` : 'Carregando…'}
          </p>
          {/* #3281: movimentação de todas as contas do período, em Excel, sem esperar na tela */}
          {empresaUnica && (
            <GerarSegundoPlanoButton companyId={empresaUnica} tipo="financeiro_movimentacao" dataInicio={dataInicio} dataFim={dataFim} chaveAjuda="relatorio.segundo_plano.extrato" />
          )}
        </div>

        <div style={{ position: 'sticky', top: 0, zIndex: 10, background: '#FAF7F2', padding: '8px 0 16px', marginBottom: 16, borderBottom: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 8%, transparent)' }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8, alignItems: 'center' }}>
            <span style={{ fontSize: 11, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)', display: 'inline-flex', alignItems: 'center', gap: 2 }}>Período rápido<AjudaCampo chave="ge.extrato.acao.periodo_rapido" rota={ROTA_AJUDA} /></span>
            <button type="button" onClick={() => { setDataInicio(isoToday()); setDataFim(isoToday()) }} style={quickBtn}>Hoje</button>
            <button type="button" onClick={() => { setDataInicio(isoMinus(7)); setDataFim(isoToday()) }} style={quickBtn}>7 dias</button>
            <button type="button" onClick={() => { setDataInicio(isoMinus(30)); setDataFim(isoToday()) }} style={quickBtn}>30 dias</button>
            <button type="button" onClick={() => { setDataInicio(isoMinus(90)); setDataFim(isoToday()) }} style={quickBtn}>90 dias</button>
            <button type="button" onClick={() => { const h = new Date(); setDataInicio(toISO(new Date(h.getFullYear(), h.getMonth(), 1))); setDataFim(toISO(new Date(h.getFullYear(), h.getMonth() + 1, 0))) }} style={quickBtn}>Mês atual</button>
            <button type="button" onClick={() => { const h = new Date(); setDataInicio(toISO(new Date(h.getFullYear(), h.getMonth() - 1, 1))); setDataFim(toISO(new Date(h.getFullYear(), h.getMonth(), 0))) }} style={quickBtn}>Mês passado</button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8 }}>
            <label style={campoFiltro}>
              <span style={campoCaption}>Conta<AjudaCampo chave="ge.extrato.filtro.conta" rota={ROTA_AJUDA} /></span>
              <select value={contaId} onChange={(e) => setContaId(e.target.value)} style={input}>
                <option value="">Todas as contas</option>
                {contas.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
              </select>
            </label>
            <label style={campoFiltro}>
              <span style={campoCaption}>De<AjudaCampo chave="ge.extrato.filtro.data_inicio" rota={ROTA_AJUDA} /></span>
              <input type="date" value={dataInicio} onChange={(e) => setDataInicio(e.target.value)} style={input} />
            </label>
            <label style={campoFiltro}>
              <span style={campoCaption}>Até<AjudaCampo chave="ge.extrato.filtro.data_fim" rota={ROTA_AJUDA} /></span>
              <input type="date" value={dataFim} onChange={(e) => setDataFim(e.target.value)} style={input} />
            </label>
            <label style={campoFiltro}>
              <span style={campoCaption}>Tipo<AjudaCampo chave="ge.extrato.filtro.tipo" rota={ROTA_AJUDA} /></span>
              <select value={tipo} onChange={(e) => setTipo(e.target.value as Tipo)} style={input}>
                <option value="todos">Todos os tipos</option>
                <option value="entradas">Só entradas</option>
                <option value="saidas">Só saídas</option>
              </select>
            </label>
            <label style={campoFiltro}>
              <span style={campoCaption}>Buscar<AjudaCampo chave="ge.extrato.filtro.busca" rota={ROTA_AJUDA} /></span>
              <input placeholder="Descrição, pessoa, categoria…" value={busca} onChange={(e) => setBusca(e.target.value)} style={input} />
            </label>
          </div>
        </div>

        {/* RD-95/#2634: os 4 cartões FECHAM sob o mesmo período/conta — saldo inicial do período + entradas − saídas = saldo final.
            O saldo inicial é o saldo_anterior (saldo no início do período filtrado), não a abertura histórica da conta. */}
        {!erro && !semPlano && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, marginBottom: 20 }}>
          <Card
            label="Saldo inicial do período"
            ajudaChave="ge.extrato.kpi.saldo_inicial"
            valor={`R$ ${fmt(total?.saldo_anterior)}`}
            cor="color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)"
            sub={extrato ? `antes de ${fmtDate(extrato.periodo.inicio)}` : '—'}
          />
          <Card label="Entradas (período)" ajudaChave="ge.extrato.kpi.entradas" valor={`+ R$ ${fmt(total?.total_entradas)}`} cor="#3B6D11" />
          <Card label="Saídas (período)" ajudaChave="ge.extrato.kpi.saidas" valor={`− R$ ${fmt(total?.total_saidas)}`} cor="#A32D2D" />
          <Card
            label="Saldo final do período"
            ajudaChave="ge.extrato.kpi.saldo_final"
            valor={`R$ ${fmt(total?.saldo_atual)}`}
            cor={Number(total?.saldo_atual ?? 0) < 0 ? '#A32D2D' : '#3B6D11'}
            sub={extrato ? `em ${fmtDate(extrato.periodo.fim)}` : undefined}
            destaque
          />
        </div>
        )}

        {loading ? (
          <div style={{ ...emptyBox, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)' }}>Carregando lançamentos…</div>
        ) : erro ? (
          <div style={emptyBox}>
            <div style={{ fontSize: 14, color: '#A32D2D', marginBottom: 6, fontWeight: 600 }}>Não foi possível carregar o extrato</div>
            <div style={{ fontSize: 12, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 60%, transparent)' }}>{erro}</div>
          </div>
        ) : semPlano ? (
          <div style={emptyBox}>
            <div style={{ fontSize: 14, color: 'var(--ps-estrutura,#3D2314)', marginBottom: 6, fontWeight: 600 }}>Extrato indisponível para esta empresa</div>
            <div style={{ fontSize: 12, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 60%, transparent)', marginBottom: 16 }}>
              O Extrato Conta Corrente faz parte da Gestão Empresarial, que ainda não está ativa nesta empresa. Fale com o responsável pelo plano para liberar.
            </div>
            <button onClick={() => router.push('/dashboard/gestao-empresarial')} style={primaryBtn}>
              Ver Gestão Empresarial
            </button>
          </div>
        ) : totalLinhas === 0 ? (
          <div style={emptyBox}>
            <div style={{ fontSize: 14, color: 'var(--ps-estrutura,#3D2314)', marginBottom: 6, fontWeight: 600 }}>Nenhum movimento no período</div>
            <div style={{ fontSize: 12, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)', marginBottom: 16 }}>
              Importe seu extrato ou aguarde primeiros lançamentos.
            </div>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <button onClick={() => router.push('/dashboard/financeiro/conciliacao')} style={primaryBtn}>
                Importar OFX
              </button>
              <AjudaCampo chave="ge.extrato.acao.importar_ofx" rota={ROTA_AJUDA} />
            </span>
          </div>
        ) : (
          <>
            <div style={{ background: '#FFFFFF', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 12%, transparent)', borderRadius: 8, overflow: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ background: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 4%, transparent)' }}>
                    <th style={th}>Data<AjudaCampo chave="ge.extrato.col.data" rota={ROTA_AJUDA} /></th>
                    <th style={th}>Descrição<AjudaCampo chave="ge.extrato.col.descricao" rota={ROTA_AJUDA} /></th>
                    <th style={th}>Categoria<AjudaCampo chave="ge.extrato.col.categoria" rota={ROTA_AJUDA} /></th>
                    <th style={th}>Pessoa<AjudaCampo chave="ge.extrato.col.pessoa" rota={ROTA_AJUDA} /></th>
                    <th style={{ ...th, textAlign: 'right' }}>Valor<AjudaCampo chave="ge.extrato.col.valor" rota={ROTA_AJUDA} /></th>
                    <th style={{ ...th, textAlign: 'right' }}>Saldo<AjudaCampo chave="ge.extrato.col.saldo" rota={ROTA_AJUDA} /></th>
                    <th style={th}>Status<AjudaCampo chave="ge.extrato.col.status" rota={ROTA_AJUDA} /></th>
                    <th style={{ ...th, width: 36 }} aria-label="Abrir registro"><AjudaCampo chave="ge.extrato.acao.abrir_registro" rota={ROTA_AJUDA} /></th>
                  </tr>
                </thead>
                <tbody>
                  {linhasPagina.map((l, idx) => {
                    const parcelaVisivel = l.parcela && l.parcela.trim() !== '' && l.parcela !== '1/1' && l.parcela !== '001/001'
                    const categoriaCor = l.categoria ? hashColor(l.categoria) : null
                    return (
                    <tr key={l.id} style={{ borderTop: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 8%, transparent)', background: idx % 2 ? 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 1.5%, transparent)' : 'transparent' }}>
                      <td style={td}>{fmtDate(l.data)}</td>
                      <td style={td}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span>{l.descricao ?? '—'}</span>
                          {parcelaVisivel && (
                            <span style={{ fontSize: 10, fontWeight: 600, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 65%, transparent)', background: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 6%, transparent)', padding: '1px 6px', borderRadius: 3 }} title="Parcela atual / total">
                              parcela {l.parcela}
                            </span>
                          )}
                        </div>
                      </td>
                      <td style={td}>
                        {l.categoria && categoriaCor ? (
                          <span style={{ fontSize: 11, fontWeight: 600, color: categoriaCor.fg, background: categoriaCor.bg, padding: '2px 8px', borderRadius: 4, whiteSpace: 'nowrap' }}>
                            {l.categoria}
                          </span>
                        ) : (
                          // Sem categoria classificada: mostra a natureza do movimento em vez de "—" (RD-98 p1), sem inventar categoria.
                          <span style={{ fontSize: 11, fontWeight: 500, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 50%, transparent)', background: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 5%, transparent)', padding: '2px 8px', borderRadius: 4, whiteSpace: 'nowrap', fontStyle: 'italic' }} title="Lançamento sem categoria classificada">
                            {l.sinal < 0 ? 'Despesa' : 'Receita'}
                          </span>
                        )}
                      </td>
                      <td style={{ ...td, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 85%, transparent)', fontSize: 12 }}>{l.nome_pessoa ?? '—'}</td>
                      <td style={{ ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: l.sinal < 0 ? '#A32D2D' : '#3B6D11', fontWeight: 600 }}>
                        {l.sinal < 0 ? '−' : '+'} R$ {fmt(Math.abs(l.sinal))}
                      </td>
                      <td style={{ ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: 'var(--ps-estrutura,#3D2314)' }}>R$ {fmt(l.saldo_acumulado)}</td>
                      <td style={td}>
                        <span style={statusBadge(l.status)}>{l.status}</span>
                      </td>
                      <td style={td}>
                        <button type="button" onClick={() => drilldown(l)} style={pencilBtn} title="Abrir registro" aria-label="Abrir registro">
                          ✎
                        </button>
                      </td>
                    </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 16, flexWrap: 'wrap', gap: 12 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <span style={{ fontSize: 12, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 65%, transparent)', display: 'inline-flex', alignItems: 'center', gap: 2 }}>Por página:<AjudaCampo chave="ge.extrato.filtro.por_pagina" rota={ROTA_AJUDA} /></span>
                <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPagina(1) }} style={{ ...input, width: 80 }}>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                  <option value={200}>200</option>
                </select>
                <span style={{ fontSize: 12, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 65%, transparent)' }}>
                  {(paginaAtual - 1) * pageSize + 1}–{Math.min(paginaAtual * pageSize, totalLinhas)} de {totalLinhas}
                </span>
              </div>

              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <AjudaCampo chave="ge.extrato.acao.paginacao" rota={ROTA_AJUDA} />
                <button onClick={() => setPagina(Math.max(1, paginaAtual - 1))} disabled={paginaAtual <= 1} style={secondaryBtn(paginaAtual <= 1)}>← Anterior</button>
                <button onClick={() => setPagina(Math.min(totalPaginas, paginaAtual + 1))} disabled={paginaAtual >= totalPaginas} style={secondaryBtn(paginaAtual >= totalPaginas)}>Próxima →</button>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}><AjudaCampo chave="ge.extrato.acao.conciliar" rota={ROTA_AJUDA} /><button onClick={() => router.push('/dashboard/financeiro/conciliacao')} style={secondaryBtn(false)}>Conciliar</button></span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}><AjudaCampo chave="ge.extrato.acao.exportar_csv" rota={ROTA_AJUDA} /><button onClick={exportarCSV} disabled={exportando} style={exportando ? secondaryBtn(true) : primaryBtn}>{exportando ? 'Exportando…' : 'Exportar CSV'}</button></span>
              </div>
            </div>
          </>
        )}
        <RodapeMutuo />
      </div>
    </div>
  )
}

function Card({ label, valor, cor, destaque, sub, ajudaChave }: { label: string; valor: string; cor: string; destaque?: boolean; sub?: string; ajudaChave?: string }) {
  return (
    <div style={{
      background: destaque ? '#FFF8E7' : '#FFFFFF',
      border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 12%, transparent)',
      borderLeft: `3px solid ${cor}`,
      borderRadius: 8,
      padding: '14px 16px',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', fontSize: 10, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)', textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: 6 }}>
        {label}
        {ajudaChave && <AjudaCampo chave={ajudaChave} rota={ROTA_AJUDA} />}
      </div>
      <div style={{ fontSize: 18, fontWeight: 600, color: cor, fontVariantNumeric: 'tabular-nums' }}>{valor}</div>
      {sub && <div style={{ fontSize: 10, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 45%, transparent)', marginTop: 4 }}>{sub}</div>}
    </div>
  )
}

const input: React.CSSProperties = {
  background: '#FFFFFF',
  border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 20%, transparent)',
  borderRadius: 6,
  padding: '8px 10px',
  fontSize: 13,
  color: 'var(--ps-estrutura,#3D2314)',
  fontFamily: 'inherit',
  width: '100%',
  boxSizing: 'border-box',
}

const campoFiltro: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
}

const campoCaption: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  fontSize: 10.5,
  fontWeight: 600,
  color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)',
  textTransform: 'uppercase',
  letterSpacing: 0.6,
}

const th: React.CSSProperties = {
  textAlign: 'left',
  padding: '12px 14px',
  fontSize: 11,
  color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)',
  textTransform: 'uppercase',
  letterSpacing: 0.8,
  fontWeight: 600,
  whiteSpace: 'nowrap',
}

const td: React.CSSProperties = {
  padding: '10px 14px',
  color: 'var(--ps-estrutura,#3D2314)',
  whiteSpace: 'nowrap',
}

const primaryBtn: React.CSSProperties = {
  background: 'var(--ps-destaque,#C8941A)',
  color: 'var(--ps-estrutura,#3D2314)',
  border: 'none',
  padding: '10px 18px',
  borderRadius: 6,
  fontSize: 13,
  fontWeight: 600,
  cursor: 'pointer',
}

const quickBtn: React.CSSProperties = {
  background: 'transparent',
  color: 'var(--ps-estrutura,#3D2314)',
  border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 25%, transparent)',
  padding: '6px 12px',
  borderRadius: 4,
  fontSize: 12,
  fontWeight: 600,
  cursor: 'pointer',
  fontFamily: 'inherit',
}

const pencilBtn: React.CSSProperties = {
  background: 'transparent',
  border: 'none',
  color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)',
  fontSize: 14,
  cursor: 'pointer',
  padding: '2px 6px',
  borderRadius: 4,
}

function secondaryBtn(disabled: boolean): React.CSSProperties {
  return {
    background: 'transparent',
    color: disabled ? 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 30%, transparent)' : 'var(--ps-estrutura,#3D2314)',
    border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 20%, transparent)',
    padding: '8px 14px',
    borderRadius: 6,
    fontSize: 13,
    cursor: disabled ? 'not-allowed' : 'pointer',
  }
}

function statusBadge(status: string): React.CSSProperties {
  const map: Record<string, { fg: string; bg: string }> = {
    pago: { fg: '#3B6D11', bg: '#EAF3DE' },
    recebido: { fg: '#3B6D11', bg: '#EAF3DE' },
    aberto: { fg: '#BA7517', bg: '#FAEEDA' },
  }
  const tone = map[status] ?? { fg: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 65%, transparent)', bg: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 8%, transparent)' }
  return {
    background: tone.bg,
    color: tone.fg,
    fontSize: 10,
    fontWeight: 600,
    padding: '2px 8px',
    borderRadius: 4,
    letterSpacing: 0.3,
    textTransform: 'uppercase',
  }
}

const backLink: React.CSSProperties = {
  background: 'transparent',
  border: 'none',
  color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)',
  fontSize: 12,
  cursor: 'pointer',
  padding: 0,
  marginBottom: 16,
}

const loadingBox: React.CSSProperties = {
  padding: 40,
  textAlign: 'center',
  color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 65%, transparent)',
  background: '#FAF7F2',
  minHeight: '100vh',
}

const infoBox: React.CSSProperties = {
  padding: 40,
  background: '#FAF7F2',
  minHeight: '100vh',
  color: 'var(--ps-estrutura,#3D2314)',
}

const emptyBox: React.CSSProperties = {
  background: '#FFFFFF',
  border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 12%, transparent)',
  borderRadius: 8,
  padding: 48,
  textAlign: 'center',
}
