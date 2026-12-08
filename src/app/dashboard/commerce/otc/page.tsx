'use client'

// /dashboard/commerce/otc — Order-to-Cash
// PR M.B.1.2 — Commerce 2/12: Orcamento → Pedido → Faturamento (placeholder)
//
// Backend reutilizado (ja existente, 70% pronto):
//   - erp_orcamentos (49 cols) + erp_orcamentos_itens (19 cols)
//   - erp_pedidos (46 cols) + erp_pedidos_itens (20 cols)
//   - erp_orcamento_historico (10 cols)
//   - RPC fn_converter_orcamento_em_pedido (criada neste PR)
//   - erp_clientes (3.514 cadastros existentes) + erp_produtos
//
// Multi-tenant: RD-34 → useCompanyIds (admin / consolidado / grupo / unica)

import { useCallback, useEffect, useMemo, useRef, useState, Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { authFetch } from '@/lib/authFetch'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { CancelarPedidoModal } from '@/components/comum/CancelarPedidoModal'
import {
  Plus, Search, ShoppingCart, BarChart3,
  X, Info, Send, CheckCircle2, ArrowRight,
  AlertTriangle, Undo2,
  Columns3, Lock, Pencil,
} from 'lucide-react'
import OrcamentoItensEditor, { type EditorItem } from '@/components/comum/OrcamentoItensEditor'
import BlocoObraFiscal, { type ObraFiscalState, obraFiscalStateInicial, resolverObraFiscal } from '@/components/comum/BlocoObraFiscal'
import { obraPreenchidaDoOrcamento, OBRA_PREENCHIDA_SELECT, type OrcamentoObra, type ObraSalva } from '@/lib/fiscal/obraPreenchida'
import ParcelasEditor from '@/components/comum/ParcelasEditor'
import MedicoesNFSeCard, { type MedicaoEscolhida } from '@/components/comum/MedicoesNFSeCard'
import NFSeEmitirGovModal from '@/components/fiscal/NFSeEmitirGovModal'
import { carregarProducaoDisponivel } from '@/lib/fiscal/producaoDisponivel'
import OrdemServicoCard from '@/components/comum/OrdemServicoCard'
import NFeCard from '@/components/comum/NFeCard'
import GerarBoletosReceita from '@/components/financeiro/GerarBoletosReceita'

// FEAT-OS-ONDA3B-NFSE-FRONT-v1 · tipos do retorno de fn_pedido_nfse_dados
type NfsePedidoTomador = {
  documento?: string | null
  tipo?: 'cpf' | 'cnpj' | 'indefinido' | null
  nome?: string | null
  email?: string | null
}
type NfsePedidoServico = {
  servico_id?: string | null
  descricao?: string | null
  codigo_servico_municipio?: string | null
  codigo_lc116?: string | null
  aliquota_iss?: number | null
  iss_retido?: boolean | null
  cnae?: string | null
  valor?: number | null
}
type NfsePedidoExistente = {
  id: string
  numero: string | null
  status: string
  pdf_url: string | null
}
type NfsePedidoDados = {
  pedido_id?: string
  pedido_numero?: string | null
  status?: string
  tem_servico: boolean
  valor_servicos?: number | null
  tomador?: NfsePedidoTomador
  servicos: NfsePedidoServico[]
  ja_emitida: boolean
  nfse_existente: NfsePedidoExistente | null
  erro?: string
}

// useSearchParams exige Suspense boundary em pages prerenderizadas (Next 16)
export const dynamic = 'force-dynamic'

const C = {
  espresso: '#3D2314',
  espressoM: '#6B5D4F',
  espressoL: '#9C8E80',
  offWhite: '#FAF7F2',
  white: '#FFFFFF',
  cream: '#F0ECE3',
  creamD: '#E8E1D3',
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
}

type Tab = 'orcamentos' | 'pedidos' | 'kanban' | 'visao'

type Orcamento = {
  id: string
  company_id: string
  numero: string | null
  versao: number | null
  cliente_id: string | null
  cliente_nome: string | null
  cliente_cnpj: string | null
  cliente_email: string | null
  cliente_telefone: string | null
  data_emissao: string | null
  data_validade: string | null
  data_aprovacao: string | null
  status: string
  vendedor_nome: string | null
  condicao_pagamento: string | null
  subtotal: number | null
  desconto_valor: number | null
  acrescimo_valor: number | null
  frete_valor: number | null
  total: number | null
  qtd_visualizacoes: number | null
  pedido_id: string | null
  observacoes: string | null
  observacoes_internas: string | null
  created_at: string | null
  obra_id?: string | null
  obra_cno?: string | null
  obra_logradouro?: string | null
  obra_numero?: string | null
  obra_bairro?: string | null
  obra_cidade?: string | null
  obra_uf?: string | null
}

type Pedido = {
  id: string
  company_id: string
  numero: string | null
  orcamento_origem_id: string | null
  cliente_id: string | null
  cliente_nome: string | null
  data_pedido: string | null
  data_prevista_entrega: string | null
  data_faturamento: string | null
  status: string
  vendedor_nome: string | null
  subtotal: number | null
  total: number | null
  total_pago: number | null
  nf_numero: string | null
  nf_emitida: boolean | null
  transportadora: string | null
  created_at: string | null
}

type OrcamentoItem = {
  id: string
  orcamento_id: string
  ordem: number | null
  produto_id: string | null
  produto_codigo: string | null
  produto_nome: string
  unidade: string | null
  quantidade: number | null
  preco_unitario: number | null
  preco_custo: number | null
  desconto_percentual: number | null
  subtotal: number | null
  margem_percentual: number | null
}

type Cliente = { id: string; nome_fantasia: string | null; razao_social: string | null; cnpj_cpf: string | null; email: string | null; telefone: string | null }

const STATUS_ORC: Record<string, { label: string; bg: string; fg: string }> = {
  rascunho:    { label: 'Rascunho',     bg: C.cream,    fg: C.espresso },
  enviado:     { label: 'Enviado',      bg: C.goldBg,   fg: C.goldD },
  visualizado: { label: 'Visualizado',  bg: C.blueBg,   fg: C.blue },
  aprovado:    { label: 'Aprovado',     bg: C.greenBg,  fg: C.green },
  recusado:    { label: 'Recusado',     bg: C.redBg,    fg: C.red },
  expirado:    { label: 'Expirado',     bg: C.redBg,    fg: C.red },
  cancelado:   { label: 'Cancelado',    bg: C.redBg,    fg: C.red },
  convertido:  { label: 'Convertido',   bg: C.purpleBg, fg: C.purple },
}

const STATUS_PED: Record<string, { label: string; bg: string; fg: string }> = {
  aberto:        { label: 'Aberto',        bg: C.cream,    fg: C.espresso },
  em_separacao:  { label: 'Em separação',  bg: C.goldBg,   fg: C.goldD },
  expedido:      { label: 'Expedido',      bg: C.blueBg,   fg: C.blue },
  entregue:      { label: 'Entregue',      bg: C.greenBg,  fg: C.green },
  faturado:      { label: 'Faturado',      bg: C.purpleBg, fg: C.purple },
  cancelado:     { label: 'Cancelado',     bg: C.redBg,    fg: C.red },
  cancelado_parcial: { label: 'Cancelado parcial', bg: C.redBg, fg: C.red },
}

// Pedido cancelado (total ou parcial) — usado para marcação visual (cor/tag) e para ordenar os cards.
const pedidoCancelado = (p: { status: string }) => p.status === 'cancelado' || p.status === 'cancelado_parcial'

const fmtBRL = (v: number | null | undefined) =>
  (v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const fmtDate = (d: string | null | undefined) =>
  d ? new Date(d + (d.length === 10 ? 'T00:00:00' : '')).toLocaleDateString('pt-BR') : '—'

// PDCA GE (tarefa 26111304) · "listas só com o que é da empresa" (RD-98 p1).
// Os specs e2e de aceitação deixaram milhares de orçamentos/pedidos de TESTE na DEMO que
// soterram o kanban/lista OTC. erp_pedidos não tem soft-delete, então o leftover é escondido
// da LISTAGEM por marcador de cliente — cliente real nunca tem esses nomes. Dois coortes vistos
// no dado (DEMO Comércio GE, RD-38 15/11: 968 de teste × 10 reais ORC-2026-0001..0010):
//   · "Cliente Aceitação N"                                   (orçamentos têm deleted_at, já saem pela purga #5098)
//   · "CLIENTE 263 <cpf>-MV…" / "Cliente Orc 264 <cpf>-mv…"   (coorte 26x, cancelados, ainda sem purga)
// O regex casa só "cliente[ orc] 26<díg> " (nº + espaço) — não pega "Cliente Demo"/"Comércio Demo"
// nem um cliente real tipo "Cliente 26 de Março" (precisa do 3º dígito colado ao 26).
const RE_CLIENTE_TESTE_26X = /^cliente( orc)? 26\d\s/
const semClienteDeTeste = (nome: string | null): boolean => {
  const n = (nome ?? '').toLowerCase()
  return !n.startsWith('cliente aceita') && !RE_CLIENTE_TESTE_26X.test(n)
}

export default function OTCPage() {
  return (
    <Suspense fallback={<div style={{ padding: 40, textAlign: 'center', color: C.espressoM }}>Carregando…</div>}>
      <OTCPageInner />
    </Suspense>
  )
}

function OTCPageInner() {
  const searchParams = useSearchParams()
  const { companyIds, selInfo, loading: companiesLoading, sel } = useCompanyIds()
  const companyIdUnico = selInfo.tipo === 'empresa' && sel ? sel : null
  const canCreate = !!companyIdUnico

  // #90 · abas Orçamentos/Pedidos removidas — só Kanban e Visão geral. Normaliza links antigos.
  const rawTab = (searchParams?.get('tab') as Tab) || 'kanban'
  const initialTab: Tab = rawTab === 'visao' ? 'visao' : 'kanban'
  const [tab, setTab] = useState<Tab>(initialTab)

  const [orcamentos, setOrcamentos] = useState<Orcamento[]>([])
  const [pedidos, setPedidos] = useState<Pedido[]>([])
  const [loading, setLoading] = useState(false)
  const [msg, setMsg] = useState<string>('')
  const [erro, setErro] = useState<string>('')

  const [orcSel, setOrcSel] = useState<Orcamento | null>(null)
  const [orcItens, setOrcItens] = useState<OrcamentoItem[]>([])
  const [pedSel, setPedSel] = useState<Pedido | null>(null)
  const [showNova, setShowNova] = useState(false)
  // ⑨ #90 · confirmação ao arrastar Orçamento → Pedido no Kanban (cria documento fiscal → nunca direto)
  const [confirmConv, setConfirmConv] = useState<Orcamento | null>(null)
  const [convertendo, setConvertendo] = useState(false)
  const [erroConv, setErroConv] = useState<string | null>(null)
  // #90 · arrastar para Faturado: faturar (pedido) ou converter+faturar (orçamento), com confirmação.
  const [confirmFatura, setConfirmFatura] = useState<{ tipo: 'orcamento'; orc: Orcamento } | { tipo: 'pedido'; ped: Pedido } | null>(null)
  const [faturandoKanban, setFaturandoKanban] = useState(false)
  // #728 · pedido 'aberto' volta a ser orçamento (arraste reverso), com confirmação.
  const [confirmReverter, setConfirmReverter] = useState<Pedido | null>(null)
  const [revertendo, setRevertendo] = useState(false)
  // #728 · cancelamento (perda) vive no orçamento — modal de motivo.
  const [cancelOrc, setCancelOrc] = useState<Orcamento | null>(null)

  // FIX-VAZAMENTO-JORDANA (07/07 · defesa em profundidade sobre #541):
  //   1) Gate estrito em companyIdUnico (nunca .in(companyIds))
  //   2) Race guard (alive flag) — troca de empresa cancela write anterior,
  //      impede "flash" de dados stale quando resposta antiga chega depois
  //   3) Assertion runtime — se qualquer linha vier com company_id != esperado
  //      (bug de schema / RPC futuro / RLS mal configurado), dropa antes do
  //      setState. Nunca renderiza tenant errado, mesmo diante de falha DB.
  //   4) recarregar() exposto pra callbacks (post-create, post-fatura)
  //      atraves de ref pra nao criar dependencia estatica.
  const recarregarRef = useRef<() => void>(() => {})
  useEffect(() => {
    if (companiesLoading) return
    let alive = true
    const expected = companyIdUnico
    const run = async () => {
      if (!expected) {
        setOrcamentos([])
        setPedidos([])
        return
      }
      setLoading(true)
      setErro('')
      const [orc, ped] = await Promise.all([
        // Dois filtros contra o lixo de e2e na DEMO (26111304), no SERVIDOR p/ o limit(200) recair em docs reais:
        // 1) .is(deleted_at,null): a RLS de erp_orcamentos não filtra soft-delete → sem isto o kanban mostrava
        //    os orçamentos de teste que a purga #5098 soft-deleta (status intacto).
        // 2) .or(cliente_nome null OU não casa marcador de teste): esconde o leftover ainda-não-drenado
        //    (os reais ficam fora do top-200 por created_at, soterrados pelo flood). NULL-safe (cliente real pode ser null).
        //    São dois coortes (ver semClienteDeTeste): "Cliente Aceita*" e o 26x ("CLIENTE 26_ *"/"Cliente Orc 26_ *").
        //    Cada .or() soma com AND; "26_ *" (nº+char+espaço) não pega "Cliente 26 de Março" nem os reais "Cliente/Comércio Demo".
        supabase.from('erp_orcamentos').select('*').eq('company_id', expected).is('deleted_at', null).or('cliente_nome.is.null,cliente_nome.not.ilike.Cliente Aceita*').or('cliente_nome.is.null,cliente_nome.not.ilike.CLIENTE 26_ *').or('cliente_nome.is.null,cliente_nome.not.ilike.Cliente Orc 26_ *').order('created_at', { ascending: false }).limit(200),
        supabase.from('erp_pedidos').select('*').eq('company_id', expected).or('cliente_nome.is.null,cliente_nome.not.ilike.Cliente Aceita*').or('cliente_nome.is.null,cliente_nome.not.ilike.CLIENTE 26_ *').or('cliente_nome.is.null,cliente_nome.not.ilike.Cliente Orc 26_ *').order('created_at', { ascending: false }).limit(200),
      ])
      if (!alive) return
      // Runtime guard: descarta qualquer linha com company_id divergente
      // (defense-in-depth contra falha em .eq / RPC / RLS).
      const orcSafe = ((orc.data ?? []) as Orcamento[]).filter((o) => o.company_id === expected && semClienteDeTeste(o.cliente_nome))
      const pedSafe = ((ped.data ?? []) as Pedido[]).filter((p) => p.company_id === expected && semClienteDeTeste(p.cliente_nome))
      if (orc.error) setErro(erroAmigavel(orc.error, 'Não foi possível carregar os orçamentos. Tente de novo.'))
      else setOrcamentos(orcSafe)
      if (ped.error) setErro(erroAmigavel(ped.error, 'Não foi possível carregar os pedidos. Tente de novo.'))
      else setPedidos(pedSafe)
      setLoading(false)
    }
    recarregarRef.current = () => { void run() }
    void run()
    return () => { alive = false }
  }, [companyIdUnico, companiesLoading])
  const carregar = useCallback(() => recarregarRef.current(), [])

  // Carrega itens quando orcamento eh selecionado
  useEffect(() => {
    if (!orcSel) {
      setOrcItens([])
      return
    }
    let alive = true
    ;(async () => {
      const { data } = await supabase
        .from('erp_orcamentos_itens')
        .select('*')
        .eq('orcamento_id', orcSel.id)
        .order('ordem', { ascending: true, nullsFirst: true })
      if (alive) setOrcItens((data ?? []) as OrcamentoItem[])
    })()
    return () => { alive = false }
  }, [orcSel])

  const flash = (m: string) => {
    setMsg(m)
    window.setTimeout(() => setMsg(''), 3500)
  }

  // ────────────────────────────────────────────────────────
  // Açoes
  // ────────────────────────────────────────────────────────

  async function enviarOrcamento(id: string) {
    const { error } = await supabase
      .from('erp_orcamentos')
      .update({ status: 'enviado', updated_at: new Date().toISOString() })
      .eq('id', id)
    if (error) { flash('Erro: ' + error.message); return }
    setOrcamentos((prev) => prev.map((o) => (o.id === id ? { ...o, status: 'enviado' } : o)))
    if (orcSel?.id === id) setOrcSel({ ...orcSel, status: 'enviado' })
    flash('Orcamento marcado como enviado.')
  }

  async function aprovarOrcamento(id: string) {
    const now = new Date().toISOString()
    const { error } = await supabase
      .from('erp_orcamentos')
      .update({ status: 'aprovado', data_aprovacao: now, updated_at: now })
      .eq('id', id)
    if (error) { flash('Erro: ' + error.message); return }
    setOrcamentos((prev) => prev.map((o) => (o.id === id ? { ...o, status: 'aprovado', data_aprovacao: now } : o)))
    if (orcSel?.id === id) setOrcSel({ ...orcSel, status: 'aprovado', data_aprovacao: now })
    flash('Orcamento aprovado!')
  }

  // #3858 · devolve a mensagem de erro (em linguagem simples) para o diálogo continuar aberto e mostrá-la
  async function converterEmPedido(id: string): Promise<string | null> {
    const { data, error } = await supabase.rpc('fn_converter_orcamento_em_pedido', { p_orcamento_id: id })
    if (error) return erroConversao(error.message)
    const pedidoId = data as string
    flash('Pedido criado com sucesso!')
    setOrcSel(null)
    await carregar()
    // #90 · abas removidas — abre o pedido recém-criado no drawer (não troca de aba).
    const { data: ped } = await supabase.from('erp_pedidos').select('*').eq('id', pedidoId).single()
    if (ped) setPedSel(ped as Pedido)
    return null
  }

  // #90 · arrastar para Faturado. Orçamento: converte e fatura (dois passos, na ordem). Pedido: fatura.
  async function executarFaturaKanban() {
    if (!confirmFatura) return
    setFaturandoKanban(true)
    try {
      let pedidoId: string
      if (confirmFatura.tipo === 'orcamento') {
        const { data, error } = await supabase.rpc('fn_converter_orcamento_em_pedido', { p_orcamento_id: confirmFatura.orc.id })
        if (error) throw new Error(error.message)
        pedidoId = data as string
      } else {
        pedidoId = confirmFatura.ped.id
      }
      const { data: fat, error: errFat } = await supabase.rpc('fn_faturar', { p_pedido_id: pedidoId })
      if (errFat) throw new Error(errFat.message)
      const r = fat as { ok?: boolean; erro?: string; avisos?: Array<{ produto?: string | null }> } | null
      if (r && r.ok === false) throw new Error(r.erro ?? 'Falha ao faturar')
      const nAvisos = Array.isArray(r?.avisos) ? r!.avisos.length : 0 // #8453
      flash((confirmFatura.tipo === 'orcamento' ? 'Orçamento convertido e faturado!' : 'Pedido faturado!') + (nAvisos > 0 ? ` ⚠️ ${nAvisos} item(ns) com estoque negativo — regularize a entrada.` : ''))
      setConfirmFatura(null)
      await carregar()
    } catch (e) {
      flash('Erro ao faturar: ' + (e instanceof Error ? e.message : 'falha'))
    } finally {
      setFaturandoKanban(false)
    }
  }

  // #728 · reverter pedido 'aberto' para orçamento (o orçamento volta a ser a entidade ativa).
  async function executarReverter() {
    if (!confirmReverter) return
    setRevertendo(true)
    try {
      const { data, error } = await supabase.rpc('fn_pedido_reverter_para_orcamento', { p_pedido_id: confirmReverter.id })
      if (error) throw new Error(error.message)
      const r = data as { ok?: boolean; erro?: string } | null
      if (!r?.ok) throw new Error(r?.erro ?? 'Não foi possível reverter o pedido')
      flash('Pedido revertido para orçamento.')
      setConfirmReverter(null)
      await carregar()
    } catch (e) {
      flash('Erro ao reverter: ' + (e instanceof Error ? e.message : 'falha'))
    } finally {
      setRevertendo(false)
    }
  }

  // KPIs Visao Geral
  const kpis = useMemo(() => {
    const agora = new Date()
    const inicioMes = new Date(agora.getFullYear(), agora.getMonth(), 1).toISOString().slice(0, 10)
    const orcMes = orcamentos.filter((o) => (o.data_emissao ?? o.created_at ?? '') >= inicioMes)
    const orcMesTotal = orcMes.reduce((s, o) => s + (Number(o.total) || 0), 0)
    const aprovados = orcamentos.filter((o) => o.status === 'aprovado' || o.status === 'convertido')
    const convertidos = orcamentos.filter((o) => o.status === 'convertido').length
    const conversao = orcamentos.length > 0 ? (convertidos / orcamentos.length) * 100 : 0
    const ticketMedio = aprovados.length > 0 ? aprovados.reduce((s, o) => s + (Number(o.total) || 0), 0) / aprovados.length : 0
    const pipelineAberto = orcamentos
      .filter((o) => ['rascunho', 'enviado', 'visualizado', 'aprovado'].includes(o.status))
      .reduce((s, o) => s + (Number(o.total) || 0), 0)
    const distribuicaoStatus = orcamentos.reduce((acc, o) => {
      acc[o.status] = (acc[o.status] ?? 0) + 1
      return acc
    }, {} as Record<string, number>)
    return { orcMesQtd: orcMes.length, orcMesTotal, conversao, ticketMedio, pipelineAberto, distribuicaoStatus }
  }, [orcamentos])

  return (
    <div style={{ padding: 'clamp(16px, 3vw, 24px)', maxWidth: 1280, margin: '0 auto', color: C.espresso }}>
      {/* Header */}
      <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <ShoppingCart size={26} style={{ color: C.gold }} />
          <div>
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 700 }}>Vendas — do orçamento ao faturamento</h1>
            <p style={{ margin: 0, fontSize: 12, color: C.espressoM }}>Orçamento → Pedido → Faturamento</p>
          </div>
        </div>
        {tab === 'kanban' && (
          <button
            onClick={() => setShowNova(true)}
            disabled={!canCreate}
            title={canCreate ? 'Criar orçamento' : 'Selecione uma empresa específica no menu superior'}
            style={{
              padding: '8px 16px', borderRadius: 8, border: 'none',
              background: canCreate ? C.gold : C.cream,
              color: canCreate ? '#FFF' : C.espressoL,
              fontSize: 12, fontWeight: 600, cursor: canCreate ? 'pointer' : 'not-allowed',
              display: 'inline-flex', alignItems: 'center', gap: 6,
            }}
          >
            <Plus size={14} /> Novo Orçamento
          </button>
        )}
      </header>

      {/* Tabs — #90: só Kanban e Visão geral (Orçamentos/Pedidos viraram colunas do Kanban) */}
      <div style={{ display: 'flex', gap: 4, marginBottom: 14, borderBottom: `1px solid ${C.border}` }}>
        <TabButton ativo={tab === 'kanban'} onClick={() => setTab('kanban')} icon={<Columns3 size={14} />} label="Kanban" />
        <TabButton ativo={tab === 'visao'} onClick={() => setTab('visao')} icon={<BarChart3 size={14} />} label="Visão geral" />
      </div>

      {/* FIX-VAZAMENTO-JORDANA (07/07): telas operacionais NAO consolidam
          multi-empresa. Se consolidado/grupo, mostra apenas prompt. */}
      {selInfo.tipo !== 'empresa' && companyIds.length > 0 && (
        <div style={{ marginBottom: 12, padding: '10px 14px', background: C.amberBg, border: `1px solid ${C.amber}55`, borderRadius: 8, color: C.amber, fontSize: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
          <Info size={14} />
          <span>Selecione uma empresa específica no menu superior. Esta tela é operacional por empresa — não exibe dados consolidados.</span>
        </div>
      )}

      {/* Toast / erro */}
      {msg && <div onClick={() => setMsg('')} style={{ marginBottom: 12, padding: '10px 14px', background: C.greenBg, border: `1px solid ${C.green}55`, borderRadius: 8, color: C.green, fontSize: 12, cursor: 'pointer' }}>{msg}</div>}
      {erro && <div style={{ marginBottom: 12, padding: '10px 14px', background: C.redBg, border: `1px solid ${C.red}55`, borderRadius: 8, color: C.red, fontSize: 12 }}>{erro}</div>}

      {/* Conteúdo */}
      {companiesLoading || loading ? (
        <div style={{ padding: 40, textAlign: 'center', color: C.espressoM, fontSize: 13 }}>Carregando…</div>
      ) : companyIds.length === 0 ? (
        <EmptyState titulo="Nenhuma empresa disponível" texto="Você ainda não tem empresas vinculadas. Peça ao administrador para te vincular ou selecione uma no menu superior." />
      ) : !companyIdUnico ? (
        <EmptyState titulo="Selecione uma empresa" texto="Esta tela é operacional por empresa. Escolha uma empresa específica no menu superior para ver orçamentos e pedidos." />
      ) : tab === 'visao' ? (
        <VisaoGeralKPIs kpis={kpis} />
      ) : (
        <KanbanBoard
          orcamentos={orcamentos}
          pedidos={pedidos}
          onAbrirOrc={setOrcSel}
          onAbrirPed={setPedSel}
          onSoltarEmPedido={(o) => setConfirmConv(o)}
          onFaturarOrc={(o) => setConfirmFatura({ tipo: 'orcamento', orc: o })}
          onFaturarPed={(p) => setConfirmFatura({ tipo: 'pedido', ped: p })}
          onReverterParaOrcamento={(p) => setConfirmReverter(p)}
        />
      )}

      {/* Drawer detalhe orcamento */}
      {orcSel && (
        <DrawerOrcamento
          orc={orcSel}
          itens={orcItens}
          onClose={() => setOrcSel(null)}
          onObraSalva={(patch) => { setOrcSel((o) => (o ? { ...o, ...patch } : o)); setOrcamentos((l) => l.map((x) => (x.id === orcSel.id ? { ...x, ...patch } : x))) }}
          flash={flash}
          onEnviar={() => enviarOrcamento(orcSel.id)}
          onAprovar={() => aprovarOrcamento(orcSel.id)}
          // PEDIDO 2 · um caminho: card, arrastar e drawer passam TODOS pela mesma confirmação →
          // fn_converter_orcamento_em_pedido (antes o drawer convertia direto, sem confirmar).
          onConverter={() => { const o = orcSel; setOrcSel(null); setConfirmConv(o) }}
          onCancelar={() => { const o = orcSel; setOrcSel(null); setCancelOrc(o) }}
        />
      )}

      {/* Drawer detalhe pedido */}
      {pedSel && <DrawerPedido ped={pedSel} orcamentos={orcamentos} onClose={() => setPedSel(null)} onFaturado={() => carregar()} />}

      {/* ⑨ #90 · confirmação Kanban: arrastar Orçamento → Pedido cria documento fiscal */}
      {confirmConv && (
        <ConfirmConverterModal
          orc={confirmConv}
          loading={convertendo}
          erro={erroConv}
          onCancel={() => { if (!convertendo) { setConfirmConv(null); setErroConv(null) } }}
          onConfirm={async () => {
            setConvertendo(true)
            setErroConv(null)
            const erro = await converterEmPedido(confirmConv.id)
            setConvertendo(false)
            if (erro) { setErroConv(erro); return }
            setConfirmConv(null)
          }}
        />
      )}

      {/* #90 · confirmação Kanban: arrastar para Faturado (fatura; converte antes se for orçamento) */}
      {confirmFatura && (
        <ConfirmFaturarModal
          info={confirmFatura}
          loading={faturandoKanban}
          onCancel={() => { if (!faturandoKanban) setConfirmFatura(null) }}
          onConfirm={() => { void executarFaturaKanban() }}
        />
      )}

      {/* #728 · confirmação: reverter pedido para orçamento */}
      {confirmReverter && (
        <ConfirmReverterModal
          ped={confirmReverter}
          loading={revertendo}
          onCancel={() => { if (!revertendo) setConfirmReverter(null) }}
          onConfirm={() => { void executarReverter() }}
        />
      )}

      {/* #728 · cancelamento (perda) do orçamento */}
      {cancelOrc && (
        <ModalCancelarOrcamento
          orc={cancelOrc}
          onClose={() => setCancelOrc(null)}
          onDone={async () => { setCancelOrc(null); await carregar() }}
          flash={flash}
        />
      )}

      {/* Modal novo orcamento */}
      {showNova && companyIdUnico && (
        <ModalNovoOrcamento
          companyId={companyIdUnico}
          onClose={() => setShowNova(false)}
          onCreated={async (id) => { setShowNova(false); await carregar(); const o = (await supabase.from('erp_orcamentos').select('*').eq('id', id).single()).data as Orcamento | null; if (o) setOrcSel(o) }}
          flash={flash}
        />
      )}
    </div>
  )
}

// ────────────────────────────────────────────────────────
// Sub-componentes
// ────────────────────────────────────────────────────────

function TabButton({ ativo, onClick, icon, label, count }: { ativo: boolean; onClick: () => void; icon: React.ReactNode; label: string; count?: number }) {
  return (
    <button
      onClick={onClick}
      style={{
        padding: '10px 16px', background: 'transparent', border: 'none', borderBottom: ativo ? `2px solid ${C.gold}` : '2px solid transparent',
        color: ativo ? C.goldD : C.espressoM, fontWeight: ativo ? 700 : 500, fontSize: 13, cursor: 'pointer',
        display: 'inline-flex', alignItems: 'center', gap: 8,
      }}
    >
      {icon} {label}
      {typeof count === 'number' && (
        <span style={{ fontSize: 10, padding: '1px 8px', borderRadius: 999, background: ativo ? C.goldBg : C.cream, color: ativo ? C.goldD : C.espressoM, fontWeight: 700 }}>{count}</span>
      )}
    </button>
  )
}

function StatusBadge({ status, mapa }: { status: string; mapa: Record<string, { label: string; bg: string; fg: string }> }) {
  const s = mapa[status] ?? { label: status, bg: C.cream, fg: C.espresso }
  return (
    <span style={{ fontSize: 10, padding: '2px 8px', borderRadius: 999, background: s.bg, color: s.fg, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.4, whiteSpace: 'nowrap' }}>
      {s.label}
    </span>
  )
}

function EmptyState({ titulo, texto, cta }: { titulo: string; texto: string; cta?: { label: string; onClick: () => void } }) {
  return (
    <div style={{ background: C.offWhite, border: `1px dashed ${C.border}`, borderRadius: 12, padding: 48, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
      <svg width="80" height="80" viewBox="0 0 80 80" fill="none" aria-hidden>
        <rect x="14" y="14" width="44" height="52" rx="6" fill={C.goldBg} stroke={C.gold} strokeWidth="2" />
        <line x1="22" y1="28" x2="48" y2="28" stroke={C.gold} strokeWidth="2" strokeLinecap="round" />
        <line x1="22" y1="38" x2="42" y2="38" stroke={C.gold} strokeWidth="2" strokeLinecap="round" />
        <line x1="22" y1="48" x2="46" y2="48" stroke={C.gold} strokeWidth="2" strokeLinecap="round" />
        <circle cx="60" cy="58" r="12" fill={C.gold} />
        <path d="M55 58 l4 4 l7 -7" stroke="#FFF" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      </svg>
      <h2 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: C.espresso }}>{titulo}</h2>
      <p style={{ margin: 0, fontSize: 13, color: C.espressoM, maxWidth: 440, lineHeight: 1.5 }}>{texto}</p>
      {cta && (
        <button onClick={cta.onClick} style={{ marginTop: 4, padding: '10px 18px', borderRadius: 8, border: 'none', background: C.gold, color: '#FFF', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
          {cta.label}
        </button>
      )}
    </div>
  )
}

const DND_MIME = 'application/x-otc-card'

// ⑨ #90 · Kanban "Vender e Faturar". DnD robusto (preventDefault SEMPRE no dragover — habilitar o
// drop nunca depende de estado React defasado). Orçamento arrasta p/ Pedido (converter) ou p/
// Faturado (converter+faturar). Pedido arrasta p/ Faturado (faturar). Tudo com confirmação.
function KanbanBoard({
  orcamentos, pedidos, onAbrirOrc, onAbrirPed, onSoltarEmPedido, onFaturarOrc, onFaturarPed, onReverterParaOrcamento,
}: {
  orcamentos: Orcamento[]
  pedidos: Pedido[]
  onAbrirOrc: (o: Orcamento) => void
  onAbrirPed: (p: Pedido) => void
  onSoltarEmPedido: (o: Orcamento) => void
  onFaturarOrc: (o: Orcamento) => void
  onFaturarPed: (p: Pedido) => void
  onReverterParaOrcamento: (p: Pedido) => void
}) {
  const [dragId, setDragId] = useState<string | null>(null)
  const [dragKind, setDragKind] = useState<'orc' | 'ped' | null>(null)
  const [dropCol, setDropCol] = useState<'ped' | 'fat' | 'orc' | null>(null)
  const [busca, setBusca] = useState('')
  const q = busca.trim().toLowerCase()
  // Coluna não enche a tela com centenas de cards (usabilidade): mostra os primeiros
  // e oferece "ver todos". Reseta ao buscar (a busca já reduz a lista).
  const LIMITE_COL = 50
  const [verTudo, setVerTudo] = useState<Record<'orc' | 'ped' | 'fat', boolean>>({ orc: false, ped: false, fat: false })
  useEffect(() => { setVerTudo({ orc: false, ped: false, fat: false }) }, [q])

  // Busca migrada da aba removida (nada se perde): filtra por número ou cliente.
  const colOrc = useMemo(
    () => orcamentos.filter((o) => !o.pedido_id && ['rascunho', 'enviado', 'visualizado', 'aprovado'].includes(o.status)
      && (!q || (o.numero ?? '').toLowerCase().includes(q) || (o.cliente_nome ?? '').toLowerCase().includes(q))),
    [orcamentos, q],
  )
  // #780 (cont.) · "Gerar Financeiro" é a ÚLTIMA ação: a coluna depende do STATUS, não da nota. Um pedido com NF-e
  // emitida mas ainda não faturado continua em "A faturar" (pendente de Gerar Financeiro); só vai para "Faturado"
  // quando status = 'faturado'. (Antes o nf_emitida movia o pedido cedo demais — a emissão de NF-e agora é pré-financeiro.)
  // Cancelado/cancelado_parcial FICAM VISÍVEIS na coluna Pedido (marcados em vermelho), porém no fim da
  // lista — o operador vê o que foi cancelado sem poluir o topo com o que está em andamento. Faturado e
  // revertido saem (faturado tem coluna própria; revertido voltou a orçamento).
  const colPed = useMemo(
    () => pedidos.filter((p) => p.status !== 'faturado' && p.status !== 'revertido'
      && (!q || (p.numero ?? '').toLowerCase().includes(q) || (p.cliente_nome ?? '').toLowerCase().includes(q)))
      .sort((a, b) => (pedidoCancelado(a) ? 1 : 0) - (pedidoCancelado(b) ? 1 : 0)),
    [pedidos, q],
  )
  const colFat = useMemo(
    () => pedidos.filter((p) => p.status === 'faturado'
      && (!q || (p.numero ?? '').toLowerCase().includes(q) || (p.cliente_nome ?? '').toLowerCase().includes(q))),
    [pedidos, q],
  )

  function iniciarDrag(e: React.DragEvent, id: string, kind: 'orc' | 'ped') {
    setDragId(id); setDragKind(kind)
    e.dataTransfer.effectAllowed = 'move'
    try { e.dataTransfer.setData(DND_MIME, `${kind}:${id}`) } catch { /* alguns browsers travam custom mime */ }
    e.dataTransfer.setData('text/plain', id)
  }
  function fimDrag() { setDragId(null); setDragKind(null); setDropCol(null) }
  // preventDefault SEMPRE (o alvo aceita o drop). Decidir o que fazer fica no onDrop.
  function permitirDrop(e: React.DragEvent, col: 'ped' | 'fat' | 'orc') {
    e.preventDefault(); e.dataTransfer.dropEffect = 'move'
    if (dropCol !== col) setDropCol(col)
  }

  const cardOrc = (o: Orcamento) => (
    <div key={o.id} draggable onDragStart={(e) => iniciarDrag(e, o.id, 'orc')} onDragEnd={fimDrag} onClick={() => onAbrirOrc(o)}
      style={{ cursor: 'grab', opacity: dragId === o.id ? 0.5 : 1, background: C.white, border: `1px solid ${C.border}`, borderLeft: `3px solid ${C.gold}`, borderRadius: 8, padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}
      title="Arraste para Pedido (converter) ou Faturado (converter e faturar); clique para abrir">
      <KanbanCardTopo numero={o.numero} status={o.status} mapa={STATUS_ORC} />
      <div style={{ fontWeight: 600, fontSize: 12 }}>{o.cliente_nome ?? '—'}</div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, color: C.espressoM }}>
        <span>{fmtDate(o.data_validade) !== '—' ? `val. ${fmtDate(o.data_validade)}` : fmtDate(o.data_emissao)}</span>
        <strong style={{ color: C.gold }}>{fmtBRL(o.total)}</strong>
      </div>
      {/* PEDIDO 2 (Rodrigo): a ação de negócio do orçamento é virar pedido — botão explícito no card.
          Mesmo caminho do arrastar-para-Pedido e do drawer (onSoltarEmPedido → confirmação →
          fn_converter_orcamento_em_pedido). stopPropagation p/ não abrir o drawer no clique do botão. */}
      <button type="button"
        onClick={(e) => { e.stopPropagation(); onSoltarEmPedido(o) }}
        title="Converter este orçamento em pedido"
        style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5, marginTop: 2, background: C.blue, color: C.white, border: 'none', borderRadius: 6, padding: '5px 8px', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}>
        <ArrowRight size={13} /> Converter em Pedido
      </button>
    </div>
  )
  const cardPed = (p: Pedido) => {
    const cancelado = pedidoCancelado(p)
    return (
      <div key={p.id} draggable={!cancelado} onDragStart={(e) => { if (!cancelado) iniciarDrag(e, p.id, 'ped') }} onDragEnd={fimDrag} onClick={() => onAbrirPed(p)}
        style={{ cursor: cancelado ? 'pointer' : 'grab', opacity: dragId === p.id ? 0.5 : cancelado ? 0.72 : 1, background: cancelado ? C.redBg : C.white, border: `1px solid ${cancelado ? C.red + '55' : C.border}`, borderLeft: `3px solid ${cancelado ? C.red : C.blue}`, borderRadius: 8, padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}
        title={cancelado ? 'Pedido cancelado — clique para ver os detalhes' : 'Arraste para Faturado para faturar, de volta para Orçamento para reverter, ou clique para abrir'}>
        <KanbanCardTopo numero={p.numero} status={p.status} mapa={STATUS_PED} />
        <div style={{ fontWeight: 600, fontSize: 12, textDecoration: cancelado ? 'line-through' : 'none', color: cancelado ? C.espressoM : C.espresso }}>{p.cliente_nome ?? '—'}</div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, color: C.espressoM }}>
          <span>{fmtDate(p.data_pedido)}</span>
          <strong style={{ color: cancelado ? C.red : C.blue }}>{fmtBRL(p.total)}</strong>
        </div>
      </div>
    )
  }

  // Limita quantos cards a coluna renderiza; rodapé "ver todos" expande.
  function limitar<T>(key: 'orc' | 'ped' | 'fat', col: T[]): T[] {
    return verTudo[key] ? col : col.slice(0, LIMITE_COL)
  }
  function maisFooter(key: 'orc' | 'ped' | 'fat', total: number, cor: string) {
    const restantes = total - LIMITE_COL
    if (verTudo[key] || restantes <= 0) return null
    return (
      <button type="button" onClick={() => setVerTudo((s) => ({ ...s, [key]: true }))}
        style={{ marginTop: 2, background: C.white, color: cor, border: `1px dashed ${cor}`, borderRadius: 8, padding: '7px 10px', fontSize: 11.5, fontWeight: 600, cursor: 'pointer' }}>
        +{restantes} {restantes === 1 ? 'restante' : 'restantes'} · ver todos
      </button>
    )
  }

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
        <div data-ajuda="otc.busca" style={{ position: 'relative', flex: '1 1 240px', minWidth: 180, maxWidth: 360 }}>
          <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: C.espressoL }} />
          <input type="text" placeholder="Buscar por número ou cliente…" value={busca} onChange={(e) => setBusca(e.target.value)}
            style={{ width: '100%', padding: '8px 10px 8px 32px', border: `1px solid ${C.border}`, borderRadius: 8, fontSize: 13, background: C.white, color: C.espresso, outline: 'none' }} />
        </div>
        <AjudaCampo chave="otc.busca" rota="/dashboard/commerce/otc" />
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, fontSize: 12, color: C.espressoM }}>
        <Info size={13} />
        <span>Arraste um <strong>orçamento</strong> para <strong>Pedido</strong> (converter) ou direto para <strong>Faturado</strong> (converter e faturar). Arraste um <strong>pedido</strong> para <strong>Faturado</strong> para faturar, ou de volta para <strong>Orçamento</strong> para revertê-lo. Cada passo pede confirmação.</span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12, alignItems: 'start' }}>
        {/* ── Orçamento (arrastável; drop-target: reverter pedido aberto → orçamento · #728) ── */}
        <div
          onDragOver={(e) => { if (dragKind === 'ped') permitirDrop(e, 'orc') }}
          onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropCol((c) => (c === 'orc' ? null : c)) }}
          onDrop={(e) => {
            if (dragKind !== 'ped') return
            e.preventDefault()
            const ped = dragId ? colPed.find((p) => p.id === dragId) ?? null : null
            fimDrag()
            if (ped) onReverterParaOrcamento(ped)
          }}
          style={{ borderRadius: 12, outline: dropCol === 'orc' ? `2px dashed ${C.gold}` : '2px dashed transparent', outlineOffset: 2, transition: 'outline-color .12s' }}
        >
          <KanbanColuna titulo="Orçamento" cor={C.gold} corBg={C.goldBg} qtd={colOrc.length} total={colOrc.reduce((s, o) => s + (Number(o.total) || 0), 0)}>
            {dropCol === 'orc' && (
              <div style={{ border: `2px dashed ${C.gold}`, borderRadius: 8, padding: 12, textAlign: 'center', fontSize: 11, color: C.gold, background: C.goldBg, fontWeight: 600 }}>
                Soltar para voltar a orçamento
              </div>
            )}
            {colOrc.length === 0 && dropCol !== 'orc' ? <KanbanVazio texto="Nenhum orçamento em aberto." /> : <>{limitar('orc', colOrc).map(cardOrc)}{maisFooter('orc', colOrc.length, C.gold)}</>}
          </KanbanColuna>
        </div>

        {/* ── Pedido (drop-target: converter) ── */}
        <div
          onDragOver={(e) => { if (dragKind === 'orc') permitirDrop(e, 'ped') }}
          onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropCol((c) => (c === 'ped' ? null : c)) }}
          onDrop={(e) => {
            e.preventDefault()
            const orc = dragKind === 'orc' && dragId ? colOrc.find((o) => o.id === dragId) ?? null : null
            fimDrag()
            if (orc) onSoltarEmPedido(orc)
          }}
          style={{ borderRadius: 12, outline: dropCol === 'ped' ? `2px dashed ${C.blue}` : '2px dashed transparent', outlineOffset: 2, transition: 'outline-color .12s' }}
        >
          <KanbanColuna titulo="Pedido" cor={C.blue} corBg={C.blueBg} qtd={colPed.length} total={colPed.reduce((s, p) => s + (Number(p.total) || 0), 0)}>
            {dropCol === 'ped' && (
              <div style={{ border: `2px dashed ${C.blue}`, borderRadius: 8, padding: 12, textAlign: 'center', fontSize: 11, color: C.blue, background: C.blueBg, fontWeight: 600 }}>
                Soltar para converter em pedido
              </div>
            )}
            {colPed.length === 0 && dropCol !== 'ped' ? <KanbanVazio texto="Nenhum pedido em aberto. Arraste um orçamento para cá." /> : <>{limitar('ped', colPed).map(cardPed)}{maisFooter('ped', colPed.length, C.blue)}</>}
          </KanbanColuna>
        </div>

        {/* ── Faturado (drop-target: faturar) ── */}
        <div
          onDragOver={(e) => permitirDrop(e, 'fat')}
          onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropCol((c) => (c === 'fat' ? null : c)) }}
          onDrop={(e) => {
            e.preventDefault()
            const orc = dragKind === 'orc' && dragId ? colOrc.find((o) => o.id === dragId) ?? null : null
            const ped = dragKind === 'ped' && dragId ? colPed.find((p) => p.id === dragId) ?? null : null
            fimDrag()
            if (orc) onFaturarOrc(orc)
            else if (ped) onFaturarPed(ped)
          }}
          style={{ borderRadius: 12, outline: dropCol === 'fat' ? `2px dashed ${C.purple}` : '2px dashed transparent', outlineOffset: 2, transition: 'outline-color .12s' }}
        >
          <KanbanColuna titulo="Faturado" cor={C.purple} corBg={C.purpleBg} qtd={colFat.length} total={colFat.reduce((s, p) => s + (Number(p.total) || 0), 0)}>
            {dropCol === 'fat' && (
              <div style={{ border: `2px dashed ${C.purple}`, borderRadius: 8, padding: 12, textAlign: 'center', fontSize: 11, color: C.purple, background: C.purpleBg, fontWeight: 600 }}>
                Soltar para faturar
              </div>
            )}
            {colFat.length === 0 && dropCol !== 'fat' ? <KanbanVazio texto="Nada faturado ainda. Arraste um pedido (ou orçamento) para cá." /> : <>{limitar('fat', colFat).map((p) => (
              <div key={p.id} onClick={() => onAbrirPed(p)}
                style={{ cursor: 'pointer', background: C.white, border: `1px solid ${C.border}`, borderLeft: `3px solid ${C.purple}`, borderRadius: 8, padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <KanbanCardTopo numero={p.numero} status={p.status} mapa={STATUS_PED} />
                <div style={{ fontWeight: 600, fontSize: 12 }}>{p.cliente_nome ?? '—'}</div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, color: C.espressoM }}>
                  <span>{p.nf_numero ? <span style={{ color: C.green, fontWeight: 600 }}>NF {p.nf_numero}</span> : fmtDate(p.data_faturamento)}</span>
                  <strong style={{ color: C.purple }}>{fmtBRL(p.total)}</strong>
                </div>
              </div>
            ))}{maisFooter('fat', colFat.length, C.purple)}</>}
          </KanbanColuna>
        </div>
      </div>
    </div>
  )
}

function KanbanColuna({ titulo, cor, corBg, qtd, total, soLeitura, children }: {
  titulo: string; cor: string; corBg: string; qtd: number; total: number; soLeitura?: boolean; children: React.ReactNode
}) {
  return (
    <div style={{ background: C.offWhite, border: `1px solid ${C.border}`, borderRadius: 12, padding: 10, minHeight: 120, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '2px 4px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ width: 8, height: 8, borderRadius: 999, background: cor }} />
          <span style={{ fontSize: 12, fontWeight: 700, color: C.espresso }}>{titulo}</span>
          <span style={{ fontSize: 10, padding: '1px 7px', borderRadius: 999, background: corBg, color: cor, fontWeight: 700 }}>{qtd}</span>
          {soLeitura && <span title="Somente leitura — emissão de nota é feita no pedido"><Lock size={11} style={{ color: C.espressoL }} /></span>}
        </div>
        <span style={{ fontSize: 10, color: C.espressoM }}>{fmtBRL(total)}</span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>{children}</div>
    </div>
  )
}

function KanbanCardTopo({ numero, status, mapa }: { numero: string | null; status: string; mapa: Record<string, { label: string; bg: string; fg: string }> }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
      <span style={{ fontFamily: 'monospace', fontSize: 11, fontWeight: 600, color: C.espressoM }}>{numero ?? '—'}</span>
      <StatusBadge status={status} mapa={mapa} />
    </div>
  )
}

function KanbanVazio({ texto }: { texto: string }) {
  return <div style={{ fontSize: 11, color: C.espressoL, fontStyle: 'italic', padding: '10px 4px', textAlign: 'center' }}>{texto}</div>
}

// #3858 · erro do banco em linguagem simples (as mensagens da função já vêm prontas; o resto ganha um texto padrão)
function erroConversao(msg: string): string {
  if (/duplicate key|erp_pedidos_company_id_numero_key/i.test(msg)) return 'Já existe um pedido com este número. Recarregue a tela e tente de novo.'
  if (/permission denied|42501/i.test(msg)) return 'Você não tem acesso a esta empresa.'
  return msg || 'Não foi possível converter o orçamento em pedido.'
}

function ConfirmConverterModal({ orc, loading, erro, onCancel, onConfirm }: {
  orc: Orcamento; loading: boolean; erro: string | null; onCancel: () => void; onConfirm: () => void
}) {
  return (
    <div onClick={onCancel} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 95, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(440px, 100%)', background: C.offWhite, border: `1px solid ${C.border}`, borderRadius: 12, boxShadow: '0 16px 48px rgba(0,0,0,0.25)', overflow: 'hidden' }}>
        <div style={{ padding: '16px 20px', borderBottom: `1px solid ${C.border}`, display: 'flex', alignItems: 'center', gap: 10 }}>
          <ArrowRight size={18} style={{ color: C.blue }} />
          <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Converter orçamento em pedido?</h3>
        </div>
        <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13, color: C.espresso }}>
          <p style={{ margin: 0, lineHeight: 1.5 }}>
            O orçamento <strong style={{ fontFamily: 'monospace' }}>{orc.numero ?? '—'}</strong> de <strong>{orc.cliente_nome ?? '—'}</strong> ({fmtBRL(orc.total)}) vai gerar um <strong>pedido</strong>.
          </p>
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', background: C.amberBg, border: `1px solid ${C.amber}55`, borderRadius: 8, padding: 10, fontSize: 12, color: C.amber }}>
            <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>Esta ação cria um documento e não é desfeita por arrastar de volta. Confirme para prosseguir.</span>
          </div>
          {erro && (
            <div role="alert" data-testid="erro-converter-pedido" style={{ display: 'flex', gap: 8, alignItems: 'flex-start', background: C.redBg, border: `1px solid ${C.red}55`, borderRadius: 8, padding: 10, fontSize: 12, color: C.red }}>
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>Não foi possível converter: {erro}</span>
            </div>
          )}
        </div>
        <div style={{ padding: '14px 20px', borderTop: `1px solid ${C.border}`, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button onClick={onCancel} disabled={loading} style={{ ...btnSec, opacity: loading ? 0.6 : 1, cursor: loading ? 'not-allowed' : 'pointer' }}>Cancelar</button>
          <button onClick={onConfirm} disabled={loading} style={{ ...btnPri, background: C.blue, opacity: loading ? 0.7 : 1, cursor: loading ? 'not-allowed' : 'pointer' }}>
            <ArrowRight size={14} /> {loading ? 'Convertendo…' : 'Converter em pedido'}
          </button>
        </div>
      </div>
    </div>
  )
}

// #90 · confirmação ao arrastar para Faturado. Orçamento → "converter em pedido e faturar?"
// (dois passos, na ordem). Pedido → "faturar pedido?". Emitir/faturar é ação séria, nunca por gesto só.
function ConfirmFaturarModal({ info, loading, onCancel, onConfirm }: {
  info: { tipo: 'orcamento'; orc: Orcamento } | { tipo: 'pedido'; ped: Pedido }
  loading: boolean; onCancel: () => void; onConfirm: () => void
}) {
  const ehOrc = info.tipo === 'orcamento'
  const doc = ehOrc ? info.orc : info.ped
  const titulo = ehOrc ? 'Converter em pedido e faturar?' : 'Faturar pedido?'
  const acao = ehOrc ? 'Converter e faturar' : 'Faturar'
  return (
    <div onClick={onCancel} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 95, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(460px, 100%)', background: C.offWhite, border: `1px solid ${C.border}`, borderRadius: 12, boxShadow: '0 16px 48px rgba(0,0,0,0.25)', overflow: 'hidden' }}>
        <div style={{ padding: '16px 20px', borderBottom: `1px solid ${C.border}`, display: 'flex', alignItems: 'center', gap: 10 }}>
          <ArrowRight size={18} style={{ color: C.purple }} />
          <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>{titulo}</h3>
        </div>
        <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13, color: C.espresso }}>
          <p style={{ margin: 0, lineHeight: 1.5 }}>
            {ehOrc ? 'O orçamento ' : 'O pedido '}
            <strong style={{ fontFamily: 'monospace' }}>{doc.numero ?? '—'}</strong> de <strong>{doc.cliente_nome ?? '—'}</strong> ({fmtBRL(doc.total)})
            {ehOrc
              ? <> vai <strong>virar pedido</strong> e depois ser <strong>faturado</strong> (baixa estoque e gera as contas a receber).</>
              : <> vai ser <strong>faturado</strong> (baixa estoque e gera as contas a receber).</>}
          </p>
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', background: C.amberBg, border: `1px solid ${C.amber}55`, borderRadius: 8, padding: 10, fontSize: 12, color: C.amber }}>
            <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>Cria documentos (pedido{ehOrc ? ' e ' : ' já existe; gera '}títulos) e não é desfeito por arrastar de volta. Confirme para prosseguir.</span>
          </div>
        </div>
        <div style={{ padding: '14px 20px', borderTop: `1px solid ${C.border}`, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button onClick={onCancel} disabled={loading} style={{ ...btnSec, opacity: loading ? 0.6 : 1, cursor: loading ? 'not-allowed' : 'pointer' }}>Cancelar</button>
          <button onClick={onConfirm} disabled={loading} style={{ ...btnPri, background: C.purple, opacity: loading ? 0.7 : 1, cursor: loading ? 'not-allowed' : 'pointer' }}>
            <ArrowRight size={14} /> {loading ? 'Processando…' : acao}
          </button>
        </div>
      </div>
    </div>
  )
}

// #728 · confirmação ao reverter pedido 'aberto' para orçamento. Soft-delete das previsões; o orçamento
// de origem volta a ser a entidade ativa. Reversível sem efeito fiscal (pedido aberto não baixou estoque).
function ConfirmReverterModal({ ped, loading, onCancel, onConfirm }: {
  ped: Pedido; loading: boolean; onCancel: () => void; onConfirm: () => void
}) {
  return (
    <div onClick={onCancel} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 95, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(440px, 100%)', background: C.offWhite, border: `1px solid ${C.border}`, borderRadius: 12, boxShadow: '0 16px 48px rgba(0,0,0,0.25)', overflow: 'hidden' }}>
        <div style={{ padding: '16px 20px', borderBottom: `1px solid ${C.border}`, display: 'flex', alignItems: 'center', gap: 10 }}>
          <Undo2 size={18} style={{ color: C.gold }} />
          <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Voltar pedido para orçamento?</h3>
        </div>
        <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13, color: C.espresso }}>
          <p style={{ margin: 0, lineHeight: 1.5 }}>
            O pedido <strong style={{ fontFamily: 'monospace' }}>{ped.numero ?? '—'}</strong> de <strong>{ped.cliente_nome ?? '—'}</strong> ({fmtBRL(ped.total)}) volta a ser <strong>orçamento</strong>. As previsões de recebimento do pedido são descartadas; o cancelamento (perda) passa a ser feito no orçamento.
          </p>
        </div>
        <div style={{ padding: '14px 20px', borderTop: `1px solid ${C.border}`, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button onClick={onCancel} disabled={loading} style={{ ...btnSec, opacity: loading ? 0.6 : 1, cursor: loading ? 'not-allowed' : 'pointer' }}>Voltar</button>
          <button onClick={onConfirm} disabled={loading} style={{ ...btnPri, background: C.gold, opacity: loading ? 0.7 : 1, cursor: loading ? 'not-allowed' : 'pointer' }}>
            <Undo2 size={14} /> {loading ? 'Revertendo…' : 'Voltar a orçamento'}
          </button>
        </div>
      </div>
    </div>
  )
}

// #728 · cancelamento (perda) do orçamento: escolhe o motivo (erp_motivo_perda) + descrição se exigida.
// Como não há tela dedicada de cadastro de motivos e muitas empresas têm zero, o modal permite cadastrar
// um motivo na hora (RLS já libera insert por empresa) para o cancelamento nunca ficar sem saída.
function ModalCancelarOrcamento({ orc, onClose, onDone, flash }: {
  orc: Orcamento; onClose: () => void; onDone: () => void | Promise<void>; flash: (m: string) => void
}) {
  type Motivo = { id: string; nome: string; exige_descricao: boolean }
  const [motivos, setMotivos] = useState<Motivo[]>([])
  const [carregando, setCarregando] = useState(true)
  const [motivoId, setMotivoId] = useState('')
  const [texto, setTexto] = useState('')
  const [novoAberto, setNovoAberto] = useState(false)
  const [novoNome, setNovoNome] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  const carregarMotivos = async (selecionarId?: string) => {
    const { data } = await supabase
      .from('erp_motivo_perda')
      .select('id,nome,exige_descricao')
      .eq('company_id', orc.company_id).eq('ativo', true)
      .order('ordem', { ascending: true, nullsFirst: false }).order('nome')
    const lista = (data as Motivo[] | null) ?? []
    setMotivos(lista)
    if (selecionarId) setMotivoId(selecionarId)
    else if (lista.length === 1) setMotivoId(lista[0].id)
    setCarregando(false)
  }
  useEffect(() => {
    let alive = true
    ;(async () => { if (alive) await carregarMotivos() })()
    return () => { alive = false }
  }, [orc.company_id]) // eslint-disable-line react-hooks/exhaustive-deps

  const motivoSel = motivos.find((m) => m.id === motivoId) ?? null
  const exigeTexto = !!motivoSel?.exige_descricao

  async function criarMotivo() {
    const nome = novoNome.trim()
    if (!nome) { setErro('Dê um nome ao motivo.'); return }
    setSalvando(true); setErro(null)
    const { data, error } = await supabase
      .from('erp_motivo_perda')
      .insert({ company_id: orc.company_id, nome, ativo: true, exige_descricao: false })
      .select('id').single()
    setSalvando(false)
    if (error) { setErro(erroAmigavel(error, 'Não foi possível salvar o motivo.')); return }
    setNovoAberto(false); setNovoNome('')
    await carregarMotivos((data as { id: string }).id)
  }

  async function confirmar() {
    if (!motivoId) { setErro('Escolha o motivo da perda.'); return }
    if (exigeTexto && !texto.trim()) { setErro('Este motivo exige uma descrição.'); return }
    setSalvando(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_orcamento_cancelar', {
      p_orcamento_id: orc.id, p_motivo_perda_id: motivoId, p_motivo_texto: texto.trim() || null,
    })
    setSalvando(false)
    if (error) { setErro(erroAmigavel(error, 'Não foi possível cancelar o orçamento.')); return }
    const r = data as { ok?: boolean; erro?: string } | null
    if (!r?.ok) { setErro(r?.erro ?? 'Não foi possível cancelar'); return }
    flash('Orçamento cancelado (perda registrada).')
    await onDone()
  }

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 96, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(460px, 100%)', background: C.offWhite, border: `1px solid ${C.border}`, borderRadius: 12, boxShadow: '0 16px 48px rgba(0,0,0,0.25)', overflow: 'hidden' }}>
        <div style={{ padding: '16px 20px', borderBottom: `1px solid ${C.border}`, display: 'flex', alignItems: 'center', gap: 10 }}>
          <X size={18} style={{ color: C.red }} />
          <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Cancelar orçamento (perda)</h3>
        </div>
        <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13, color: C.espresso }}>
          <p style={{ margin: 0, lineHeight: 1.5 }}>
            Orçamento <strong style={{ fontFamily: 'monospace' }}>{orc.numero ?? '—'}</strong> de <strong>{orc.cliente_nome ?? '—'}</strong> ({fmtBRL(orc.total)}).
          </p>
          {carregando ? (
            <p style={{ fontSize: 12, color: C.espressoM, margin: 0 }}>Carregando motivos…</p>
          ) : (
            <>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 11, color: C.espressoM, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 4 }}>Motivo da perda<AjudaCampo chave="otc.perda.motivo" rota="/dashboard/commerce/otc" /></span>
                <select value={motivoId} onChange={(e) => setMotivoId(e.target.value)}
                  style={{ padding: '8px 10px', borderRadius: 8, border: `1px solid ${C.border}`, fontSize: 13, background: C.white, color: C.espresso }}>
                  <option value="">{motivos.length === 0 ? 'Nenhum motivo cadastrado' : 'Selecione…'}</option>
                  {motivos.map((m) => <option key={m.id} value={m.id}>{m.nome}{m.exige_descricao ? ' (exige descrição)' : ''}</option>)}
                </select>
              </label>

              {!novoAberto ? (
                <button type="button" onClick={() => setNovoAberto(true)}
                  style={{ alignSelf: 'flex-start', background: 'none', border: 'none', color: C.gold, fontSize: 12, fontWeight: 600, cursor: 'pointer', padding: 0 }}>
                  + Cadastrar novo motivo
                </button>
              ) : (
                <div style={{ display: 'flex', gap: 6, alignItems: 'flex-end', background: C.cream, borderRadius: 8, padding: 8 }}>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1 }}>
                    <span style={{ fontSize: 11, color: C.espressoM, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 4 }}>Novo motivo<AjudaCampo chave="otc.perda.novo_motivo" rota="/dashboard/commerce/otc" /></span>
                    <input value={novoNome} onChange={(e) => setNovoNome(e.target.value)} placeholder="Ex.: Preço, Prazo, Concorrência…"
                      style={{ padding: '8px 10px', borderRadius: 8, border: `1px solid ${C.border}`, fontSize: 13, background: C.white, color: C.espresso }} />
                  </label>
                  <button type="button" onClick={() => void criarMotivo()} disabled={salvando}
                    style={{ ...btnPri, padding: '8px 12px', opacity: salvando ? 0.7 : 1 }}>Criar</button>
                </div>
              )}

              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 11, color: C.espressoM, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 4 }}>Descrição {exigeTexto ? '(obrigatória)' : '(opcional)'}<AjudaCampo chave="otc.perda.descricao" rota="/dashboard/commerce/otc" /></span>
                <textarea value={texto} onChange={(e) => setTexto(e.target.value)} rows={2} placeholder="O que aconteceu?"
                  style={{ padding: '8px 10px', borderRadius: 8, border: `1px solid ${C.border}`, fontSize: 13, background: C.white, color: C.espresso, resize: 'vertical' }} />
              </label>
            </>
          )}
          {erro && <p style={{ fontSize: 12, color: C.red, margin: 0 }}>❌ {erro}</p>}
        </div>
        <div style={{ padding: '14px 20px', borderTop: `1px solid ${C.border}`, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button onClick={onClose} disabled={salvando} style={{ ...btnSec, opacity: salvando ? 0.6 : 1, cursor: salvando ? 'not-allowed' : 'pointer' }}>Voltar</button>
          <button onClick={() => void confirmar()} disabled={salvando || carregando || !motivoId}
            style={{ ...btnPri, background: C.red, opacity: (salvando || carregando || !motivoId) ? 0.6 : 1, cursor: (salvando || carregando || !motivoId) ? 'not-allowed' : 'pointer' }}>
            <X size={14} /> {salvando ? 'Cancelando…' : 'Cancelar orçamento'}
          </button>
        </div>
      </div>
    </div>
  )
}

function VisaoGeralKPIs({ kpis }: { kpis: { orcMesQtd: number; orcMesTotal: number; conversao: number; ticketMedio: number; pipelineAberto: number; distribuicaoStatus: Record<string, number> } }) {
  const total = Object.values(kpis.distribuicaoStatus).reduce((s, v) => s + v, 0)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
        <KpiCard label="Orçamentos no mês" valor={String(kpis.orcMesQtd)} sub={fmtBRL(kpis.orcMesTotal)} />
        <KpiCard label="Taxa de conversão" valor={kpis.conversao.toFixed(1) + '%'} sub="orçamentos → pedidos" accent={kpis.conversao >= 30 ? C.green : C.amber} />
        <KpiCard label="Ticket médio" valor={fmtBRL(kpis.ticketMedio)} sub="orçamentos aprovados" />
        <KpiCard label="Pipeline aberto" valor={fmtBRL(kpis.pipelineAberto)} sub="não convertidos" accent={C.gold} />
      </div>

      <div style={{ background: C.offWhite, border: `1px solid ${C.border}`, borderRadius: 10, padding: 16 }}>
        <h3 style={{ margin: '0 0 12px', fontSize: 13, fontWeight: 700, color: C.espresso }}>Distribuição por status</h3>
        {total === 0 ? (
          <p style={{ fontSize: 12, color: C.espressoM, margin: 0 }}>Sem orçamentos.</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {Object.entries(kpis.distribuicaoStatus).sort((a, b) => b[1] - a[1]).map(([s, qty]) => {
              const cfg = STATUS_ORC[s] ?? { label: s, bg: C.cream, fg: C.espresso }
              const pct = (qty / total) * 100
              return (
                <div key={s} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12 }}>
                  <span style={{ width: 110, fontWeight: 600, color: cfg.fg }}>{cfg.label}</span>
                  <div style={{ flex: 1, height: 14, background: C.cream, borderRadius: 7, overflow: 'hidden' }}>
                    <div style={{ width: `${pct}%`, height: '100%', background: cfg.fg }} />
                  </div>
                  <span style={{ width: 80, textAlign: 'right', color: C.espressoM }}>{qty} ({pct.toFixed(0)}%)</span>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

function KpiCard({ label, valor, sub, accent }: { label: string; valor: string; sub?: string; accent?: string }) {
  return (
    <div style={{ background: C.offWhite, border: `1px solid ${C.border}`, borderRadius: 10, padding: 16, display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span style={{ fontSize: 10, color: C.espressoL, textTransform: 'uppercase', letterSpacing: 0.5, fontWeight: 600 }}>{label}</span>
      <span style={{ fontSize: 22, fontWeight: 700, color: accent ?? C.espresso, lineHeight: 1.1 }}>{valor}</span>
      {sub && <span style={{ fontSize: 11, color: C.espressoM }}>{sub}</span>}
    </div>
  )
}

// #3862/#3863 etapa 1 · editar a obra do orçamento JÁ SALVO (antes só dava para informar ao criar).
// Mesmo componente único BlocoObraFiscal; grava no próprio orçamento (obra_* congelados + obra_id) e a
// NFS-e de obra abre pré-preenchida com isso. Só aparece em orçamento aberto e de serviço de obra (E0370).
function CardObraOrcamento({ orc, onSalva, flash }: {
  orc: Orcamento; onSalva: (patch: Record<string, unknown>) => void; flash: (m: string) => void;
}) {
  const [exige, setExige] = useState(false)
  const [editando, setEditando] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [st, setSt] = useState<ObraFiscalState>(obraFiscalStateInicial)
  const o = orc as unknown as OrcamentoObra
  const resumo = [o.obra_logradouro, o.obra_numero, o.obra_bairro, o.obra_cidade, o.obra_uf].filter(Boolean).join(', ')

  useEffect(() => {
    let cancel = false
    supabase.rpc('fn_orcamento_exige_obra', { p_orcamento_id: orc.id })
      .then(({ data }) => { if (!cancel) setExige(data === true) })
    return () => { cancel = true }
  }, [orc.id])

  async function abrir() {
    let salva: ObraSalva | null = null
    if (o.obra_id) {
      const { data } = await supabase.from('projetos_obras').select(OBRA_PREENCHIDA_SELECT).eq('id', o.obra_id).maybeSingle()
      salva = (data as ObraSalva | null) ?? null
    }
    const p = obraPreenchidaDoOrcamento(o, salva)
    setSt(p ? { ...obraFiscalStateInicial, modo: p.modo, obraSel: p.obraSel, obraCno: p.obraCno,
      obraEnd: p.obraEnd ?? obraFiscalStateInicial.obraEnd } : obraFiscalStateInicial)
    setEditando(true)
  }

  async function salvar() {
    setSalvando(true)
    const r = await resolverObraFiscal(st, { companyId: orc.company_id, clienteId: orc.cliente_id, clienteNome: orc.cliente_nome })
    if (!r.ok) { flash(r.erro); setSalvando(false); return }
    const { error } = await supabase.from('erp_orcamentos').update(r.obra as unknown as Record<string, unknown>).eq('id', orc.id)
    setSalvando(false)
    if (error) { flash('Erro ao salvar a obra: ' + error.message); return }
    onSalva(r.obra as unknown as Record<string, unknown>)
    setEditando(false)
    flash('Dados da obra salvos no orçamento.')
  }

  if (!exige) return null
  return (
    <Card titulo="Dados da obra (nota fiscal)">
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
        <span style={{ fontSize: 11, color: C.espressoM }}>Endereço da obra usado na NFS-e</span>
        <AjudaCampo chave="otc.orcamento.dados_obra" rota="/dashboard/commerce/otc" />
      </div>
      {!editando ? (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 12, color: resumo ? C.espresso : C.espressoM }}>{resumo || 'Obra ainda não informada.'}</span>
          <button onClick={abrir} style={btnSec}>{resumo ? 'Editar obra' : 'Informar obra'}</button>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <BlocoObraFiscal companyId={orc.company_id} value={st} onChange={setSt} />
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button onClick={() => setEditando(false)} style={btnSec} disabled={salvando}>Cancelar</button>
            <button onClick={salvar} style={btnPri} disabled={salvando}>{salvando ? 'Salvando…' : 'Salvar obra'}</button>
          </div>
        </div>
      )}
    </Card>
  )
}

function DrawerOrcamento({ orc, itens, onClose, onObraSalva, flash, onEnviar, onAprovar, onConverter, onCancelar }: {
  orc: Orcamento; itens: OrcamentoItem[]; onClose: () => void;
  onObraSalva: (patch: Record<string, unknown>) => void; flash: (m: string) => void;
  onEnviar: () => void; onAprovar: () => void; onConverter: () => void; onCancelar: () => void;
}) {
  const canEnviar = orc.status === 'rascunho'
  const canAprovar = ['enviado', 'visualizado'].includes(orc.status)
  // #122 (R.R): converte de qualquer etapa aberta — "enviado" é opcional (mesma regra do banco)
  const canConverter = ['rascunho', 'enviado', 'visualizado', 'aprovado'].includes(orc.status) && !orc.pedido_id
  // #728 · cancelar (perda) só enquanto o orçamento está aberto e não virou pedido
  const canCancelar = ['rascunho', 'enviado', 'visualizado', 'aprovado'].includes(orc.status) && !orc.pedido_id
  // #3863 · EDITAR o orçamento já salvo (itens, valores, observações). Reusa o editor dedicado
  // (/dashboard/orcamentos), que já existe e grava por fn_orcamento_editar com guarda real no backend
  // (fn_orcamento_pode_editar). Mesma régua de status editável do banco: antes da aprovação/conversão.
  const canEditar = ['rascunho', 'revisao', 'enviado', 'visualizado'].includes(orc.status) && !orc.pedido_id

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 90, display: 'flex', justifyContent: 'flex-end' }}>
      <aside onClick={(e) => e.stopPropagation()} style={{ width: 'min(720px, 100%)', height: '100%', background: C.offWhite, overflowY: 'auto', boxShadow: '-8px 0 24px rgba(0,0,0,0.15)' }}>
        <header style={{ position: 'sticky', top: 0, background: C.offWhite, borderBottom: `1px solid ${C.border}`, padding: '16px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'start', gap: 12, zIndex: 1 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 10, color: C.espressoM, textTransform: 'uppercase', fontWeight: 600, marginBottom: 4 }}>Orçamento</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700, fontFamily: 'monospace' }}>{orc.numero ?? '—'}</h2>
              <StatusBadge status={orc.status} mapa={STATUS_ORC} />
              {(orc.versao ?? 0) > 1 && <span style={{ fontSize: 11, color: C.espressoM }}>v{orc.versao}</span>}
            </div>
          </div>
          <button onClick={onClose} style={{ background: 'none', border: `1px solid ${C.border}`, borderRadius: 8, padding: '6px 10px', cursor: 'pointer', color: C.espressoM }}>
            <X size={16} />
          </button>
        </header>

        <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Cliente + datas */}
          <Card titulo="Cliente & Datas">
            <Row label="Cliente" value={orc.cliente_nome || '—'} />
            {orc.cliente_cnpj && <Row label="CNPJ/CPF" value={orc.cliente_cnpj} />}
            {orc.cliente_email && <Row label="Email" value={orc.cliente_email ?? '—'} />}
            <Row label="Vendedor" value={orc.vendedor_nome ?? '—'} />
            <Row label="Emissão" value={fmtDate(orc.data_emissao)} />
            <Row label="Validade" value={fmtDate(orc.data_validade)} />
            {orc.data_aprovacao && <Row label="Aprovado em" value={fmtDate(orc.data_aprovacao)} />}
          </Card>

          {/* Itens */}
          <Card titulo={`Itens · ${itens.length}`}>
            {itens.length === 0 ? (
              <p style={{ fontSize: 12, color: C.espressoM, fontStyle: 'italic', margin: 0 }}>Sem itens.</p>
            ) : (
              <table style={{ width: '100%', fontSize: 11, borderCollapse: 'collapse' }}>
                <thead><tr style={{ background: C.cream }}><Th>Produto</Th><Th align="right">Qtd</Th><Th align="right">Preço un.</Th><Th align="right">Subtotal</Th></tr></thead>
                <tbody>
                  {itens.map((it) => (
                    <tr key={it.id} style={{ borderTop: `1px solid ${C.borderL}` }}>
                      <Td><div>{it.produto_nome}</div>{it.produto_codigo && <span style={{ fontSize: 9, color: C.espressoM, fontFamily: 'monospace' }}>{it.produto_codigo}</span>}</Td>
                      <Td align="right">{it.quantidade} {it.unidade}</Td>
                      <Td align="right">{fmtBRL(it.preco_unitario)}</Td>
                      <Td align="right"><strong>{fmtBRL(it.subtotal)}</strong></Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>

          {canCancelar && <CardObraOrcamento orc={orc} onSalva={onObraSalva} flash={flash} />}

          {/* Totais */}
          <Card titulo="Totais">
            <Row label="Subtotal" value={fmtBRL(orc.subtotal)} />
            {Number(orc.desconto_valor ?? 0) > 0 && <Row label="Desconto" value={'- ' + fmtBRL(orc.desconto_valor)} />}
            {Number(orc.acrescimo_valor ?? 0) > 0 && <Row label="Acréscimo" value={'+ ' + fmtBRL(orc.acrescimo_valor)} />}
            {Number(orc.frete_valor ?? 0) > 0 && <Row label="Frete" value={fmtBRL(orc.frete_valor)} />}
            <div style={{ marginTop: 8, paddingTop: 8, borderTop: `1px solid ${C.border}`, display: 'flex', justifyContent: 'space-between', fontSize: 14 }}>
              <strong>Total</strong>
              <strong style={{ color: C.gold }}>{fmtBRL(orc.total)}</strong>
            </div>
          </Card>

          {orc.observacoes && (
            <Card titulo="Observações ao cliente">
              <p style={{ fontSize: 12, color: C.espresso, whiteSpace: 'pre-wrap', margin: 0 }}>{orc.observacoes}</p>
            </Card>
          )}

          {/* Açoes */}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end', paddingTop: 8, borderTop: `1px solid ${C.border}` }}>
            {canCancelar && (
              <button onClick={onCancelar} style={{ ...btnSec, color: C.red, borderColor: C.red, marginRight: 'auto' }}><X size={14} /> Cancelar (perda)</button>
            )}
            {canEditar && (
              <button
                onClick={() => { window.location.href = `/dashboard/orcamentos?id=${orc.id}` }}
                style={btnSec}
                title="Editar itens, valores e observações deste orçamento"
              ><Pencil size={14} /> Editar</button>
            )}
            {canEnviar && (
              <button onClick={onEnviar} style={btnSec}><Send size={14} /> Marcar enviado</button>
            )}
            {canAprovar && (
              <button onClick={onAprovar} style={{ ...btnPri, background: C.green }}><CheckCircle2 size={14} /> Aprovar</button>
            )}
            {canConverter && (
              <button onClick={onConverter} style={btnPri}><ArrowRight size={14} /> Converter em Pedido</button>
            )}
            {orc.pedido_id && (
              <span style={{ fontSize: 11, color: C.purple, fontWeight: 600, alignSelf: 'center' }}>✓ Já convertido em pedido</span>
            )}
          </div>
        </div>
      </aside>
    </div>
  )
}

function DrawerPedido({ ped, orcamentos, onClose, onFaturado }: { ped: Pedido; orcamentos: Orcamento[]; onClose: () => void; onFaturado?: () => void | Promise<void> }) {
  const [itens, setItens] = useState<{ id: string; produto_nome: string; produto_codigo: string | null; unidade: string | null; quantidade: number | null; preco_unitario: number | null; subtotal: number | null }[]>([])
  const orcOrigem = ped.orcamento_origem_id ? orcamentos.find((o) => o.id === ped.orcamento_origem_id) : null
  // FEAT-OS-ONDA3A-FATURAMENTO-v1 · status local pra refletir faturamento sem reload
  const [statusLocal, setStatusLocal] = useState(ped.status)
  const [faturando, setFaturando] = useState(false)
  const [faturaResult, setFaturaResult] = useState<{ ok: boolean; cmv?: number; qtd_movimentos_estoque?: number; qtd_titulos_receber?: number; numero?: string | null; erro?: string; avisos?: Array<{ produto?: string | null; saldo_depois?: number }> } | null>(null)
  // FEAT-OS-ONDA3B-NFSE-FRONT-v1 · dados pra emitir NFS-e do pedido faturado
  const [nfseDados, setNfseDados] = useState<NfsePedidoDados | null>(null)
  const [nfseModalAberto, setNfseModalAberto] = useState(false)
  // #35 · medição escolhida (parcelas) para a próxima emissão; null = nota do pedido inteiro
  const [medicaoSel, setMedicaoSel] = useState<MedicaoEscolhida | null>(null)
  const [medicoesVersao, setMedicoesVersao] = useState(0)
  const [nfseProducaoDisponivel, setNfseProducaoDisponivel] = useState(false)
  // FIX-O3B-NFSE-VINCULO-PROCESSANDO-v1 · ultima NFS-e do pedido (inclui rejeitada)
  const [nfseUltima, setNfseUltima] = useState<{ id: string; numero: string | null; status: string; pdf_url: string | null; xml_url: string | null; cancelado_em: string | null; motivo_rejeicao: string | null } | null>(null)
  const [nfseAtualizando, setNfseAtualizando] = useState(false)
  // #782 · boleto na própria tela de pedido: após "Gerar Financeiro", as parcelas marcadas com
  // "Boleto" têm seu boleto gerado aqui (reusa GerarBoletosReceita). Os receber_ids NÃO vêm do
  // retorno do fn_faturar (o caminho com previsão delega a fn_faturar_efetivar, que não os retorna):
  // buscamos os títulos efetivados cruzando com as parcelas que têm gerar_boleto=true.
  const [boletoIds, setBoletoIds] = useState<string[]>([])
  const [boletoAberto, setBoletoAberto] = useState(false)
  // "Cancelar pedido e nota" (RD-98): cancela a NFS-e autorizada no provedor (se houver) e o pedido juntos.
  const [cancelarAberto, setCancelarAberto] = useState(false)

  useEffect(() => {
    let alive = true
    ;(async () => {
      const { data } = await supabase.from('erp_pedidos_itens').select('id,produto_nome,produto_codigo,unidade,quantidade,preco_unitario,subtotal').eq('pedido_id', ped.id).order('ordem', { ascending: true, nullsFirst: true })
      if (alive) setItens(data ?? [])
    })()
    return () => { alive = false }
  }, [ped.id])

  // #782 · receber_ids dos títulos efetivados cujas parcelas pediram boleto (gerar_boleto=true).
  const carregarBoletoIds = useCallback(async (): Promise<string[]> => {
    const { data: parc } = await supabase
      .from('erp_pedidos_parcelas')
      .select('id')
      .eq('pedido_id', ped.id)
      .eq('gerar_boleto', true)
    const parcIds = (parc ?? []).map((p) => p.id as string)
    if (parcIds.length === 0) { setBoletoIds([]); return [] }
    const { data: rec } = await supabase
      .from('erp_receber')
      .select('id')
      .eq('pedido_id', ped.id)
      .neq('status', 'previsto')
      .is('deleted_at', null)
      .in('pedido_parcela_id', parcIds)
    const ids = (rec ?? []).map((r) => r.id as string)
    setBoletoIds(ids)
    return ids
  }, [ped.id])

  // Reabrir um pedido já faturado com parcelas de boleto ainda pendentes → mostra o gerador.
  useEffect(() => {
    if (ped.status !== 'faturado' && ped.status !== 'faturamento_parcial') return
    let alive = true
    ;(async () => {
      const ids = await carregarBoletoIds()
      if (alive && ids.length > 0) setBoletoAberto(true)
    })()
    return () => { alive = false }
  }, [ped.id, ped.status, carregarBoletoIds])

  // FIX-NFSE-PRODUCAO-PROVIDER-v2 · lê a config fiscal ATIVA (helper compartilhado). Antes filtrava por
  // provider='gov_nfse_nacional' (legado, inativo) e travava Produção pra todo mundo — chamado #16.
  useEffect(() => {
    if (!ped.company_id) return
    let alive = true
    void carregarProducaoDisponivel(ped.company_id).then((v) => { if (alive) setNfseProducaoDisponivel(v) })
    return () => { alive = false }
  }, [ped.company_id])

  // FEAT-OS-ONDA3B-NFSE-FRONT-v1 · dados pro card NFS-e
  // FIX-O3B-NFSE-VINCULO-PROCESSANDO-v1 · tambem busca a ultima NFS-e (qualquer status)
  // direto da tabela pra cobrir rejeitada · ordena por criado_em DESC.
  const carregarNfseDados = useCallback(async () => {
    // NFS-e PRIMEIRO (CEO 23/09) + #35 medição: a nota vale para pedido NÃO faturado (aberto / faturamento
    // parcial). O gate antigo ('faturado') escondia o card da NFS-e e o de Medições justamente nesses pedidos.
    if (statusLocal === 'cancelado') return
    setNfseAtualizando(true)
    const [dadosRes, ultimaRes] = await Promise.all([
      supabase.rpc('fn_pedido_nfse_dados', { p_pedido_id: ped.id }),
      supabase
        .from('erp_nfse_emitidas')
        .select('id,numero,status,pdf_url,xml_url,cancelado_em,motivo_rejeicao')
        .eq('pedido_id', ped.id)
        .order('criado_em', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ])
    setNfseDados(dadosRes.data as NfsePedidoDados | null)
    setNfseUltima(ultimaRes.data as typeof nfseUltima)
    setNfseAtualizando(false)
  }, [ped.id, statusLocal])

  useEffect(() => { void carregarNfseDados() }, [carregarNfseDados])

  // HOTFIX-NFSE-PROCESSANDO-v1 · "Atualizar status" precisa CONSULTAR a Focus (a rota grava número/chave/
  // XML/PDF ou o motivo da recusa), não só reler o banco — sem webhook a nota fica presa em 'processando'.
  const consultarERecarregar = useCallback(async () => {
    const id = nfseUltima?.id
    if (id) {
      setNfseAtualizando(true)
      try { await authFetch(`/api/fiscal/nfse/consultar/${id}`) } catch { /* a rota loga a tentativa; recarrega abaixo */ }
    }
    await carregarNfseDados()
  }, [nfseUltima?.id, carregarNfseDados])

  // Após emitir pelo pedido, consulta a Focus algumas vezes (3× a cada 5s), como o NFSePreviewModal faz:
  // a autorização costuma sair em segundos, então o número aparece sozinho sem depender de webhook.
  const pollAposEmitir = useCallback(async () => {
    for (let i = 0; i < 3; i++) {
      await new Promise((r) => setTimeout(r, 5000))
      const { data } = await supabase
        .from('erp_nfse_emitidas')
        .select('id,status')
        .eq('pedido_id', ped.id)
        .order('criado_em', { ascending: false })
        .limit(1)
        .maybeSingle()
      const nota = data as { id: string; status: string } | null
      if (!nota?.id || nota.status !== 'processando') { await carregarNfseDados(); break }
      try { await authFetch(`/api/fiscal/nfse/consultar/${nota.id}`) } catch { /* segue tentando */ }
      await carregarNfseDados()
    }
  }, [ped.id, carregarNfseDados])

  // Consolidacao multi-servico: junta descricoes + soma valor + usa servicos[0] pra LC116/codigo/aliquota
  const nfseSeed = useMemo(() => {
    if (!nfseDados || !nfseDados.tem_servico || nfseDados.servicos.length === 0) return null
    const descricoes = Array.from(new Set(nfseDados.servicos.map((s) => s.descricao).filter(Boolean))).join(' · ')
    const primeiro = nfseDados.servicos[0]
    return {
      descricao: descricoes || primeiro.descricao || '',
      codigoServicoMunicipio: primeiro.codigo_servico_municipio ?? undefined,
      codigoLC116: primeiro.codigo_lc116 ?? undefined,
      aliquotaIss: Number(primeiro.aliquota_iss ?? 0),
      valorServicos: Number(nfseDados.valor_servicos ?? 0),
      servicoId: primeiro.servico_id ?? undefined,
    }
  }, [nfseDados])

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 90, display: 'flex', justifyContent: 'flex-end' }}>
      <aside onClick={(e) => e.stopPropagation()} style={{ width: 'min(720px, 100%)', height: '100%', background: C.offWhite, overflowY: 'auto', boxShadow: '-8px 0 24px rgba(0,0,0,0.15)' }}>
        <header style={{ position: 'sticky', top: 0, background: C.offWhite, borderBottom: `1px solid ${C.border}`, padding: '16px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'start', gap: 12 }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 10, color: C.espressoM, textTransform: 'uppercase', fontWeight: 600, marginBottom: 4 }}>Pedido</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700, fontFamily: 'monospace' }}>{ped.numero ?? '—'}</h2>
              <StatusBadge status={statusLocal} mapa={STATUS_PED} />
            </div>
            {orcOrigem && (
              <p style={{ margin: '4px 0 0', fontSize: 11, color: C.purple }}>📂 Originado do orçamento <strong>{orcOrigem.numero}</strong></p>
            )}
          </div>
          <button onClick={onClose} style={{ background: 'none', border: `1px solid ${C.border}`, borderRadius: 8, padding: '6px 10px', cursor: 'pointer', color: C.espressoM }}><X size={16} /></button>
        </header>

        <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card titulo="Cliente & Datas">
            <Row label="Cliente" value={ped.cliente_nome || '—'} />
            <Row label="Vendedor" value={ped.vendedor_nome ?? '—'} />
            <Row label="Data pedido" value={fmtDate(ped.data_pedido)} />
            <Row label="Previsão entrega" value={fmtDate(ped.data_prevista_entrega)} />
            {ped.data_faturamento && <Row label="Faturado em" value={fmtDate(ped.data_faturamento)} />}
            {ped.transportadora && <Row label="Transportadora" value={ped.transportadora} />}
          </Card>

          <Card titulo={`Itens · ${itens.length}`}>
            {itens.length === 0 ? (
              <p style={{ fontSize: 12, color: C.espressoM, fontStyle: 'italic', margin: 0 }}>Sem itens.</p>
            ) : (
              <table style={{ width: '100%', fontSize: 11, borderCollapse: 'collapse' }}>
                <thead><tr style={{ background: C.cream }}><Th>Produto</Th><Th align="right">Qtd</Th><Th align="right">Preço un.</Th><Th align="right">Subtotal</Th></tr></thead>
                <tbody>
                  {itens.map((it) => (
                    <tr key={it.id} style={{ borderTop: `1px solid ${C.borderL}` }}>
                      <Td><div>{it.produto_nome}</div>{it.produto_codigo && <span style={{ fontSize: 9, color: C.espressoM, fontFamily: 'monospace' }}>{it.produto_codigo}</span>}</Td>
                      <Td align="right">{it.quantidade} {it.unidade}</Td>
                      <Td align="right">{fmtBRL(it.preco_unitario)}</Td>
                      <Td align="right"><strong>{fmtBRL(it.subtotal)}</strong></Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {/* #3863 · EDITAR os itens do pedido já salvo. Reusa o editor dedicado (/dashboard/pedidos →
                "Editar Itens"), que grava por fn_pedido_editar_itens com guarda real no backend
                (fn_pedido_pode_editar bloqueia pedido faturado/cancelado). */}
            {statusLocal !== 'cancelado' && !ped.nf_emitida && (
              <button
                onClick={() => { window.location.href = `/dashboard/pedidos?abrir=${ped.id}` }}
                style={{ ...btnSec, marginTop: 10 }}
                title="Editar os itens deste pedido (quantidades, preços)"
              ><Pencil size={14} /> Editar itens</button>
            )}
          </Card>

          <Card titulo="Totais">
            <Row label="Subtotal" value={fmtBRL(ped.subtotal)} />
            <div style={{ marginTop: 8, paddingTop: 8, borderTop: `1px solid ${C.border}`, display: 'flex', justifyContent: 'space-between', fontSize: 14 }}>
              <strong>Total</strong>
              <strong style={{ color: C.gold }}>{fmtBRL(ped.total)}</strong>
            </div>
          </Card>

          {/* FEAT-OS-ONDA4-O41-FICHA-GENERICA-v1 · Ordem de Serviço */}
          <Card titulo="ORDEM DE SERVIÇO">
            <OrdemServicoCard pedidoId={ped.id} />
          </Card>

          <Card titulo="Parcelas">
            <ParcelasEditor pedidoId={ped.id} total={Number(ped.total ?? 0)} onSaved={() => setMedicoesVersao((v) => v + 1)} />
          </Card>

          {/* #35 · faturar por MEDIÇÃO: parcelas marcadas → uma NFS-e pela soma (aparece com 2+ parcelas) */}
          {statusLocal !== 'cancelado' && nfseDados && nfseDados.tem_servico && (
            <Card titulo="Medições (NFS-e por parcela)">
              <MedicoesNFSeCard
                pedidoId={ped.id}
                versao={medicoesVersao}
                onEmitir={(m) => { setMedicaoSel(m); setNfseModalAberto(true) }}
              />
            </Card>
          )}

          {/* FEAT-OS-ONDA3B-NFSE-FRONT-v1 · NFS-e do serviço · 4 estados
              NFS-e PRIMEIRO (CEO 23/09): "Emitir NFS-e" passa a valer em pedido NÃO faturado (com serviço
              e tomador). O financeiro nasce da nota, pelo líquido (no próprio modal). Some a exigência de
              faturar antes — só bloqueia pedido cancelado. Quem já fatura primeiro continua vinculando o título. */}
          {statusLocal !== 'cancelado' && nfseDados && nfseDados.tem_servico && (() => {
            const ultStatus = nfseUltima?.status
            const eAutorizada = ultStatus === 'autorizada'
            const eProcessando = ultStatus === 'processando'
            const eCancelada = ultStatus === 'cancelada'
            const eRejeitada = ultStatus === 'rejeitada' || ultStatus === 'erro'
            const semNota = !nfseUltima
            const btnAtualizar = (
              <button
                type="button"
                onClick={() => void consultarERecarregar()}
                disabled={nfseAtualizando}
                data-testid="nfse-atualizar-status"
                style={{
                  fontSize: 11, padding: '4px 10px', borderRadius: 6,
                  border: `1px solid ${C.border}`, background: 'transparent',
                  color: C.espressoM, cursor: nfseAtualizando ? 'not-allowed' : 'pointer',
                  alignSelf: 'flex-start',
                }}
              >
                {nfseAtualizando ? 'Atualizando…' : '↻ Atualizar status'}
              </button>
            )
            const linkArq = (href: string, rotulo: string, tid: string) => (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                data-testid={tid}
                style={{
                  padding: '8px 14px', borderRadius: 8,
                  border: `1px solid ${C.gold}`, background: C.goldBg, color: C.goldD,
                  fontSize: 12, fontWeight: 600, textDecoration: 'none',
                }}
              >
                {rotulo}
              </a>
            )
            const arquivos = (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {nfseUltima?.xml_url && linkArq(nfseUltima.xml_url, 'Baixar XML', 'nfse-baixar-xml')}
                  {nfseUltima?.pdf_url && linkArq(nfseUltima.pdf_url, 'Baixar PDF', 'nfse-ver-pdf')}
                </div>
                {(!nfseUltima?.xml_url || !nfseUltima?.pdf_url) && (
                  <p data-testid="nfse-arquivo-gerando" style={{ fontSize: 11, color: C.espressoM, margin: 0 }}>
                    {!nfseUltima?.xml_url && !nfseUltima?.pdf_url ? 'XML e PDF' : !nfseUltima?.xml_url ? 'XML' : 'PDF'} ainda sendo gerado pela prefeitura — toque em “Atualizar status”.
                  </p>
                )}
              </div>
            )
            return (
              <Card titulo="NFS-e do serviço">
                {eAutorizada && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <p style={{ fontSize: 12, color: C.green, fontWeight: 600, margin: 0 }}>
                      ✅ NFS-e emitida — nº {nfseUltima?.numero ?? '—'}
                    </p>
                    {arquivos}
                    {btnAtualizar}
                  </div>
                )}

                {eProcessando && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <p style={{ fontSize: 12, color: C.amber, fontWeight: 600, margin: 0 }}>
                      ⏳ NFS-e em processamento na prefeitura
                    </p>
                    <p style={{ fontSize: 11, color: C.espressoM, margin: 0 }}>
                      O número sai assim que a prefeitura autorizar.
                    </p>
                    {btnAtualizar}
                  </div>
                )}

                {eCancelada && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }} data-testid="nfse-cancelada">
                    <p style={{ fontSize: 12, color: C.espressoM, fontWeight: 600, margin: 0 }}>
                      🚫 NFS-e cancelada — nº {nfseUltima?.numero ?? '—'}
                      {nfseUltima?.cancelado_em ? ` · em ${new Date(nfseUltima.cancelado_em).toLocaleDateString('pt-BR')}` : ''}
                    </p>
                    {arquivos}
                    <button
                      type="button"
                      onClick={() => { setMedicaoSel(null); setNfseModalAberto(true) }}
                      data-testid="nfse-reemitir"
                      style={{
                        minHeight: 44, padding: '10px 16px', borderRadius: 8,
                        border: 'none', background: C.gold, color: '#fff',
                        fontSize: 13, fontWeight: 700, cursor: 'pointer', alignSelf: 'flex-start',
                      }}
                    >
                      📄 Emitir novamente
                    </button>
                    {btnAtualizar}
                  </div>
                )}

                {eRejeitada && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <p style={{ fontSize: 12, color: C.red, fontWeight: 600, margin: 0 }}>
                      ❌ NFS-e rejeitada
                    </p>
                    {nfseUltima?.motivo_rejeicao && (
                      <p style={{ fontSize: 11, color: C.espressoM, margin: 0, padding: 8, background: '#FCEBEB', borderRadius: 6 }}>
                        {nfseUltima.motivo_rejeicao}
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={() => { setMedicaoSel(null); setNfseModalAberto(true) }}
                      data-testid="nfse-reemitir"
                      style={{
                        minHeight: 44, padding: '10px 16px', borderRadius: 8,
                        border: 'none', background: C.gold, color: '#fff',
                        fontSize: 13, fontWeight: 700, cursor: 'pointer', alignSelf: 'flex-start',
                      }}
                    >
                      📄 Emitir novamente
                    </button>
                    {btnAtualizar}
                  </div>
                )}

                {semNota && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <p style={{ fontSize: 12, color: C.espressoM, margin: 0 }}>
                      Valor: <strong style={{ color: C.gold }}>{fmtBRL(nfseDados.valor_servicos)}</strong>
                      {nfseDados.servicos.length > 1 && (
                        <span style={{ marginLeft: 8, fontSize: 11, color: C.espressoL }}>
                          ({nfseDados.servicos.length} serviços consolidados)
                        </span>
                      )}
                    </p>
                    <button
                      type="button"
                      onClick={() => { setMedicaoSel(null); setNfseModalAberto(true) }}
                      data-testid="nfse-emitir-abrir"
                      style={{
                        minHeight: 44, padding: '10px 16px', borderRadius: 8,
                        border: 'none', background: C.gold, color: '#fff',
                        fontSize: 13, fontWeight: 700, cursor: 'pointer', alignSelf: 'flex-start',
                      }}
                    >
                      📄 Emitir NFS-e
                    </button>
                  </div>
                )}
              </Card>
            )
          })()}

          {/* FEAT-NFE-PRODUTO-3-PRODUCAO-v1 · NF-e do produto · ambiente vem da config (producao) */}
          {/* #780 (cont.) · NF-e do produto PRIMEIRO: emitir ANTES de "Gerar Financeiro", igual à NFS-e. Vale para
              pedido NÃO cancelado e NÃO revertido (revisão Eng. Chefe: pedido que voltou a orçamento não emite NF-e).
              O gate antigo 'faturado' só mostrava o card depois do financeiro — inverso do #780. */}
          {statusLocal !== 'cancelado' && statusLocal !== 'revertido' && (
            <Card titulo="NF-E DO PRODUTO">
              <NFeCard companyId={ped.company_id} pedidoId={ped.id} />
            </Card>
          )}

          <Card titulo="Gerar Financeiro">
            {/* FEAT-OS-ONDA3A-FATURAMENTO-v1 */}
            {statusLocal === 'faturado' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <p style={{ fontSize: 12, color: C.green, fontWeight: 600, margin: 0 }}>✓ Pedido FATURADO</p>
                {faturaResult?.ok && (
                  <div style={{ fontSize: 12, color: C.espresso, lineHeight: 1.5 }}>
                    CRIOU <strong>{faturaResult.qtd_titulos_receber}</strong> título(s) a receber<br />
                    BAIXOU <strong>{faturaResult.qtd_movimentos_estoque}</strong> item(ns) do estoque<br />
                    CMV: <strong>{fmtBRL(faturaResult.cmv)}</strong>
                  </div>
                )}
                {/* #8453 · modo "avisar": lista os itens que ficaram com estoque negativo */}
                {faturaResult?.ok && Array.isArray(faturaResult.avisos) && faturaResult.avisos.length > 0 && (
                  <div data-testid="fatura-avisos-estoque" style={{ fontSize: 11.5, color: C.espresso, background: '#FFF8E7', border: `1px solid ${C.gold}`, borderRadius: 8, padding: '8px 10px', lineHeight: 1.5 }}>
                    ⚠️ Estoque ficou negativo após o faturamento — regularize a entrada:
                    <ul style={{ margin: '4px 0 0', paddingLeft: 16 }}>
                      {faturaResult.avisos.map((a, i) => (
                        <li key={i}><strong>{a.produto ?? 'produto'}</strong>: saldo {a.saldo_depois}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {/* #782 · gera o(s) boleto(s) das parcelas marcadas, aqui mesmo na tela de pedido */}
                {boletoAberto && boletoIds.length > 0 && (
                  <GerarBoletosReceita
                    companyId={ped.company_id}
                    ids={boletoIds}
                    onConcluir={() => setBoletoAberto(false)}
                  />
                )}
              </div>
            ) : statusLocal === 'cancelado' ? (
              <p style={{ fontSize: 12, color: C.espressoM, margin: 0 }}>Pedido cancelado · não pode ser faturado.</p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {faturaResult?.erro && (
                  <p style={{ fontSize: 12, color: C.red, margin: 0 }}>❌ {faturaResult.erro}</p>
                )}
                {/* #780 (cont.) · a emissão de NF-e saiu daqui: agora fica no card "NF-E DO PRODUTO" acima, emitida ANTES
                    do financeiro (igual à NFS-e). "Gerar Financeiro" segue sendo a ÚLTIMA ação, standalone. */}
                {/* #780 · última ação: gera os recebíveis + baixa de estoque (standalone p/ pedido sem nota) */}
                <p style={{ fontSize: 12, color: C.espressoM, margin: 0 }}>
                  Gere os títulos a receber + baixa de estoque (produtos + BOM dos serviços) em 1 clique.
                </p>
                <button
                  type="button"
                  disabled={faturando}
                  onClick={async () => {
                    if (!confirm('Vai gerar os recebíveis e baixar o estoque. Confirma?')) return
                    setFaturando(true)
                    setFaturaResult(null)
                    const { data, error } = await supabase.rpc('fn_faturar', { p_pedido_id: ped.id })
                    setFaturando(false)
                    if (error) {
                      setFaturaResult({ ok: false, erro: error.message })
                      return
                    }
                    const r = data as { ok: boolean; cmv?: number; qtd_movimentos_estoque?: number; qtd_titulos_receber?: number; numero?: string | null }
                    setFaturaResult(r)
                    if (r?.ok) {
                      setStatusLocal('faturado')
                      // #782 · parcelas marcadas com "Boleto" → abre o gerador na própria tela
                      const ids = await carregarBoletoIds()
                      if (ids.length > 0) setBoletoAberto(true)
                      await onFaturado?.()
                    }
                  }}
                  data-testid="pedido-faturar"
                  style={{
                    minHeight: 44, padding: '10px 16px', borderRadius: 8,
                    border: 'none', background: faturando ? C.cream : C.gold,
                    color: faturando ? C.espressoL : '#fff',
                    fontSize: 13, fontWeight: 700,
                    cursor: faturando ? 'not-allowed' : 'pointer',
                  }}
                >
                  {faturando ? 'Gerando…' : '💰 Gerar Financeiro'}
                </button>
              </div>
            )}
          </Card>

          {/* SPEC "Cancelar pedido + nota juntos" (RD-98) · ação sempre visível em pedido não cancelado.
              Cancela a NFS-e autorizada vinculada (no provedor, via /api/fiscal/nfse/cancelar) E o pedido,
              num passo. O backend (fn_pedido_cancelar) limpa o vínculo fiscal para o pedido não "ressuscitar". */}
          {statusLocal !== 'cancelado' && statusLocal !== 'cancelado_parcial' && (
            <Card titulo="Cancelar pedido">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <p style={{ fontSize: 12, color: C.espressoM, margin: 0, display: 'flex', alignItems: 'center', gap: 4 }}>
                  Encerra o pedido como perda.{nfseUltima?.status === 'autorizada' ? ' A NFS-e autorizada é cancelada antes na prefeitura — só então o pedido é cancelado.' : ''}
                  <AjudaCampo chave="pedidos.acao_cancelar_pedido_nota" rota="/dashboard/commerce/otc" />
                </p>
                <button
                  type="button"
                  onClick={() => setCancelarAberto(true)}
                  data-testid="pedido-cancelar-abrir"
                  style={{ ...btnSec, color: C.red, borderColor: C.red, alignSelf: 'flex-start' }}
                >
                  <X size={14} /> Cancelar pedido{nfseUltima?.status === 'autorizada' ? ' e nota' : ''}
                </button>
              </div>
            </Card>
          )}
        </div>
      </aside>
      {/* FEAT-OS-ONDA3B-NFSE-FRONT-v1 · modal de emissao pre-preenchido.
          HOTFIX (print Rodrigo 21/09): o modal é irmão do <aside> DENTRO do wrapper que fecha no onClick.
          Todo clique no modal (escolher obra, digitar) borbulhava pela árvore React até o wrapper → onClose
          → o painel do pedido fechava. O stopPropagation aqui contém o clique: o overlay do próprio modal
          fecha só o modal; o fundo do painel (sem modal) continua fechando o painel. O modal fica ACIMA do
          <aside> (fixed z-50 dentro do contexto de empilhamento do wrapper z-90). */}
      <div onClick={(e) => e.stopPropagation()}>
      <NFSeEmitirGovModal
        companyId={ped.company_id}
        aberto={nfseModalAberto}
        pedidoId={ped.id}
        pedidoNumero={ped.numero ?? undefined}
        producaoDisponivel={nfseProducaoDisponivel}
        tomadorDocumento={nfseDados?.tomador?.documento ?? undefined}
        tomadorTipo={nfseDados?.tomador?.tipo ?? undefined}
        tomadorNome={nfseDados?.tomador?.nome ?? undefined}
        tomadorEmail={nfseDados?.tomador?.email ?? undefined}
        tomadorClienteId={ped.cliente_id ?? undefined}
        descricaoServico={nfseSeed?.descricao}
        codigoServicoMunicipio={nfseSeed?.codigoServicoMunicipio}
        codigoLC116={nfseSeed?.codigoLC116}
        aliquotaIss={nfseSeed?.aliquotaIss}
        valorServicos={nfseSeed?.valorServicos}
        servicoId={nfseSeed?.servicoId}
        avulso={!!nfseSeed && !nfseSeed.servicoId}
        medicao={medicaoSel ?? undefined}
        onFechar={() => { setNfseModalAberto(false); setMedicaoSel(null) }}
        onEmitida={async (providerReference?: string) => {
          setNfseModalAberto(false)
          setMedicaoSel(null)
          setMedicoesVersao((v) => v + 1)
          if (providerReference) {
            await supabase.rpc('fn_pedido_nfse_marcar_emitida', {
              p_pedido_id: ped.id,
              p_provider_reference: providerReference,
            })
          }
          await carregarNfseDados()
          // HOTFIX-NFSE-PROCESSANDO-v1: sem webhook, a nota fica em 'processando' — consulta a Focus
          // algumas vezes logo após emitir para o número/recusa aparecer sozinho.
          void pollAposEmitir()
        }}
      />
      {cancelarAberto && (
        <CancelarPedidoModal
          pedido={{ id: ped.id, numero: ped.numero, cliente_nome: ped.cliente_nome, total: ped.total, company_id: ped.company_id }}
          nfseAutorizada={nfseUltima?.status === 'autorizada'}
          notaId={nfseUltima?.status === 'autorizada' ? (nfseUltima?.id ?? null) : null}
          notaNumero={nfseUltima?.numero ?? null}
          onClose={() => setCancelarAberto(false)}
          onDone={async (novoStatus) => {
            setCancelarAberto(false)
            setStatusLocal(novoStatus)
            await carregarNfseDados()
            await onFaturado?.()
          }}
        />
      )}
      </div>
    </div>
  )
}

// #82② / A③ · obra migrada para o componente único BlocoObraFiscal (tipos/regras lá).

function ModalNovoOrcamento({ companyId, onClose, onCreated, flash }: {
  companyId: string; onClose: () => void; onCreated: (id: string) => void; flash: (m: string) => void;
}) {
  const [step, setStep] = useState<'cliente' | 'itens'>('cliente')
  const [clienteBusca, setClienteBusca] = useState('')
  const [clientes, setClientes] = useState<Cliente[]>([])
  const [clienteSel, setClienteSel] = useState<Cliente | null>(null)
  const [searchingClientes, setSearchingClientes] = useState(false)
  // cadastro inline (#2910): mesmo fluxo da Nova OS (#2260) — fn_cliente_criar_inline + /api/cnpj-lookup
  const [cadAberto, setCadAberto] = useState(false)
  const [cadNome, setCadNome] = useState('')
  const [cadDoc, setCadDoc] = useState('')
  const [cadTel, setCadTel] = useState('')
  const [cadSalvando, setCadSalvando] = useState(false)
  const [cadMsg, setCadMsg] = useState<string | null>(null)

  function abrirCadastroCliente() {
    const t = clienteBusca.trim()
    const soDig = t.replace(/\D/g, '')
    if (soDig.length === 11 || soDig.length === 14) { setCadDoc(soDig); setCadNome('') } else { setCadNome(t); setCadDoc('') }
    setCadTel(''); setCadMsg(null); setCadAberto(true)
  }

  async function buscarCnpjCadastro(doc: string) {
    if (doc.length !== 14) return
    try {
      const r = await fetch(`/api/cnpj-lookup?cnpj=${doc}`)
      if (!r.ok) { setCadMsg(r.status === 404 ? 'CNPJ não encontrado — preencha o nome à mão.' : 'Consulta externa indisponível — preencha o nome à mão.'); return }
      const d = await r.json() as { razao_social?: string }
      if (d.razao_social && !cadNome.trim()) setCadNome(d.razao_social)
    } catch { setCadMsg('Consulta externa indisponível — preencha o nome à mão.') }
  }

  async function salvarCadastroCliente() {
    if (!cadNome.trim()) { setCadMsg('Informe o nome do cliente.'); return }
    setCadSalvando(true); setCadMsg(null)
    const extra: Record<string, string> = {}
    if (cadTel.trim()) extra.telefone = cadTel.trim()
    const doc = cadDoc.replace(/\D/g, '')
    const { data, error } = await supabase.rpc('fn_cliente_criar_inline', {
      p_company_id: companyId, p_nome: cadNome.trim(), p_cpf_cnpj: doc || null,
      p_extra: Object.keys(extra).length ? extra : null,
    })
    setCadSalvando(false)
    if (error) { setCadMsg('❌ ' + error.message); return }
    setClienteSel({ id: data as string, razao_social: cadNome.trim(), nome_fantasia: null, cnpj_cpf: doc || null, email: null, telefone: cadTel.trim() || null })
    setCadAberto(false)
    setStep('itens')
  }
  // FEAT-OS-ONDA1B-EDITOR-NO-OTC-v1 · itens polimorficos via shared editor
  const [itens, setItens] = useState<EditorItem[]>([])
  const [observacoes, setObservacoes] = useState('')
  const [salvando, setSalvando] = useState(false)

  // #82② cluster obra · Parte 3 — bloco de obra quando algum serviço é E0370 (construção civil).
  // A obra vira CAMPOS congelados no orçamento (autossuficiência fiscal) + obra_id (rastreio #82.3).
  const [exigeObra, setExigeObra] = useState(false)
  const [checandoObra, setChecandoObra] = useState(false)
  // #82② / A③ · obra via componente ÚNICO BlocoObraFiscal (mesmo do reenvio de NFS-e).
  const [obraFiscal, setObraFiscal] = useState<ObraFiscalState>(obraFiscalStateInicial)

  // Detecção do E0370 ANTES de salvar (a tela só tem os servico_id; fn_orcamento_exige_obra exige
  // orçamento já gravado). Mesma regra da emissão (fn_servicos_exigem_obra → fn_fiscal_exige_obra).
  useEffect(() => {
    const ids = itens.filter((i) => i.tipo_item === 'servico' && i.servico_id).map((i) => i.servico_id as string)
    if (ids.length === 0) { setExigeObra(false); return }
    let cancel = false
    setChecandoObra(true)
    supabase.rpc('fn_servicos_exigem_obra', { p_company_id: companyId, p_servico_ids: ids })
      .then(({ data }) => { if (!cancel) { setExigeObra(data === true); setChecandoObra(false) } })
    return () => { cancel = true }
  }, [itens, companyId])

  // Busca clientes (debounced)
  useEffect(() => {
    if (clienteBusca.trim().length < 2) {
      setClientes([])
      return
    }
    const handle = setTimeout(async () => {
      setSearchingClientes(true)
      const { data } = await supabase
        .from('erp_clientes')
        .select('id,nome_fantasia,razao_social,cnpj_cpf,email,telefone')
        .eq('company_id', companyId)
        .or(`nome_fantasia.ilike.%${clienteBusca}%,razao_social.ilike.%${clienteBusca}%,cnpj_cpf.ilike.%${clienteBusca}%`)
        .limit(10)
      setClientes((data ?? []) as Cliente[])
      setSearchingClientes(false)
    }, 280)
    return () => clearTimeout(handle)
  }, [clienteBusca, companyId])

  const subtotal = itens.reduce((s, i) => s + (i.subtotal || 0), 0)

  async function criar() {
    if (!clienteSel) return
    setSalvando(true)
    // Numeração oficial e sequencial (config por empresa). Antes gerava ORC-<timestamp> aleatório
    // (fonte dos números órfãos tipo ORC-346035). O trigger BEFORE INSERT é a rede de segurança.
    const { data: numData } = await supabase.rpc('next_orcamento_numero', { p_company_id: companyId })
    const numero = (numData as string | null) || `ORC-${new Date().getFullYear()}-0001`
    const validade = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
    const { data: { session } } = await supabase.auth.getSession(); const user = session?.user

    // #82② / A③ — obra congelada no orçamento (autossuficiência fiscal) + obra_id (rastreio), resolvida
    // pelo helper ÚNICO (mesmo do reenvio de NFS-e). Não bloqueia o rascunho: sem obra, grava tudo nulo
    // e a trava fica na emissão. Só aborta se falhar ao criar a obra no Hub.
    let obraFields: Record<string, unknown> = {}
    if (exigeObra) {
      const rObra = await resolverObraFiscal(obraFiscal, {
        companyId, clienteId: clienteSel.id, clienteNome: clienteSel.nome_fantasia || clienteSel.razao_social,
      })
      if (!rObra.ok) { flash(rObra.erro); setSalvando(false); return }
      obraFields = rObra.obra as unknown as Record<string, unknown>
    }

    const { data: orc, error } = await supabase
      .from('erp_orcamentos')
      .insert({
        company_id: companyId,
        numero,
        versao: 1,
        cliente_id: clienteSel.id,
        cliente_nome: clienteSel.nome_fantasia || clienteSel.razao_social,
        cliente_cnpj: clienteSel.cnpj_cpf,
        cliente_email: clienteSel.email,
        cliente_telefone: clienteSel.telefone,
        data_emissao: new Date().toISOString().slice(0, 10),
        data_validade: validade,
        status: 'rascunho',
        subtotal,
        total: subtotal,
        observacoes: observacoes || null,
        created_by: user?.id,
        ...obraFields,
      })
      .select()
      .single()
    if (error || !orc) {
      flash('Erro ao criar: ' + (error?.message ?? 'desconhecido'))
      setSalvando(false)
      return
    }
    // Inserir itens polimorficos · usa IDs reais do autocomplete
    const validos = itens.filter((i) =>
      i.quantidade > 0 && (i.tipo_item === 'servico' ? !!i.servico_id : !!i.produto_id)
    )
    if (validos.length > 0) {
      await supabase.from('erp_orcamentos_itens').insert(validos.map((it, idx) => ({
        orcamento_id: orc.id,
        company_id: companyId,
        ordem: idx + 1,
        tipo_item: it.tipo_item,
        produto_id: it.tipo_item === 'produto' ? it.produto_id : null,
        produto_codigo: it.tipo_item === 'produto' ? it.produto_codigo : null,
        produto_nome: it.tipo_item === 'produto' ? it.produto_nome : null,
        produto_descricao: it.tipo_item === 'produto' ? it.produto_descricao : null,
        servico_id: it.tipo_item === 'servico' ? it.servico_id : null,
        servico_codigo: it.tipo_item === 'servico' ? it.servico_codigo : null,
        servico_descricao: it.tipo_item === 'servico' ? it.servico_descricao : null,
        unidade: it.unidade,
        quantidade: it.quantidade,
        preco_unitario: it.preco_unitario,
        preco_custo: it.preco_custo ?? null,
        subtotal: it.subtotal,
      })))
    }
    // Historico
    await supabase.from('erp_orcamento_historico').insert({
      orcamento_id: orc.id, company_id: companyId,
      evento: 'criado', detalhe: 'Orcamento criado via UI OTC', usuario_id: user?.id,
    })
    flash(`Orçamento ${numero} criado!`)
    setSalvando(false)
    onCreated(orc.id)
  }

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 100, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: C.offWhite, borderRadius: 12, padding: 24, width: '100%', maxWidth: 640, maxHeight: '90vh', overflowY: 'auto', border: `1px solid ${C.border}`, boxShadow: '0 16px 48px rgba(0,0,0,0.25)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: C.espresso }}>Novo orçamento</h3>
          <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', color: C.espressoM }}><X size={18} /></button>
        </div>

        {/* Steps indicator */}
        <div style={{ display: 'flex', gap: 8, marginBottom: 16, fontSize: 11 }}>
          <span style={{ padding: '4px 10px', borderRadius: 999, background: step === 'cliente' ? C.gold : C.cream, color: step === 'cliente' ? '#FFF' : C.espressoM, fontWeight: 600 }}>1. Cliente</span>
          <span style={{ padding: '4px 10px', borderRadius: 999, background: step === 'itens' ? C.gold : C.cream, color: step === 'itens' ? '#FFF' : C.espressoM, fontWeight: 600 }}>2. Itens & confirmação</span>
        </div>

        {step === 'cliente' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <label style={{ fontSize: 12, fontWeight: 600, color: C.espressoM }}>Buscar cliente *</label><AjudaCampo chave="otc.novo.buscar_cliente" rota="/dashboard/commerce/otc" />
            <input
              autoFocus
              value={clienteBusca}
              onChange={(e) => setClienteBusca(e.target.value)}
              placeholder="Nome, razão social ou CNPJ"
              style={inp}
            />
            {searchingClientes && <p style={{ fontSize: 11, color: C.espressoM, margin: 0 }}>Buscando…</p>}
            {clientes.length > 0 && (
              <div style={{ background: C.white, border: `1px solid ${C.border}`, borderRadius: 8, maxHeight: 240, overflowY: 'auto' }}>
                {clientes.map((c) => (
                  <button
                    key={c.id}
                    onClick={() => { setClienteSel(c); setStep('itens') }}
                    style={{ width: '100%', textAlign: 'left', padding: 12, border: 'none', borderBottom: `1px solid ${C.borderL}`, background: 'transparent', cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: 2 }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = C.cream)}
                    onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                  >
                    <span style={{ fontWeight: 600, fontSize: 13 }}>{c.nome_fantasia || c.razao_social}</span>
                    <span style={{ fontSize: 11, color: C.espressoM }}>{c.cnpj_cpf || '—'} {c.email ? `· ${c.email}` : ''}</span>
                  </button>
                ))}
              </div>
            )}
            {clienteBusca.trim().length >= 2 && !searchingClientes && clientes.length === 0 && (
              <p style={{ fontSize: 11, color: C.espressoM, margin: 0 }}>Nenhum cliente encontrado. Verifique o termo de busca.</p>
            )}
            {!cadAberto && clienteBusca.trim().length >= 2 && !searchingClientes && clientes.length === 0 && (
              <button type="button" onClick={abrirCadastroCliente} data-testid="otc-novo-cadastrar-cliente"
                style={{ width: '100%', textAlign: 'left', background: C.cream, border: `1px dashed ${C.border}`, borderRadius: 8, padding: 10, cursor: 'pointer', minHeight: 44, fontSize: 13, color: C.espresso }}>
                + Cadastrar novo cliente “{clienteBusca.trim()}”
              </button>
            )}
            {cadAberto && (
              <div style={{ padding: 10, background: C.cream, borderRadius: 8, display: 'grid', gap: 8 }} data-testid="otc-novo-cliente-inline">
                <div>
                  <label style={{ fontSize: 12, fontWeight: 600, color: C.espressoM }}>Nome / razão social</label><AjudaCampo chave="otc.novo.cliente_novo_nome" rota="/dashboard/commerce/otc" />
                  <input value={cadNome} onChange={(e) => setCadNome(e.target.value)} style={inp} />
                </div>
                <div>
                  <label style={{ fontSize: 12, fontWeight: 600, color: C.espressoM }}>CPF / CNPJ</label><AjudaCampo chave="otc.novo.cliente_novo_doc" rota="/dashboard/commerce/otc" />
                  <input value={cadDoc} onChange={(e) => setCadDoc(e.target.value)} onBlur={() => void buscarCnpjCadastro(cadDoc.replace(/\D/g, ''))} inputMode="numeric" style={inp} />
                </div>
                <div>
                  <label style={{ fontSize: 12, fontWeight: 600, color: C.espressoM }}>Telefone</label><AjudaCampo chave="otc.novo.cliente_novo_tel" rota="/dashboard/commerce/otc" />
                  <input value={cadTel} onChange={(e) => setCadTel(e.target.value)} inputMode="tel" style={inp} />
                </div>
                {cadMsg && <div style={{ fontSize: 12, color: C.espressoM }}>{cadMsg}</div>}
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" onClick={() => void salvarCadastroCliente()} disabled={cadSalvando} data-testid="otc-novo-cliente-salvar"
                    style={{ flex: 1, minHeight: 44, borderRadius: 8, border: 'none', background: C.espresso, color: C.white, cursor: 'pointer', fontWeight: 600 }}>
                    {cadSalvando ? 'Salvando…' : 'Cadastrar e vincular'}
                  </button>
                  <button type="button" onClick={() => setCadAberto(false)} style={{ minHeight: 44, borderRadius: 8, border: `1px solid ${C.border}`, background: 'transparent', cursor: 'pointer', padding: '0 14px' }}>Cancelar</button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ padding: 10, background: C.goldBg, borderRadius: 8, border: `1px solid ${C.gold}55`, fontSize: 12 }}>
              Cliente: <strong>{clienteSel?.nome_fantasia || clienteSel?.razao_social}</strong>
              <button onClick={() => setStep('cliente')} style={{ marginLeft: 8, padding: '2px 8px', fontSize: 10, border: `1px solid ${C.gold}`, borderRadius: 4, background: 'transparent', color: C.goldD, cursor: 'pointer' }}>Trocar</button>
            </div>

            <label style={{ fontSize: 12, fontWeight: 600, color: C.espressoM }}>Itens</label>
            <OrcamentoItensEditor companyId={companyId} itens={itens} onChange={setItens} />

            {/* #82② — bloco de obra: só aparece quando um serviço é de construção civil (E0370) */}
            {checandoObra && !exigeObra && (
              <p style={{ margin: 0, fontSize: 11, color: C.espressoL }}>Verificando se algum serviço exige obra…</p>
            )}
            {exigeObra && (
              <BlocoObraFiscal companyId={companyId} value={obraFiscal} onChange={setObraFiscal} />
            )}

            <label style={{ fontSize: 12, fontWeight: 600, color: C.espressoM, marginTop: 8 }}>Observações ao cliente</label><AjudaCampo chave="otc.novo.observacoes" rota="/dashboard/commerce/otc" />
            <textarea value={observacoes} onChange={(e) => setObservacoes(e.target.value)} rows={2} placeholder="Opcional — texto que aparece no orçamento" style={{ ...inp, resize: 'vertical' }} />

            <div style={{ marginTop: 8, padding: 12, background: C.cream, borderRadius: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ fontSize: 13 }}>Total estimado</strong>
              <strong style={{ fontSize: 16, color: C.gold }}>{fmtBRL(subtotal)}</strong>
            </div>

            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 6 }}>
              <button onClick={onClose} style={btnSec}>Cancelar</button>
              <button onClick={criar} disabled={salvando || subtotal <= 0} style={{ ...btnPri, opacity: salvando || subtotal <= 0 ? 0.6 : 1 }}>
                {salvando ? 'Salvando…' : 'Criar orçamento'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

// ────────────────────────────────────────────────────────
// Helpers visuais
// ────────────────────────────────────────────────────────
function Th({ children, align = 'left' }: { children?: React.ReactNode; align?: 'left' | 'right' }) {
  return <th style={{ padding: '10px 14px', textAlign: align, fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: C.espressoM }}>{children}</th>
}
function Td({ children, align = 'left' }: { children?: React.ReactNode; align?: 'left' | 'right' }) {
  return <td style={{ padding: '10px 14px', textAlign: align, verticalAlign: 'middle', color: C.espresso }}>{children}</td>
}
function Card({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section style={{ background: C.white, border: `1px solid ${C.border}`, borderRadius: 10, padding: 14 }}>
      <h4 style={{ margin: '0 0 10px', fontSize: 12, fontWeight: 700, color: C.espressoM, textTransform: 'uppercase', letterSpacing: 0.5 }}>{titulo}</h4>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>{children}</div>
    </section>
  )
}
function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 12 }}>
      <span style={{ color: C.espressoM }}>{label}</span>
      <span style={{ color: C.espresso, fontWeight: 500, textAlign: 'right' }}>{value}</span>
    </div>
  )
}

const inp: React.CSSProperties = {
  padding: '7px 10px', border: `1px solid ${C.border}`, borderRadius: 6, fontSize: 12, color: C.espresso, background: C.white, outline: 'none', width: '100%',
}
const btnPri: React.CSSProperties = {
  padding: '8px 14px', borderRadius: 8, border: 'none', background: C.gold, color: '#FFF', fontSize: 12, fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6,
}
const btnSec: React.CSSProperties = {
  padding: '8px 14px', borderRadius: 8, border: `1px solid ${C.border}`, background: 'transparent', color: C.espresso, fontSize: 12, fontWeight: 500, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6,
}
