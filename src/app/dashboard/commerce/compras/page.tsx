'use client'

// /dashboard/commerce/compras — Cotação multi-fornecedor + Pedido de compra
// PR M.B.1.4 — Commerce 4/12
//
// Multi-tenant: RD-34 via useCompanyIds.
// Backend pre-existente (90%):
//   - erp_cotacoes (15 cols) + erp_cotacoes_itens (13) + erp_cotacoes_fornecedores (21) + erp_cotacoes_propostas (11)
//   - erp_compras (36) + erp_compras_itens (17)
//   - erp_fornecedores (2.897 cadastros)
//   - RPC fn_aprovar_proposta_cotacao(cotacao_id, fornecedor_vencedor_id, ...) → uuid
//   - RPC fn_resumo_cotacao(cotacao_id) → table

import { useCallback, useEffect, useMemo, useRef, useState, Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { moedaMascara, moedaParaNumero } from '@/lib/moeda-mascara'
import { CampoMoeda } from '@/components/comum/CampoMoeda'
import { CampoPercent } from '@/lib/ui/CampoPercent'
import ProdutoAutocomplete, { type ProdutoSelecionado } from '@/components/comum/ProdutoAutocomplete'
import {
  Plus, Search, FileText, ShoppingCart, BarChart3, X, Info, Trash2,
  CheckCircle2, Send, Award, Truck, MessageCircle,
} from 'lucide-react'
import CotacaoWhatsAppModal from '@/components/comum/CotacaoWhatsAppModal'
import OrdemFornecimentoCard, { type CondicoesOF } from '@/components/compras/OrdemFornecimento'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

const ROTA_AJUDA = '/dashboard/commerce/compras'

export const dynamic = 'force-dynamic'

const C = {
  espresso: '#3D2314',
  espressoM: '#6B5D4F',
  espressoL: '#9C8E80',
  offWhite: '#FAF7F2',
  white: '#FFFFFF',
  cream: '#F0ECE3',
  border: '#E0D8CC',
  borderL: '#EDE7DA',
  gold: '#C8941A',
  goldD: '#A57A15',
  goldBg: '#FDF7E8',
  green: '#10B981',
  greenBg: '#ECFDF5',
  amber: '#C88A1A',
  amberBg: '#FFF8E1',
  red: '#EF4444',
  redBg: '#FEE2E2',
  blue: '#3B82F6',
  blueBg: '#DBEAFE',
  purple: '#A855F7',
  purpleBg: '#F3E8FF',
  gray: '#94A3B8',
}

type Tab = 'cotacoes' | 'compras'

type Cotacao = {
  id: string
  company_id: string
  numero: string | null
  descricao: string | null
  observacoes: string | null
  data_abertura: string | null
  data_limite: string | null
  data_fechamento: string | null
  status: string
  fornecedor_vencedor_id: string | null
  compra_gerada_id: string | null
  solicitante: string | null
  created_at: string | null
}

type CotacaoItem = {
  id: string
  cotacao_id: string
  ordem: number | null
  produto_id: string | null
  produto_codigo: string | null
  produto_nome: string
  unidade: string | null
  quantidade: number | null
  observacoes: string | null
}

type CotacaoFornecedor = {
  id: string
  cotacao_id: string
  fornecedor_id: string
  fornecedor_nome: string | null
  fornecedor_cnpj: string | null
  status: string
  data_resposta: string | null
  prazo_entrega_dias: number | null
  condicao_pagamento: string | null
  frete_valor: number | null
  subtotal: number | null
  desconto_valor: number | null
  total: number | null
  motivo_recusa: string | null
}

type CotacaoProposta = {
  id: string
  cotacao_fornecedor_id: string
  cotacao_item_id: string
  preco_unitario: number | null
  desconto_percentual: number | null
  subtotal: number | null
  disponivel: boolean | null
}

type Compra = {
  id: string
  company_id: string
  numero: string | null
  cotacao_origem_id: string | null
  fornecedor_id: string | null
  fornecedor_nome: string | null
  fornecedor_cnpj: string | null
  data_pedido: string | null
  data_prevista: string | null
  data_recebimento: string | null
  status: string
  total: number | null
  nf_numero: string | null
  nf_chave: string | null
  nf_data_emissao: string | null
  nf_valor: number | null
  estoque_baixado: boolean | null
  titulos_gerados: boolean | null
  frete_tipo?: string | null
  transportadora?: string | null
  condicao_pagamento?: string | null
  forma_pagamento?: string | null
  observacoes?: string | null
}

type Fornecedor = {
  id: string
  nome_fantasia: string | null
  razao_social: string | null
  cnpj_cpf: string | null
  cpf_cnpj: string | null
  email: string | null
  telefone: string | null
}

const STATUS_COT: Record<string, { label: string; bg: string; fg: string }> = {
  rascunho:     { label: 'Rascunho',    bg: C.cream,    fg: C.espresso },
  enviada:      { label: 'Enviada',     bg: C.goldBg,   fg: C.goldD },
  em_resposta:  { label: 'Em resposta', bg: C.blueBg,   fg: C.blue },
  fechada:      { label: 'Fechada',     bg: C.purpleBg, fg: C.purple },
  aprovada:     { label: 'Aprovada',    bg: C.greenBg,  fg: C.green },
  cancelada:    { label: 'Cancelada',   bg: C.redBg,    fg: C.red },
}

const STATUS_COMP: Record<string, { label: string; bg: string; fg: string }> = {
  aberta:               { label: 'Aberta',              bg: C.cream,    fg: C.espresso },
  aguardando_entrega:   { label: 'Aguardando entrega',  bg: C.goldBg,   fg: C.goldD },
  recebida_parcial:     { label: 'Recebida parcial',    bg: C.blueBg,   fg: C.blue },
  recebida_total:       { label: 'Recebida total',      bg: C.greenBg,  fg: C.green },
  finalizada:           { label: 'Finalizada',          bg: C.purpleBg, fg: C.purple },
  cancelada:            { label: 'Cancelada',           bg: C.redBg,    fg: C.red },
}

const fmtBRL = (v: number | null | undefined) =>
  (v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const fmtDate = (d: string | null | undefined) =>
  d ? new Date(d + (d.length === 10 ? 'T00:00:00' : '')).toLocaleDateString('pt-BR') : '—'

export default function ComprasPage() {
  return (
    <Suspense fallback={<div style={{ padding: 40, textAlign: 'center', color: C.espressoM }}>Carregando…</div>}>
      <ComprasInner />
    </Suspense>
  )
}

function ComprasInner() {
  const { companyIds, selInfo, loading: companiesLoading, sel } = useCompanyIds()
  const companyIdUnico = selInfo.tipo === 'empresa' && sel ? sel : null
  const canCreate = !!companyIdUnico

  const [tab, setTab] = useState<Tab>('cotacoes')
  const [cotacoes, setCotacoes] = useState<Cotacao[]>([])
  const [compras, setCompras] = useState<Compra[]>([])
  const [loading, setLoading] = useState(false)
  const [msg, setMsg] = useState('')
  const [erro, setErro] = useState('')

  const [filtroBusca, setFiltroBusca] = useState('')
  const [filtroStatus, setFiltroStatus] = useState('')

  const [cotSel, setCotSel] = useState<Cotacao | null>(null)
  const [compSel, setCompSel] = useState<Compra | null>(null)
  const [showNova, setShowNova] = useState(false)
  const [showNovaCompra, setShowNovaCompra] = useState(false)
  const [showCompare, setShowCompare] = useState<Cotacao | null>(null)

  // FIX-VAZAMENTO-JORDANA (07/07): tela operacional — nunca consolida
  // multi-empresa. Gate estrito em companyIdUnico + .eq (era .in(companyIds)).
  const carregar = useCallback(async () => {
    if (!companyIdUnico) {
      setCotacoes([]); setCompras([])
      return
    }
    setLoading(true)
    setErro('')
    const [cot, comp] = await Promise.all([
      supabase.from('erp_cotacoes').select('*').eq('company_id', companyIdUnico).order('created_at', { ascending: false }).limit(200),
      supabase.from('erp_compras').select('*').eq('company_id', companyIdUnico).order('created_at', { ascending: false }).limit(200),
    ])
    if (cot.error) setErro('Cotações: ' + erroAmigavel(cot.error))
    else setCotacoes((cot.data ?? []) as Cotacao[])
    if (comp.error) setErro('Compras: ' + erroAmigavel(comp.error))
    else setCompras((comp.data ?? []) as Compra[])
    setLoading(false)
  }, [companyIdUnico])

  useEffect(() => {
    if (companiesLoading) return
    void carregar()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyIdUnico, companiesLoading])

  // #1677 (B3): a tela Pendências de compra abre direto na cotação gerada da solicitação (?cotacao=<id>).
  // Abre uma vez só: fechar a cotação e recarregar a lista não a reabre.
  const cotacaoDoLink = useSearchParams().get('cotacao')
  const linkAberto = useRef(false)
  useEffect(() => {
    if (!cotacaoDoLink || linkAberto.current) return
    const alvo = cotacoes.find((c) => c.id === cotacaoDoLink)
    if (alvo) { linkAberto.current = true; setTab('cotacoes'); setCotSel(alvo) }
  }, [cotacaoDoLink, cotacoes])

  const flash = (m: string) => { setMsg(m); window.setTimeout(() => setMsg(''), 3500) }
  const flashErr = (m: string) => { setErro(m); window.setTimeout(() => setErro(''), 5000) }

  async function enviarCotacao(id: string) {
    const { error } = await supabase.from('erp_cotacoes').update({ status: 'enviada', updated_at: new Date().toISOString() }).eq('id', id)
    if (error) { flashErr(erroAmigavel(error)); return }
    setCotacoes((prev) => prev.map((c) => (c.id === id ? { ...c, status: 'enviada' } : c)))
    if (cotSel?.id === id) setCotSel({ ...cotSel, status: 'enviada' })
    flash('Cotação marcada como enviada.')
  }

  async function cancelarCotacao(id: string) {
    if (!confirm('Cancelar esta cotação?')) return
    const { error } = await supabase.from('erp_cotacoes').update({ status: 'cancelada', updated_at: new Date().toISOString() }).eq('id', id)
    if (error) { flashErr(erroAmigavel(error)); return }
    setCotacoes((prev) => prev.map((c) => (c.id === id ? { ...c, status: 'cancelada' } : c)))
    if (cotSel?.id === id) setCotSel(null)
    flash('Cotação cancelada.')
  }

  async function aprovarFornecedor(cotacaoId: string, fornecedorId: string) {
    const { error } = await supabase.rpc('fn_aprovar_proposta_cotacao', {
      p_cotacao_id: cotacaoId,
      p_fornecedor_vencedor_id: fornecedorId,
    })
    if (error) { flashErr(erroAmigavel(error)); return }
    flash('Cotação aprovada e pedido de compra gerado!')
    setShowCompare(null)
    setCotSel(null)
    await carregar()
    setTab('compras')
  }

  async function avancarCompra(compraId: string, novoStatus: string) {
    const patch: { status: string; data_recebimento?: string; updated_at: string } = {
      status: novoStatus,
      updated_at: new Date().toISOString(),
    }
    if (novoStatus === 'recebida_total') patch.data_recebimento = new Date().toISOString().slice(0, 10)
    const { error } = await supabase.from('erp_compras').update(patch).eq('id', compraId)
    if (error) { flashErr(erroAmigavel(error)); return }
    setCompras((prev) => prev.map((c) => (c.id === compraId ? { ...c, ...patch } : c)))
    if (compSel?.id === compraId) setCompSel({ ...compSel, ...patch })
    flash('Status atualizado.')
  }

  // Entrada de estoque é SÓ pela NF de compra (Documentos Recebidos) — o botão "Receber" saiu daqui (pedido Jordana).
  async function recarregarCompra(compraId: string) {
    await carregar()
    if (compSel?.id === compraId) {
      const fresh = (await supabase.from('erp_compras').select('*').eq('id', compraId).single()).data as Compra | null
      if (fresh) setCompSel(fresh)
    }
  }

  async function gerarTitulosCompra(compraId: string) {
    if (!confirm('Gerar os títulos a pagar a partir desta compra?')) return
    const { data, error } = await supabase.rpc('fn_compra_gerar_titulos', { p_compra_id: compraId })
    if (error) { flashErr(erroAmigavel(error)); return }
    const resp = data as { ok?: boolean; qtd_parcelas?: number } | null
    flash(`Títulos gerados · ${resp?.qtd_parcelas ?? 0} parcela(s) em contas a pagar.`)
    await carregar()
    if (compSel?.id === compraId) {
      const fresh = (await supabase.from('erp_compras').select('*').eq('id', compraId).single()).data as Compra | null
      if (fresh) setCompSel(fresh)
    }
  }

  const cotFiltradas = useMemo(() => {
    const q = filtroBusca.trim().toLowerCase()
    return cotacoes.filter((c) => {
      if (filtroStatus && c.status !== filtroStatus) return false
      if (!q) return true
      return (
        (c.numero ?? '').toLowerCase().includes(q) ||
        (c.descricao ?? '').toLowerCase().includes(q) ||
        (c.solicitante ?? '').toLowerCase().includes(q)
      )
    })
  }, [cotacoes, filtroBusca, filtroStatus])

  const compFiltradas = useMemo(() => {
    const q = filtroBusca.trim().toLowerCase()
    return compras.filter((c) => {
      if (filtroStatus && c.status !== filtroStatus) return false
      if (!q) return true
      return (
        (c.numero ?? '').toLowerCase().includes(q) ||
        (c.fornecedor_nome ?? '').toLowerCase().includes(q) ||
        (c.nf_numero ?? '').toLowerCase().includes(q)
      )
    })
  }, [compras, filtroBusca, filtroStatus])

  return (
    <div style={{ padding: 'clamp(16px, 3vw, 24px)', maxWidth: 1280, margin: '0 auto', color: C.espresso }}>
      <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <ShoppingCart size={26} style={{ color: C.gold }} />
          <div>
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 700 }}>Compras & Cotações</h1>
            <p style={{ margin: 0, fontSize: 12, color: C.espressoM }}>Cotação multi-fornecedor → comparativo → pedido de compra</p>
          </div>
        </div>
        {tab === 'cotacoes' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button onClick={() => setShowNova(true)} disabled={!canCreate} title={canCreate ? '' : 'Selecione uma empresa específica'}
              style={btnPrincipal(canCreate)}>
              <Plus size={14} /> Nova Cotação
            </button>
            <AjudaCampo chave="commerce.compras.nova_cotacao" rota={ROTA_AJUDA} />
          </div>
        )}
        {tab === 'compras' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button onClick={() => setShowNovaCompra(true)} disabled={!canCreate} title={canCreate ? '' : 'Selecione uma empresa específica'}
              style={btnPrincipal(canCreate)} data-testid="commerce-nova-compra">
              <Plus size={14} /> Nova compra
            </button>
            <AjudaCampo chave="commerce.compras.nova_compra" rota={ROTA_AJUDA} />
          </div>
        )}
      </header>

      <div style={{ display: 'flex', gap: 4, marginBottom: 14, borderBottom: `1px solid ${C.border}`, alignItems: 'center' }}>
        <TabBtn ativo={tab === 'cotacoes'} onClick={() => setTab('cotacoes')} icon={<FileText size={14} />} label="Cotações" count={cotacoes.length} />
        <AjudaCampo chave="commerce.compras.aba_cotacoes" rota={ROTA_AJUDA} />
        <TabBtn ativo={tab === 'compras'} onClick={() => setTab('compras')} icon={<ShoppingCart size={14} />} label="Pedidos de Compra" count={compras.length} />
        <AjudaCampo chave="commerce.compras.aba_pedidos" rota={ROTA_AJUDA} />
      </div>

      {/* FIX-VAZAMENTO-JORDANA (07/07): NAO consolida multi-empresa */}
      {selInfo.tipo !== 'empresa' && companyIds.length > 0 && (
        <div style={{ marginBottom: 12, padding: '10px 14px', background: C.amberBg, border: `1px solid ${C.amber}55`, borderRadius: 8, color: C.amber, fontSize: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
          <Info size={14} />
          <span>Selecione uma empresa específica no menu superior. Compras é operacional por empresa — não exibe dados consolidados.</span>
        </div>
      )}

      {msg && <div onClick={() => setMsg('')} style={{ marginBottom: 12, padding: '10px 14px', background: C.greenBg, border: `1px solid ${C.green}55`, borderRadius: 8, color: C.green, fontSize: 12, cursor: 'pointer' }}>{msg}</div>}
      {erro && <div onClick={() => setErro('')} style={{ marginBottom: 12, padding: '10px 14px', background: C.redBg, border: `1px solid ${C.red}55`, borderRadius: 8, color: C.red, fontSize: 12, cursor: 'pointer' }}>{erro}</div>}

      {/* Filtros */}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', background: C.offWhite, border: `1px solid ${C.border}`, borderRadius: 10, padding: 12, marginBottom: 12 }}>
        <div style={{ position: 'relative', flex: '1 1 220px', minWidth: 180, display: 'flex', alignItems: 'center', gap: 6 }}>
          <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: C.espressoL }} />
          <input type="text" placeholder={tab === 'cotacoes' ? 'Buscar por número, descrição, solicitante…' : 'Buscar por número, fornecedor, NF…'}
            value={filtroBusca} onChange={(e) => setFiltroBusca(e.target.value)}
            style={{ width: '100%', padding: '8px 10px 8px 32px', border: `1px solid ${C.border}`, borderRadius: 8, fontSize: 13, background: C.white, color: C.espresso, outline: 'none' }} />
          <AjudaCampo chave="commerce.compras.busca" rota={ROTA_AJUDA} />
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <select value={filtroStatus} onChange={(e) => setFiltroStatus(e.target.value)} style={selInpStyle}>
            <option value="">Todos os status</option>
            {Object.keys(tab === 'cotacoes' ? STATUS_COT : STATUS_COMP).map((s) => (
              <option key={s} value={s}>{(tab === 'cotacoes' ? STATUS_COT : STATUS_COMP)[s].label}</option>
            ))}
          </select>
          <AjudaCampo chave="commerce.compras.filtro_status" rota={ROTA_AJUDA} />
        </div>
        <span style={{ marginLeft: 'auto', fontSize: 11, color: C.espressoM }}>
          {tab === 'cotacoes' ? cotFiltradas.length : compFiltradas.length} de {tab === 'cotacoes' ? cotacoes.length : compras.length}
        </span>
      </div>

      {companiesLoading || loading ? (
        <div style={{ padding: 40, textAlign: 'center', color: C.espressoM, fontSize: 13 }}>Carregando…</div>
      ) : companyIds.length === 0 ? (
        <EmptyState titulo="Nenhuma empresa disponível" texto="Selecione uma empresa no menu superior ou peça ao administrador para te vincular." />
      ) : !companyIdUnico ? (
        <EmptyState titulo="Selecione uma empresa" texto="Compras é operacional por empresa. Escolha uma empresa específica no menu superior." />
      ) : tab === 'cotacoes' ? (
        <TabelaCotacoes rows={cotFiltradas} total={cotacoes.length} onSelect={setCotSel} onCompare={setShowCompare} canCreate={canCreate} onCreate={() => setShowNova(true)} />
      ) : (
        <TabelaCompras rows={compFiltradas} total={compras.length} cotacoes={cotacoes} onSelect={setCompSel} />
      )}

      {cotSel && (
        <DrawerCotacao
          cotacao={cotSel}
          onClose={() => setCotSel(null)}
          onEnviar={() => enviarCotacao(cotSel.id)}
          onCancelar={() => cancelarCotacao(cotSel.id)}
          onCompare={() => setShowCompare(cotSel)}
        />
      )}

      {compSel && (
        <DrawerCompra
          compra={compSel}
          cotacaoOrigem={compSel.cotacao_origem_id ? cotacoes.find((c) => c.id === compSel.cotacao_origem_id) : null}
          onClose={() => setCompSel(null)}
          onAvancar={(novoStatus) => avancarCompra(compSel.id, novoStatus)}
          onGerarTitulos={() => gerarTitulosCompra(compSel.id)}
          onRecarregar={() => recarregarCompra(compSel.id)}
          onCondicoes={(cond) => {
            setCompras((prev) => prev.map((c) => (c.id === compSel.id ? { ...c, ...cond } : c)))
            setCompSel({ ...compSel, ...cond })
          }}
        />
      )}

      {showNovaCompra && companyIdUnico && (
        <ModalNovaCompra
          companyId={companyIdUnico}
          onClose={() => setShowNovaCompra(false)}
          onCreated={async (id) => {
            setShowNovaCompra(false)
            await carregar()
            const c = (await supabase.from('erp_compras').select('*').eq('id', id).single()).data as Compra | null
            if (c) { setTab('compras'); setCompSel(c) }
          }}
          flash={flash}
          flashErr={flashErr}
        />
      )}

      {showCompare && (
        <ModalComparativo
          cotacao={showCompare}
          onClose={() => setShowCompare(null)}
          onAprovar={(fornecedorRealId) => aprovarFornecedor(showCompare.id, fornecedorRealId)}
        />
      )}

      {showNova && companyIdUnico && (
        <ModalNovaCotacao
          companyId={companyIdUnico}
          onClose={() => setShowNova(false)}
          onCreated={async (id) => {
            setShowNova(false)
            await carregar()
            const c = (await supabase.from('erp_cotacoes').select('*').eq('id', id).single()).data as Cotacao | null
            if (c) setCotSel(c)
          }}
          flash={flash}
          flashErr={flashErr}
        />
      )}
    </div>
  )
}

// ════════════════════════════════════════════════════════════
// Tabelas
// ════════════════════════════════════════════════════════════

function TabelaCotacoes({ rows, total, onSelect, onCompare, canCreate, onCreate }: { rows: Cotacao[]; total: number; onSelect: (c: Cotacao) => void; onCompare: (c: Cotacao) => void; canCreate: boolean; onCreate: () => void }) {
  if (total === 0) return <EmptyState titulo="Nenhuma cotação ainda" texto="Crie uma cotação para solicitar propostas de múltiplos fornecedores e comparar os preços lado a lado." cta={canCreate ? { label: '+ Nova cotação', onClick: onCreate } : undefined} />
  if (rows.length === 0) return <div style={{ padding: 30, textAlign: 'center', color: C.espressoM, fontSize: 13, background: C.offWhite, border: `1px dashed ${C.border}`, borderRadius: 10 }}>Nenhuma cotação corresponde aos filtros.</div>
  return (
    <div style={{ background: C.offWhite, border: `1px solid ${C.border}`, borderRadius: 10, overflow: 'hidden' }}>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 860 }}>
          <thead style={{ background: C.cream }}>
            <tr><Th ajuda="commerce.compras.col_numero">Número</Th><Th ajuda="commerce.compras.col_descricao">Descrição</Th><Th ajuda="commerce.compras.col_solicitante">Solicitante</Th><Th ajuda="commerce.compras.col_abertura">Abertura</Th><Th ajuda="commerce.compras.col_limite">Limite</Th><Th ajuda="commerce.compras.col_status">Status</Th><Th align="right" ajuda="commerce.compras.col_acoes">Ações</Th></tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id} style={{ cursor: 'pointer', borderTop: `1px solid ${C.borderL}` }}
                onMouseEnter={(e) => (e.currentTarget.style.background = C.cream)}
                onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
              >
                <Td onClick={() => onSelect(c)}><span style={{ fontFamily: 'monospace', fontWeight: 600 }}>{c.numero ?? '—'}</span></Td>
                <Td onClick={() => onSelect(c)}>{c.descricao ?? '—'}</Td>
                <Td onClick={() => onSelect(c)}>{c.solicitante ?? '—'}</Td>
                <Td onClick={() => onSelect(c)}>{fmtDate(c.data_abertura)}</Td>
                <Td onClick={() => onSelect(c)}>{fmtDate(c.data_limite)}</Td>
                <Td onClick={() => onSelect(c)}><StatusBadge status={c.status} mapa={STATUS_COT} /></Td>
                <Td align="right">
                  <button onClick={(e) => { e.stopPropagation(); onCompare(c) }} style={btnMini}>
                    <BarChart3 size={12} /> Comparar
                  </button>
                </Td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function TabelaCompras({ rows, total, cotacoes, onSelect }: { rows: Compra[]; total: number; cotacoes: Cotacao[]; onSelect: (c: Compra) => void }) {
  const cotMap = useMemo(() => Object.fromEntries(cotacoes.map((c) => [c.id, c])), [cotacoes])
  if (total === 0) return <EmptyState titulo="Nenhum pedido de compra" texto="Pedidos de compra são gerados automaticamente ao aprovar uma proposta de cotação." />
  if (rows.length === 0) return <div style={{ padding: 30, textAlign: 'center', color: C.espressoM, fontSize: 13, background: C.offWhite, border: `1px dashed ${C.border}`, borderRadius: 10 }}>Nenhum pedido corresponde aos filtros.</div>
  return (
    <div style={{ background: C.offWhite, border: `1px solid ${C.border}`, borderRadius: 10, overflow: 'hidden' }}>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 880 }}>
          <thead style={{ background: C.cream }}>
            <tr><Th ajuda="commerce.compras.col_numero">Número</Th><Th ajuda="commerce.compras.col_fornecedor">Fornecedor</Th><Th ajuda="commerce.compras.col_pedido">Pedido</Th><Th ajuda="commerce.compras.col_prev_entrega">Prev. entrega</Th><Th align="right" ajuda="commerce.compras.col_total">Total</Th><Th ajuda="commerce.compras.col_status">Status</Th><Th ajuda="commerce.compras.col_nf">NF</Th></tr>
          </thead>
          <tbody>
            {rows.map((p) => {
              const cot = p.cotacao_origem_id ? cotMap[p.cotacao_origem_id] : null
              return (
                <tr key={p.id} onClick={() => onSelect(p)} style={{ cursor: 'pointer', borderTop: `1px solid ${C.borderL}` }}
                  onMouseEnter={(e) => (e.currentTarget.style.background = C.cream)}
                  onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                >
                  <Td>
                    <div style={{ fontFamily: 'monospace', fontWeight: 600 }}>{p.numero ?? '—'}</div>
                    {cot && <div style={{ fontSize: 9, color: C.purple }}>📂 Cotação {cot.numero}</div>}
                  </Td>
                  <Td><strong>{p.fornecedor_nome ?? '—'}</strong></Td>
                  <Td>{fmtDate(p.data_pedido)}</Td>
                  <Td>{fmtDate(p.data_prevista)}</Td>
                  <Td align="right"><strong>{fmtBRL(p.total)}</strong></Td>
                  <Td><StatusBadge status={p.status} mapa={STATUS_COMP} /></Td>
                  <Td>{p.nf_numero ? <span style={{ fontSize: 11, color: C.green, fontWeight: 600 }}>{p.nf_numero}</span> : <span style={{ fontSize: 10, color: C.espressoL }}>—</span>}</Td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ════════════════════════════════════════════════════════════
// Drawers
// ════════════════════════════════════════════════════════════

function DrawerCotacao({ cotacao, onClose, onEnviar, onCancelar, onCompare }: {
  cotacao: Cotacao; onClose: () => void; onEnviar: () => void; onCancelar: () => void; onCompare: () => void;
}) {
  const [itens, setItens] = useState<CotacaoItem[]>([])
  const [fornecedores, setFornecedores] = useState<CotacaoFornecedor[]>([])
  // FEAT-FORNECEDOR-VENDEDORES-WHATSAPP-v1
  const [waAberto, setWaAberto] = useState(false)

  useEffect(() => {
    let alive = true
    ;(async () => {
      const [it, fo] = await Promise.all([
        supabase.from('erp_cotacoes_itens').select('*').eq('cotacao_id', cotacao.id).order('ordem', { nullsFirst: true }),
        supabase.from('erp_cotacoes_fornecedores').select('*').eq('cotacao_id', cotacao.id).order('fornecedor_nome'),
      ])
      if (!alive) return
      setItens((it.data ?? []) as CotacaoItem[])
      setFornecedores((fo.data ?? []) as CotacaoFornecedor[])
    })()
    return () => { alive = false }
  }, [cotacao.id])

  const canEnviar = cotacao.status === 'rascunho'
  const canCancelar = cotacao.status !== 'aprovada' && cotacao.status !== 'cancelada'

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 90, display: 'flex', justifyContent: 'flex-end' }}>
      <aside onClick={(e) => e.stopPropagation()} style={{ width: 'min(720px, 100%)', height: '100%', background: C.offWhite, overflowY: 'auto', boxShadow: '-8px 0 24px rgba(0,0,0,0.15)' }}>
        <header style={{ position: 'sticky', top: 0, background: C.offWhite, borderBottom: `1px solid ${C.border}`, padding: '16px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'start', gap: 12, zIndex: 1 }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 10, color: C.espressoM, textTransform: 'uppercase', fontWeight: 600, marginBottom: 4 }}>Cotação</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700, fontFamily: 'monospace' }}>{cotacao.numero ?? '—'}</h2>
              <StatusBadge status={cotacao.status} mapa={STATUS_COT} />
            </div>
            {cotacao.descricao && <p style={{ margin: '4px 0 0', fontSize: 12, color: C.espressoM }}>{cotacao.descricao}</p>}
          </div>
          <button onClick={onClose} style={{ background: 'none', border: `1px solid ${C.border}`, borderRadius: 8, padding: '6px 10px', cursor: 'pointer', color: C.espressoM }}><X size={16} /></button>
        </header>

        <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card titulo="Identificação">
            <Row label="Solicitante" value={cotacao.solicitante ?? '—'} />
            <Row label="Abertura" value={fmtDate(cotacao.data_abertura)} />
            <Row label="Limite" value={fmtDate(cotacao.data_limite)} />
            {cotacao.data_fechamento && <Row label="Fechada em" value={fmtDate(cotacao.data_fechamento)} />}
          </Card>

          <Card titulo={`Itens · ${itens.length}`}>
            {itens.length === 0 ? <p style={{ fontSize: 12, color: C.espressoM, fontStyle: 'italic', margin: 0 }}>Sem itens.</p> : (
              <table style={{ width: '100%', fontSize: 11, borderCollapse: 'collapse' }}>
                <thead><tr style={{ background: C.cream }}><Th>Produto</Th><Th align="right">Qtd</Th><Th>Unid.</Th></tr></thead>
                <tbody>
                  {itens.map((it) => (
                    <tr key={it.id} style={{ borderTop: `1px solid ${C.borderL}` }}>
                      <Td><strong>{it.produto_nome}</strong>{it.produto_codigo && <span style={{ fontSize: 9, color: C.espressoM, fontFamily: 'monospace', marginLeft: 6 }}>{it.produto_codigo}</span>}</Td>
                      <Td align="right">{it.quantidade}</Td>
                      <Td>{it.unidade ?? '—'}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>

          <Card titulo={`Fornecedores convidados · ${fornecedores.length}`}>
            {fornecedores.length === 0 ? <p style={{ fontSize: 12, color: C.espressoM, fontStyle: 'italic', margin: 0 }}>Sem fornecedores convidados.</p> : (
              <table style={{ width: '100%', fontSize: 11, borderCollapse: 'collapse' }}>
                <thead><tr style={{ background: C.cream }}><Th>Fornecedor</Th><Th>Status</Th><Th align="right">Total</Th></tr></thead>
                <tbody>
                  {fornecedores.map((f) => (
                    <tr key={f.id} style={{ borderTop: `1px solid ${C.borderL}` }}>
                      <Td>
                        <div style={{ fontWeight: 600 }}>{f.fornecedor_nome}</div>
                        {f.fornecedor_cnpj && <span style={{ fontSize: 9, color: C.espressoM }}>{f.fornecedor_cnpj}</span>}
                      </Td>
                      <Td><span style={{ fontSize: 9, padding: '2px 6px', borderRadius: 4, background: C.cream, color: C.espressoM, textTransform: 'uppercase', fontWeight: 600 }}>{f.status}</span></Td>
                      <Td align="right">{Number(f.total ?? 0) > 0 ? <strong>{fmtBRL(f.total)}</strong> : <span style={{ color: C.espressoL }}>—</span>}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end', paddingTop: 8, borderTop: `1px solid ${C.border}` }}>
            {canEnviar && <button onClick={onEnviar} style={btnSec}><Send size={14} /> Marcar enviada</button>}
            {/* FEAT-FORNECEDOR-VENDEDORES-WHATSAPP-v1 */}
            <button onClick={() => setWaAberto(true)} data-testid="cot-wa-abrir" style={{ ...btnSec, borderColor: '#25D366', color: '#1A8849' }}>
              <MessageCircle size={14} /> Enviar por WhatsApp
            </button>
            <button onClick={onCompare} style={btnPri}><BarChart3 size={14} /> Comparar propostas</button>
            {canCancelar && <button onClick={onCancelar} style={{ ...btnSec, borderColor: C.red, color: C.red }}><X size={14} /> Cancelar cotação</button>}
            {cotacao.compra_gerada_id && <span style={{ fontSize: 11, color: C.purple, fontWeight: 600, alignSelf: 'center' }}>✓ Compra gerada</span>}
          </div>
        </div>
      </aside>
      {waAberto && (
        <CotacaoWhatsAppModal
          cotacaoId={cotacao.id}
          numero={cotacao.numero}
          onClose={() => setWaAberto(false)}
        />
      )}
    </div>
  )
}

function DrawerCompra({ compra, cotacaoOrigem, onClose, onAvancar, onGerarTitulos, onCondicoes, onRecarregar }: { compra: Compra; cotacaoOrigem: Cotacao | null | undefined; onClose: () => void; onAvancar: (s: string) => void; onGerarTitulos: () => void; onCondicoes: (c: CondicoesOF) => void; onRecarregar: () => void | Promise<void> }) {
  const [itens, setItens] = useState<{ id: string; produto_nome: string; produto_codigo: string | null; unidade: string | null; quantidade: number; quantidade_recebida: number | null; preco_unitario: number | null; subtotal: number | null }[]>([])

  useEffect(() => {
    let alive = true
    ;(async () => {
      const { data } = await supabase.from('erp_compras_itens').select('id,produto_nome,produto_codigo,unidade,quantidade,quantidade_recebida,preco_unitario,subtotal').eq('compra_id', compra.id).order('ordem', { nullsFirst: true })
      if (alive) setItens(data ?? [])
    })()
    return () => { alive = false }
  }, [compra.id])

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 90, display: 'flex', justifyContent: 'flex-end' }}>
      <aside onClick={(e) => e.stopPropagation()} style={{ width: 'min(720px, 100%)', height: '100%', background: C.offWhite, overflowY: 'auto', boxShadow: '-8px 0 24px rgba(0,0,0,0.15)' }}>
        <header style={{ position: 'sticky', top: 0, background: C.offWhite, borderBottom: `1px solid ${C.border}`, padding: '16px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'start', gap: 12 }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 10, color: C.espressoM, textTransform: 'uppercase', fontWeight: 600 }}>Pedido de compra</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
              <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700, fontFamily: 'monospace' }}>{compra.numero ?? '—'}</h2>
              <StatusBadge status={compra.status} mapa={STATUS_COMP} />
            </div>
            {cotacaoOrigem && <p style={{ margin: '4px 0 0', fontSize: 11, color: C.purple }}>📂 Originado da cotação <strong>{cotacaoOrigem.numero}</strong></p>}
          </div>
          <button onClick={onClose} style={{ background: 'none', border: `1px solid ${C.border}`, borderRadius: 8, padding: '6px 10px', cursor: 'pointer', color: C.espressoM }}><X size={16} /></button>
        </header>

        <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card titulo="Fornecedor & Datas">
            <Row label="Fornecedor" value={compra.fornecedor_nome ?? '—'} />
            {compra.fornecedor_cnpj && <Row label="CNPJ" value={compra.fornecedor_cnpj} />}
            <Row label="Data pedido" value={fmtDate(compra.data_pedido)} />
            <Row label="Previsão entrega" value={fmtDate(compra.data_prevista)} />
            {compra.data_recebimento && <Row label="Recebido em" value={fmtDate(compra.data_recebimento)} />}
          </Card>

          <Card titulo={`Itens · ${itens.length}`}>
            {itens.length === 0 ? <p style={{ fontSize: 12, color: C.espressoM, fontStyle: 'italic', margin: 0 }}>Sem itens.</p> : (
              <table style={{ width: '100%', fontSize: 11, borderCollapse: 'collapse' }}>
                <thead><tr style={{ background: C.cream }}><Th>Produto</Th><Th align="right">Qtd</Th><Th align="right">Recebido</Th><Th align="right">Subtotal</Th></tr></thead>
                <tbody>
                  {itens.map((it) => (
                    <tr key={it.id} style={{ borderTop: `1px solid ${C.borderL}` }}>
                      <Td><strong>{it.produto_nome}</strong>{it.produto_codigo && <span style={{ fontSize: 9, color: C.espressoM, fontFamily: 'monospace', marginLeft: 6 }}>{it.produto_codigo}</span>}</Td>
                      <Td align="right">{it.quantidade} {it.unidade}</Td>
                      <Td align="right">{Number(it.quantidade_recebida ?? 0)}</Td>
                      <Td align="right"><strong>{fmtBRL(it.subtotal)}</strong></Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>

          <Card titulo="Total">
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14 }}>
              <strong>Total</strong>
              <strong style={{ color: C.gold }}>{fmtBRL(compra.total)}</strong>
            </div>
          </Card>

          <OrdemFornecimentoCard
            key={compra.id}
            compraId={compra.id}
            inicial={{
              data_prevista: compra.data_prevista, frete_tipo: compra.frete_tipo ?? null, transportadora: compra.transportadora ?? null,
              condicao_pagamento: compra.condicao_pagamento ?? null, forma_pagamento: compra.forma_pagamento ?? null, observacoes: compra.observacoes ?? null,
            }}
            editavel={!compra.titulos_gerados && !['finalizada', 'cancelada'].includes(compra.status)}
            onSalvo={onCondicoes}
          />

          {/* Recebimento & NF — a entrada de estoque é feita pela NF de compra (Documentos Recebidos), não aqui. */}
          <PainelVincularNF compra={compra} onMudou={onRecarregar} />

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end', paddingTop: 8, borderTop: `1px solid ${C.border}` }}>
            {compra.status === 'aberta' && (
              <button onClick={() => onAvancar('aguardando_entrega')} style={btnSec}><Truck size={14} /> Aguardando entrega</button>
            )}
            {!compra.titulos_gerados && compra.estoque_baixado && (
              <button onClick={onGerarTitulos} data-testid="commerce-gerar-titulos" style={btnPri}><FileText size={14} /> Gerar financeiro</button>
            )}
            {compra.status === 'recebida_total' && compra.estoque_baixado && compra.titulos_gerados && (
              <button onClick={() => onAvancar('finalizada')} style={btnPri}><Award size={14} /> Finalizar</button>
            )}
          </div>
        </div>
      </aside>
    </div>
  )
}

// ════════════════════════════════════════════════════════════
// Recebimento & NF — a entrada de estoque vem da NF de compra (Documentos Recebidos); aqui só se VINCULA a NF.
// ════════════════════════════════════════════════════════════
type NFVinculo = {
  id: string; numero: string | null; serie: string | null; chave_acesso: string | null
  data_emissao: string | null; valor_total: number | null; estoque_status: string | null; lancado_pagar: boolean | null
}
type NFCandidata = NFVinculo & { emitente_razao: string | null; emitente_cnpj: string | null; sugerida: boolean }

const ESTOQUE_ROTULO: Record<string, { t: string; cor: string }> = {
  completo: { t: 'Completo', cor: C.green },
  parcial: { t: 'Parcial', cor: C.amber },
  pendente: { t: 'Pendente', cor: C.espressoM },
  nao_aplicavel: { t: 'Não aplicável', cor: C.espressoL },
}
const fmtMoeda = (v: number | null | undefined) =>
  v == null ? '—' : new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v)
const fmtDataBR = (iso: string | null) => { if (!iso) return '—'; try { return new Date(iso + 'T00:00:00').toLocaleDateString('pt-BR') } catch { return '—' } }

function PainelVincularNF({ compra, onMudou }: { compra: Compra; onMudou: () => void | Promise<void> }) {
  const [nf, setNf] = useState<NFVinculo | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [escolhendo, setEscolhendo] = useState(false)
  const [candidatas, setCandidatas] = useState<NFCandidata[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  const carregarVinculo = useCallback(async () => {
    setCarregando(true)
    const { data } = await supabase.from('erp_nfe_recebidas')
      .select('id, numero, serie, chave_acesso, data_emissao, valor_total, estoque_status, lancado_pagar')
      .eq('pedido_compra_id', compra.id).maybeSingle()
    setNf((data as NFVinculo | null) ?? null)
    setCarregando(false)
  }, [compra.id])
  useEffect(() => { void carregarVinculo() }, [carregarVinculo])

  async function abrirCandidatas() {
    setEscolhendo(true); setCandidatas(null); setMsg(null)
    const { data, error } = await supabase.rpc('fn_compra_nfe_candidatas', { p_compra_id: compra.id })
    if (error) { setMsg(erroAmigavel(error)); setCandidatas([]); return }
    const r = data as { ok?: boolean; candidatas?: NFCandidata[] } | null
    setCandidatas(r?.ok ? (r.candidatas ?? []) : [])
  }
  async function vincular(nfeId: string) {
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc('fn_compra_vincular_nfe', { p_compra_id: compra.id, p_nfe_recebida_id: nfeId })
    setBusy(false)
    if (error) { setMsg(erroAmigavel(error)); return }
    const r = data as { ok?: boolean; aviso?: string | null } | null
    if (r?.ok === false) { setMsg(r?.aviso ?? 'Não foi possível vincular a NF.'); return }
    setEscolhendo(false); setMsg(r?.aviso ?? null)
    await carregarVinculo(); await onMudou()
  }
  async function desvincular() {
    if (!nf) return
    if (!confirm('Desvincular esta NF da compra?')) return
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc('fn_compra_desvincular_nfe', { p_compra_id: compra.id, p_nfe_recebida_id: nf.id })
    setBusy(false)
    if (error) { setMsg(erroAmigavel(error)); return }
    const r = data as { ok?: boolean; aviso?: string | null } | null
    if (r?.ok === false) { setMsg(r?.aviso ?? 'Não foi possível desvincular.'); return }
    await carregarVinculo(); await onMudou()
  }

  const est = nf?.estoque_status ? (ESTOQUE_ROTULO[nf.estoque_status] ?? { t: nf.estoque_status, cor: C.espressoM }) : null
  const semEntrada = !nf?.estoque_status || ['pendente', 'nao_aplicavel'].includes(nf.estoque_status)
  const valorDifere = nf?.valor_total != null && compra.total != null && Math.abs(nf.valor_total - compra.total) > 0.01

  return (
    <Card titulo="Recebimento & NF" ajuda="commerce.compras.vincular_nfe">
      {carregando ? (
        <span style={{ fontSize: 12, color: C.espressoM }}>Carregando…</span>
      ) : nf ? (
        <>
          <Row label="NF do fornecedor" value={<strong style={{ color: C.green }}>{nf.numero ?? '—'}{nf.serie ? `/${nf.serie}` : ''}</strong>} />
          <Row label="Emissão" value={fmtDataBR(nf.data_emissao)} />
          <Row label="Valor da NF" value={fmtMoeda(nf.valor_total)} />
          {nf.chave_acesso && <Row label="Chave" value={<span style={{ fontFamily: 'monospace', fontSize: 10.5, wordBreak: 'break-all' }}>{nf.chave_acesso}</span>} />}
          <Row label={<span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>Estoque da NF<AjudaCampo chave="commerce.compras.nfe_estoque" rota={ROTA_AJUDA} /></span>}
            value={<span style={{ color: est?.cor, fontWeight: 600 }}>{est?.t ?? '—'}</span>} />
          {compra.titulos_gerados && <Row label="Financeiro" value={<span style={{ color: C.green, fontWeight: 600 }}>✓ Contas a pagar pela NF</span>} />}
          {valorDifere && (
            <div style={{ fontSize: 11, color: C.amber, background: C.amberBg, border: `1px solid ${C.amber}40`, borderRadius: 6, padding: '6px 8px' }}>
              ⚠ O valor da NF ({fmtMoeda(nf.valor_total)}) difere do total da compra ({fmtMoeda(compra.total)}).
            </div>
          )}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
            <a href="/dashboard/compras/documentos-recebidos" data-testid="compra-entrada-nf-link" style={{ ...btnMini, textDecoration: 'none' }}>
              Dar entrada na NF<AjudaCampo chave="commerce.compras.nfe_entrada_link" rota={ROTA_AJUDA} />
            </a>
            {semEntrada && (
              <button type="button" onClick={() => void desvincular()} disabled={busy} data-testid="compra-desvincular-nfe" style={btnSec}>
                <X size={13} /> Desvincular<AjudaCampo chave="commerce.compras.nfe_desvincular" rota={ROTA_AJUDA} />
              </button>
            )}
          </div>
          {msg && <div style={{ fontSize: 11, color: C.espressoM, marginTop: 2 }}>{msg}</div>}
        </>
      ) : escolhendo ? (
        <>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span style={{ fontSize: 11, color: C.espressoM, display: 'inline-flex', alignItems: 'center', gap: 4 }}>Escolha a NF recebida<AjudaCampo chave="commerce.compras.nfe_candidata" rota={ROTA_AJUDA} /></span>
            <button type="button" onClick={() => setEscolhendo(false)} style={{ ...btnSec, padding: '4px 10px' }}><X size={12} /> Fechar</button>
          </div>
          {candidatas == null ? (
            <span style={{ fontSize: 12, color: C.espressoM }}>Carregando…</span>
          ) : candidatas.length === 0 ? (
            <div style={{ fontSize: 12, color: C.espressoM, background: C.offWhite, border: `1px dashed ${C.border}`, borderRadius: 8, padding: 12 }}>
              Nenhuma NF-e recebida disponível nesta empresa. Quando a nota do fornecedor entrar em{' '}
              <a href="/dashboard/compras/documentos-recebidos" style={{ color: C.goldD }}>Documentos Recebidos</a>, ela aparece aqui.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 280, overflowY: 'auto' }}>
              {candidatas.map((c) => {
                const ce = c.estoque_status ? (ESTOQUE_ROTULO[c.estoque_status] ?? { t: c.estoque_status, cor: C.espressoM }) : null
                return (
                  <div key={c.id} style={{ border: `1px solid ${c.sugerida ? C.gold : C.border}`, background: c.sugerida ? C.goldBg : C.white, borderRadius: 8, padding: 8, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 12, color: C.espresso, fontWeight: 600 }}>
                        NF {c.numero ?? '—'}{c.serie ? `/${c.serie}` : ''} · {fmtMoeda(c.valor_total)}
                        {c.sugerida && <span style={{ marginLeft: 6, fontSize: 9.5, fontWeight: 700, color: C.goldD, background: C.white, border: `1px solid ${C.gold}`, borderRadius: 999, padding: '1px 6px' }}>sugerida</span>}
                      </div>
                      <div style={{ fontSize: 10.5, color: C.espressoM, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {c.emitente_razao ?? 'fornecedor'} · {fmtDataBR(c.data_emissao)} · estoque {ce?.t ?? '—'}
                      </div>
                    </div>
                    <button type="button" onClick={() => void vincular(c.id)} disabled={busy} data-testid="compra-vincular-nfe-item" style={{ ...btnPri, padding: '6px 12px' }}>Vincular</button>
                  </div>
                )
              })}
            </div>
          )}
          {msg && <div style={{ fontSize: 11, color: C.red, marginTop: 2 }}>{msg}</div>}
        </>
      ) : (
        <>
          <span style={{ fontSize: 12, color: C.espressoM }}>A entrada de estoque e o financeiro vêm da nota fiscal de compra.</span>
          {compra.estoque_baixado ? (
            <div style={{ fontSize: 11, color: C.espressoM, background: C.offWhite, border: `1px dashed ${C.border}`, borderRadius: 8, padding: 10, marginTop: 4 }}>
              Esta compra teve entrada pelo processo antigo — não recebe NF vinculada.
            </div>
          ) : ['cancelada'].includes(compra.status) ? (
            <span style={{ fontSize: 11, color: C.espressoM }}>Compra cancelada.</span>
          ) : (
            <button type="button" onClick={() => void abrirCandidatas()} data-testid="compra-vincular-nfe" style={{ ...btnPri, marginTop: 4 }}>
              <FileText size={14} /> Vincular NF de compra
            </button>
          )}
          {msg && <div style={{ fontSize: 11, color: C.red, marginTop: 2 }}>{msg}</div>}
        </>
      )}
    </Card>
  )
}

// ════════════════════════════════════════════════════════════
// Modal Comparativo
// ════════════════════════════════════════════════════════════

function ModalComparativo({ cotacao, onClose, onAprovar }: { cotacao: Cotacao; onClose: () => void; onAprovar: (fornecedorRealId: string) => void }) {
  // ONDA-COTACAO-LANCAR-PROPOSTA-v1 · cells viraram inputs · botao Salvar propostas
  const [itens, setItens] = useState<CotacaoItem[]>([])
  const [fornecedores, setFornecedores] = useState<CotacaoFornecedor[]>([])
  const [propostas, setPropostas] = useState<CotacaoProposta[]>([])
  const [resumo, setResumo] = useState<{ menor_valor_total?: number; maior_valor_total?: number; total_propostas?: number; fornecedor_menor_valor?: string } | null>(null)
  const [loading, setLoading] = useState(true)
  // chave: `${itemId}|${cotacaoFornecedorId}` => string do input (preco_unitario)
  const [precosLocais, setPrecosLocais] = useState<Record<string, string>>({})
  const [salvando, setSalvando] = useState(false)
  const [erroSalvar, setErroSalvar] = useState<string | null>(null)
  const [okSalvar, setOkSalvar] = useState<string | null>(null)

  const recarregarPropostas = useCallback(async (fornIds: string[]) => {
    if (fornIds.length === 0) return [] as CotacaoProposta[]
    const { data: props } = await supabase.from('erp_cotacoes_propostas').select('*').in('cotacao_fornecedor_id', fornIds)
    return (props ?? []) as CotacaoProposta[]
  }, [])

  useEffect(() => {
    let alive = true
    ;(async () => {
      setLoading(true)
      const [it, fo, rp] = await Promise.all([
        supabase.from('erp_cotacoes_itens').select('*').eq('cotacao_id', cotacao.id).order('ordem', { nullsFirst: true }),
        supabase.from('erp_cotacoes_fornecedores').select('*').eq('cotacao_id', cotacao.id).order('fornecedor_nome'),
        supabase.rpc('fn_resumo_cotacao', { p_cotacao_id: cotacao.id }),
      ])
      if (!alive) return
      const fornArr = (fo.data ?? []) as CotacaoFornecedor[]
      const itArr = (it.data ?? []) as CotacaoItem[]
      setItens(itArr)
      setFornecedores(fornArr)
      const resumoRow = Array.isArray(rp.data) ? rp.data[0] : null
      setResumo(resumoRow)
      const props = await recarregarPropostas(fornArr.map((f) => f.id))
      if (!alive) return
      setPropostas(props)
      // Pre-carrega state local com precos ja salvos
      const seed: Record<string, string> = {}
      props.forEach((p) => {
        if (p.disponivel !== false && p.preco_unitario != null) {
          seed[`${p.cotacao_item_id}|${p.cotacao_fornecedor_id}`] = String(p.preco_unitario)
        }
      })
      setPrecosLocais(seed)
      setLoading(false)
    })()
    return () => { alive = false }
  }, [cotacao.id, recarregarPropostas])

  const cotReadOnly = cotacao.status === 'aprovada' || cotacao.status === 'cancelada'

  async function salvarPropostas() {
    setErroSalvar(null); setOkSalvar(null)
    setSalvando(true)
    const tarefas: { itemId: string; cfId: string; preco: number }[] = []
    for (const it of itens) {
      for (const f of fornecedores) {
        const k = `${it.id}|${f.id}`
        const raw = precosLocais[k]
        if (raw == null || raw === '') continue
        const preco = moedaParaNumero(raw)
        if (preco == null || !Number.isFinite(preco) || preco < 0) continue
        // Skip se nao mudou em relacao ao banco
        const existente = propostas.find((p) => p.cotacao_item_id === it.id && p.cotacao_fornecedor_id === f.id)
        if (existente && Number(existente.preco_unitario ?? 0) === preco && existente.disponivel !== false) continue
        tarefas.push({ itemId: it.id, cfId: f.id, preco })
      }
    }
    if (tarefas.length === 0) {
      setSalvando(false)
      setErroSalvar('Nada para salvar · digite ao menos um preço novo.')
      return
    }
    let salvas = 0
    for (const t of tarefas) {
      const { data, error } = await supabase.rpc('fn_cotacao_proposta_salvar', {
        p_cotacao_fornecedor_id: t.cfId,
        p_cotacao_item_id: t.itemId,
        p_preco_unitario: t.preco,
        p_desconto_percentual: 0,
      })
      if (error || !(data as { ok?: boolean } | null)?.ok) {
        setSalvando(false)
        setErroSalvar(`Erro ao salvar: ${error?.message ?? ((data as { erro?: string } | null)?.erro ?? 'desconhecido')}`)
        return
      }
      salvas++
    }
    // Recarrega propostas + totais de fornecedores
    const fornIds = fornecedores.map((f) => f.id)
    const [novasProps, novosForn] = await Promise.all([
      recarregarPropostas(fornIds),
      supabase.from('erp_cotacoes_fornecedores').select('*').eq('cotacao_id', cotacao.id).order('fornecedor_nome'),
    ])
    setPropostas(novasProps)
    setFornecedores((novosForn.data ?? []) as CotacaoFornecedor[])
    setSalvando(false)
    setOkSalvar(`${salvas} proposta${salvas === 1 ? '' : 's'} salva${salvas === 1 ? '' : 's'}.`)
    window.setTimeout(() => setOkSalvar(null), 3500)
  }

  // Indexar propostas por (item, fornecedor)
  const propostaMap = useMemo(() => {
    const m: Record<string, CotacaoProposta> = {}
    propostas.forEach((p) => { m[`${p.cotacao_item_id}|${p.cotacao_fornecedor_id}`] = p })
    return m
  }, [propostas])

  // Calcular total por fornecedor + identificar menor
  const totaisPorFornecedor = useMemo(() => {
    const t: Record<string, number> = {}
    fornecedores.forEach((f) => {
      let total = 0
      itens.forEach((it) => {
        const p = propostaMap[`${it.id}|${f.id}`]
        if (p && p.disponivel !== false) {
          const qtd = Number(it.quantidade ?? 0)
          const preco = Number(p.preco_unitario ?? 0)
          total += qtd * preco
        }
      })
      t[f.id] = total
    })
    return t
  }, [fornecedores, itens, propostaMap])

  const fornecedorMenor = useMemo(() => {
    const validos = Object.entries(totaisPorFornecedor).filter(([, v]) => v > 0)
    if (validos.length === 0) return null
    return validos.reduce((a, b) => (a[1] < b[1] ? a : b))[0]
  }, [totaisPorFornecedor])

  // Menor preco por item
  function menorFornecedorPorItem(itemId: string): string | null {
    const candidatos = fornecedores
      .map((f) => ({ fid: f.id, p: propostaMap[`${itemId}|${f.id}`] }))
      .filter((x) => x.p && x.p.disponivel !== false && Number(x.p.preco_unitario ?? 0) > 0)
    if (candidatos.length === 0) return null
    return candidatos.reduce((a, b) => (Number(a.p!.preco_unitario) < Number(b.p!.preco_unitario) ? a : b)).fid
  }

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', zIndex: 110, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: C.offWhite, borderRadius: 12, padding: 24, width: '100%', maxWidth: 1100, maxHeight: '92vh', overflowY: 'auto', border: `1px solid ${C.border}` }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', gap: 12, marginBottom: 16, flexWrap: 'wrap' }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
              Comparativo de propostas
              <span style={{ fontSize: 9, padding: '2px 6px', borderRadius: 4, background: C.goldBg, color: C.gold, fontWeight: 700, letterSpacing: 0.5 }}>cot-prop-v1</span>
            </h3>
            <p style={{ margin: '4px 0 0', fontSize: 12, color: C.espressoM }}>Cotação <strong style={{ fontFamily: 'monospace' }}>{cotacao.numero}</strong> · {cotacao.descricao}</p>
          </div>
          <button onClick={onClose} style={{ background: 'none', border: `1px solid ${C.border}`, borderRadius: 8, padding: '6px 10px', cursor: 'pointer', color: C.espressoM }}><X size={16} /></button>
        </div>

        {loading ? (
          <p style={{ textAlign: 'center', color: C.espressoM, padding: 30 }}>Carregando…</p>
        ) : itens.length === 0 || fornecedores.length === 0 ? (
          <div style={{ padding: 30, textAlign: 'center', color: C.espressoM, fontSize: 13 }}>
            Adicione itens e fornecedores à cotação para comparar propostas.
          </div>
        ) : (
          <>
            {/* KPIs resumo */}
            {resumo && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10, marginBottom: 16 }}>
                <Kpi label="Itens" valor={String(itens.length)} />
                <Kpi label="Fornecedores" valor={String(fornecedores.length)} />
                <Kpi label="Propostas" valor={String(resumo.total_propostas ?? 0)} />
                <Kpi label="Menor total" valor={resumo.menor_valor_total != null ? fmtBRL(Number(resumo.menor_valor_total)) : '—'} accent={C.green} sub={resumo.fornecedor_menor_valor ?? undefined} />
              </div>
            )}

            {/* Matriz */}
            <div style={{ background: C.white, border: `1px solid ${C.border}`, borderRadius: 10, overflow: 'auto', maxHeight: '60vh' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, minWidth: 700 }}>
                <thead style={{ background: C.cream, position: 'sticky', top: 0 }}>
                  <tr>
                    <Th ajuda="commerce.compras.cot_comparar">Item</Th>
                    {fornecedores.map((f) => (
                      <Th key={f.id} align="right">
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                          <span>{f.fornecedor_nome}</span>
                          {f.fornecedor_cnpj && <span style={{ fontSize: 9, color: C.espressoL, fontWeight: 400 }}>{f.fornecedor_cnpj}</span>}
                        </div>
                      </Th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {itens.map((it) => {
                    const menorFid = menorFornecedorPorItem(it.id)
                    const qtd = Number(it.quantidade ?? 0)
                    return (
                      <tr key={it.id} style={{ borderTop: `1px solid ${C.borderL}` }}>
                        <Td><strong>{it.produto_nome}</strong><div style={{ fontSize: 10, color: C.espressoM }}>Qtd: {fmtQtd(qtd)} {it.unidade}</div></Td>
                        {fornecedores.map((f) => {
                          const k = `${it.id}|${f.id}`
                          const p = propostaMap[k]
                          const valorLocal = precosLocais[k] ?? ''
                          const precoNum = moedaParaNumero(valorLocal) ?? NaN
                          const subtotalCalc = Number.isFinite(precoNum) && precoNum > 0 ? precoNum * qtd : 0
                          const isMenor = menorFid === f.id && p && p.disponivel !== false
                          const indisp = p?.disponivel === false
                          return (
                            <Td key={f.id} align="right">
                              <div data-ajuda="commerce.compras.cot_comparar" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
                                {indisp ? (
                                  <span style={{ color: C.red, fontWeight: 600 }}>indisponível</span>
                                ) : (
                                  <input
                                    inputMode="numeric"
                                    autoComplete="off"
                                    placeholder="R$ 0,00"
                                    value={valorLocal}
                                    onChange={(e) => setPrecosLocais({ ...precosLocais, [k]: moedaMascara(e.target.value) })}
                                    disabled={cotReadOnly}
                                    style={{
                                      width: 110, minHeight: 32, padding: '6px 8px', textAlign: 'right',
                                      border: `1px solid ${isMenor ? C.green : C.border}`, borderRadius: 6,
                                      background: isMenor ? C.greenBg : C.white,
                                      color: isMenor ? C.green : C.espresso,
                                      fontWeight: isMenor ? 700 : 500, fontSize: 12, outline: 'none',
                                    }}
                                    data-testid={`cot-prop-input-${it.id}-${f.id}`}
                                  />
                                )}
                                {subtotalCalc > 0 && (
                                  <span style={{ fontSize: 9, color: C.espressoL }}>
                                    = {fmtBRL(subtotalCalc)}
                                  </span>
                                )}
                              </div>
                            </Td>
                          )
                        })}
                      </tr>
                    )
                  })}
                  <tr style={{ background: C.cream, borderTop: `2px solid ${C.border}`, fontWeight: 700 }}>
                    <Td>TOTAL</Td>
                    {fornecedores.map((f) => {
                      const total = Number(f.total ?? 0) > 0 ? Number(f.total) : (totaisPorFornecedor[f.id] ?? 0)
                      const isMenor = f.id === fornecedorMenor
                      return (
                        <Td key={f.id} align="right">
                          <span style={{ color: isMenor ? C.green : C.espresso, fontWeight: 700 }}>
                            {isMenor && '★ '}{fmtBRL(total)}
                          </span>
                        </Td>
                      )
                    })}
                  </tr>
                  <tr style={{ borderTop: `1px solid ${C.borderL}` }}>
                    <Td></Td>
                    {fornecedores.map((f) => {
                      const total = Number(f.total ?? 0) > 0 ? Number(f.total) : (totaisPorFornecedor[f.id] ?? 0)
                      const canApprove = !cotReadOnly && total > 0
                      return (
                        <Td key={f.id} align="right">
                          {canApprove && (
                            <button onClick={() => onAprovar(f.fornecedor_id)} style={{ ...btnPri, padding: '6px 10px', fontSize: 11 }}>
                              <Award size={12} /> Aprovar
                            </button>
                          )}
                        </Td>
                      )
                    })}
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Acoes · Salvar propostas */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginTop: 14, flexWrap: 'wrap' }}>
              <div style={{ fontSize: 11, color: C.espressoM, flex: 1 }}>
                {erroSalvar && <span style={{ color: C.red, fontWeight: 600 }}>❌ {erroSalvar}</span>}
                {okSalvar && <span style={{ color: C.green, fontWeight: 600 }}>✓ {okSalvar}</span>}
                {!erroSalvar && !okSalvar && !cotReadOnly && <span>Digite os preços recebidos e clique em Salvar propostas. O menor total fica em verde.</span>}
                {cotReadOnly && <span>Cotação {cotacao.status} · somente leitura.</span>}
              </div>
              {!cotReadOnly && (
                <button
                  onClick={salvarPropostas}
                  disabled={salvando}
                  style={{ ...btnPri, padding: '10px 18px', fontSize: 13, opacity: salvando ? 0.6 : 1, cursor: salvando ? 'wait' : 'pointer' }}
                  data-testid="cot-prop-salvar"
                >
                  {salvando ? 'Salvando…' : 'Salvar propostas'}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function fmtQtd(v: number): string {
  // ONDA-COTACAO-LANCAR-PROPOSTA-v1 · igual ao SQL: tira zeros a toa, vírgula BR
  if (!Number.isFinite(v)) return '0'
  return v.toLocaleString('pt-BR', { maximumFractionDigits: 3 })
}

// ════════════════════════════════════════════════════════════
// Modal Nova Cotação
// ════════════════════════════════════════════════════════════

function ModalNovaCotacao({ companyId, onClose, onCreated, flash, flashErr }: {
  companyId: string; onClose: () => void; onCreated: (id: string) => void;
  flash: (m: string) => void; flashErr: (m: string) => void;
}) {
  const [step, setStep] = useState<'identif' | 'itens' | 'fornec'>('identif')
  const [descricao, setDescricao] = useState('')
  const [solicitante, setSolicitante] = useState('')
  const [dataLimite, setDataLimite] = useState(() => new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10))
  // FIX-COTACAO-AUTOCOMPLETE-v1: itens agora carregam produto_id (UUID real)
  const [itens, setItens] = useState<{
    produto_id: string | null;
    produto_nome: string;
    produto_codigo: string | null;
    quantidade: number;
    unidade: string;
    busca: string;
    candidatos: { id: string; codigo: string; nome: string; unidade: string | null }[];
  }[]>([
    { produto_id: null, produto_nome: '', produto_codigo: null, quantidade: 1, unidade: 'un', busca: '', candidatos: [] },
  ])
  const [fornBusca, setFornBusca] = useState('')
  const [fornCandidatos, setFornCandidatos] = useState<Fornecedor[]>([])
  const [fornSelecionados, setFornSelecionados] = useState<Fornecedor[]>([])
  const [salvando, setSalvando] = useState(false)

  useEffect(() => {
    if (fornBusca.trim().length < 2) { setFornCandidatos([]); return }
    const t = setTimeout(async () => {
      const { data } = await supabase
        .from('erp_fornecedores')
        .select('id,nome_fantasia,razao_social,cnpj_cpf,cpf_cnpj,email,telefone')
        .eq('company_id', companyId)
        .eq('ativo', true)
        .or(`nome_fantasia.ilike.%${fornBusca}%,razao_social.ilike.%${fornBusca}%,cnpj_cpf.ilike.%${fornBusca}%,cpf_cnpj.ilike.%${fornBusca}%`)
        .limit(15)
      setFornCandidatos((data ?? []) as Fornecedor[])
    }, 280)
    return () => clearTimeout(t)
  }, [fornBusca, companyId])

  // FIX-COTACAO-PRODUTO-AUTOCOMPLETE-v1: busca produto na linha do item.
  //   - Dispara a partir do 1º caractere (era >= 2)
  //   - Prioriza candidatos que COMECAM com o termo (2 queries unidas, dedup)
  //   - Mesmo padrao de cartao do fornecedor (CheckCircle + nome + codigo)
  async function buscarProduto(idx: number, q: string) {
    setItens((prev) => prev.map((it, i) => i === idx ? { ...it, busca: q } : it))
    if (q.trim().length < 1) {
      setItens((prev) => prev.map((it, i) => i === idx ? { ...it, candidatos: [] } : it))
      return
    }
    const t = q.trim()
    const inicia = supabase
      .from('erp_produtos')
      .select('id, codigo, nome, unidade')
      .eq('company_id', companyId).eq('ativo', true)
      .or(`nome.ilike.${t}%,codigo.ilike.${t}%`)
      .order('nome').limit(50)
    const contem = supabase
      .from('erp_produtos')
      .select('id, codigo, nome, unidade')
      .eq('company_id', companyId).eq('ativo', true)
      .ilike('nome', `%${t}%`)
      .order('nome').limit(50)
    const [resInicia, resContem] = await Promise.all([inicia, contem])
    const map = new Map<string, { id: string; codigo: string; nome: string; unidade: string | null }>()
    for (const p of (resInicia.data ?? [])) map.set(p.id, p)
    for (const p of (resContem.data ?? [])) if (!map.has(p.id)) map.set(p.id, p)
    const candidatos = Array.from(map.values()).slice(0, 50)
    setItens((prev) => prev.map((it, i) => i === idx ? { ...it, candidatos } : it))
  }

  function selecionarProduto(idx: number, p: { id: string; codigo: string; nome: string; unidade: string | null }) {
    setItens((prev) => prev.map((it, i) => i === idx ? {
      ...it,
      produto_id: p.id,
      produto_nome: p.nome,
      produto_codigo: p.codigo,
      unidade: p.unidade ?? it.unidade,
      busca: '',
      candidatos: [],
    } : it))
  }

  function limparProduto(idx: number) {
    setItens((prev) => prev.map((it, i) => i === idx ? {
      ...it, produto_id: null, produto_nome: '', produto_codigo: null, busca: '', candidatos: [],
    } : it))
  }

  function toggleFornecedor(f: Fornecedor) {
    setFornSelecionados((prev) => prev.find((x) => x.id === f.id) ? prev.filter((x) => x.id !== f.id) : [...prev, f])
  }

  async function criar(comoRascunho: boolean) {
    setSalvando(true)
    const numero = `COT-${Date.now().toString().slice(-6)}`
    const { data: { session } } = await supabase.auth.getSession(); const user = session?.user
    const { data: cot, error } = await supabase.from('erp_cotacoes').insert({
      company_id: companyId,
      numero,
      descricao: descricao || null,
      data_abertura: new Date().toISOString().slice(0, 10),
      data_limite: dataLimite,
      status: comoRascunho ? 'rascunho' : 'enviada',
      solicitante: solicitante || null,
      created_by: user?.id,
    }).select().single()
    if (error || !cot) { flashErr('Erro: ' + (error?.message ?? 'desconhecido')); setSalvando(false); return }

    // Itens · FIX-COTACAO-ITEM-LIVRE-PROXIMO-v1: item livre passa quando
    // produto_nome preenchido (produto_id null vira auto-cadastro no recebimento)
    const itensValidos = itens.filter((i) => (i.produto_id || i.produto_nome.trim()) && i.quantidade > 0)
    if (itensValidos.length > 0) {
      await supabase.from('erp_cotacoes_itens').insert(itensValidos.map((it, idx) => ({
        cotacao_id: cot.id,
        company_id: companyId,
        ordem: idx + 1,
        produto_id: it.produto_id,
        produto_codigo: it.produto_codigo,
        produto_nome: it.produto_nome.trim(),
        quantidade: it.quantidade,
        unidade: it.unidade,
      })))
    }

    // Fornecedores
    if (fornSelecionados.length > 0) {
      await supabase.from('erp_cotacoes_fornecedores').insert(fornSelecionados.map((f) => ({
        cotacao_id: cot.id,
        company_id: companyId,
        fornecedor_id: f.id,
        fornecedor_nome: f.nome_fantasia ?? f.razao_social,
        fornecedor_cnpj: f.cnpj_cpf ?? f.cpf_cnpj,
        status: 'convidado',
        data_convite: new Date().toISOString(),
      })))
    }

    flash(`Cotação ${numero} criada ${comoRascunho ? 'como rascunho' : 'e marcada como enviada'}.`)
    setSalvando(false)
    onCreated(cot.id)
  }

  const stepNum: Record<typeof step, number> = { identif: 1, itens: 2, fornec: 3 }
  const podeAvancarIdent = !!descricao.trim()
  // FIX-COTACAO-ITEM-LIVRE-PROXIMO-v1: aceita item livre (produto_nome sem produto_id)
  const podeAvancarItens = itens.some((i) => (i.produto_id || i.produto_nome.trim()) && i.quantidade > 0)
  const podeFinalizar = fornSelecionados.length > 0 && podeAvancarItens

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 100, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: C.offWhite, borderRadius: 12, padding: 24, width: '100%', maxWidth: 680, maxHeight: '90vh', overflowY: 'auto', border: `1px solid ${C.border}` }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>Nova cotação</h3>
          <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', color: C.espressoM }}><X size={18} /></button>
        </div>

        <div style={{ display: 'flex', gap: 6, marginBottom: 16, fontSize: 11 }}>
          {(['identif', 'itens', 'fornec'] as const).map((s) => (
            <span key={s} style={{ padding: '4px 10px', borderRadius: 999, background: step === s ? C.gold : C.cream, color: step === s ? '#FFF' : C.espressoM, fontWeight: 600 }}>
              {stepNum[s]}. {s === 'identif' ? 'Identificação' : s === 'itens' ? 'Itens' : 'Fornecedores'}
            </span>
          ))}
        </div>

        {step === 'identif' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <Field label="Descrição *" ajuda="commerce.compras.cot_descricao"><input autoFocus value={descricao} onChange={(e) => setDescricao(e.target.value)} placeholder="Ex: Materiais de drywall para obra centro" style={inp} /></Field>
            <Field label="Solicitante" ajuda="commerce.compras.cot_solicitante"><input value={solicitante} onChange={(e) => setSolicitante(e.target.value)} placeholder="Ex: João Silva (Compras)" style={inp} /></Field>
            <Field label="Data limite para respostas" ajuda="commerce.compras.cot_data_limite"><input type="date" value={dataLimite} onChange={(e) => setDataLimite(e.target.value)} style={inp} /></Field>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 8 }}>
              <button onClick={onClose} style={btnSec}>Cancelar</button>
              <button onClick={() => setStep('itens')} disabled={!podeAvancarIdent} style={{ ...btnPri, opacity: podeAvancarIdent ? 1 : 0.5 }}>Próximo →</button>
            </div>
          </div>
        )}

        {step === 'itens' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <label style={{ fontSize: 12, fontWeight: 600, color: C.espressoM, display: 'inline-flex', alignItems: 'center', gap: 4 }}>Itens a cotar * <AjudaCampo chave="commerce.compras.cot_itens" rota={ROTA_AJUDA} /></label>
            {itens.map((it, i) => (
              <div key={i} data-ajuda="commerce.compras.cot_itens" style={{ background: C.white, border: `1px solid ${C.border}`, borderRadius: 8, padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
                {it.produto_id ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: 6, background: C.goldBg, borderRadius: 6 }}>
                    <CheckCircle2 size={14} style={{ color: C.gold, flexShrink: 0 }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 12, fontWeight: 600 }}>{it.produto_nome}</div>
                      {it.produto_codigo && <div style={{ fontSize: 10, color: C.espressoM, fontFamily: 'monospace' }}>{it.produto_codigo}</div>}
                    </div>
                    <button onClick={() => limparProduto(i)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: C.red }}><Trash2 size={12} /></button>
                  </div>
                ) : it.produto_nome && !it.busca ? (
                  // FIX-COTACAO-ITEM-LIVRE-PROXIMO-v1 · item livre confirmado
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: 6, background: C.cream, borderRadius: 6 }}>
                    <span style={{ fontSize: 9, padding: '2px 6px', borderRadius: 4, background: C.amberBg, color: C.amber, fontWeight: 700, letterSpacing: 0.5 }}>LIVRE</span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 12, fontWeight: 600 }}>{it.produto_nome}</div>
                      <div style={{ fontSize: 10, color: C.espressoM, fontStyle: 'italic' }}>Auto-cadastra ao receber a compra</div>
                    </div>
                    <button
                      onClick={() => setItens((prev) => prev.map((x, idx) => idx === i ? { ...x, produto_nome: '', produto_codigo: null } : x))}
                      style={{ background: 'none', border: 'none', cursor: 'pointer', color: C.red }}
                      title="Trocar"
                    ><Trash2 size={12} /></button>
                  </div>
                ) : (
                  <>
                    <input placeholder="Buscar produto (nome ou código) · ou digitar item livre" value={it.busca} onChange={(e) => buscarProduto(i, e.target.value)} style={inp} data-testid={`cot-produto-busca-${i}`} />
                    {it.candidatos.length > 0 && (
                      <div style={{ maxHeight: 180, overflowY: 'auto', border: `1px solid ${C.border}`, borderRadius: 6, background: '#fff' }}>
                        {it.candidatos.map((p) => (
                          <button key={p.id} type="button" onClick={() => selecionarProduto(i, p)} data-testid={`cot-produto-opt-${p.id}`}
                            style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 10px', border: 'none', background: 'none', borderBottom: `1px solid ${C.borderL}`, cursor: 'pointer', fontSize: 12 }}>
                            <strong>{p.nome}</strong>
                            <span style={{ marginLeft: 8, fontSize: 10, color: C.espressoM, fontFamily: 'monospace' }}>{p.codigo}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    {it.busca.trim().length >= 2 && it.candidatos.length === 0 && (
                      <button
                        type="button"
                        onClick={() => setItens((prev) => prev.map((x, idx) => idx === i ? { ...x, produto_nome: x.busca.trim(), produto_id: null, produto_codigo: null, busca: '', candidatos: [] } : x))}
                        data-testid={`cot-produto-livre-${i}`}
                        style={{ padding: '6px 10px', fontSize: 11, border: `1px dashed ${C.amber}`, borderRadius: 6, background: C.amberBg, color: C.amber, fontWeight: 600, cursor: 'pointer', alignSelf: 'flex-start' }}
                      >
                        ✓ Usar &quot;{it.busca.trim()}&quot; como item livre
                      </button>
                    )}
                  </>
                )}
                <div style={{ display: 'grid', gridTemplateColumns: '0.8fr 0.8fr auto', gap: 6, alignItems: 'center' }}>
                  <CampoPercent placeholder="Qtd" value={it.quantidade} onChange={(n) => { const copy = [...itens]; copy[i] = { ...copy[i], quantidade: n ?? 0 }; setItens(copy) }} style={{ ...inp, textAlign: 'right' }} />
                  <select value={it.unidade} onChange={(e) => { const copy = [...itens]; copy[i] = { ...copy[i], unidade: e.target.value }; setItens(copy) }} style={inp}>
                    <option value="un">un</option><option value="m">m</option><option value="m²">m²</option><option value="kg">kg</option><option value="L">L</option><option value="pç">pç</option>
                  </select>
                  {itens.length > 1 && <button onClick={() => setItens(itens.filter((_, idx) => idx !== i))} style={{ background: 'none', border: 'none', cursor: 'pointer', color: C.red }}><Trash2 size={14} /></button>}
                </div>
              </div>
            ))}
            <button onClick={() => setItens([...itens, { produto_id: null, produto_nome: '', produto_codigo: null, quantidade: 1, unidade: 'un', busca: '', candidatos: [] }])} style={{ alignSelf: 'flex-start', padding: '4px 10px', fontSize: 11, border: `1px solid ${C.gold}`, borderRadius: 6, background: C.goldBg, color: C.goldD, fontWeight: 600, cursor: 'pointer' }}>+ Adicionar item</button>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between', marginTop: 12 }}>
              <button onClick={() => setStep('identif')} style={btnSec}>← Voltar</button>
              <button onClick={() => setStep('fornec')} disabled={!podeAvancarItens} style={{ ...btnPri, opacity: podeAvancarItens ? 1 : 0.5 }}>Próximo →</button>
            </div>
            {!podeAvancarItens && itens.some((i) => i.busca.trim()) && (
              <div style={{ fontSize: 11, color: C.espressoM, fontStyle: 'italic' }}>Escolha o produto na lista (digitar e não selecionar não vincula ao cadastro).</div>
            )}
          </div>
        )}

        {step === 'fornec' && (
          <div data-ajuda="commerce.compras.cot_fornecedores" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <label style={{ fontSize: 12, fontWeight: 600, color: C.espressoM, display: 'inline-flex', alignItems: 'center', gap: 4 }}>Fornecedores convidados * <AjudaCampo chave="commerce.compras.cot_fornecedores" rota={ROTA_AJUDA} /></label>
            <input value={fornBusca} onChange={(e) => setFornBusca(e.target.value)} placeholder="Buscar fornecedor (nome ou CNPJ, mín 2 chars)" style={inp} />
            {fornCandidatos.length > 0 && (
              <div style={{ background: C.white, border: `1px solid ${C.border}`, borderRadius: 6, maxHeight: 220, overflowY: 'auto' }}>
                {fornCandidatos.map((f) => {
                  const sel = fornSelecionados.find((x) => x.id === f.id)
                  return (
                    <button key={f.id} onClick={() => toggleFornecedor(f)} style={{ width: '100%', textAlign: 'left', padding: 10, border: 'none', borderBottom: `1px solid ${C.borderL}`, background: sel ? C.goldBg : 'transparent', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <div>
                        <div style={{ fontWeight: 600, fontSize: 12 }}>{f.nome_fantasia || f.razao_social}</div>
                        <span style={{ fontSize: 10, color: C.espressoM }}>{f.cnpj_cpf || f.cpf_cnpj || '—'}</span>
                      </div>
                      {sel ? <CheckCircle2 size={16} style={{ color: C.gold }} /> : <Plus size={16} style={{ color: C.espressoL }} />}
                    </button>
                  )
                })}
              </div>
            )}
            {fornSelecionados.length > 0 && (
              <div style={{ padding: 10, background: C.goldBg, borderRadius: 8, fontSize: 11 }}>
                <strong>{fornSelecionados.length} fornecedor{fornSelecionados.length === 1 ? '' : 'es'} selecionado{fornSelecionados.length === 1 ? '' : 's'}:</strong>
                <div style={{ marginTop: 4, display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                  {fornSelecionados.map((f) => (
                    <span key={f.id} style={{ padding: '2px 8px', background: C.gold, color: '#FFF', borderRadius: 999, fontSize: 10, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      {f.nome_fantasia || f.razao_social}
                      <button onClick={() => toggleFornecedor(f)} style={{ background: 'none', border: 'none', color: '#FFF', cursor: 'pointer', padding: 0, lineHeight: 1 }}>×</button>
                    </span>
                  ))}
                </div>
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between', marginTop: 12, flexWrap: 'wrap' }}>
              <button onClick={() => setStep('itens')} style={btnSec}>← Voltar</button>
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={() => criar(true)} disabled={salvando || !podeFinalizar} style={{ ...btnSec, opacity: salvando || !podeFinalizar ? 0.5 : 1 }}>Salvar rascunho</button>
                <button onClick={() => criar(false)} disabled={salvando || !podeFinalizar} style={{ ...btnPri, opacity: salvando || !podeFinalizar ? 0.5 : 1 }}>{salvando ? 'Salvando…' : 'Criar e enviar'}</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

// ════════════════════════════════════════════════════════════
// Helpers
// ════════════════════════════════════════════════════════════

function TabBtn({ ativo, onClick, icon, label, count }: { ativo: boolean; onClick: () => void; icon: React.ReactNode; label: string; count?: number }) {
  return (
    <button onClick={onClick} style={{ padding: '10px 16px', background: 'transparent', border: 'none', borderBottom: ativo ? `2px solid ${C.gold}` : '2px solid transparent', color: ativo ? C.goldD : C.espressoM, fontWeight: ativo ? 700 : 500, fontSize: 13, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 8, whiteSpace: 'nowrap' }}>
      {icon} {label}
      {typeof count === 'number' && <span style={{ fontSize: 10, padding: '1px 8px', borderRadius: 999, background: ativo ? C.goldBg : C.cream, color: ativo ? C.goldD : C.espressoM, fontWeight: 700 }}>{count}</span>}
    </button>
  )
}

function StatusBadge({ status, mapa }: { status: string; mapa: Record<string, { label: string; bg: string; fg: string }> }) {
  const s = mapa[status] ?? { label: status, bg: C.cream, fg: C.espresso }
  return <span style={{ fontSize: 10, padding: '2px 8px', borderRadius: 999, background: s.bg, color: s.fg, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.4, whiteSpace: 'nowrap' }}>{s.label}</span>
}

function Th({ children, align = 'left', ajuda }: { children?: React.ReactNode; align?: 'left' | 'right'; ajuda?: string }) {
  return (
    <th style={{ padding: '10px 14px', textAlign: align, fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: C.espressoM }}>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, justifyContent: align === 'right' ? 'flex-end' : 'flex-start' }}>
        {children}{ajuda && <AjudaCampo chave={ajuda} rota={ROTA_AJUDA} />}
      </span>
    </th>
  )
}
function Td({ children, align = 'left', onClick, 'data-ajuda': dataAjuda }: { children?: React.ReactNode; align?: 'left' | 'right'; onClick?: () => void; 'data-ajuda'?: string }) {
  return <td onClick={onClick} data-ajuda={dataAjuda} style={{ padding: '10px 14px', textAlign: align, verticalAlign: 'middle', color: C.espresso }}>{children}</td>
}
function Card({ titulo, children, ajuda }: { titulo: string; children: React.ReactNode; ajuda?: string }) {
  return (
    <section style={{ background: C.white, border: `1px solid ${C.border}`, borderRadius: 10, padding: 14 }}>
      <h4 style={{ margin: '0 0 10px', fontSize: 12, fontWeight: 700, color: C.espressoM, textTransform: 'uppercase', letterSpacing: 0.5, display: 'inline-flex', alignItems: 'center', gap: 4 }}>{titulo}{ajuda && <AjudaCampo chave={ajuda} rota={ROTA_AJUDA} />}</h4>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>{children}</div>
    </section>
  )
}
function Row({ label, value }: { label: React.ReactNode; value: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 12 }}>
      <span style={{ color: C.espressoM }}>{label}</span>
      <span style={{ color: C.espresso, fontWeight: 500, textAlign: 'right' }}>{value}</span>
    </div>
  )
}
function Field({ label, children, ajuda }: { label: string; children: React.ReactNode; ajuda?: string }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span style={{ fontSize: 10, color: C.espressoM, textTransform: 'uppercase', letterSpacing: 0.5, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 4 }}>{label}{ajuda && <AjudaCampo chave={ajuda} rota={ROTA_AJUDA} />}</span>
      {children}
    </label>
  )
}
function EmptyState({ titulo, texto, cta }: { titulo: string; texto: string; cta?: { label: string; onClick: () => void } }) {
  return (
    <div style={{ background: C.offWhite, border: `1px dashed ${C.border}`, borderRadius: 12, padding: 48, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
      <ShoppingCart size={56} style={{ color: C.gold, opacity: 0.8 }} />
      <h2 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>{titulo}</h2>
      <p style={{ margin: 0, fontSize: 13, color: C.espressoM, maxWidth: 460, lineHeight: 1.5 }}>{texto}</p>
      {cta && <button onClick={cta.onClick} style={{ marginTop: 4, padding: '10px 18px', borderRadius: 8, border: 'none', background: C.gold, color: '#FFF', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>{cta.label}</button>}
    </div>
  )
}
function Kpi({ label, valor, sub, accent }: { label: string; valor: string; sub?: string; accent?: string }) {
  return (
    <div style={{ background: C.offWhite, border: `1px solid ${C.border}`, borderRadius: 10, padding: 14, display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span style={{ fontSize: 9, color: C.espressoL, textTransform: 'uppercase', letterSpacing: 0.5, fontWeight: 600 }}>{label}</span>
      <span style={{ fontSize: 18, fontWeight: 700, color: accent ?? C.espresso, lineHeight: 1.1 }}>{valor}</span>
      {sub && <span style={{ fontSize: 10, color: C.espressoM }}>{sub}</span>}
    </div>
  )
}

const inp: React.CSSProperties = {
  padding: '7px 10px', border: `1px solid ${C.border}`, borderRadius: 6, fontSize: 12, color: C.espresso, background: C.white, outline: 'none', width: '100%',
}
const selInpStyle: React.CSSProperties = {
  padding: '8px 10px', border: `1px solid ${C.border}`, borderRadius: 8, fontSize: 12, background: C.white, color: C.espresso, cursor: 'pointer', minWidth: 160,
}
const btnPri: React.CSSProperties = {
  padding: '8px 14px', borderRadius: 8, border: 'none', background: C.gold, color: '#FFF', fontSize: 12, fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6,
}
const btnSec: React.CSSProperties = {
  padding: '8px 14px', borderRadius: 8, border: `1px solid ${C.border}`, background: 'transparent', color: C.espresso, fontSize: 12, fontWeight: 500, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6,
}
const btnMini: React.CSSProperties = {
  padding: '5px 10px', borderRadius: 6, border: `1px solid ${C.gold}`, background: C.goldBg, color: C.goldD, fontSize: 11, fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4,
}
function btnPrincipal(enabled: boolean): React.CSSProperties {
  return { padding: '8px 16px', borderRadius: 8, border: 'none', background: enabled ? C.gold : C.cream, color: enabled ? '#FFF' : C.espressoL, fontSize: 12, fontWeight: 600, cursor: enabled ? 'pointer' : 'not-allowed', display: 'inline-flex', alignItems: 'center', gap: 6 }
}

// ════════════════════════════════════════════════════════════
// Modal Nova Compra — COMMERCE-F1
// ════════════════════════════════════════════════════════════

interface NovaCompraProps {
  companyId: string
  onClose: () => void
  onCreated: (id: string) => void | Promise<void>
  flash: (m: string) => void
  flashErr: (m: string) => void
}

type ProdutoBusca = { id: string; codigo: string; nome: string; unidade: string | null; preco_custo: number | null; preco_custo_medio: number | null }
type FornecedorBusca = { id: string; nome_fantasia: string; cnpj_cpf: string | null; cpf_cnpj: string | null }
type ItemForm = { tempId: string; produto_id: string; codigo: string; nome: string; unidade: string | null; quantidade: string; preco: string }

function ModalNovaCompra({ companyId, onClose, onCreated, flash, flashErr }: NovaCompraProps) {
  const hoje = new Date().toISOString().slice(0, 10)
  const [fornecedor, setFornecedor] = useState<FornecedorBusca | null>(null)
  const [forBusca, setForBusca] = useState('')
  const [forOpcoes, setForOpcoes] = useState<FornecedorBusca[]>([])
  const [forCarregando, setForCarregando] = useState(false)
  const [itens, setItens] = useState<ItemForm[]>([])
  const [dataPedido, setDataPedido] = useState(hoje)
  const [condicao, setCondicao] = useState('a_vista')
  const [parcelas, setParcelas] = useState('1')
  const [primeiroVenc, setPrimeiroVenc] = useState(hoje)
  const [nfNumero, setNfNumero] = useState('')
  const [nfChave, setNfChave] = useState('')
  const [nfData, setNfData] = useState('')
  const [nfValor, setNfValor] = useState('')
  const [observacoes, setObservacoes] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [erroLocal, setErroLocal] = useState<string | null>(null)

  useEffect(() => {
    if (!forBusca.trim() || forBusca.trim().length < 2) { setForOpcoes([]); return }
    const q = forBusca.trim()
    setForCarregando(true)
    const t = window.setTimeout(async () => {
      const { data } = await supabase
        .from('erp_fornecedores')
        .select('id, nome_fantasia, cnpj_cpf, cpf_cnpj')
        .eq('company_id', companyId)
        .ilike('nome_fantasia', `%${q}%`)
        .order('nome_fantasia').limit(20)
      setForOpcoes((data ?? []) as FornecedorBusca[])
      setForCarregando(false)
    }, 250)
    return () => window.clearTimeout(t)
  }, [forBusca, companyId])

  // FIX-PRODUTO-AUTOCOMPLETE-REUSE-262-v1 · usa ProdutoAutocomplete shared
  function adicionarProduto(p: ProdutoSelecionado) {
    if (itens.some((it) => it.produto_id === p.id)) return
    const precoSugerido = Number(p.preco_custo_medio ?? p.preco_custo ?? 0)
    setItens((prev) => [...prev, {
      tempId: crypto.randomUUID(), produto_id: p.id, codigo: p.codigo ?? '',
      nome: p.nome, unidade: p.unidade ?? 'un', quantidade: '1',
      preco: precoSugerido > 0 ? precoSugerido.toFixed(2).replace('.', ',') : '',
    }])
  }

  function removerItem(tempId: string) { setItens((prev) => prev.filter((i) => i.tempId !== tempId)) }
  function alterarItem(tempId: string, campo: 'quantidade' | 'preco', valor: string) {
    setItens((prev) => prev.map((i) => i.tempId === tempId ? { ...i, [campo]: valor } : i))
  }

  const totalCalc = useMemo(() => itens.reduce((s, it) => {
    const q = Number(it.quantidade.replace(',', '.')) || 0
    const p = (moedaParaNumero(it.preco) ?? 0)
    return s + q * p
  }, 0), [itens])

  async function salvar() {
    setErroLocal(null)
    if (!fornecedor) { setErroLocal('Escolha o fornecedor.'); return }
    if (itens.length === 0) { setErroLocal('Adicione pelo menos um item.'); return }
    for (const it of itens) {
      const q = Number(it.quantidade.replace(',', '.')) || 0
      const p = (moedaParaNumero(it.preco) ?? 0)
      if (q <= 0) { setErroLocal(`Quantidade inválida em ${it.nome}.`); return }
      if (p < 0) { setErroLocal(`Preço inválido em ${it.nome}.`); return }
    }
    const parcN = Math.max(1, parseInt(parcelas, 10) || 1)
    setSalvando(true)
    try {
      const numero = `C${Date.now().toString().slice(-8)}`
      const { data: compraRow, error: e1 } = await supabase.from('erp_compras').insert({
        company_id: companyId, numero,
        fornecedor_id: fornecedor.id, fornecedor_nome: fornecedor.nome_fantasia,
        fornecedor_cnpj: fornecedor.cnpj_cpf ?? fornecedor.cpf_cnpj,
        data_pedido: dataPedido, status: 'aberta',
        condicao_pagamento: condicao, parcelas: parcN,
        primeiro_vencimento: primeiroVenc || dataPedido,
        subtotal: totalCalc, total: totalCalc,
        nf_numero: nfNumero.trim() || null,
        nf_chave: nfChave.trim() || null,
        nf_data_emissao: nfData || null,
        nf_valor: nfValor.trim() ? moedaParaNumero(nfValor) : null,
        observacoes: observacoes.trim() || null,
      }).select('id').single()
      if (e1 || !compraRow) throw new Error(e1?.message ?? 'Falha ao criar compra')

      const linhas = itens.map((it, i) => {
        const q = Number(it.quantidade.replace(',', '.')) || 0
        const p = (moedaParaNumero(it.preco) ?? 0)
        return {
          company_id: companyId, compra_id: compraRow.id, ordem: i + 1,
          produto_id: it.produto_id, produto_codigo: it.codigo, produto_nome: it.nome,
          unidade: it.unidade, quantidade: q, preco_unitario: p, subtotal: q * p,
        }
      })
      const { error: e2 } = await supabase.from('erp_compras_itens').insert(linhas)
      if (e2) throw new Error(e2.message)

      flash('Compra criada.')
      await onCreated(compraRow.id)
    } catch (err) {
      flashErr(erroAmigavel(err, 'Não foi possível salvar. Tente de novo.'))
      setErroLocal(erroAmigavel(err, 'Não foi possível salvar. Tente de novo.'))
    } finally {
      setSalvando(false)
    }
  }

  return (
    <div onClick={(e) => { if (e.target === e.currentTarget && !salvando) onClose() }}
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 90, display: 'flex', justifyContent: 'center', alignItems: 'center', padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: '100%', maxWidth: 720, maxHeight: '92vh', overflowY: 'auto', background: C.offWhite, borderRadius: 14, boxShadow: '0 12px 32px rgba(0,0,0,0.2)' }}>
        <header style={{ position: 'sticky', top: 0, background: C.offWhite, borderBottom: `1px solid ${C.border}`, padding: '14px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>Nova compra</h3>
          <button onClick={onClose} disabled={salvando} style={{ background: 'none', border: 'none', cursor: 'pointer', color: C.espressoM }}><X size={18} /></button>
        </header>
        <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card titulo="Fornecedor">
            {fornecedor ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 10, background: C.cream, borderRadius: 8 }}>
                <CheckCircle2 size={16} style={{ color: C.gold }} />
                <div style={{ flex: 1 }}>
                  <strong>{fornecedor.nome_fantasia}</strong>
                  {(fornecedor.cnpj_cpf ?? fornecedor.cpf_cnpj) && <div style={{ fontSize: 11, color: C.espressoM }}>{fornecedor.cnpj_cpf ?? fornecedor.cpf_cnpj}</div>}
                </div>
                <button onClick={() => setFornecedor(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: C.red }}><Trash2 size={14} /></button>
              </div>
            ) : (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input value={forBusca} onChange={(e) => setForBusca(e.target.value)} placeholder="Buscar fornecedor (mín. 2 caracteres)..."
                    style={{ flex: 1, padding: 10, border: `1px solid ${C.border}`, borderRadius: 8, fontSize: 13 }} />
                  <AjudaCampo chave="commerce.compras.compra_fornecedor" rota={ROTA_AJUDA} />
                </div>
                {forCarregando && <div style={{ fontSize: 11, color: C.espressoM, marginTop: 6 }}>Buscando...</div>}
                {forOpcoes.length > 0 && (
                  <div style={{ maxHeight: 200, overflowY: 'auto', marginTop: 8, border: `1px solid ${C.border}`, borderRadius: 8, background: '#fff' }}>
                    {forOpcoes.map((f) => (
                      <button key={f.id} type="button" onClick={() => { setFornecedor(f); setForBusca(''); setForOpcoes([]) }}
                        style={{ display: 'block', width: '100%', textAlign: 'left', padding: '10px 14px', background: 'none', border: 'none', borderBottom: `1px solid ${C.borderL}`, cursor: 'pointer', fontSize: 12 }}>
                        <strong>{f.nome_fantasia}</strong>
                        {(f.cnpj_cpf ?? f.cpf_cnpj) && <span style={{ marginLeft: 8, color: C.espressoM, fontSize: 11 }}>{f.cnpj_cpf ?? f.cpf_cnpj}</span>}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </Card>

          <Card titulo={`Itens · ${itens.length}`}>
            {/* FIX-PRODUTO-AUTOCOMPLETE-REUSE-262-v1 · componente compartilhado */}
            <div style={{ marginBottom: 10 }}>
              <ProdutoAutocomplete
                companyId={companyId}
                selecionado={null}
                onSelect={adicionarProduto}
                placeholder="Buscar produto (nome ou código) · adicione ao pedido"
                testId="compra-prod"
                contexto="compra"
              />
            </div>
            {itens.length === 0 ? (
              <div style={{ fontSize: 12, color: C.espressoM, fontStyle: 'italic', padding: '8px 0' }}>Busque e adicione produtos acima.</div>
            ) : (
              <table style={{ width: '100%', fontSize: 11, borderCollapse: 'collapse' }}>
                <thead><tr style={{ background: C.cream }}><Th>Produto</Th><Th ajuda="commerce.compras.compra_item_qtd">Qtd</Th><Th ajuda="commerce.compras.compra_item_preco">Preço un.</Th><Th align="right">Subtotal</Th><Th></Th></tr></thead>
                <tbody>
                  {itens.map((it) => {
                    const q = Number(it.quantidade.replace(',', '.')) || 0
                    const p = (moedaParaNumero(it.preco) ?? 0)
                    return (
                      <tr key={it.tempId} style={{ borderTop: `1px solid ${C.borderL}` }}>
                        <Td>
                          <strong>{it.nome}</strong>
                          <div style={{ fontSize: 9, color: C.espressoM, fontFamily: 'monospace' }}>{it.codigo}</div>
                        </Td>
                        <Td data-ajuda="commerce.compras.compra_item_qtd">
                          <input value={it.quantidade} onChange={(e) => alterarItem(it.tempId, 'quantidade', e.target.value)}
                            style={{ width: 60, padding: 4, border: `1px solid ${C.border}`, borderRadius: 4, fontSize: 11 }} />
                          <span style={{ fontSize: 10, color: C.espressoM, marginLeft: 4 }}>{it.unidade}</span>
                        </Td>
                        <Td data-ajuda="commerce.compras.compra_item_preco">
                          <CampoMoeda value={it.preco} onChange={(v) => alterarItem(it.tempId, 'preco', v)} placeholder="R$ 0,00"
                            testId="commerce-compras-item-preco"
                            style={{ width: 90, padding: 4, border: `1px solid ${C.border}`, borderRadius: 4, fontSize: 11 }} />
                        </Td>
                        <Td align="right"><strong>{fmtBRL(q * p)}</strong></Td>
                        <Td align="right">
                          <button type="button" onClick={() => removerItem(it.tempId)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: C.red }}><Trash2 size={12} /></button>
                        </Td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
            <div style={{ marginTop: 10, padding: 10, background: C.goldBg, borderRadius: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong>Total</strong>
              <strong style={{ color: C.goldD, fontSize: 16 }}>{fmtBRL(totalCalc)}</strong>
            </div>
          </Card>

          <Card titulo="Pagamento">
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <label style={{ fontSize: 11, color: C.espressoM }}>Condição <AjudaCampo chave="commerce.compras.pagamento_condicao" rota={ROTA_AJUDA} />
                <select value={condicao} onChange={(e) => setCondicao(e.target.value)} style={{ width: '100%', marginTop: 4, padding: 8, border: `1px solid ${C.border}`, borderRadius: 6, fontSize: 12, background: '#fff' }}>
                  <option value="a_vista">À vista</option>
                  <option value="30">30 dias</option>
                  <option value="30_60">30/60</option>
                  <option value="30_60_90">30/60/90</option>
                  <option value="parcelado">Parcelado custom</option>
                </select>
              </label>
              <label style={{ fontSize: 11, color: C.espressoM }}>Parcelas <AjudaCampo chave="commerce.compras.pagamento_parcelas" rota={ROTA_AJUDA} />
                <input type="number" min="1" value={parcelas} onChange={(e) => setParcelas(e.target.value)}
                  style={{ width: '100%', marginTop: 4, padding: 8, border: `1px solid ${C.border}`, borderRadius: 6, fontSize: 12 }} />
              </label>
              <label style={{ fontSize: 11, color: C.espressoM, gridColumn: '1 / -1' }}>Primeiro vencimento <AjudaCampo chave="commerce.compras.pagamento_primeiro_venc" rota={ROTA_AJUDA} />
                <input type="date" value={primeiroVenc} onChange={(e) => setPrimeiroVenc(e.target.value)}
                  style={{ width: '100%', marginTop: 4, padding: 8, border: `1px solid ${C.border}`, borderRadius: 6, fontSize: 12 }} />
              </label>
            </div>
          </Card>

          <Card titulo="NF do fornecedor (opcional)">
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <label style={{ fontSize: 11, color: C.espressoM }}>Número <AjudaCampo chave="commerce.compras.nf_numero" rota={ROTA_AJUDA} />
                <input value={nfNumero} onChange={(e) => setNfNumero(e.target.value)}
                  style={{ width: '100%', marginTop: 4, padding: 8, border: `1px solid ${C.border}`, borderRadius: 6, fontSize: 12 }} />
              </label>
              <label style={{ fontSize: 11, color: C.espressoM }}>Data emissão <AjudaCampo chave="commerce.compras.nf_data" rota={ROTA_AJUDA} />
                <input type="date" value={nfData} onChange={(e) => setNfData(e.target.value)}
                  style={{ width: '100%', marginTop: 4, padding: 8, border: `1px solid ${C.border}`, borderRadius: 6, fontSize: 12 }} />
              </label>
              <label style={{ fontSize: 11, color: C.espressoM, gridColumn: '1 / -1' }}>Chave (44 dígitos) <AjudaCampo chave="commerce.compras.nf_chave" rota={ROTA_AJUDA} />
                <input value={nfChave} onChange={(e) => setNfChave(e.target.value)}
                  style={{ width: '100%', marginTop: 4, padding: 8, border: `1px solid ${C.border}`, borderRadius: 6, fontSize: 12, fontFamily: 'monospace' }} />
              </label>
              <label style={{ fontSize: 11, color: C.espressoM }}>Valor NF <AjudaCampo chave="commerce.compras.nf_valor" rota={ROTA_AJUDA} />
                <CampoMoeda value={nfValor} onChange={setNfValor} placeholder="R$ 0,00"
                  testId="commerce-compras-nf-valor"
                  style={{ width: '100%', marginTop: 4, padding: 8, border: `1px solid ${C.border}`, borderRadius: 6, fontSize: 12 }} />
              </label>
            </div>
          </Card>

          <Card titulo="Observações" ajuda="commerce.compras.observacoes">
            <textarea value={observacoes} onChange={(e) => setObservacoes(e.target.value)} rows={2}
              style={{ width: '100%', padding: 8, border: `1px solid ${C.border}`, borderRadius: 6, fontSize: 12, resize: 'vertical' }} />
          </Card>

          {erroLocal && (
            <div style={{ padding: 10, background: C.redBg, border: `1px solid ${C.red}55`, borderRadius: 8, color: C.red, fontSize: 12 }}>{erroLocal}</div>
          )}

          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', paddingTop: 8, borderTop: `1px solid ${C.border}` }}>
            <button type="button" onClick={onClose} disabled={salvando} style={btnSec}>Cancelar</button>
            <button type="button" onClick={salvar} disabled={salvando || itens.length === 0 || !fornecedor} data-testid="commerce-nova-compra-salvar"
              style={btnPrincipal(!salvando && itens.length > 0 && !!fornecedor)}>
              {salvando ? 'Salvando…' : 'Criar compra'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
