'use client'

import React, { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { selecionarTodas } from '@/lib/selecionarTodas'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import MarcarPagoModal from './MarcarPagoModal'
import MarcarPagoLoteModal from './MarcarPagoLoteModal'
import EmitirNFSeButton from './EmitirNFSeButton'
import EmitirNFeButton from './EmitirNFeButton'
import GerarBoletoButton from './GerarBoletoButton'
import BoletoActions, { type ClienteContato, type BoletoEstado } from './BoletoActions'

const SEM_CONTA = '— sem conta informada —' // 3b: chip de filtro p/ lançamentos sem conta bancária
// #9991 · opção "Sem categoria" no filtro de categoria: leva o usuário direto aos títulos ainda
// não classificados (os que distorcem o DRE). Sentinela que não colide com nenhum código de conta.
const SEM_CATEGORIA = '— sem categoria —'
import ConciliarTituloModal from './ConciliarTituloModal'
// #71 · Editar abre a MESMA tela da inclusão (NovaDespesaForm/NovaReceitaForm em modo edição)
import NovaDespesaModal from './NovaDespesaModal'
import NovaReceitaModal from './NovaReceitaModal'
import CartaoRecebimentoModal from './CartaoRecebimentoModal'
import HistoricoLancamentoModal from './HistoricoLancamentoModal'
import HistoricoGlobalModal from './HistoricoGlobalModal'
import ExportarListaButton from './ExportarListaButton'
import GerarSegundoPlanoButton from '@/components/relatorios/GerarSegundoPlanoButton'
import { FORMAS_PAGAMENTO } from '@/lib/financeiro/formasPagamento'
import { motivoValido } from '@/lib/financeiro/bloqueioPagamento'
import { resolverProviderDaConta, type RoteamentoBoleto } from '@/lib/banco/boletoPorConta'
import { carregarRoteamentoBoleto, listarProvidersBoleto, escolherProviderBoleto, lembrarProviderBoleto, NOME_BANCO, type BoletoProvider } from '@/lib/banco/providersBoleto'

// Campos liberados na edição em massa (Jordana #6) — todos na whitelist do fn_*_editar_completo.
const CAMPOS_MASSA = [
  { v: 'valor', l: 'Valor (R$)', tipo: 'num' as const },
  { v: 'data_vencimento', l: 'Vencimento', tipo: 'date' as const },
  { v: 'categoria', l: 'Categoria / Conta DRE', tipo: 'text' as const },
  { v: 'linha_negocio', l: 'Linha de negócio', tipo: 'text' as const },
  { v: 'data_competencia', l: 'Competência', tipo: 'date' as const },
  { v: 'forma_pagamento', l: 'Forma de pagamento', tipo: 'select' as const },
]

type Tipo = 'pagar' | 'receber'

// RD-41 · 'agendado'/'incluido_remessa' vêm da remessa (status real), têm PRECEDÊNCIA sobre o vencimento.
type Situacao = 'pago' | 'conciliado' | 'agendado' | 'incluido_remessa' | 'vencido' | 'hoje' | 'a_vencer'
// RD-41 · filtro de Status em múltipla seleção (Jordana): lista de status; [] = todos.
type StatusOpt = 'avencer' | 'vencidos' | 'hoje' | 'pagos' | 'conciliado' | 'agendado' | 'incluido_remessa'
// Cada chip de status casa com exatamente uma `situacao` da linha (o chip Pagas seleciona 'pagos'+'conciliado';
// o chip "Pagas sem conciliar" = só 'pagos' = situacao 'pago'). Usado p/ filtrar a LISTA no cliente (item 4).
const STATUS_SITUACAO: Record<StatusOpt, Situacao> = {
  avencer: 'a_vencer', vencidos: 'vencido', hoje: 'hoje',
  pagos: 'pago', conciliado: 'conciliado', agendado: 'agendado', incluido_remessa: 'incluido_remessa',
}

type Resultado = {
  id: string
  descricao: string
  nome_pessoa: string | null
  categoria: string | null
  valor_documento: number
  valor_pago: number | null
  data_vencimento: string
  data_pagamento: string | null
  status: string
  situacao: Situacao
  conciliado: boolean | null
  numero_documento: string | null
  forma_pagamento: string | null
  parcela: string | null
  observacoes: string | null
  documento: string | null   // RD-41 · CPF/CNPJ do cliente/fornecedor (do cadastro) p/ busca
  antecipado?: boolean   // SPEC receita antecipada (só receber): recebível antecipado no banco (selo + filtro)
}

type KpiBlock = { valor: number; qtd: number }

type Resposta = {
  sem_plano?: boolean
  tipo: Tipo
  periodo: { data_inicio: string; data_fim: string }
  kpis: {
    vencidos: KpiBlock
    hoje: KpiBlock
    avencer: KpiBlock
    pagos: KpiBlock
    agendado?: KpiBlock          // só 'pagar' (agendado na remessa) — aditivo, p/ o card e a conferência da soma
    incluido_remessa?: KpiBlock  // só 'pagar' — idem
    total: number
  }
  total_rows?: number   // total de linhas do período (pré-LIMIT 5000) — p/ o card Total e aviso de truncagem
  resultados: Resultado[]
}

// Valor que cada linha contribui ao SEU card (e ao Total = soma dos cards), por situação:
//  • pago/conciliado → o que foi efetivamente pago (valor_pago; se 0, o valor do documento);
//  • demais (vencido/hoje/a_vencer/agendado/incluído na remessa) → o SALDO em aberto (valor − valor_pago),
//    nunca negativo — mantém a regra de saldo (16/11) e torna "soma dos cards = Total" exata.
// Mesma regra do fn_ge_listagem_v2, para o card sem filtro (servidor) bater com o filtrado (cliente).
function valorCardLinha(r: { situacao: Situacao; valor_documento: number | null; valor_pago: number | null }): number {
  if (r.situacao === 'pago' || r.situacao === 'conciliado') {
    const vp = Number(r.valor_pago) || 0
    return vp !== 0 ? vp : (r.valor_documento ?? 0)
  }
  return Math.max(0, (r.valor_documento ?? 0) - (r.valor_pago ?? 0))
}

const PAGE_SIZE = 20 // default (Rodrigo): itens por página começa em 20
const PAGE_SIZE_OPCOES = [20, 50, 100] as const
// Paginação é client-side (todos os resultados já vêm do fn_ge_listagem_v2); trocar o
// tamanho é só re-fatiar em memória — sem p_limit/p_offset, sem mudar RPC.
const lerPageSizeSessao = (tipo: string): number => {
  if (typeof window === 'undefined') return PAGE_SIZE
  try {
    const v = Number(window.sessionStorage.getItem(`ps_lanc_page_size_${tipo}`))
    return (PAGE_SIZE_OPCOES as readonly number[]).includes(v) ? v : PAGE_SIZE
  } catch { return PAGE_SIZE }
}

const fmtBRL = (v: number) =>
  v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2 })

// RD-41 · busca ampla: normaliza acento + caixa p/ match acento-insensitive.
const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
// aceita "1.234,56" ou "1234.56" ou "1234" → número (null se vazio/inválido).
const parseValorBR = (s: string): number | null => {
  const t = s.trim(); if (!t) return null
  const n = Number(t.replace(/\./g, '').replace(',', '.').replace(/[^\d.-]/g, ''))
  return Number.isFinite(n) ? n : null
}

const fmtData = (iso: string) => {
  if (!iso) return ''
  const [y, m, d] = iso.split('-')
  return `${d}/${m}/${y}`
}

const MESES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
]

const CORES_SITUACAO: Record<Situacao, string> = {
  vencido: '#DC2626',
  hoje: 'var(--ps-destaque,#C8941A)',
  a_vencer: 'var(--ps-estrutura,#3D2314)',
  pago: '#16A34A',
  conciliado: '#0D9488',
  agendado: '#2F5AA8',
  incluido_remessa: '#4F46E5',
}

type PeriodoChoice = 'mes_atual' | 'mes_passado' | 'ano_atual' | 'personalizado'

interface Props {
  companyId: string
  tipo: Tipo
}

// RD-98 (critério e) · o usuário NUNCA vê o erro cru do banco/rede. O detalhe técnico vai só
// para o console (diagnóstico do dev); a tela mostra uma frase em linguagem do usuário, com o
// que fazer. `acao` entra na frase no infinitivo (ex.: 'excluir' -> "Não foi possível excluir…").
function erroAmigavel(err: unknown, acao: string): string {
  if (err) { try { console.error(`[financeiro] falha ao ${acao}:`, err) } catch { /* console indisponível */ } }
  return `Não foi possível ${acao} agora. Tente de novo em instantes; se continuar, fale com o suporte.`
}

// Gap /dashboard/financeiro/pagar (critério e · auditor 11/11): sem alert() nativo. Aviso em linguagem do
// usuário, DENTRO da tela e visível no celular (390px). Erro = card central com fundo escurecido e botão
// "Entendi" (confirmação explícita; RD-58: aviso de ação de dinheiro nunca pode "passar batido" num toast de
// canto); sucesso/info = faixa no topo que some sozinha. Cores do design system PS (psgc-tokens). Nunca vaza
// erro cru do banco — o texto já chega amigável de erroAmigavel()/contrato {erro,orientacao}.
type AvisoTipo = 'erro' | 'sucesso' | 'info'

// #6732 item 3 · bancos cujo conector já envia a baixa/cancelamento do boleto pela API
// (mesma lista do BoletoActions: /api/banco/<provider>/cancelar-boleto, #5404). Os demais
// só avisam para cancelar no internet banking.
const PROVIDERS_CANCELA_API = new Set<string>(['sicoob', 'bb'])
type AvisoEstado = { tipo: AvisoTipo; texto: string } | null

function AvisoBox({ aviso, onFechar }: { aviso: AvisoEstado; onFechar: () => void }) {
  useEffect(() => {
    if (!aviso || aviso.tipo === 'erro') return
    const t = setTimeout(onFechar, 6000)
    return () => clearTimeout(t)
  }, [aviso, onFechar])
  if (!aviso) return null

  if (aviso.tipo === 'erro') {
    return (
      <div
        role="alertdialog"
        aria-modal="true"
        onClick={onFechar}
        style={{
          position: 'fixed', inset: 0, zIndex: 3000, background: 'rgba(42,26,14,0.45)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
        }}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          style={{
            background: '#FFFFFF', borderRadius: 12, maxWidth: 440, width: '100%',
            boxShadow: '0 12px 40px rgba(42,26,14,0.3)', borderTop: '4px solid #C44536', padding: '20px 22px',
          }}
        >
          <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
            <span aria-hidden="true" style={{ fontSize: 22, lineHeight: '24px' }}>⚠️</span>
            <div style={{ whiteSpace: 'pre-line', color: 'var(--ps-estrutura,#3D2314)', fontSize: 14, lineHeight: 1.5, flex: 1 }}>
              {aviso.texto}
            </div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 18 }}>
            <button
              type="button"
              autoFocus
              onClick={onFechar}
              style={{
                background: 'var(--ps-estrutura,#3D2314)', color: '#FAF7F2', border: 'none', padding: '9px 20px',
                borderRadius: 8, fontSize: 13, fontWeight: 700, cursor: 'pointer',
              }}
            >Entendi</button>
          </div>
        </div>
      </div>
    )
  }

  const cor = aviso.tipo === 'sucesso'
    ? { bg: '#E8F5DD', fg: '#3C6224', barra: '#5C8D3F' }
    : { bg: '#E5EEF8', fg: '#294E73', barra: '#3D6FA8' }
  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: 'fixed', top: 16, left: '50%', transform: 'translateX(-50%)', zIndex: 3000,
        width: 'calc(100vw - 32px)', maxWidth: 520, background: cor.bg, color: cor.fg,
        borderLeft: `4px solid ${cor.barra}`, borderRadius: 8, padding: '12px 14px',
        boxShadow: '0 8px 28px rgba(42,26,14,0.18)', display: 'flex', alignItems: 'flex-start', gap: 10,
      }}
    >
      <div style={{ whiteSpace: 'pre-line', fontSize: 13, lineHeight: 1.5, flex: 1 }}>{aviso.texto}</div>
      <button
        type="button"
        onClick={onFechar}
        aria-label="Fechar aviso"
        style={{ background: 'transparent', border: 'none', color: cor.fg, fontSize: 18, lineHeight: '18px', cursor: 'pointer', padding: 0 }}
      >×</button>
    </div>
  )
}

// Confirmação de ação de DINHEIRO (bloquear/excluir/cancelar/estornar) SEM diálogo nativo do navegador
// (prompt()/confirm()) — RD-99/RD-58: card central com fundo escurecido, confirmação explícita, visível no
// celular (390px). Quando a ação pede um motivo, mostra um textarea (com "?") no mesmo card, em vez do prompt().
type ConfirmAcao = {
  titulo: string
  mensagem: string
  detalhe?: string
  perigo?: boolean
  confirmLabel: string
  motivoLabel?: string
  motivoObrigatorio?: boolean
  placeholderMotivo?: string
  rotaAjuda?: string
  motivoChave?: string
  executar: (motivo: string) => Promise<void>
}

function ConfirmAcaoModal({ acao, onFechar }: { acao: ConfirmAcao | null; onFechar: () => void }) {
  const [motivo, setMotivo] = useState('')
  const [erroMotivo, setErroMotivo] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { setMotivo(''); setErroMotivo(null); setBusy(false) }, [acao])
  if (!acao) return null
  const barra = acao.perigo ? '#C44536' : '#3D6FA8'
  const confirmar = async () => {
    if (acao.motivoObrigatorio && !motivoValido(motivo)) { setErroMotivo('Informe o motivo (mínimo 3 caracteres).'); return }
    setErroMotivo(null); setBusy(true)
    try { await acao.executar(motivo.trim()) } finally { setBusy(false) }
  }
  return (
    <div
      role="alertdialog"
      aria-modal="true"
      onClick={() => { if (!busy) onFechar() }}
      style={{ position: 'fixed', inset: 0, zIndex: 3100, background: 'rgba(42,26,14,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ background: '#FFFFFF', borderRadius: 12, maxWidth: 460, width: '100%', boxShadow: '0 12px 40px rgba(42,26,14,0.3)', borderTop: `4px solid ${barra}`, padding: '20px 22px' }}
      >
        <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--ps-estrutura,#3D2314)', marginBottom: 8 }}>{acao.titulo}</div>
        <div style={{ whiteSpace: 'pre-line', color: 'var(--ps-estrutura,#3D2314)', fontSize: 14, lineHeight: 1.5 }}>{acao.mensagem}</div>
        {acao.detalhe && <div style={{ marginTop: 8, fontSize: 13, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 65%, transparent)', fontVariantNumeric: 'tabular-nums' }}>{acao.detalhe}</div>}
        {acao.motivoLabel && (
          <label style={{ display: 'block', marginTop: 14 }}>
            <span style={{ display: 'block', fontSize: 12, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 60%, transparent)', marginBottom: 6 }}>{acao.motivoLabel}{acao.motivoObrigatorio ? ' *' : ''}{acao.motivoChave && <> <AjudaCampo chave={acao.motivoChave} rota={acao.rotaAjuda} /></>}</span>
            <textarea
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder={acao.placeholderMotivo}
              rows={3}
              autoFocus
              style={{ width: '100%', resize: 'vertical', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 25%, transparent)', borderRadius: 8, padding: '8px 10px', fontSize: 13, fontFamily: 'inherit', color: 'var(--ps-estrutura,#3D2314)', boxSizing: 'border-box' }}
            />
          </label>
        )}
        {erroMotivo && <div style={{ marginTop: 8, fontSize: 12, color: '#C44536' }}>{erroMotivo}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>
          <button type="button" disabled={busy} onClick={onFechar} style={{ background: 'transparent', color: 'var(--ps-estrutura,#3D2314)', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 30%, transparent)', padding: '9px 18px', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: busy ? 'wait' : 'pointer' }}>Voltar</button>
          <button type="button" disabled={busy} onClick={() => void confirmar()} style={{ background: acao.perigo ? '#C44536' : 'var(--ps-estrutura,#3D2314)', color: '#FAF7F2', border: 'none', padding: '9px 20px', borderRadius: 8, fontSize: 13, fontWeight: 700, cursor: busy ? 'wait' : 'pointer', opacity: busy ? 0.7 : 1 }}>{busy ? 'Processando…' : acao.confirmLabel}</button>
        </div>
      </div>
    </div>
  )
}

export default function ListagemPagarReceberView({ companyId, tipo }: Props) {
  const labels = useMemo(() => labelsPorTipo(tipo), [tipo])

  const hoje = new Date()
  const toISO = (d: Date) => {
    const yyyy = d.getFullYear()
    const mm = String(d.getMonth() + 1).padStart(2, '0')
    const dd = String(d.getDate()).padStart(2, '0')
    return `${yyyy}-${mm}-${dd}`
  }
  const inicioMesAtual = () => toISO(new Date(hoje.getFullYear(), hoje.getMonth(), 1))
  const fimMesAtual = () => toISO(new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0))
  const [dataInicio, setDataInicio] = useState<string>(inicioMesAtual())
  const [dataFim, setDataFim] = useState<string>(fimMesAtual())
  const [pagandoItem, setPagandoItem] = useState<Resultado | null>(null)
  // #1672: bloqueio de pagamento (só contas a pagar). Mapa id → motivo das linhas visíveis + se o usuário é Master.
  const [bloqueioMap, setBloqueioMap] = useState<Record<string, string>>({})
  const [ehMaster, setEhMaster] = useState(false)
  const [soBloqueadas, setSoBloqueadas] = useState(false)
  const [soAntecipados, setSoAntecipados] = useState(false)   // SPEC receita antecipada (só receber)
  const [reloadKey, setReloadKey] = useState(0)
  const [selecionados, setSelecionados] = useState<Set<string>>(new Set())
  // Ações em massa (RD-41 · só despesas): alterar valor / excluir em lote.
  const [massaValorAberto, setMassaValorAberto] = useState(false)
  const [massaExcluirAberto, setMassaExcluirAberto] = useState(false)
  const [massaNovoValor, setMassaNovoValor] = useState('')
  const [massaCampo, setMassaCampo] = useState('valor')
  const [massaBusy, setMassaBusy] = useState(false)
  const [massaMsg, setMassaMsg] = useState<string | null>(null)
  const [loteAberto, setLoteAberto] = useState(false)
  const [periodoChoice, setPeriodoChoice] = useState<PeriodoChoice>('mes_atual')
  const [statusSel, setStatusSel] = useState<StatusOpt[]>([])   // [] = todos; combina Vencidos + Pagas etc.
  // O status filtra só a LISTA (no cliente, item 4), então o clique reposiciona a paginação (setPage(1)):
  // o fetch não roda mais ao mudar o status, logo não é ele quem reseta a página.
  const toggleStatus = (s: StatusOpt) => { setStatusSel((arr) => (arr.includes(s) ? arr.filter((x) => x !== s) : [...arr, s])); setPage(1) }
  // Para filtros que combinam buckets (ex.: "Pagas" = pago + conciliado): ativo só quando TODOS presentes.
  const statusAtivo = (buckets: StatusOpt[]) => buckets.every((b) => statusSel.includes(b))
  const toggleBuckets = (buckets: StatusOpt[]) => { setStatusSel((arr) => (
    buckets.every((b) => arr.includes(b)) ? arr.filter((x) => !buckets.includes(x)) : Array.from(new Set([...arr, ...buckets]))
  )); setPage(1) }
  const [categoria, setCategoria] = useState('')
  // #1939 · nome da categoria (plano de contas) ao lado do código, no filtro, na coluna e na busca
  const [nomeCategoria, setNomeCategoria] = useState<Record<string, string>>({})
  useEffect(() => {
    if (!companyId) return
    let alive = true
    supabase
      .from('erp_plano_contas')
      .select('codigo, descricao')
      .eq('company_id', companyId)
      .then(({ data: pc }) => {
        if (!alive || !pc) return
        const m: Record<string, string> = {}
        for (const c of pc as { codigo: string; descricao: string | null }[]) if (c.codigo && c.descricao) m[c.codigo] = c.descricao
        setNomeCategoria(m)
      })
    return () => { alive = false }
  }, [companyId])
  const rotuloCategoria = (c: string | null | undefined) => (c ? (nomeCategoria[c] ? `${c} · ${nomeCategoria[c]}` : c) : '')
  const [busca, setBusca] = useState('')
  // #5427 · deep-link da Oficina ("Faturada — ver na GE"): a OS manda ?busca=OS-2026-0242
  // (e revenda manda ?q=...). Pré-preenche o campo de busca ao abrir, pra a tela já mostrar
  // só o lançamento daquela OS. Uma vez, no mount; não atrapalha quem digita depois.
  useEffect(() => {
    if (typeof window === 'undefined') return
    try {
      const sp = new URLSearchParams(window.location.search)
      const q = (sp.get('busca') || sp.get('q') || '').trim()
      if (q) setBusca(q)
    } catch { /* URL indisponível */ }
  }, [])
  // RD-41 · filtros por coluna (client-side, sobre as linhas já carregadas do período)
  const [filtrosAbertos, setFiltrosAbertos] = useState(false)
  const [fPessoa, setFPessoa] = useState('')
  const [fValorMin, setFValorMin] = useState('')
  const [fValorMax, setFValorMax] = useState('')
  const [fForma, setFForma] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<number>(() => lerPageSizeSessao(tipo))
  const trocarPageSize = (n: number) => {
    setPageSize(n)
    setPage(1) // volta pra página 1: o offset antigo pode ficar inválido no novo tamanho
    if (typeof window !== 'undefined') {
      try { window.sessionStorage.setItem(`ps_lanc_page_size_${tipo}`, String(n)) } catch { /* sessão indisponível */ }
    }
  }

  const [data, setData] = useState<Resposta | null>(null)
  const [loading, setLoading] = useState(false)
  const [sincLiqBusy, setSincLiqBusy] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  // Aviso de ação (sem alert() nativo) — ver AvisoBox. Erro bloqueia até "Entendi"; sucesso some sozinho.
  const [aviso, setAviso] = useState<AvisoEstado>(null)
  // Confirmação de ação de dinheiro (sem prompt()/confirm() nativos) — ver ConfirmAcaoModal.
  const [confirmAcao, setConfirmAcao] = useState<ConfirmAcao | null>(null)
  const rotaAjuda = tipo === 'pagar' ? '/dashboard/financeiro/pagar' : '/dashboard/financeiro/receber'
  // GAP2 (consistência): "+ Nova despesa/receita" abre o MESMO modal in-place da edição, sem pulo de tela.
  const [criandoNovo, setCriandoNovo] = useState(false)
  // #584 (aud8 86/95 · RD-98 p1 · estado vazio enganoso): quando o período padrão (mês atual) vem
  // vazio mas a empresa TEM títulos fora dele (vencidos/outros meses), o empty-state antigo dizia só
  // "cadastrar a primeira" e ESCONDIA os vencidos — risco de perder pagamento atrasado em tela de dinheiro.
  // Aqui guardamos o resumo do que existe fora do período para o EmptyState oferecer "Ver vencidas".
  const [foraPeriodo, setForaPeriodo] = useState<{ vencidasQtd: number; vencidasValor: number; totalFora: number } | null>(null)
  const [nfseMap, setNfseMap] = useState<Record<string, 'autorizada' | 'processando' | 'rejeitada' | 'cancelada'>>({})
  const [nfseDocMap, setNfseDocMap] = useState<Record<string, { pdf?: string | null; xml?: string | null; notaId?: string }>>({})
  const [nfeMap, setNfeMap] = useState<Record<string, 'autorizada' | 'processando' | 'rejeitada' | 'cancelada' | 'denegada'>>({})
  // RECEBER-DANFE: doc da NF-e autorizada vinculada à receita (DANFE/XML/nº) — sempre do banco.
  const [nfeDocMap, setNfeDocMap] = useState<Record<string, { danfe?: string | null; xml?: string | null; numero?: string | null; motivo?: string | null }>>({})
  const [boletoMap, setBoletoMap] = useState<Record<string, BoletoEstado>>({})
  const [clientesMap, setClientesMap] = useState<Record<string, ClienteContato>>({})
  const [provider, setProvider] = useState<'sicoob' | 'sicredi' | 'bradesco' | 'bb' | null>(null)
  const [rotBoleto, setRotBoleto] = useState<RoteamentoBoleto | null>(null)   // #5404: banco do boleto = banco da conta do título
  const [contaIdMap, setContaIdMap] = useState<Record<string, string | null>>({})
  const [providers, setProviders] = useState<BoletoProvider[]>([])   // #88: mais de um banco emitindo boleto
  const [empresaCnpj, setEmpresaCnpj] = useState<string | null>(null)
  const [capExtrato, setCapExtrato] = useState(false)
  const [conciliandoItem, setConciliandoItem] = useState<Resultado | null>(null)
  const [cartaoItem, setCartaoItem] = useState<Resultado | null>(null)   // F2 · registrar recebimento em cartão
  const [editandoItem, setEditandoItem] = useState<Resultado | null>(null)
  // Deep-link do Fluxo de Caixa (RD-98 g): ?abrir=<id> abre a ficha daquele título (e ?excluir=1
  // dispara a exclusão rastreável), para a tabela de Movimentações do fluxo ter Editar/Excluir por linha.
  const [abrirId, setAbrirId] = useState<string | null>(null)
  const [abrirAcao, setAbrirAcao] = useState<'editar' | 'excluir'>('editar')
  const [historicoItem, setHistoricoItem] = useState<Resultado | null>(null)
  const [historicoGlobalAberto, setHistoricoGlobalAberto] = useState(false)
  // Camada1/Fatia2 estabilizacao contas a pagar (08/07):
  const [pagSort, setPagSort] = useState<'off' | 'asc' | 'desc'>('off')   // item 1: coluna Pagamento ordenavel
  const [contaMap, setContaMap] = useState<Record<string, string>>({})     // item 3: id -> conta bancaria (texto)
  // PR3b (Jordana #106/#38): por título de receber, o split das baixas — conciliado x aguardando conciliação.
  const [baixaMap, setBaixaMap] = useState<Record<string, { conc: number; agu: number }>>({})
  const [contasSel, setContasSel] = useState<Set<string>>(new Set())
  // #9991 fatia 3: quando a lista abre já filtrada por um aviso/botão "Resolver" (deep-link, ex.
  // ?status=vencido, ?semcategoria=1, ?busca=<OS>), mostra no topo "Filtrando por <X> — mostrar
  // todos", para o usuário entender de onde veio o recorte e voltar à visão completa (chamado #9991
  // item 2). Só UI; não altera dados nem a consulta — reaproveita os filtros já existentes.
  const [filtroAviso, setFiltroAviso] = useState<string | null>(null)

  // GE-CARDS-404 · filtro inicial via query param (?status=vencido|hoje|avencer), disparado pelos
  // KPI cards do painel Gestão Empresarial. Lê UMA vez no mount (client-only, sem useSearchParams p/
  // não exigir Suspense boundary). 'vencido' abre período largo — atrasados podem ser de meses anteriores,
  // então o mês atual esconderia parte deles e o total não bateria com o card.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const qs = new URLSearchParams(window.location.search)
    const st = qs.get('status')
    // Chamado #5427 · "Faturada - ver na GE" (OS) chega com ?busca=<nº da OS>: abre a busca já preenchida e o período
    // largo (a OS pode ter parcelas fora do mês atual). Limpar o campo volta a lista ao normal.
    const buscaUrl = (qs.get('busca') ?? '').trim().slice(0, 80)
    // Fluxo de Caixa → ?abrir=<id do título> (+ ?excluir=1): abre a ficha (ou a exclusão) daquele
    // lançamento. Precisa de período largo porque o título pode estar fora do mês atual; a paginação é
    // client-side (todos os títulos do período já vêm do fn_ge_listagem_v2), então o alvo é encontrado
    // em memória independentemente da página. Limpa a URL para não reabrir ao navegar/atualizar.
    const abrirUrl = (qs.get('abrir') ?? '').trim().slice(0, 64)
    if (abrirUrl) {
      const ano = new Date().getFullYear()
      setAbrirId(abrirUrl)
      setAbrirAcao(qs.get('excluir') === '1' ? 'excluir' : 'editar')
      setPeriodoChoice('personalizado')
      setDataInicio(`${ano - 5}-01-01`)
      setDataFim(`${ano + 5}-12-31`)
      try {
        const limpa = new URL(window.location.href)
        limpa.searchParams.delete('abrir')
        limpa.searchParams.delete('excluir')
        window.history.replaceState(null, '', limpa.pathname + limpa.search)
      } catch { /* history indisponível */ }
    } else if (buscaUrl) {
      const ano = new Date().getFullYear()
      setBusca(buscaUrl)
      setPeriodoChoice('personalizado')
      setDataInicio(`${ano - 5}-01-01`)
      setDataFim(`${ano + 5}-12-31`)
      setFiltroAviso(`Busca: "${buscaUrl}"`)
    } else if (st === 'vencido') {
      setStatusSel(['vencidos'])
      setPeriodoChoice('personalizado')
      setDataInicio(`${new Date().getFullYear() - 5}-01-01`)
      setDataFim(fimMesAtual())
      setFiltroAviso('Vencidos (em atraso)')
    } else if (st === 'hoje') {
      setStatusSel(['hoje'])
      setFiltroAviso('Vencendo hoje')
    } else if (st === 'avencer') {
      setStatusSel(['avencer'])
      setFiltroAviso('A vencer')
    }
    // #9991 · aviso "X despesas/receitas sem categoria — classificar p/ o DRE" chega com
    // ?semcategoria=1: abre a lista já filtrada só nos títulos sem categoria, período largo
    // (podem ser de meses anteriores). Reusa o filtro de categoria existente (sentinela).
    if (qs.get('semcategoria') === '1') {
      setCategoria(SEM_CATEGORIA)
      setPeriodoChoice('personalizado')
      setDataInicio(`${new Date().getFullYear() - 5}-01-01`)
      setDataFim(fimMesAtual())
      setFiltroAviso('Sem categoria (classificar p/ o DRE sair certo)')
    }
    // roda só no mount: é o filtro inicial vindo da URL
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // cap_extrato: sabe se a empresa tem integracao de extrato bancario ativa.
  // Habilita o botao "Conciliar" tanto em Contas a Pagar quanto Receber.
  useEffect(() => {
    if (!companyId) { setCapExtrato(false); return }
    let alive = true
    supabase
      .from('erp_banco_provider_config')
      .select('id')
      .eq('company_id', companyId)
      .eq('ativo', true)
      .eq('cap_extrato', true)
      .limit(1)
      .then(({ data }) => {
        if (!alive) return
        setCapExtrato((data ?? []).length > 0)
      })
    return () => { alive = false }
  }, [companyId, reloadKey])

  useEffect(() => {
    if (!companyId || tipo !== 'receber') {
      setNfseMap({})
      setNfeMap({})
      setNfeDocMap({})
      setBoletoMap({})
      setClientesMap({})
      setProvider(null)
      setEmpresaCnpj(null)
      return
    }
    let alive = true
    // Chamado #2138 (Pdois): as 3 leituras são da empresa inteira e o PostgREST corta em 1000 linhas.
    // Com 1009 títulos, o que foi alterado por último (NF emitida, boleto registrado) ia para o fim
    // da tabela e ficava de fora: a tela perdia o cliente e o boleto daquele título e mostrava
    // "⚠ Gerar boleto" com o cadastro completo. Lê em páginas, com ordem determinística.
    Promise.all([
      selecionarTodas<{ id: string; erp_receber_id: string | null; status: 'autorizada' | 'processando' | 'rejeitada' | 'cancelada'; pdf_url: string | null; xml_url: string | null }>((de, ate) => supabase
        .from('erp_nfse_emitidas')
        .select('id, erp_receber_id, status, pdf_url, xml_url')
        .eq('company_id', companyId)
        .not('erp_receber_id', 'is', null)
        .order('id')
        .range(de, ate)),
      selecionarTodas<{ erp_receber_id: string | null; status: 'autorizada' | 'processando' | 'rejeitada' | 'cancelada' | 'denegada'; numero: string | null; danfe_url: string | null; xml_url: string | null; motivo_rejeicao: string | null }>((de, ate) => supabase
        .from('erp_nfe_emitidas')
        .select('erp_receber_id, status, numero, danfe_url, xml_url, motivo_rejeicao')
        .eq('company_id', companyId)
        .not('erp_receber_id', 'is', null)
        .order('criado_em', { ascending: false })
        .order('id')
        .range(de, ate)),
      selecionarTodas<{ id: string; cliente_id: string | null; boleto_status: string | null; boleto_nosso_numero: string | null; boleto_linha_digitavel: string | null; boleto_codigo_barras: string | null; boleto_qr_code: string | null; boleto_url: string | null; conta_bancaria_id: string | null }>((de, ate) => supabase
        .from('erp_receber')
        .select('id, cliente_id, conta_bancaria_id, boleto_status, boleto_nosso_numero, boleto_linha_digitavel, boleto_codigo_barras, boleto_qr_code, boleto_url')
        .eq('company_id', companyId)
        .order('id')
        .range(de, ate)),
      listarProvidersBoleto(companyId),
      carregarRoteamentoBoleto(companyId),
      supabase
        .from('companies')
        .select('cnpj')
        .eq('id', companyId)
        .maybeSingle(),
    ]).then(async ([nfseRes, nfeRes, boletoRes, provRes, rotRes, compRes]) => {
      if (!alive) return
      const nfseMapNew: Record<string, 'autorizada' | 'processando' | 'rejeitada' | 'cancelada'> = {}
      const nfseDocMapNew: Record<string, { pdf?: string | null; xml?: string | null; notaId?: string }> = {}
      for (const row of nfseRes.data ?? []) {
        if (!row.erp_receber_id) continue
        if (nfseMapNew[row.erp_receber_id] === 'autorizada') continue
        nfseMapNew[row.erp_receber_id] = row.status
        if (row.status === 'autorizada') nfseDocMapNew[row.erp_receber_id] = { pdf: row.pdf_url, xml: row.xml_url, notaId: row.id }
      }
      setNfseMap(nfseMapNew)
      setNfseDocMap(nfseDocMapNew)

      // Rows ordenadas por criado_em desc → a 1ª autorizada encontrada é a MAIS RECENTE (SPEC item 2).
      const nfeMapNew: Record<string, 'autorizada' | 'processando' | 'rejeitada' | 'cancelada' | 'denegada'> = {}
      const nfeDocMapNew: Record<string, { danfe?: string | null; xml?: string | null; numero?: string | null; motivo?: string | null }> = {}
      for (const row of nfeRes.data ?? []) {
        if (!row.erp_receber_id) continue
        if (nfeMapNew[row.erp_receber_id] === 'autorizada') continue   // já travado na autorizada mais recente
        nfeMapNew[row.erp_receber_id] = row.status
        if (row.status === 'autorizada') {
          nfeDocMapNew[row.erp_receber_id] = { danfe: row.danfe_url, xml: row.xml_url, numero: row.numero }
        } else if ((row.status === 'rejeitada' || row.status === 'denegada') && !nfeDocMapNew[row.erp_receber_id]) {
          nfeDocMapNew[row.erp_receber_id] = { motivo: row.motivo_rejeicao }
        }
      }
      setNfeMap(nfeMapNew)
      setNfeDocMap(nfeDocMapNew)

      const boletoMapNew: Record<string, BoletoEstado> = {}
      const clienteIds = new Set<string>()
      type BoletoRow = {
        id: string; cliente_id: string | null
        boleto_status: string | null; boleto_nosso_numero: string | null
        boleto_linha_digitavel: string | null; boleto_codigo_barras: string | null
        boleto_qr_code: string | null
        boleto_url: string | null
      }
      const recebMap: Record<string, BoletoRow> = {}
      for (const row of (boletoRes.data ?? []) as BoletoRow[]) {
        recebMap[row.id] = row
        if (row.cliente_id) clienteIds.add(row.cliente_id)
        boletoMapNew[row.id] = {
          status: row.boleto_status,
          nossoNumero: row.boleto_nosso_numero,
          linhaDigitavel: row.boleto_linha_digitavel,
          codigoBarras: row.boleto_codigo_barras,
          qrCode: row.boleto_qr_code,
          url: row.boleto_url,
        }
      }
      setBoletoMap(boletoMapNew)
      if (alive) {
        const cm: Record<string, string | null> = {}
        for (const row of (boletoRes.data ?? [])) cm[row.id] = row.conta_bancaria_id
        setContaIdMap(cm); setRotBoleto(rotRes)
      }

      if (alive) { setProviders(provRes); setProvider(escolherProviderBoleto(companyId, provRes)) }
      if (alive) setEmpresaCnpj((compRes.data as { cnpj?: string | null } | null)?.cnpj ?? null)

      if (clienteIds.size > 0) {
        const { data: clis } = await supabase
          .from('erp_clientes')
          .select('id, cpf_cnpj, cnpj_cpf, razao_social, nome_fantasia, cep, logradouro, bairro, cidade, uf, whatsapp, celular, telefone')
          .in('id', Array.from(clienteIds))
        if (alive) {
          const ciMap: Record<string, ClienteContato> = {}
          for (const c of (clis ?? []) as Array<{
            id: string; cpf_cnpj: string | null; cnpj_cpf: string | null
            razao_social: string | null; nome_fantasia: string | null
            cep: string | null; logradouro: string | null; bairro: string | null
            cidade: string | null; uf: string | null
            whatsapp: string | null; celular: string | null; telefone: string | null
          }>) {
            ciMap[c.id] = {
              cpfCnpj: c.cpf_cnpj ?? c.cnpj_cpf ?? null,
              cep: c.cep, logradouro: c.logradouro, bairro: c.bairro,
              cidade: c.cidade, uf: c.uf,
              whatsapp: c.whatsapp, celular: c.celular, telefone: c.telefone,
              nome: c.razao_social ?? c.nome_fantasia,
            }
          }
          // monta por receber_id
          const porReceber: Record<string, ClienteContato> = {}
          for (const [recId, row] of Object.entries(recebMap)) {
            if (row.cliente_id && ciMap[row.cliente_id]) porReceber[recId] = ciMap[row.cliente_id]
          }
          setClientesMap(porReceber)
        }
      } else if (alive) {
        setClientesMap({})
      }
    })
    return () => { alive = false }
  }, [companyId, tipo, reloadKey])

  useEffect(() => {
    if (!companyId) return
    let alive = true
    setLoading(true)
    setErro(null)
    supabase
      .rpc('fn_ge_listagem_v2', {
        p_company_id: companyId,
        p_tipo: tipo,
        p_data_inicio: dataInicio,
        p_data_fim: dataFim,
        // Cards (RD-95 item 4): o status NÃO vai ao servidor — a lista do período vem completa (todos os
        // buckets) e o chip de status filtra só a LISTA, no cliente. Assim, selecionar um chip não muda o
        // significado dos cards (continuam medindo o período inteiro). `kpis` do servidor já ignora o status.
        p_status_filtros: null,
      })
      .then(({ data, error }) => {
        if (!alive) return
        setLoading(false)
        if (error) {
          setErro(erroAmigavel(error, 'carregar os lançamentos'))
          return
        }
        setData(data as Resposta)
        setPage(1)
        // SPEC receita antecipada (só receber): marca `antecipado` por id (fn_ge_listagem_v2 não traz) — leitura aditiva, RLS
        if (tipo === 'receber') {
          const ids = ((data as Resposta).resultados ?? []).map((r) => r.id)
          if (ids.length) {
            supabase.from('erp_receber').select('id').eq('company_id', companyId).eq('antecipado', true).in('id', ids)
              .then(({ data: ant }) => {
                if (!alive) return
                const s = new Set(((ant ?? []) as Array<{ id: string }>).map((x) => x.id))
                setData((prev) => (prev ? { ...prev, resultados: (prev.resultados ?? []).map((r) => ({ ...r, antecipado: s.has(r.id) })) } : prev))
              })
          }
        }
      })
    return () => {
      alive = false
    }
  }, [companyId, tipo, dataInicio, dataFim, reloadKey])

  // #584 · empty-state honesto: só investigamos "fora do período" quando o período PADRÃO (mês atual)
  // veio vazio e o usuário não aplicou nenhum filtro — assim não disparamos a consulta larga à toa.
  const semResultadoPeriodo = !!data && !data.sem_plano && (data.resultados?.length ?? 0) === 0
  const periodoPadraoMesAtual = periodoChoice === 'mes_atual'
  const semFiltrosUsuario =
    statusSel.length === 0 && !busca.trim() && !categoria && !soBloqueadas &&
    contasSel.size === 0 && !fPessoa.trim() && !fForma && !fValorMin.trim() && !fValorMax.trim()
  useEffect(() => {
    if (!companyId || !(semResultadoPeriodo && periodoPadraoMesAtual && semFiltrosUsuario)) {
      setForaPeriodo(null)
      return
    }
    let alive = true
    const ano = new Date().getFullYear()
    // Uma única chamada larga (janela ±5 anos) quando o mês atual está vazio: devolve os KPIs
    // (vencidos: qtd+valor) e o total de linhas do período amplo para a mensagem.
    supabase
      .rpc('fn_ge_listagem_v2', {
        p_company_id: companyId,
        p_tipo: tipo,
        p_data_inicio: `${ano - 5}-01-01`,
        p_data_fim: `${ano + 5}-12-31`,
        p_status_filtros: null,
      })
      .then(({ data: amplo, error }) => {
        if (!alive) return
        if (error || !amplo) { setForaPeriodo(null); return }
        const a = amplo as Resposta
        const totalFora = a.total_rows ?? a.resultados?.length ?? 0
        setForaPeriodo({
          vencidasQtd: a.kpis?.vencidos?.qtd ?? 0,
          vencidasValor: a.kpis?.vencidos?.valor ?? 0,
          totalFora,
        })
      })
    return () => { alive = false }
  }, [companyId, tipo, semResultadoPeriodo, periodoPadraoMesAtual, semFiltrosUsuario, reloadKey])

  // Ações do empty-state honesto (#584): reusam o fluxo ?status=vencido já existente (período largo até hoje).
  const verVencidas = () => {
    const ano = new Date().getFullYear()
    setStatusSel(['vencidos'])
    setPeriodoChoice('personalizado')
    setDataInicio(`${ano - 5}-01-01`)
    setDataFim(fimMesAtual())
    setPage(1)
  }

  const resultadosFiltrados = useMemo(() => {
    const base = data?.resultados ?? []
    const q = busca.trim().toLowerCase()
    const qn = norm(busca.trim())
    // RD-41 · busca por CPF/CNPJ: normaliza (só dígitos) p/ achar com ou sem pontuação.
    const qDigitos = busca.replace(/\D/g, '')
    const vMin = parseValorBR(fValorMin)
    const vMax = parseValorBR(fValorMax)
    const filtrado = base.filter((r) => {
      if (categoria === SEM_CATEGORIA) { if ((r.categoria ?? '').trim() !== '') return false }
      else if (categoria && r.categoria !== categoria) return false
      if (soBloqueadas && !(r.id in bloqueioMap)) return false   // #1672
      if (soAntecipados && !r.antecipado) return false   // SPEC receita antecipada
      // item 3 + 3b: filtro Conta (sentinel "— sem conta informada —" = linha sem conta bancária)
      if (contasSel.size > 0) {
        const ck = contaMap[r.id]?.trim() ? contaMap[r.id] : SEM_CONTA
        if (!contasSel.has(ck)) return false
      }
      // RD-41 · filtros por coluna (client-side)
      if (fPessoa.trim() && !norm(r.nome_pessoa ?? '').includes(norm(fPessoa.trim()))) return false
      if (fForma && r.forma_pagamento !== fForma) return false
      if (vMin != null && (r.valor_documento ?? 0) < vMin) return false
      if (vMax != null && (r.valor_documento ?? 0) > vMax) return false
      if (q) {
        // busca AMPLA (acento-insensitive): nome, descrição, nº do título, forma, categoria e valor;
        // + CPF/CNPJ do cadastro normalizado (só dígitos, ≥3) — acha com OU sem pontuação.
        const hay = norm(`${r.descricao} ${r.nome_pessoa ?? ''} ${r.numero_documento ?? ''} ${r.forma_pagamento ?? ''} ${rotuloCategoria(r.categoria)} ${fmtBRL(r.valor_documento)} ${r.valor_documento}`)
        const docDigitos = (r.documento ?? '').replace(/\D/g, '')
        const achouDoc = qDigitos.length >= 3 && docDigitos.includes(qDigitos)
        if (!hay.includes(qn) && !achouDoc) return false
      }
      return true
    })
    if (pagSort !== 'off') {   // item 1: ordena por data de pagamento (nulos por último)
      const dir = pagSort === 'asc' ? 1 : -1
      return [...filtrado].sort((a, b) => {
        const da = a.data_pagamento ?? ''
        const db = b.data_pagamento ?? ''
        if (!da && !db) return 0
        if (!da) return 1
        if (!db) return -1
        return da < db ? -dir : da > db ? dir : 0
      })
    }
    return filtrado
  }, [data, busca, categoria, nomeCategoria, contasSel, contaMap, pagSort, fPessoa, fForma, fValorMin, fValorMax, soBloqueadas, soAntecipados, bloqueioMap])

  // LISTA exibida = linhas filtradas (client) + o chip de status, aplicado AQUI no cliente (não no servidor).
  // Os cards usam `resultadosFiltrados` (sem o chip) → selecionar um chip filtra só a lista, nunca os cards (item 4).
  const resultadosExibidos = useMemo(() => {
    if (statusSel.length === 0) return resultadosFiltrados
    const sits = new Set(statusSel.map((s) => STATUS_SITUACAO[s]))
    return resultadosFiltrados.filter((r) => sits.has(r.situacao))
  }, [resultadosFiltrados, statusSel])

  // GE-CARDS-FILTRO (bug André): os KPIs do topo vinham do fn_ge_listagem_v2 (período inteiro, SEM os
  // filtros client-side de categoria/conta/busca/coluna) — enquanto a LISTA já era filtrada, então os
  // cards mostravam o total geral ("TOTAL · FILTRADO" com o número errado). Recalcula os cards a partir
  // das MESMAS linhas filtradas, com semântica idêntica à RPC: buckets por `situacao`
  // (vencido/hoje/a_vencer; pagos = pago+conciliado, valor = Σ COALESCE(NULLIF(valor_pago,0), valor));
  // total = Σ valor de todas as linhas filtradas. Filtro que zera → cards zeram (não o total geral).
  const kpisFiltrados = useMemo(() => {
    const rows = resultadosFiltrados
    // Cada card soma valorCardLinha do seu bucket; o Total é a SOMA dos cards (conferência visível) e a
    // contagem é de TODAS as linhas — valor e contagem do MESMO conjunto. 'pagos' = pago + conciliado.
    const bucket = (sit: Situacao | Situacao[]) => {
      const sits = Array.isArray(sit) ? sit : [sit]
      const rs = rows.filter((r) => sits.includes(r.situacao))
      return { valor: rs.reduce((s, r) => s + valorCardLinha(r), 0), qtd: rs.length }
    }
    const vencidos = bucket('vencido')
    const hoje = bucket('hoje')
    const avencer = bucket('a_vencer')
    const agendado = bucket('agendado')
    const remessa = bucket('incluido_remessa')
    const pagos = bucket(['pago', 'conciliado'])
    return {
      vencidos, hoje, avencer, agendado, remessa, pagos,
      total: vencidos.valor + hoje.valor + avencer.valor + agendado.valor + remessa.valor + pagos.valor,
      totalQtd: rows.length,
    }
  }, [resultadosFiltrados])

  // GAP PDCA (auditor_pdca_2): quando NÃO há filtro client-side, os cards devem vir do `kpis` do SERVIDOR
  // (calculado sobre TODAS as linhas do período, pré-LIMIT 5000) — senão, em empresa com >5000 títulos, o
  // recálculo a partir das 5000 linhas SUBCONTA (ex.: Total R$248.560,01 virava o somatório só das 5000).
  // O CHIP de status NÃO entra aqui (item 4): o `kpis` do servidor mede o período inteiro, independente do
  // status, então selecionar um chip não altera os cards — só a lista. Com filtro de categoria/conta/busca/
  // coluna ativo, mantém o kpisFiltrados (bug André), também sem o chip (resultadosFiltrados não tem status).
  const semFiltroClient = !busca.trim() && !categoria && contasSel.size === 0 && !fPessoa.trim()
    && !fForma && !fValorMin.trim() && !fValorMax.trim() && !soBloqueadas
  const cardsKpis = (semFiltroClient && data && !data.sem_plano)
    ? {
        vencidos: data.kpis.vencidos,
        hoje: data.kpis.hoje,
        avencer: data.kpis.avencer,
        agendado: data.kpis.agendado ?? { valor: 0, qtd: 0 },
        remessa: data.kpis.incluido_remessa ?? { valor: 0, qtd: 0 },
        pagos: data.kpis.pagos,
        total: data.kpis.total,
        totalQtd: data.total_rows ?? resultadosFiltrados.length,
      }
    : kpisFiltrados
  // Lista truncada no teto de 5000 do servidor: avisar (RD-98 pilar 1 — dado não some em silêncio).
  const totalReal = data?.total_rows ?? 0
  const listaTruncada = !!data && !data.sem_plano && totalReal > (data.resultados?.length ?? 0)

  const idsSelecionaveis = useMemo(
    () => resultadosExibidos.filter((r) => r.situacao !== 'pago').map((r) => r.id),
    [resultadosExibidos],
  )

  // Export (Pendência Jordana #3): descrição dos filtros ativos + KPIs do topo (ASCII-safe p/ PDF).
  const filtrosDesc = useMemo(() => {
    const statusMap: Record<string, string> = { todos: 'Todos', avencer: 'A vencer', vencidos: 'Vencidos', hoje: 'Hoje', pagos: labels.pagosLabel, conciliado: 'Conciliado', agendado: 'Agendado', incluido_remessa: 'Incluído na remessa' }
    const statusTxt = statusSel.length ? statusSel.map((s) => statusMap[s]).join(' + ') : 'Todos'
    const partes = [`Periodo ${fmtData(dataInicio)} a ${fmtData(dataFim)}`, `Status: ${statusTxt}`]
    if (categoria) partes.push(categoria === SEM_CATEGORIA ? 'Categoria: Sem categoria' : `Categoria: ${categoria}`)
    if (busca.trim()) partes.push(`Busca: "${busca.trim()}"`)
    if (fPessoa.trim()) partes.push(`${tipo === 'pagar' ? 'Fornecedor' : 'Cliente'}: ${fPessoa.trim()}`)
    if (fForma) partes.push(`Forma: ${fForma}`)
    if (fValorMin.trim()) partes.push(`Valor >= R$ ${fValorMin.trim()}`)
    if (fValorMax.trim()) partes.push(`Valor <= R$ ${fValorMax.trim()}`)
    if (contasSel.size > 0) partes.push(`Conta: ${Array.from(contasSel).join(', ')}`)
    return partes.join(' · ')
  }, [dataInicio, dataFim, statusSel, categoria, busca, fPessoa, fForma, fValorMin, fValorMax, contasSel, labels, tipo])

  const kpisExport = useMemo(() => data ? [
    { label: labels.vencidosLabel, valor: kpisFiltrados.vencidos.valor, qtd: kpisFiltrados.vencidos.qtd },
    { label: labels.hojeLabel, valor: kpisFiltrados.hoje.valor, qtd: kpisFiltrados.hoje.qtd },
    { label: 'A vencer', valor: kpisFiltrados.avencer.valor, qtd: kpisFiltrados.avencer.qtd },
    ...(tipo === 'pagar' ? [
      { label: 'Incluído na remessa', valor: kpisFiltrados.remessa.valor, qtd: kpisFiltrados.remessa.qtd },
      { label: 'Agendadas', valor: kpisFiltrados.agendado.valor, qtd: kpisFiltrados.agendado.qtd },
    ] : []),
    { label: labels.pagosLabel, valor: kpisFiltrados.pagos.valor, qtd: kpisFiltrados.pagos.qtd },
    { label: 'Total', valor: kpisFiltrados.total, qtd: kpisFiltrados.totalQtd },
  ] : [], [data, labels, kpisFiltrados, tipo])
  // Dois somatórios (Jordana/CEO): Total = Σ valor cheio ("quanto tem nas contas");
  // Pendente = Σ (valor − valor_pago) ("quanto ainda falta"), nunca negativo (clamp em 0).
  const { valorTotalSelecionados, valorPendenteSelecionados } = useMemo(() => {
    const sel = resultadosExibidos.filter((r) => selecionados.has(r.id))
    const total = sel.reduce((s, r) => s + (r.valor_documento ?? 0), 0)
    const pendente = sel.reduce((s, r) => s + Math.max(0, (r.valor_documento ?? 0) - (r.valor_pago ?? 0)), 0)
    return { valorTotalSelecionados: total, valorPendenteSelecionados: pendente }
  }, [resultadosExibidos, selecionados])

  function toggleSelecionado(id: string) {
    const ns = new Set(selecionados)
    if (ns.has(id)) ns.delete(id); else ns.add(id)
    setSelecionados(ns)
  }
  function toggleTodos() {
    if (selecionados.size === idsSelecionaveis.length && idsSelecionaveis.length > 0) {
      setSelecionados(new Set())
    } else {
      setSelecionados(new Set(idsSelecionaveis))
    }
  }
  function limparSelecao() { setSelecionados(new Set()) }

  useEffect(() => { setSelecionados(new Set()) }, [companyId, tipo, dataInicio, dataFim, statusSel, reloadKey])

  const totalPages = Math.max(1, Math.ceil(resultadosExibidos.length / pageSize))
  const pageSafe = Math.min(page, totalPages)
  const pageStart = (pageSafe - 1) * pageSize
  const pageItems = resultadosExibidos.slice(pageStart, pageStart + pageSize)

  const categoriasDistinct = useMemo(() => {
    const set = new Set<string>()
    ;(data?.resultados ?? []).forEach((r) => {
      if (r.categoria) set.add(r.categoria)
    })
    return Array.from(set).sort()
  }, [data])

  // RD-41 · formas de pagamento distintas (p/ o filtro por coluna)
  const formasDistinct = useMemo(() => {
    const set = new Set<string>()
    ;(data?.resultados ?? []).forEach((r) => { if (r.forma_pagamento) set.add(r.forma_pagamento) })
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'))
  }, [data])

  const filtrosColunaAtivos = (fPessoa.trim() ? 1 : 0) + (fValorMin.trim() ? 1 : 0) + (fValorMax.trim() ? 1 : 0) + (fForma ? 1 : 0)
  const limparFiltrosColuna = () => { setFPessoa(''); setFValorMin(''); setFValorMax(''); setFForma(''); setPage(1) }

  // #9991 fatia 3: "Mostrar todos" do aviso de deep-link — volta a lista à visão completa padrão
  // (mês atual, todos os status, sem categoria/busca) e tira os parâmetros da URL para o recorte não
  // voltar ao atualizar/navegar. Reaproveita os setters dos filtros já existentes; não toca em dados.
  const limparFiltroAviso = () => {
    setStatusSel([])
    setCategoria('')
    setBusca('')
    setPeriodoChoice('mes_atual')
    setDataInicio(inicioMesAtual())
    setDataFim(fimMesAtual())
    setPage(1)
    setFiltroAviso(null)
    if (typeof window !== 'undefined') {
      try {
        const limpa = new URL(window.location.href)
        for (const p of ['status', 'semcategoria', 'busca']) limpa.searchParams.delete(p)
        window.history.replaceState(null, '', limpa.pathname + limpa.search)
      } catch { /* history indisponível */ }
    }
  }

  // Camada1/Fatia2 item 3: busca a conta bancaria (texto) de cada linha carregada,
  // padrao aditivo (mesmo dos maps de nfse/boleto). Se a coluna nao existir (ex.
  // erp_receber), o erro e ignorado e o filtro simplesmente nao aparece.
  useEffect(() => {
    const ids = (data?.resultados ?? []).map((r) => r.id)
    if (ids.length === 0) { setContaMap({}); return }
    let alive = true
    ;(async () => {
      const tabela = tipo === 'pagar' ? 'erp_pagar' : 'erp_receber'
      const { data: rows, error } = await supabase.from(tabela).select('id, conta_bancaria').in('id', ids)
      if (!alive || error || !rows) { if (alive && error) setContaMap({}); return }
      const map: Record<string, string> = {}
      ;(rows as { id: string; conta_bancaria: string | null }[]).forEach((x) => {
        if (x.conta_bancaria && x.conta_bancaria.trim()) map[x.id] = x.conta_bancaria.trim()
      })
      setContaMap(map)
    })()
    return () => { alive = false }
  }, [data, tipo])

  // #1672: bloqueio de pagamento das linhas visíveis (consulta tolerante: sem a coluna, nada aparece bloqueado).
  useEffect(() => {
    if (tipo !== 'pagar') { setBloqueioMap({}); return }
    const ids = (data?.resultados ?? []).map((r) => r.id)
    if (ids.length === 0) { setBloqueioMap({}); return }
    let alive = true
    ;(async () => {
      const { data: rows, error } = await supabase.from('erp_pagar').select('id, bloqueado_motivo').eq('bloqueado', true).in('id', ids)
      if (!alive) return
      if (error || !rows) { setBloqueioMap({}); return }
      const map: Record<string, string> = {}
      ;(rows as { id: string; bloqueado_motivo: string | null }[]).forEach((x) => { map[x.id] = x.bloqueado_motivo ?? '' })
      setBloqueioMap(map)
    })()
    return () => { alive = false }
  }, [data, tipo, reloadKey])

  useEffect(() => {
    if (tipo !== 'pagar' || !companyId) { setEhMaster(false); return }
    let alive = true
    supabase.rpc('fn_pagar_usuario_master', { p_company_id: companyId }).then(({ data: m, error }) => { if (alive) setEhMaster(!error && m === true) })
    return () => { alive = false }
  }, [tipo, companyId])

  async function alternarBloqueio(r: Resultado) {
    const bloquear = !(r.id in bloqueioMap)
    setConfirmAcao({
      titulo: bloquear ? 'Bloquear pagamento' : 'Desbloquear pagamento',
      mensagem: `${bloquear ? 'Bloquear' : 'Desbloquear'} o pagamento de "${r.descricao}".`,
      perigo: bloquear,
      confirmLabel: bloquear ? 'Bloquear' : 'Desbloquear',
      motivoLabel: 'Motivo (fica no histórico)',
      motivoObrigatorio: true,
      placeholderMotivo: 'Ex.: aguardando conferência da nota',
      rotaAjuda,
      motivoChave: `financeiro.${tipo}.acao_motivo`,
      executar: async (motivo) => {
        const { data: j, error } = await supabase.rpc('fn_pagar_bloquear', { p_id: r.id, p_bloquear: bloquear, p_motivo: motivo })
        setConfirmAcao(null)
        if (error) { setAviso({ tipo: 'erro', texto: erroAmigavel(error, 'alterar o bloqueio') }); return }
        const res = j as { sucesso?: boolean; erro?: string } | null
        if (!res?.sucesso) { setAviso({ tipo: 'erro', texto: res?.erro ?? 'Não foi possível alterar o bloqueio.' }); return }
        setReloadKey((k) => k + 1)
      },
    })
  }

  // PR3b (Jordana #106/#38): busca as baixas dos títulos de receber visíveis e agrega por título em
  // { conc: soma das baixas conciliadas (com movimento_banco_id), agu: soma aguardando conciliação (sem) }.
  // Lê erp_receber_baixa sob RLS (mesmo padrão aditivo do contaMap). Só receber.
  useEffect(() => {
    if (tipo !== 'receber') { setBaixaMap({}); return }
    const ids = (data?.resultados ?? []).map((r) => r.id)
    if (ids.length === 0) { setBaixaMap({}); return }
    let alive = true
    ;(async () => {
      const { data: rows, error } = await supabase
        .from('erp_receber_baixa')
        .select('receber_id, valor, movimento_banco_id')
        .in('receber_id', ids)
        .is('deleted_at', null)
      if (!alive || error || !rows) { if (alive && error) setBaixaMap({}); return }
      const map: Record<string, { conc: number; agu: number }> = {}
      ;(rows as { receber_id: string; valor: number | null; movimento_banco_id: string | null }[]).forEach((x) => {
        const m = map[x.receber_id] ?? { conc: 0, agu: 0 }
        if (x.movimento_banco_id) m.conc += Number(x.valor) || 0
        else m.agu += Number(x.valor) || 0
        map[x.receber_id] = m
      })
      setBaixaMap(map)
    })()
    return () => { alive = false }
  }, [data, tipo])

  const contasDistinct = useMemo(() => {
    const reais = Array.from(new Set(Object.values(contaMap))).sort((a, b) => a.localeCompare(b, 'pt-BR'))
    // 3b: linhas sem conta informada? (resultados que não estão no contaMap) → oferece o chip sentinel
    const temSemConta = (data?.resultados ?? []).some((r) => !contaMap[r.id]?.trim())
    return temSemConta ? [...reais, SEM_CONTA] : reais
  }, [contaMap, data])

  function aplicarPeriodo(choice: PeriodoChoice) {
    setPeriodoChoice(choice)
    const ref = new Date()
    if (choice === 'mes_atual') {
      setDataInicio(toISO(new Date(ref.getFullYear(), ref.getMonth(), 1)))
      setDataFim(toISO(new Date(ref.getFullYear(), ref.getMonth() + 1, 0)))
    } else if (choice === 'mes_passado') {
      setDataInicio(toISO(new Date(ref.getFullYear(), ref.getMonth() - 1, 1)))
      setDataFim(toISO(new Date(ref.getFullYear(), ref.getMonth(), 0)))
    } else if (choice === 'ano_atual') {
      setDataInicio(toISO(new Date(ref.getFullYear(), 0, 1)))
      setDataFim(toISO(new Date(ref.getFullYear(), 11, 31)))
    }
  }


  // Excluir despesa/receita — via RPC fn_pagar_excluir/fn_receber_excluir. O backend só exige desconciliar se
  // há conciliação REAL (vínculo no banco); se o título só está baixado (pago), oferece cancelar a baixa e
  // excluir. Mensagem honesta do motivo real (RD-51). Auditoria em erp_lancamento_log.
  const excluir = async (r: Resultado) => {
    const rpc = tipo === 'pagar' ? 'fn_pagar_excluir' : 'fn_receber_excluir'

    const chamar = async (cancelarBaixa: boolean) => {
      const { data, error } = await supabase.rpc(rpc, { p_id: r.id, p_cancelar_baixa: cancelarBaixa })
      if (error) { setAviso({ tipo: 'erro', texto: erroAmigavel(error, 'excluir') }); return null }
      return data as { sucesso?: boolean; erro?: string; orientacao?: string } | null
    }

    const finalizar = (j: { sucesso?: boolean; erro?: string; orientacao?: string } | null) => {
      if (!j?.sucesso) {
        if (j?.erro === 'bloqueado_conciliado') {
          setAviso({ tipo: 'erro', texto:
            `Este lançamento está CONCILIADO com o banco.\n\n` +
            `Excluir agora deixaria um movimento bancário órfão.\n` +
            `${j.orientacao ?? 'Cancele a conciliação no inbox, depois volte aqui.'}` })
        } else if (j?.erro === 'bloqueado_boleto_ativo') {
          setAviso({ tipo: 'erro', texto:
            `Este título tem BOLETO EMITIDO no banco.\n\n` +
            `Se excluir, o banco continua cobrando um boleto de um título que não existe mais.\n` +
            `${j.orientacao ?? 'Cancele o boleto primeiro, depois exclua.'}` })
        } else {
          setAviso({ tipo: 'erro', texto: 'Não foi possível excluir: ' + (j?.orientacao ?? j?.erro ?? 'desconhecido') })
        }
        return
      }
      setReloadKey((k) => k + 1)
    }

    setConfirmAcao({
      titulo: 'Excluir lançamento',
      mensagem: `Excluir "${r.descricao}". Esta ação fica registrada no histórico (imutável).`,
      detalhe: `R$ ${(r.valor_documento).toFixed(2)} · venc ${fmtData(r.data_vencimento)}`,
      perigo: true,
      confirmLabel: 'Excluir',
      executar: async () => {
        const j = await chamar(false)
        if (j === null) { setConfirmAcao(null); return }
        // Só baixado (pago), sem conciliação: abre um 2º card pedindo confirmação de cancelar a baixa.
        if (!j?.sucesso && j?.erro === 'requer_cancelar_baixa') {
          setConfirmAcao({
            titulo: 'Cancelar baixa e excluir',
            mensagem: `${j.orientacao ?? 'Este lançamento está baixado (pago).'}\n\nA baixa será cancelada e o lançamento excluído (fica registrado no histórico).`,
            perigo: true,
            confirmLabel: 'Cancelar baixa e excluir',
            executar: async () => {
              const j2 = await chamar(true)
              setConfirmAcao(null)
              if (j2 !== null) finalizar(j2)
            },
          })
          return
        }
        setConfirmAcao(null)
        finalizar(j)
      },
    })
  }

  // Chamado #6732 (item 3) · evitar pagamento em duplicidade: ao cancelar o título, o boleto
  // registrado continua COBRÁVEL no banco (o título some, o boleto não). Depois de cancelar o
  // título, oferece cancelar o boleto vinculado pela API — mesma rota do botão "Cancelar boleto"
  // do BoletoActions (Sicoob/BB, #5404). Bancos sem rota de baixa (Sicredi/Bradesco) ou conta sem
  // roteamento só recebem o aviso para cancelar no internet banking. Sem gravar nada à força.
  const oferecerCancelarBoletoVinculado = async (r: Resultado) => {
    const bo = boletoMap[r.id]
    if (!bo || bo.status !== 'registrado') return   // sem boleto ativo: nada a cancelar
    const res = rotBoleto ? resolverProviderDaConta(rotBoleto, contaIdMap[r.id]) : null
    const prov = res && res.ok ? res.provider : null
    const ref = bo.nossoNumero ? ` ${bo.nossoNumero}` : ''
    if (prov && PROVIDERS_CANCELA_API.has(prov)) {
      const nome = NOME_BANCO[prov as BoletoProvider] ?? prov
      // RD-99/RD-58: ação de DINHEIRO confirma pelo card in-app (ConfirmAcaoModal), nunca pelo confirm()
      // nativo do navegador — coerente com o resto desta tela (cancelar/estornar/excluir) e usável no celular.
      setConfirmAcao({
        titulo: 'Cancelar boleto no banco',
        mensagem:
          `O título foi cancelado, mas o boleto${ref} continua REGISTRADO no ${nome} e ainda pode ser pago.\n\n`
          + 'Cancelar o boleto no banco agora, para evitar pagamento em duplicidade?',
        perigo: true,
        confirmLabel: 'Cancelar boleto',
        executar: async () => {
          setConfirmAcao(null)
          try {
            const { data: { session } } = await supabase.auth.getSession()
            const resp = await fetch(`/api/banco/${prov}/cancelar-boleto`, {
              method: 'POST',
              credentials: 'include',
              headers: { 'content-type': 'application/json', authorization: session ? `Bearer ${session.access_token}` : '' },
              body: JSON.stringify({ receber_id: r.id }),
            })
            const j = await resp.json().catch(() => ({}))
            if (!resp.ok || !j.ok) {
              setAviso({ tipo: 'erro', texto: `Título cancelado, mas não foi possível cancelar o boleto no banco: ${j.erro ?? `HTTP ${resp.status}`}. Cancele o boleto no internet banking.` })
              return
            }
            setAviso({ tipo: 'sucesso', texto: 'Título e boleto cancelados — o boleto não pode mais ser pago.' })
          } catch (e) {
            setAviso({ tipo: 'erro', texto: `Título cancelado, mas houve erro ao cancelar o boleto no banco (${(e as Error).message || 'rede'}). Cancele o boleto no internet banking.` })
          }
        },
      })
    } else {
      setAviso({ tipo: 'info', texto: `O título foi cancelado, mas o boleto${ref} continua registrado no banco e pode ser pago. Cancele o boleto no internet banking para evitar pagamento em duplicidade.` })
    }
  }

  // #6732 item 3 (baixa por outro meio): se a baixa QUITOU o título por completo, o boleto registrado
  // deixa de ter contrapartida e segue cobrável — mesmo risco do cancelamento. Só oferece quando o
  // saldo zera; baixa PARCIAL mantém o boleto para o restante. Relê o saldo no banco (não confia no
  // valor em memória, que é anterior à baixa).
  const aposBaixaOferecerCancelarBoleto = async (r: Resultado | null) => {
    if (!r || tipo !== 'receber') return
    const bo = boletoMap[r.id]
    if (!bo || bo.status !== 'registrado') return
    // erp_receber tem a coluna `valor` (não `valor_documento` — este é só o alias em memória do loader da lista).
    // O select errado respondia 400 (42703) e o erro era engolido → a oferta de cancelar o boleto nunca aparecia
    // no caminho pós-baixa, deixando risco de pagamento em duplicidade do boleto órfão. Não engolir o erro.
    const { data, error } = await supabase.from('erp_receber').select('valor, valor_pago').eq('id', r.id).maybeSingle()
    if (error || !data) {
      setAviso({ tipo: 'info', texto: `Não foi possível confirmar o saldo para oferecer o cancelamento do boleto${bo.nossoNumero ? ` (nº ${bo.nossoNumero})` : ''}. Se o título foi quitado, cancele o boleto no internet banking para evitar pagamento em duplicidade.` })
      return
    }
    const d = data as { valor?: number; valor_pago?: number }
    const saldo = Number(d.valor ?? 0) - Number(d.valor_pago ?? 0)
    if (saldo > 0.01) return   // baixa parcial: mantém o boleto para o saldo restante
    await oferecerCancelarBoletoVinculado(r)
  }

  // BUG #13b · cancelar título manualmente (defensivo): status='cancelado' com motivo + histórico.
  // Sai de inadimplentes na hora. Cobre título sem vínculo OMIE / falha de sync. Só recebíveis.
  const cancelarTitulo = async (r: Resultado) => {
    setConfirmAcao({
      titulo: 'Cancelar título',
      mensagem: `Cancelar o título "${r.descricao}". O título sai de inadimplentes (não é exclusão — fica como cancelado, recuperável).`,
      detalhe: `R$ ${r.valor_documento.toFixed(2)} · venc ${fmtData(r.data_vencimento)}`,
      perigo: true,
      confirmLabel: 'Cancelar título',
      motivoLabel: 'Motivo (fica no histórico)',
      rotaAjuda,
      motivoChave: `financeiro.${tipo}.acao_motivo`,
      executar: async (motivo) => {
        const { data, error } = await supabase.rpc('fn_receber_cancelar', { p_id: r.id, p_motivo: motivo || null })
        setConfirmAcao(null)
        if (error) { setAviso({ tipo: 'erro', texto: erroAmigavel(error, 'cancelar o título') }); return }
        const j = data as { sucesso?: boolean; erro?: string; ja_cancelado?: boolean } | null
        if (!j?.sucesso) { setAviso({ tipo: 'erro', texto: 'Não foi possível cancelar: ' + (j?.erro ?? 'desconhecido') }); return }
        await oferecerCancelarBoletoVinculado(r)   // #6732 item 3: evita pagamento duplicado do boleto vinculado
        setReloadKey((k) => k + 1)
      },
    })
  }

  // Chamado #6713 (Jordana): estornar o recebimento/pagamento para CORRIGIR o valor e lançar de novo —
  // sem excluir o título. Desfaz a baixa (volta para EM ABERTO) via RPC guardada (fn_receber_estornar_baixa /
  // fn_pagar_cancelar_pagamento): bloqueia se conciliado (avisa p/ desconciliar no inbox antes) e registra
  // quem/quando/motivo no histórico. Depois é só Editar o valor e Marcar recebido/pago de novo.
  const estornarBaixa = async (r: Resultado) => {
    const rpc = tipo === 'pagar' ? 'fn_pagar_cancelar_pagamento' : 'fn_receber_estornar_baixa'
    const acao = tipo === 'pagar' ? 'o pagamento' : 'o recebimento'
    const verbo = tipo === 'pagar' ? 'pagar' : 'receber'
    setConfirmAcao({
      titulo: `Estornar ${tipo === 'pagar' ? 'pagamento' : 'recebimento'}`,
      mensagem:
        `Estornar ${acao} de "${r.descricao}". A baixa é desfeita e o título volta para EM ABERTO. ` +
        `Depois você pode corrigir o valor (Editar) e ${verbo} de novo. ` +
        `O título NÃO é excluído e fica tudo registrado no histórico.`,
      detalhe: `R$ ${r.valor_documento.toFixed(2)} · venc ${fmtData(r.data_vencimento)}`,
      perigo: true,
      confirmLabel: 'Estornar',
      motivoLabel: 'Motivo (fica no histórico)',
      rotaAjuda,
      motivoChave: `financeiro.${tipo}.acao_motivo`,
      executar: async (motivo) => {
        const { data, error } = await supabase.rpc(rpc, { p_id: r.id, p_motivo: motivo || null })
        setConfirmAcao(null)
        if (error) { setAviso({ tipo: 'erro', texto: erroAmigavel(error, 'estornar') }); return }
        const j = data as { sucesso?: boolean; erro?: string; orientacao?: string; valor_estornado?: number } | null
        if (!j?.sucesso) {
          if (j?.erro === 'bloqueado_conciliado') {
            setAviso({ tipo: 'erro', texto:
              `Este lançamento está CONCILIADO com o banco.\n\n` +
              `Estornar agora deixaria um movimento bancário órfão.\n` +
              `${j.orientacao ?? 'Cancele a conciliação no inbox, depois volte aqui.'}` })
          } else {
            setAviso({ tipo: 'erro', texto: 'Não foi possível estornar: ' + (j?.orientacao ?? j?.erro ?? 'desconhecido') })
          }
          return
        }
        setReloadKey((k) => k + 1)
      },
    })
  }

  // SPEC receita antecipada (só receber): marcar vários (borderô) e desfazer a marca.
  const anteciparSelecionados = () => {
    const ids = Array.from(selecionados)
    if (!ids.length) return
    setConfirmAcao({
      titulo: 'Antecipar recebíveis',
      mensagem:
        `Marcar ${ids.length} título(s) como ANTECIPADOS no banco. Eles continuam "a vencer" (com o selo Antecipado) ` +
        `e na inadimplência; quando o crédito entrar no extrato, concilie como antecipação. ` +
        `Só vale para título aberto ou vencido, sem baixa.`,
      confirmLabel: 'Antecipar',
      motivoLabel: 'Observação (opcional)',
      rotaAjuda,
      motivoChave: 'financeiro.receber.acao_antecipar',
      executar: async (motivo) => {
        const { data, error } = await supabase.rpc('fn_receber_antecipar_marcar', {
          p_company_id: companyId, p_receber_ids: ids, p_data: null, p_conta_bancaria_id: null, p_obs: motivo || null })
        setConfirmAcao(null)
        if (error) { setAviso({ tipo: 'erro', texto: erroAmigavel(error, 'antecipar') }); return }
        const j = data as { ok?: boolean; marcados?: number; erros?: unknown[] } | null
        const nerr = Array.isArray(j?.erros) ? j!.erros!.length : 0
        setAviso({ tipo: nerr ? 'info' : 'sucesso',
          texto: `${j?.marcados ?? 0} título(s) marcados como antecipados.` + (nerr ? ` ${nerr} não puderam (só aberto/vencido, sem baixa).` : '') })
        limparSelecao(); setReloadKey((k) => k + 1)
      },
    })
  }
  const desmarcarAntecipacao = (r: Resultado) => {
    setConfirmAcao({
      titulo: 'Desfazer antecipação',
      mensagem: `Tirar a marca de antecipado de "${r.descricao}". Só funciona enquanto a antecipação não foi conciliada no banco; ` +
        `se já conciliou o crédito, desfaça a conciliação primeiro.`,
      detalhe: `R$ ${r.valor_documento.toFixed(2)} · venc ${fmtData(r.data_vencimento)}`,
      confirmLabel: 'Desfazer',
      rotaAjuda,
      executar: async () => {
        const { data, error } = await supabase.rpc('fn_receber_antecipar_desmarcar', { p_company_id: companyId, p_receber_ids: [r.id] })
        setConfirmAcao(null)
        if (error) { setAviso({ tipo: 'erro', texto: erroAmigavel(error, 'desfazer antecipação') }); return }
        const j = data as { ok?: boolean; erros?: unknown[] } | null
        if (Array.isArray(j?.erros) && j!.erros!.length) {
          setAviso({ tipo: 'erro', texto: 'A antecipação já foi conciliada no banco. Desfaça a conciliação primeiro (tela de Conciliação).' }); return }
        setReloadKey((k) => k + 1)
      },
    })
  }

  // Deep-link do Fluxo de Caixa: quando ?abrir chegou e a lista (período largo) já carregou, localiza o
  // título por id e abre a ficha — ou dispara a exclusão rastreável se veio ?excluir=1. Uma vez só.
  useEffect(() => {
    if (!abrirId) return
    const alvo = (data?.resultados ?? []).find((r) => r.id === abrirId)
    if (!alvo) return
    setAbrirId(null)
    if (abrirAcao === 'excluir') void excluir(alvo)
    else setEditandoItem(alvo)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abrirId, abrirAcao, data])

  // Edição em massa (Jordana #6) · aplica o MESMO valor do CAMPO escolhido a N selecionados. Reusa a RPC
  // do domínio (whitelist + pula pagos p/ valor/vencimento + RLS + log — RD-55/RD-57).
  const campoMassaDef = CAMPOS_MASSA.find((c) => c.v === massaCampo) ?? CAMPOS_MASSA[0]
  const massaValorValido = campoMassaDef.tipo === 'num'
    ? parseFloat((massaNovoValor || '').replace(',', '.')) > 0
    : (massaNovoValor || '').trim() !== ''
  const aplicarAlterarValorMassa = async () => {
    if (!massaValorValido) { setAviso({ tipo: 'erro', texto: 'Informe o novo valor.' }); return }
    const raw = (massaNovoValor || '').trim()
    const val = campoMassaDef.tipo === 'num' ? String(parseFloat(raw.replace(',', '.'))) : raw
    setMassaBusy(true)
    const rpc = tipo === 'pagar' ? 'fn_pagar_editar_massa' : 'fn_receber_editar_massa'
    const { data, error } = await supabase.rpc(rpc, {
      p_ids: Array.from(selecionados), p_campos: { [massaCampo]: val },
    })
    setMassaBusy(false)
    if (error) { setAviso({ tipo: 'erro', texto: erroAmigavel(error, 'alterar os títulos') }); return }
    const j = data as { sucesso?: boolean; erro?: string; alterados?: number; pulados_pago?: number; falhas?: number } | null
    if (j?.sucesso === false) { setAviso({ tipo: 'erro', texto: 'Não foi possível: ' + (j?.erro ?? 'campo não permitido') }); return }
    const extra = [
      j?.pulados_pago ? `${j.pulados_pago} paga(s) puladas` : '',
      j?.falhas ? `${j.falhas} falha(s)` : '',
    ].filter(Boolean)
    setMassaMsg(`ALTEROU ${j?.alterados ?? 0} · ${campoMassaDef.l}${extra.length ? ' · ' + extra.join(' · ') : ''}`)
    setMassaValorAberto(false); setMassaNovoValor('')
    limparSelecao(); setReloadKey((k) => k + 1)
    setTimeout(() => setMassaMsg(null), 6000)
  }

  // Exclusão em massa · soft-delete. Reusa a RPC do domínio → bloqueia pago/conciliado
  // (e, no receber, boleto ativo) + log.
  const aplicarExcluirMassa = async () => {
    setMassaBusy(true)
    const rpc = tipo === 'pagar' ? 'fn_pagar_excluir_massa' : 'fn_receber_excluir_massa'
    const { data, error } = await supabase.rpc(rpc, { p_ids: Array.from(selecionados) })
    setMassaBusy(false)
    if (error) { setAviso({ tipo: 'erro', texto: erroAmigavel(error, 'excluir os títulos') }); return }
    const j = data as {
      sucesso?: boolean; erro?: string
      excluidos?: number; ignoradas_pago_conciliado?: number; ignoradas_boleto_ativo?: number
      ja_excluidas?: number; outras_falhas?: number
    } | null
    if (j?.sucesso === false) { setAviso({ tipo: 'erro', texto: 'Não foi possível excluir: ' + (j?.erro ?? 'desconhecido') }); return }
    setMassaExcluirAberto(false)

    const excluidos = j?.excluidos ?? 0
    // Placar completo (não engolir nada): boleto ativo, pago/conciliado, já excluída, outras falhas.
    const ignoradas = [
      j?.ignoradas_boleto_ativo ? `${j.ignoradas_boleto_ativo} com boleto ativo` : '',
      j?.ignoradas_pago_conciliado ? `${j.ignoradas_pago_conciliado} paga(s)/conciliada(s)` : '',
      j?.ja_excluidas ? `${j.ja_excluidas} já excluída(s)` : '',
      j?.outras_falhas ? `${j.outras_falhas} com falha` : '',
    ].filter(Boolean)

    // RD-58 · a tela NÃO pode dar a impressão de que "nada aconteceu". Quando NADA é
    // excluído (tudo bloqueado por boleto ativo / pago / conciliado), a lista não muda e um
    // toast no canto passa batido → o operador acha que quebrou. Então avisamos de forma
    // inequívoca (alert, igual à exclusão unitária) explicando o porquê, e MANTEMOS a seleção
    // pra o operador tratar (cancelar boleto/baixa) e tentar de novo — nada mudou no banco.
    if (excluidos === 0) {
      const motivo = j?.ignoradas_boleto_ativo
        ? 'Cancele o boleto no banco antes de excluir esses títulos.'
        : (j?.ignoradas_pago_conciliado ? 'Contas pagas/conciliadas precisam ser tratadas antes de excluir.' : '')
      setAviso({ tipo: 'erro', texto:
        `Nenhuma conta foi excluída.` +
        (ignoradas.length ? `\n\nBloqueadas: ${ignoradas.join(' · ')}.` : '') +
        (motivo ? `\n\n${motivo}` : '') })
      return
    }

    // Algo foi excluído: resumo em toast + refresh (o reloadKey também limpa a seleção).
    setMassaMsg(`EXCLUIU ${excluidos}${ignoradas.length ? ' · ' + ignoradas.join(' · ') + ' ignorada(s)' : ''}`)
    setReloadKey((k) => k + 1)
    setTimeout(() => setMassaMsg(null), 6000)
  }

  // Duplicar via RPC fn_lancamento_duplicar — grava origem + novo em log.
  const duplicar = async (r: Resultado) => {
    const { data, error } = await supabase.rpc('fn_lancamento_duplicar', {
      p_tipo: tipo, p_id: r.id,
    })
    if (error) { setAviso({ tipo: 'erro', texto: erroAmigavel(error, 'duplicar') }); return }
    const j = data as { sucesso?: boolean; erro?: string } | null
    if (!j?.sucesso) { setAviso({ tipo: 'erro', texto: 'Não foi possível duplicar: ' + (j?.erro ?? 'desconhecido') }); return }
    setReloadKey((k) => k + 1)
  }

  const sincronizarLiquidacao = async () => {
    if (sincLiqBusy) return
    setSincLiqBusy(true)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const r = await fetch('/api/boleto/sync-liquidacao', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'content-type': 'application/json',
          authorization: session ? `Bearer ${session.access_token}` : '',
        },
        body: JSON.stringify({ company_id: companyId }),
      })
      const j = await r.json()
      if (!j.ok) { setAviso({ tipo: 'erro', texto: j.erro || 'Não foi possível sincronizar as liquidações.' }); return }
      const q = Number(j.liquidados ?? 0)
      const c = Number(j.consultados ?? 0)
      const partes: string[] = []
      partes.push(q === 0 ? 'Nenhum boleto ALTEROU (nada pago desde a ultima sincronizacao).' : `${q} boleto(s) ALTEROU para liquidado.`)
      if (c > 0) partes.push(`${c} consultado(s).`)
      if (Array.isArray(j.erros) && j.erros.length > 0) partes.push(`${j.erros.length} com erro.`)
      setAviso({ tipo: 'sucesso', texto: partes.join(' ') })
      setReloadKey((k) => k + 1)
    } catch (e) {
      setAviso({ tipo: 'erro', texto: erroAmigavel(e, 'sincronizar as liquidações') })
    } finally {
      setSincLiqBusy(false)
    }
  }

  return (
    <Wrapper>
      <AvisoBox aviso={aviso} onFechar={() => setAviso(null)} />
      <ConfirmAcaoModal acao={confirmAcao} onFechar={() => setConfirmAcao(null)} />
      {filtroAviso && (
        <div
          role="status"
          style={{
            display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
            background: '#FBF3E2', border: '1px solid #E4C66B', color: '#5A3E12',
            borderRadius: 8, padding: '8px 12px', marginBottom: 12, fontSize: 13,
          }}>
          <span>🔎 Filtrando por <b>{filtroAviso}</b> — você chegou aqui por um aviso. A lista mostra só esses itens.</span>
          <button
            type="button"
            onClick={limparFiltroAviso}
            style={{
              marginLeft: 'auto', background: '#fff', color: '#7A4B12', border: '1px solid var(--ps-destaque,#C8941A)',
              borderRadius: 6, padding: '5px 12px', fontSize: 12, fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap',
            }}>
            Mostrar todos
          </button>
        </div>
      )}
      <Header
        labels={labels}
        tipo={tipo}
        onHistorico={() => setHistoricoGlobalAberto(true)}
        onNovo={() => setCriandoNovo(true)}
        acaoExtra={
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <Link
              href="/dashboard/importar-universal"
              title="Importar receitas e despesas em massa por planilha (migração/implantação)"
              style={{
                background: 'transparent', color: 'var(--ps-estrutura,#3D2314)', border: '1px solid var(--ps-destaque,#C8941A)',
                padding: '7px 12px', borderRadius: 6, fontSize: 12, fontWeight: 700,
                textDecoration: 'none', whiteSpace: 'nowrap',
              }}>
              📥 Importar em massa
            </Link>
            <AjudaCampo chave={`financeiro.${tipo}.acao_importar`} />
            <span style={{ display: 'inline-flex', alignItems: 'center' }}>
              <ExportarListaButton
                companyId={companyId}
                tipo={tipo}
                titulo={labels.titulo}
                filtros={filtrosDesc}
                kpis={kpisExport}
                linhas={resultadosExibidos}
              />
              <AjudaCampo chave={`financeiro.${tipo}.acao_exportar`} />
            </span>
            {/* #3281: período longo sem esperar na tela — o Excel chega em Meus relatórios */}
            <GerarSegundoPlanoButton
              companyId={companyId}
              tipo={tipo === 'pagar' ? 'financeiro_pagar' : 'financeiro_receber'}
              dataInicio={dataInicio}
              dataFim={dataFim}
              chaveAjuda={tipo === 'pagar' ? 'relatorio.segundo_plano.pagar' : 'relatorio.segundo_plano.receber'}
            />
          </div>
        }
      />

      {/* #88: com mais de um banco configurado para boleto, a operadora escolhe em qual emitir. */}
      {tipo === 'receber' && providers.length > 1 && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 8, marginBottom: 8, fontSize: 12, color: 'var(--ps-estrutura,#3D2314)' }}>
          <label htmlFor="boleto-banco" style={{ fontWeight: 600 }}>Emitir boleto pelo banco:</label>
          <select id="boleto-banco" data-testid="boleto-banco" value={provider ?? ''}
            onChange={(e) => { const p = e.target.value as BoletoProvider; setProvider(p); lembrarProviderBoleto(companyId, p) }}
            style={{ padding: '5px 8px', borderRadius: 6, border: '1px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 20%, transparent)', fontSize: 12, background: '#fff' }}>
            {providers.map((p) => <option key={p} value={p}>{NOME_BANCO[p]}</option>)}
          </select>
          <AjudaCampo chave="financeiro.receber.ctrl_boleto_banco" />
        </div>
      )}

      {/* #297: sincroniza a EMPRESA inteira (todos os bancos com consulta) — não depende do banco escolhido
          no seletor de emissão. Aparece quando há banco de boleto com consulta de liquidação (Sicoob/Sicredi/Bradesco). */}
      {tipo === 'receber' && providers.some((p) => ['sicoob', 'sicredi', 'bradesco', 'bb'].includes(p)) && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginBottom: 8 }}>
          <button
            type="button"
            onClick={sincronizarLiquidacao}
            disabled={sincLiqBusy}
            title="Consulta os bancos (Sicoob, Sicredi, Bradesco) e marca como liquidados os boletos já pagos da empresa"
            style={{
              background: sincLiqBusy ? 'color-mix(in srgb, var(--ps-destaque,#C8941A) 40%, transparent)' : 'var(--ps-destaque,#C8941A)',
              color: 'var(--ps-estrutura,#3D2314)', border: 'none', padding: '6px 12px',
              borderRadius: 6, fontSize: 12, fontWeight: 700,
              cursor: sincLiqBusy ? 'wait' : 'pointer', whiteSpace: 'nowrap',
            }}>
            {sincLiqBusy ? 'Sincronizando…' : '↻ Sincronizar liquidação'}
          </button>
          <AjudaCampo chave="financeiro.receber.ctrl_sincronizar_liquidacao" alinhar="fim" />
        </div>
      )}

      {/* KPIs · sticky topo · padrao ContaAzul (Vencidos, Hoje, A vencer, Pagos/Recebidos, Total) */}
      <div
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 10,
          background: '#FAF7F2',
          padding: '8px 0',
          marginBottom: 20,
        }}
      >
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
            gap: 12,
            overflowX: 'auto',
          }}
        >
          <KpiCard
            titulo={labels.vencidosLabel}
            valor={cardsKpis.vencidos.valor}
            qtd={cardsKpis.vencidos.qtd}
            cor="#DC2626"
            destaque={cardsKpis.vencidos.qtd > 0}
            ativo={statusSel.includes('vencidos')}
            onClick={() => toggleStatus('vencidos')}
            chave={`financeiro.${tipo}.kpi_vencidos`}
          />
          <KpiCard
            titulo={labels.hojeLabel}
            valor={cardsKpis.hoje.valor}
            qtd={cardsKpis.hoje.qtd}
            cor="var(--ps-destaque,#C8941A)"
            ativo={statusSel.includes('hoje')}
            onClick={() => toggleStatus('hoje')}
            chave={`financeiro.${tipo}.kpi_hoje`}
          />
          <KpiCard
            titulo="A vencer"
            valor={cardsKpis.avencer.valor}
            qtd={cardsKpis.avencer.qtd}
            cor="var(--ps-estrutura,#3D2314)"
            ativo={statusSel.includes('avencer')}
            onClick={() => toggleStatus('avencer')}
            chave={`financeiro.${tipo}.kpi_avencer`}
          />
          {tipo === 'pagar' && cardsKpis.remessa.qtd > 0 && (
            <KpiCard
              titulo="Incluído na remessa"
              valor={cardsKpis.remessa.valor}
              qtd={cardsKpis.remessa.qtd}
              cor="#4F46E5"
              ativo={statusSel.includes('incluido_remessa')}
              onClick={() => toggleStatus('incluido_remessa')}
              chave={`financeiro.${tipo}.kpi_remessa`}
            />
          )}
          {tipo === 'pagar' && cardsKpis.agendado.qtd > 0 && (
            <KpiCard
              titulo="Agendadas"
              valor={cardsKpis.agendado.valor}
              qtd={cardsKpis.agendado.qtd}
              cor="#2F5AA8"
              ativo={statusSel.includes('agendado')}
              onClick={() => toggleStatus('agendado')}
              chave={`financeiro.${tipo}.kpi_agendado`}
            />
          )}
          <KpiCard
            titulo={labels.pagosLabel}
            valor={cardsKpis.pagos.valor}
            qtd={cardsKpis.pagos.qtd}
            cor="#16A34A"
            ativo={statusAtivo(['pagos', 'conciliado'])}
            onClick={() => toggleBuckets(['pagos', 'conciliado'])}
            chave={`financeiro.${tipo}.kpi_pagos`}
          />
          <KpiCard
            titulo="Total"
            valor={cardsKpis.total}
            qtd={cardsKpis.totalQtd}
            cor="var(--ps-estrutura,#3D2314)"
            ativo={statusSel.length === 0}
            onClick={() => setStatusSel([])}
            chave={`financeiro.${tipo}.kpi_total`}
          />
        </div>
      </div>

      {listaTruncada && (
        <div
          role="status"
          style={{
            background: '#FDF6E3',
            border: '0.5px solid #E6CE8F',
            borderRadius: 12,
            padding: '10px 16px',
            marginBottom: 16,
            fontSize: 13,
            color: '#7A5A12',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <span aria-hidden="true">ℹ️</span>
          <span>
            Este período tem <b>{totalReal.toLocaleString('pt-BR')}</b> lançamentos; a lista mostra os
            primeiros <b>{(data?.resultados?.length ?? 0).toLocaleString('pt-BR')}</b>. Os indicadores
            no topo já consideram <b>todos</b> — para navegar o restante na lista, estreite o período ou
            use a busca e os filtros.
          </span>
        </div>
      )}

      {/* Filtros */}
      <div
        style={{
          background: '#FFFFFF',
          border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 12%, transparent)',
          borderRadius: 12,
          padding: '16px 20px',
          marginBottom: 16,
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
          gap: 12,
        }}
      >
        <Campo label="Período" ajuda={`financeiro.${tipo}.filtro_periodo`}>
          <select value={periodoChoice} onChange={(e) => aplicarPeriodo(e.target.value as PeriodoChoice)} style={inputStyle}>
            <option value="mes_atual">Mês atual ({MESES[hoje.getMonth()]})</option>
            <option value="mes_passado">Mês passado</option>
            <option value="ano_atual">Este ano</option>
            <option value="personalizado">Personalizado</option>
          </select>
        </Campo>

        {periodoChoice === 'personalizado' && (
          <>
            <Campo label="Data início" ajuda={`financeiro.${tipo}.filtro_data_inicio`}>
              <input
                type="date"
                value={dataInicio}
                onChange={(e) => setDataInicio(e.target.value)}
                style={inputStyle}
              />
            </Campo>
            <Campo label="Data fim" ajuda={`financeiro.${tipo}.filtro_data_fim`}>
              <input
                type="date"
                value={dataFim}
                onChange={(e) => setDataFim(e.target.value)}
                style={inputStyle}
              />
            </Campo>
          </>
        )}

        <Campo label="Status (múltiplo)" ajuda={`financeiro.${tipo}.filtro_status`}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            {/* Vocabulário da Jordana (RD-41): Aberto = A vencer + Hoje (não pago, não vencido). Multi-select preservado.
                'Incluído na remessa' e 'Agendado' vêm da remessa (só a pagar) — na lista como os demais, sem 2ª classe. */}
            {(([
              ['aberto', 'Aberto', ['avencer', 'hoje']],
              ['vencido', 'Vencido', ['vencidos']],
              ...(tipo === 'pagar'
                ? [['incluido_remessa', 'Incluído na remessa', ['incluido_remessa']], ['agendado', 'Agendado', ['agendado']]] as [string, string, StatusOpt[]][]
                : []),
              ['pago', labels.pagosLabel, ['pagos', 'conciliado']],
              ['conciliado', 'Conciliado', ['conciliado']],
              ['pago_sem_conciliar', `${labels.pagosLabel} sem conciliar`, ['pagos']],
            ]) as [string, string, StatusOpt[]][]).map(([key, l, buckets]) => {
              const on = buckets.every((b) => statusSel.includes(b))
              const toggle = () => {
                setStatusSel((arr) => (on ? arr.filter((x) => !buckets.includes(x)) : Array.from(new Set([...arr, ...buckets]))))
                setPage(1)
              }
              return (
                <button key={key} type="button" data-testid={`status-chip-${key}`} onClick={toggle}
                  style={{ padding: '6px 10px', borderRadius: 999, fontSize: 12, fontWeight: 600, cursor: 'pointer',
                    border: `0.5px solid ${on ? 'var(--ps-destaque,#C8941A)' : 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 20%, transparent)'}`,
                    background: on ? 'color-mix(in srgb, var(--ps-destaque,#C8941A) 15%, transparent)' : '#fff', color: on ? '#8A5A0B' : 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 70%, transparent)' }}>
                  {on ? '✓ ' : ''}{l}
                </button>
              )
            })}
            {tipo === 'pagar' && (
              <button type="button" data-testid="status-chip-bloqueada" onClick={() => { setSoBloqueadas((v) => !v); setPage(1) }}
                style={{ padding: '6px 10px', borderRadius: 999, fontSize: 12, fontWeight: 600, cursor: 'pointer',
                  border: `0.5px solid ${soBloqueadas ? '#DC2626' : 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 20%, transparent)'}`,
                  background: soBloqueadas ? '#FEE2E2' : '#fff', color: soBloqueadas ? '#991B1B' : 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 70%, transparent)' }}>
                {soBloqueadas ? '✓ ' : ''}🔒 Bloqueadas
              </button>
            )}
            {tipo === 'receber' && (
              <button type="button" data-testid="status-chip-antecipado" onClick={() => { setSoAntecipados((v) => !v); setPage(1) }}
                style={{ padding: '6px 10px', borderRadius: 999, fontSize: 12, fontWeight: 600, cursor: 'pointer',
                  border: `0.5px solid ${soAntecipados ? '#C8941A' : 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 20%, transparent)'}`,
                  background: soAntecipados ? 'color-mix(in srgb, var(--ps-destaque,#C8941A) 15%, transparent)' : '#fff', color: soAntecipados ? '#8A5A0B' : 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 70%, transparent)' }}>
                {soAntecipados ? '✓ ' : ''}Antecipado<AjudaCampo chave="financeiro.receber.filtro_antecipado" />
              </button>
            )}
            {statusSel.length > 0
              ? <button type="button" onClick={() => { setStatusSel([]); setPage(1) }} style={{ padding: '6px 8px', borderRadius: 6, fontSize: 11.5, cursor: 'pointer', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 20%, transparent)', background: 'transparent', color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 60%, transparent)' }}>limpar</button>
              : <span style={{ fontSize: 11.5, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 45%, transparent)' }}>Todos</span>}
          </div>
        </Campo>

        <Campo label="Categoria" ajuda={`financeiro.${tipo}.filtro_categoria`}>
          <select value={categoria} onChange={(e) => { setCategoria(e.target.value); setPage(1) }} style={inputStyle}>
            <option value="">Todas</option>
            <option value={SEM_CATEGORIA}>Sem categoria (classificar p/ o DRE)</option>
            {categoriasDistinct.map((c) => (
              <option key={c} value={c}>{rotuloCategoria(c)}</option>
            ))}
          </select>
        </Campo>

        <Campo label="Buscar" ajuda={`financeiro.${tipo}.filtro_busca`}>
          <input
            value={busca}
            onChange={(e) => { setBusca(e.target.value); setPage(1) }}
            placeholder="Buscar por nome, CPF/CNPJ, descrição, documento ou valor"
            style={inputStyle}
          />
        </Campo>
      </div>

      {/* RD-41 · Filtros por coluna (recolhível · chips do que está ativo · limpar). Mobile-first. */}
      <div style={{ marginBottom: 12 }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <button type="button" onClick={() => setFiltrosAbertos((v) => !v)}
            style={{ background: filtrosColunaAtivos ? 'var(--ps-estrutura,#3D2314)' : '#FAF7F2', color: filtrosColunaAtivos ? '#FAF7F2' : 'var(--ps-estrutura,#3D2314)', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 20%, transparent)', padding: '6px 14px', borderRadius: 8, fontSize: 12, fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            {filtrosAbertos ? '▾' : '▸'} Filtros{filtrosColunaAtivos ? ` · ${filtrosColunaAtivos}` : ''}
          </button>
          {filtrosColunaAtivos > 0 && (
            <>
              {fPessoa.trim() && <FiltroChip label={`${tipo === 'pagar' ? 'Fornecedor' : 'Cliente'}: ${fPessoa.trim()}`} onX={() => { setFPessoa(''); setPage(1) }} />}
              {fForma && <FiltroChip label={`Forma: ${fForma}`} onX={() => { setFForma(''); setPage(1) }} />}
              {fValorMin.trim() && <FiltroChip label={`≥ R$ ${fValorMin.trim()}`} onX={() => { setFValorMin(''); setPage(1) }} />}
              {fValorMax.trim() && <FiltroChip label={`≤ R$ ${fValorMax.trim()}`} onX={() => { setFValorMax(''); setPage(1) }} />}
              <button type="button" onClick={limparFiltrosColuna} style={{ background: 'transparent', color: '#A32D2D', border: 'none', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>limpar filtros</button>
            </>
          )}
        </div>
        {filtrosAbertos && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10, marginTop: 10, padding: 12, background: '#FAF7F2', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 15%, transparent)', borderRadius: 10 }}>
            <Campo label={tipo === 'pagar' ? 'Fornecedor' : 'Cliente'} ajuda={`financeiro.${tipo}.filtro_pessoa`}>
              <input value={fPessoa} onChange={(e) => { setFPessoa(e.target.value); setPage(1) }} placeholder={`Nome do ${tipo === 'pagar' ? 'fornecedor' : 'cliente'}`} style={inputStyle} />
            </Campo>
            <Campo label="Forma de pagamento" ajuda={`financeiro.${tipo}.filtro_forma`}>
              <select value={fForma} onChange={(e) => { setFForma(e.target.value); setPage(1) }} style={inputStyle}>
                <option value="">Todas</option>
                {formasDistinct.map((f) => <option key={f} value={f}>{f}</option>)}
              </select>
            </Campo>
            <Campo label="Valor mín (R$)" ajuda={`financeiro.${tipo}.filtro_valor_min`}>
              <input value={fValorMin} onChange={(e) => { setFValorMin(e.target.value); setPage(1) }} inputMode="decimal" placeholder="0,00" style={inputStyle} />
            </Campo>
            <Campo label="Valor máx (R$)" ajuda={`financeiro.${tipo}.filtro_valor_max`}>
              <input value={fValorMax} onChange={(e) => { setFValorMax(e.target.value); setPage(1) }} inputMode="decimal" placeholder="0,00" style={inputStyle} />
            </Campo>
          </div>
        )}
      </div>

      {/* Camada1/Fatia2 item 3: filtro Conta = multi-select com chips (só aparece se houver contas) */}
      {contasDistinct.length > 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
          <span style={{ fontSize: 11, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)', textTransform: 'uppercase', letterSpacing: 0.5, marginRight: 4 }}>Conta:<AjudaCampo chave={`financeiro.${tipo}.filtro_conta`} /></span>
          {contasDistinct.map((c) => {
            const on = contasSel.has(c)
            return (
              <button
                key={c}
                type="button"
                onClick={() => {
                  const ns = new Set(contasSel)
                  if (ns.has(c)) ns.delete(c); else ns.add(c)
                  setContasSel(ns); setPage(1)
                }}
                style={{
                  background: on ? 'var(--ps-estrutura,#3D2314)' : '#FAF7F2', color: on ? '#FAF7F2' : 'var(--ps-estrutura,#3D2314)',
                  border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 20%, transparent)', padding: '4px 12px', borderRadius: 16,
                  fontSize: 12, fontWeight: 600, cursor: 'pointer',
                }}
              >{on ? '✓ ' : ''}{c}</button>
            )
          })}
          {contasSel.size > 0 && (
            <button
              type="button"
              onClick={() => { setContasSel(new Set()); setPage(1) }}
              style={{ background: 'transparent', color: '#A32D2D', border: 'none', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}
            >limpar</button>
          )}
        </div>
      )}

      {/* Erro */}
      {erro && (
        <div
          style={{
            background: '#FCEBEB',
            color: '#A32D2D',
            padding: '10px 14px',
            borderRadius: 6,
            marginBottom: 12,
            fontSize: 13,
          }}
        >
          {erro}
        </div>
      )}

      {/* Tabela / Cards */}
      <div
        style={{
          background: '#FFFFFF',
          border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 12%, transparent)',
          borderRadius: 12,
          overflow: 'hidden',
        }}
      >
        {loading ? (
          <div style={{ padding: 32, textAlign: 'center', color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)', fontSize: 13 }}>
            Carregando...
          </div>
        ) : pageItems.length === 0 ? (
          <EmptyState
            labels={labels}
            foraPeriodo={foraPeriodo}
            filtrosOcultaram={(data?.resultados?.length ?? 0) > 0}
            onVerVencidas={verVencidas}
            onAmpliarPeriodo={() => aplicarPeriodo('ano_atual')}
            onNovo={() => setCriandoNovo(true)}
          />
        ) : (
          <>
            {selecionados.size > 0 && (
              <div style={{
                position: 'sticky', top: 0, zIndex: 5,
                background: 'var(--ps-estrutura,#3D2314)', color: '#FAF7F2',
                padding: '12px 16px', borderRadius: '12px 12px 0 0',
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                gap: 12, flexWrap: 'wrap', marginBottom: -1,
              }}>
                <div style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  ✅ <strong>{selecionados.size}</strong> selecionado{selecionados.size !== 1 ? 's' : ''}
                  <span style={{ opacity: 0.5 }}>·</span>
                  <span>Total <strong style={{ fontVariantNumeric: 'tabular-nums' }}>R$ {fmtBRL(valorTotalSelecionados)}</strong></span>
                  <span style={{ opacity: 0.5 }}>·</span>
                  <span title={tipo === 'pagar' ? 'quanto ainda falta pagar' : 'quanto o cliente ainda deve'}>
                    Pendente <strong style={{ color: '#F0C674', fontVariantNumeric: 'tabular-nums' }}>R$ {fmtBRL(valorPendenteSelecionados)}</strong>
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {(tipo === 'pagar' || tipo === 'receber') && (
                    <>
                      <button
                        type="button"
                        onClick={() => { setMassaNovoValor(''); setMassaCampo('valor'); setMassaValorAberto(true) }}
                        style={{ background: '#FAF7F2', color: 'var(--ps-estrutura,#3D2314)', border: 'none', padding: '8px 14px', borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
                      >
                        Alterar em massa
                      </button>
                      <button
                        type="button"
                        onClick={() => setMassaExcluirAberto(true)}
                        style={{ background: 'transparent', color: '#FAF7F2', border: '0.5px solid rgba(250,247,242,0.3)', padding: '8px 14px', borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
                      >
                        🗑 Excluir
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setLoteAberto(true)}
                    style={{ background: 'var(--ps-destaque,#C8941A)', color: 'var(--ps-estrutura,#3D2314)', border: 'none', padding: '8px 14px', borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
                  >
                    {tipo === 'pagar' ? `Marcar ${selecionados.size} pagas` : `Marcar ${selecionados.size} recebidas`}
                  </button>
                  {tipo === 'receber' && (
                    <button type="button" data-testid="bulk-antecipar" onClick={anteciparSelecionados}
                      style={{ background: 'transparent', color: '#FAF7F2', border: '0.5px solid rgba(250,247,242,0.5)', padding: '8px 14px', borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}>
                      Antecipar {selecionados.size}<AjudaCampo chave="financeiro.receber.acao_antecipar" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={limparSelecao}
                    style={{ background: 'transparent', color: '#FAF7F2', border: '0.5px solid rgba(250,247,242,0.3)', padding: '8px 14px', borderRadius: 6, fontSize: 12, cursor: 'pointer' }}
                  >
                    Limpar
                  </button>
                </div>
              </div>
            )}

            {statusSel.length > 0 && data && (() => {
              // Todos os chips derivam das linhas JÁ filtradas (bug André): antes vencidos/hoje/avencer/pagos
              // liam data.kpis (período inteiro, sem filtro de categoria/conta/busca), divergindo da lista.
              const derivar = (sit: Situacao) => {
                const rows = resultadosFiltrados.filter((r) => r.situacao === sit)
                return { qtd: rows.length, valor: rows.reduce((a, r) => a + valorCardLinha(r), 0) }
              }
              // A divisão 'pagos' (sem conciliar) × 'conciliado' vem das linhas (derivar), nunca de cardsKpis.pagos
              // (= pago + conciliado): senão o chip "Pagas" (que seleciona 'pagos'+'conciliado') mostraria dois
              // resumos que somam o DOBRO. Os demais buckets usam cardsKpis (exato mesmo com >5000 linhas).
              const info: Record<StatusOpt, { label: string; cor: string; valor: number; qtd: number }> = {
                vencidos: { label: labels.vencidosLabel, cor: '#DC2626', valor: cardsKpis.vencidos.valor, qtd: cardsKpis.vencidos.qtd },
                hoje: { label: labels.hojeLabel, cor: 'var(--ps-destaque,#C8941A)', valor: cardsKpis.hoje.valor, qtd: cardsKpis.hoje.qtd },
                avencer: { label: 'A vencer', cor: 'var(--ps-estrutura,#3D2314)', valor: cardsKpis.avencer.valor, qtd: cardsKpis.avencer.qtd },
                pagos: { label: `${labels.pagosLabel} sem conciliar`, cor: '#16A34A', ...derivar('pago') },
                conciliado: { label: 'Conciliado', cor: '#0D9488', ...derivar('conciliado') },
                agendado: { label: 'Agendado', cor: '#2F5AA8', valor: cardsKpis.agendado.valor, qtd: cardsKpis.agendado.qtd },
                incluido_remessa: { label: 'Incluído na remessa', cor: '#4F46E5', valor: cardsKpis.remessa.valor, qtd: cardsKpis.remessa.qtd },
              }
              return (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                  {statusSel.map((s) => {
                    const c = info[s]
                    return (
                      <span key={s} style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '6px 10px', borderRadius: 8, background: `${c.cor}12`, border: `0.5px solid ${c.cor}44` }}>
                        <span style={{ fontSize: 12.5, fontWeight: 700, color: c.cor }}>{c.label}</span>
                        <span style={{ fontSize: 12, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 70%, transparent)' }}>{c.qtd} · {fmtBRL(c.valor)}</span>
                        <button onClick={() => { toggleStatus(s); setPage(1) }} title="Remover este status" style={{ background: 'transparent', border: 'none', color: c.cor, cursor: 'pointer', fontSize: 13, fontWeight: 700, lineHeight: 1 }}>✕</button>
                      </span>
                    )
                  })}
                  <button onClick={() => { setStatusSel([]); setPage(1) }} style={{ marginLeft: 'auto', background: 'transparent', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 25%, transparent)', color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 70%, transparent)', borderRadius: 6, padding: '4px 10px', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>ver todos ✕</button>
                </div>
              )
            })()}

            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ background: '#FAF7F2', borderBottom: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 12%, transparent)' }}>
                    <Th>
                      <input
                        type="checkbox"
                        checked={idsSelecionaveis.length > 0 && selecionados.size === idsSelecionaveis.length}
                        onChange={toggleTodos}
                        disabled={idsSelecionaveis.length === 0}
                        aria-label="Selecionar todos não pagos"
                      />
                    </Th>
                    <Th chave={`financeiro.${tipo}.col_descricao`}>Descrição</Th>
                    <Th chave={`financeiro.${tipo}.col_quem`}>Quem</Th>
                    <Th chave={`financeiro.${tipo}.col_categoria`}>Categoria</Th>
                    <Th chave={`financeiro.${tipo}.col_vencimento`}>Vencimento</Th>
                    <Th chave={`financeiro.${tipo}.col_pagamento`}>
                      <span
                        onClick={() => setPagSort((s) => (s === 'off' ? 'asc' : s === 'asc' ? 'desc' : 'off'))}
                        style={{ cursor: 'pointer', userSelect: 'none' }}
                        title="Ordenar por data de pagamento"
                        data-testid="pagar-sort-pagamento"
                      >
                        Pagamento {pagSort === 'asc' ? '▲' : pagSort === 'desc' ? '▼' : '⇅'}
                      </span>
                    </Th>
                    <Th align="right" chave={`financeiro.${tipo}.col_valor`}>Valor</Th>
                    <Th chave={`financeiro.${tipo}.col_status`}>Status</Th>
                    {tipo === 'receber' && <Th chave="financeiro.receber.col_fiscal">Fiscal</Th>}
                    <Th align="right" chave={`financeiro.${tipo}.col_acao`}>Ação</Th>
                  </tr>
                </thead>
                <tbody>
                  {pageItems.map((r) => {
                    const pago = r.situacao === 'pago'
                    const checked = selecionados.has(r.id)
                    const corLinha = CORES_SITUACAO[r.situacao]
                    const parcelaVisivel = r.parcela && r.parcela.trim() !== '' && r.parcela !== '1/1' && r.parcela !== '001/001'
                    return (
                      <tr key={r.id} style={{ borderBottom: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 6%, transparent)', background: checked ? 'color-mix(in srgb, var(--ps-destaque,#C8941A) 6%, transparent)' : 'transparent', boxShadow: `inset 4px 0 0 ${corLinha}` }}>
                        <Td>
                          {!pago && (
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleSelecionado(r.id)}
                              aria-label={`Selecionar ${r.descricao}`}
                            />
                          )}
                        </Td>
                        <Td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            {/* #15b · abrir a ficha completa do lançamento (conferir todos os campos lançados) */}
                            <strong
                              onClick={() => setEditandoItem(r)}
                              title="Abrir ficha completa (conferir todos os dados do lançamento)"
                              style={{ color: 'var(--ps-estrutura,#3D2314)', cursor: 'pointer', textDecoration: 'underline', textDecorationColor: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 25%, transparent)', textUnderlineOffset: 2 }}
                            >
                              {r.descricao}
                            </strong>
                            {parcelaVisivel && (
                              <span style={{ fontSize: 10, fontWeight: 700, color: '#854F0B', background: 'color-mix(in srgb, var(--ps-destaque,#C8941A) 12%, transparent)', border: '0.5px solid color-mix(in srgb, var(--ps-destaque,#C8941A) 35%, transparent)', padding: '2px 6px', borderRadius: 4, fontVariantNumeric: 'tabular-nums' }} title="Parcela atual / total">
                                ⛓ {r.parcela}
                              </span>
                            )}
                            {r.observacoes && r.observacoes.trim() !== '' && (
                              <span style={{ fontSize: 12, cursor: 'help' }} title={r.observacoes}>📝</span>
                            )}
                          </div>
                          {r.observacoes && r.observacoes.trim() !== '' && (
                            <div style={{ fontSize: 11, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)', fontStyle: 'italic', marginTop: 2, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                              {r.observacoes}
                            </div>
                          )}
                          {r.numero_documento && (
                            <div style={{ fontSize: 11, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 50%, transparent)' }}>nº {r.numero_documento}</div>
                          )}
                          {/* Camada1/Fatia2 item 4: resumo (categoria · fornecedor · forma) na linha */}
                          {(r.categoria || r.nome_pessoa || r.forma_pagamento) && (
                            <div style={{ fontSize: 11, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 50%, transparent)' }}>
                              {[rotuloCategoria(r.categoria), r.nome_pessoa].filter(Boolean).join(' · ')}
                              {r.forma_pagamento && <span style={{ marginLeft: (r.categoria || r.nome_pessoa) ? 6 : 0 }}>💳 {r.forma_pagamento}</span>}
                            </div>
                          )}
                        </Td>
                        <Td>{r.nome_pessoa || '—'}</Td>
                        <Td><span style={{ fontSize: 11, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 65%, transparent)' }}>{rotuloCategoria(r.categoria) || '—'}</span></Td>
                        <Td>{fmtData(r.data_vencimento)}</Td>
                        <Td>{r.data_pagamento ? fmtData(r.data_pagamento) : '—'}</Td>
                        <Td align="right">
                          {/* principal = valor do DOCUMENTO (fonte da verdade). valor_pago vira detalhe. */}
                          <strong>{fmtBRL(r.valor_documento)}</strong>
                          {r.status === 'parcial' && (r.valor_pago ?? 0) > 0 && (
                            tipo === 'pagar' ? (
                              <div style={{ fontSize: 10, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)', marginTop: 2 }}>
                                pago {fmtBRL(r.valor_pago ?? 0)} · saldo {fmtBRL(Math.max(0, r.valor_documento - (r.valor_pago ?? 0)))}
                              </div>
                            ) : (
                              /* PR3b (Jordana #106): saldo aberto e o pago em DUAS linhas — o recebido aguardando
                                 conciliação é dinheiro que entrou mas ainda não casou no extrato (não é saldo a cobrar). */
                              <div style={{ fontSize: 10, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)', marginTop: 2, lineHeight: 1.5 }}>
                                <div>aberto {fmtBRL(Math.max(0, r.valor_documento - (r.valor_pago ?? 0)))}</div>
                                {(baixaMap[r.id]?.agu ?? 0) > 0 && (
                                  <div style={{ color: '#0D9488' }}>pago aguardando conciliação {fmtBRL(baixaMap[r.id]!.agu)}</div>
                                )}
                                {(baixaMap[r.id]?.conc ?? 0) > 0 && (
                                  <div style={{ color: '#16A34A' }}>recebido conciliado {fmtBRL(baixaMap[r.id]!.conc)}</div>
                                )}
                                {(baixaMap[r.id]?.agu ?? 0) === 0 && (baixaMap[r.id]?.conc ?? 0) === 0 && (
                                  <div>recebido {fmtBRL(r.valor_pago ?? 0)}</div>
                                )}
                              </div>
                            )
                          )}
                          {/* AVISO de divergência: pago ≠ documento (sem juros/multa que justifique) → flag p/ conferir. */}
                          {r.status === 'pago' && r.valor_pago != null && Math.abs((r.valor_pago ?? 0) - r.valor_documento) > 0.01 && (
                            <div style={{ fontSize: 10, marginTop: 2, color: '#B45309', fontWeight: 600 }}>
                              ⚠️ {tipo === 'pagar' ? 'pago' : 'recebido'} {fmtBRL(r.valor_pago ?? 0)} · diverge do documento
                            </div>
                          )}
                        </Td>
                        <Td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                            <Pill situacao={r.situacao} tipo={tipo} />
                            {tipo === 'pagar' && r.id in bloqueioMap && (
                              <span title={`Pagamento bloqueado: ${bloqueioMap[r.id]}`} style={{ fontSize: 10, background: '#FEE2E2', color: '#991B1B', padding: '2px 8px', borderRadius: 999, fontWeight: 700 }}>
                                🔒 Bloqueada
                              </span>
                            )}
                            {r.status === 'parcial' && (
                              <span style={{ fontSize: 9, background: '#FEF3C7', color: '#7A5A0F', padding: '2px 6px', borderRadius: 3, fontWeight: 700, letterSpacing: 0.4, textTransform: 'uppercase' }}>
                                parcial
                              </span>
                            )}
                            {/* SPEC receita antecipada: selo "Antecipado" (recebível já antecipado no banco) */}
                            {tipo === 'receber' && r.antecipado && (
                              <span title="Recebível antecipado no banco — segue a vencer até o cliente pagar" data-testid="selo-antecipado"
                                style={{ fontSize: 9, background: 'color-mix(in srgb, var(--ps-destaque,#C8941A) 18%, transparent)', color: '#8A5A0B', padding: '2px 6px', borderRadius: 3, fontWeight: 700, letterSpacing: 0.4, textTransform: 'uppercase' }}>
                                antecipado
                              </span>
                            )}
                          </div>
                        </Td>
                        {tipo === 'receber' && (
                          <Td>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <EmitirNFSeButton
                                companyId={companyId}
                                erpReceberId={r.id}
                                descricao={r.descricao}
                                valor={r.valor_documento}
                                jaEmitida={nfseMap[r.id] === 'autorizada'}
                                processando={nfseMap[r.id] === 'processando'}
                                pdfUrl={nfseDocMap[r.id]?.pdf ?? undefined}
                                xmlUrl={nfseDocMap[r.id]?.xml ?? undefined}
                                notaId={nfseDocMap[r.id]?.notaId}
                                onSucesso={() => setReloadKey((k) => k + 1)}
                              />
                              <AjudaCampo chave="financeiro.receber.acao_nfse" alinhar="fim" />
                              <EmitirNFeButton
                                companyId={companyId}
                                erpReceberId={r.id}
                                valor={r.valor_documento}
                                jaEmitida={nfeMap[r.id] === 'autorizada'}
                                processando={nfeMap[r.id] === 'processando'}
                                rejeitada={nfeMap[r.id] === 'rejeitada' || nfeMap[r.id] === 'denegada'}
                                numero={nfeDocMap[r.id]?.numero ?? undefined}
                                danfeUrl={nfeDocMap[r.id]?.danfe ?? undefined}
                                xmlUrl={nfeDocMap[r.id]?.xml ?? undefined}
                                motivo={nfeDocMap[r.id]?.motivo ?? undefined}
                                onSucesso={() => setReloadKey((k) => k + 1)}
                              />
                              <AjudaCampo chave="financeiro.receber.acao_nfe" alinhar="fim" />
                              {(() => {
                                // #5404: o boleto sai pelo banco da CONTA do título; conta sem boleto → mensagem, nunca outro banco
                                const res = rotBoleto ? resolverProviderDaConta(rotBoleto, contaIdMap[r.id]) : null
                                if (res && !res.ok) return <span data-testid="boleto-sem-conta" title={res.motivo} style={{ fontSize: 11, color: '#B45309' }}>{res.motivo}</span>
                                const provT = res?.ok ? res.provider : provider
                                return provT === 'sicoob' || provT === 'sicredi' || provT === 'bradesco' || provT === 'bb' ? (
                                  <BoletoActions
                                    provider={provT}
                                    receberId={r.id}
                                    valor={r.valor_documento}
                                    vencimentoISO={r.data_vencimento}
                                    cliente={clientesMap[r.id] ?? null}
                                    empresaCnpj={empresaCnpj}
                                    pago={pago}
                                    boleto={boletoMap[r.id] ?? { status: null, nossoNumero: null, linhaDigitavel: null, codigoBarras: null, qrCode: null, url: null }}
                                    onSucesso={() => setReloadKey((k) => k + 1)}
                                  />
                                ) : (
                                  <GerarBoletoButton
                                    receberId={r.id}
                                    jaTemBoleto={boletoMap[r.id]?.status === 'registrado'}
                                    linhaDigitavel={boletoMap[r.id]?.linhaDigitavel ?? null}
                                    onSucesso={() => setReloadKey((k) => k + 1)}
                                  />
                                )
                              })()}
                              <AjudaCampo chave="financeiro.receber.acao_boleto" alinhar="fim" />
                              {!pago && (
                                <>
                                <button
                                  type="button"
                                  onClick={() => setCartaoItem(r)}
                                  title="Cliente pagou no cartão: baixa o cliente + cria o recebível da adquirente + lança a taxa"
                                  style={{ background: '#FFFFFF', color: 'var(--ps-estrutura,#3D2314)', border: '0.5px solid var(--ps-destaque,#C8941A)', padding: '4px 10px', borderRadius: 4, fontSize: 11, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap' }}
                                >
                                  💳 Cartão
                                </button>
                                <AjudaCampo chave="financeiro.receber.acao_cartao" alinhar="fim" />
                                </>
                              )}
                            </div>
                          </Td>
                        )}
                        <Td align="right">
                          <div style={{ display: 'flex', gap: 4, justifyContent: 'flex-end', flexWrap: 'wrap', alignItems: 'center' }}>
                            {!pago && capExtrato && (
                              <>
                              <button
                                type="button"
                                onClick={() => setConciliandoItem(r)}
                                title="Buscar movimento no extrato bancário e dar baixa automaticamente"
                                style={{ background: '#FFFFFF', color: 'var(--ps-estrutura,#3D2314)', border: '0.5px solid var(--ps-destaque,#C8941A)', padding: '4px 10px', borderRadius: 4, fontSize: 11, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap' }}
                              >
                                Conciliar
                              </button>
                              <AjudaCampo chave={tipo === 'pagar' ? 'financeiro.pagar.acao_conciliar' : 'financeiro.receber.acao_conciliar'} alinhar="fim" />
                              </>
                            )}
                            {!pago && (
                              <>
                              <button
                                type="button"
                                onClick={() => { if (tipo === 'pagar' && r.id in bloqueioMap) { setAviso({ tipo: 'erro', texto: 'Conta BLOQUEADA para pagamento. Desbloqueie antes de dar baixa.' }); return } setPagandoItem(r) }}
                                style={{ background: 'var(--ps-destaque,#C8941A)', color: 'var(--ps-estrutura,#3D2314)', border: 'none', padding: '4px 10px', borderRadius: 4, fontSize: 11, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap' }}
                              >
                                {tipo === 'pagar' ? 'Marcar pago' : 'Marcar recebido'}
                              </button>
                              <AjudaCampo chave={tipo === 'pagar' ? 'financeiro.pagar.acao_marcar_pago' : 'financeiro.receber.acao_marcar_recebido'} alinhar="fim" />
                              {tipo === 'receber' && r.antecipado && (<>
                                <button type="button" data-testid="row-desfazer-antecipacao" onClick={() => desmarcarAntecipacao(r)}
                                  title="Tirar a marca de antecipado (só se ainda não conciliado no banco)"
                                  style={{ background: '#FFFFFF', color: '#8A5A0B', border: '0.5px solid var(--ps-destaque,#C8941A)', padding: '4px 10px', borderRadius: 4, fontSize: 11, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                                  Desfazer antecipação
                                </button>
                                <AjudaCampo chave="financeiro.receber.acao_desfazer_antecipacao" alinhar="fim" />
                              </>)}
                              </>
                            )}
                            {tipo === 'pagar' && ehMaster && !pago && (
                              <>
                              <button
                                type="button"
                                onClick={() => void alternarBloqueio(r)}
                                title={r.id in bloqueioMap ? 'Desbloquear pagamento (pede motivo)' : 'Bloquear pagamento (pede motivo)'}
                                style={{ background: '#FFFFFF', color: '#991B1B', border: '0.5px solid #DC2626', padding: '4px 10px', borderRadius: 4, fontSize: 11, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap' }}
                              >
                                {r.id in bloqueioMap ? '🔓 Desbloquear' : '🔒 Bloquear'}
                              </button>
                              <AjudaCampo chave="financeiro.pagar.acao_bloquear" alinhar="fim" />
                              </>
                            )}
                            {pago && (
                              <>
                                <span style={{ fontSize: 10, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 40%, transparent)', marginRight: 2 }}>✓ baixado</span>
                                <button
                                  type="button"
                                  onClick={() => void estornarBaixa(r)}
                                  title={tipo === 'pagar'
                                    ? 'Cancelar pagamento: desfaz a baixa e volta o título para EM ABERTO (p/ corrigir o valor e pagar de novo). Bloqueado se conciliado.'
                                    : 'Estornar recebimento: desfaz a baixa e volta o título para EM ABERTO (p/ corrigir o valor e receber de novo). Bloqueado se conciliado.'}
                                  aria-label={tipo === 'pagar' ? 'Cancelar pagamento' : 'Estornar recebimento'}
                                  style={{ background: 'transparent', color: '#8A5A00', border: '0.5px solid color-mix(in srgb, var(--ps-destaque,#C8941A) 45%, transparent)', padding: '4px 10px', borderRadius: 4, fontSize: 11, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap', marginRight: 2 }}
                                >
                                  ↩️ {tipo === 'pagar' ? 'Cancelar pagto' : 'Estornar'}
                                </button>
                                <AjudaCampo chave={tipo === 'pagar' ? 'financeiro.pagar.cancelar_pagamento' : 'financeiro.receber.estornar_baixa'} />
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => setEditandoItem(r)}
                              title="Editar lançamento"
                              aria-label="Editar"
                              style={{ background: 'transparent', color: 'var(--ps-estrutura,#3D2314)', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 15%, transparent)', width: 26, height: 26, borderRadius: 4, cursor: 'pointer', fontSize: 12, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                            >
                              ✏️
                            </button>
                            <AjudaCampo chave={tipo === 'pagar' ? 'financeiro.pagar.acao_editar' : 'financeiro.receber.acao_editar'} alinhar="fim" />
                            <button
                              type="button"
                              onClick={() => setHistoricoItem(r)}
                              title="Ver histórico (quem alterou/excluiu/duplicou)"
                              aria-label="Histórico"
                              style={{ background: 'transparent', color: 'var(--ps-estrutura,#3D2314)', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 15%, transparent)', width: 26, height: 26, borderRadius: 4, cursor: 'pointer', fontSize: 12, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                            >
                              🕐
                            </button>
                            <AjudaCampo chave={tipo === 'pagar' ? 'financeiro.pagar.acao_historico' : 'financeiro.receber.acao_historico'} alinhar="fim" />
                            <button
                              type="button"
                              onClick={() => void duplicar(r)}
                              title="Duplicar como novo lançamento (aberto)"
                              aria-label="Duplicar"
                              style={{ background: 'transparent', color: 'var(--ps-estrutura,#3D2314)', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 15%, transparent)', width: 26, height: 26, borderRadius: 4, cursor: 'pointer', fontSize: 12, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                            >
                              📋
                            </button>
                            <AjudaCampo chave={tipo === 'pagar' ? 'financeiro.pagar.acao_duplicar' : 'financeiro.receber.acao_duplicar'} alinhar="fim" />
                            {tipo === 'receber' && r.status !== 'cancelado' && (
                              <>
                              <button
                                type="button"
                                onClick={() => void cancelarTitulo(r)}
                                title="Cancelar título (sai de inadimplentes · não é exclusão · recuperável)"
                                aria-label="Cancelar título"
                                style={{ background: 'transparent', color: '#8A5A00', border: '0.5px solid color-mix(in srgb, var(--ps-destaque,#C8941A) 35%, transparent)', width: 26, height: 26, borderRadius: 4, cursor: 'pointer', fontSize: 12, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                              >
                                🚫
                              </button>
                              <AjudaCampo chave="financeiro.receber.acao_cancelar" alinhar="fim" />
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => void excluir(r)}
                              title="Excluir lançamento (bloqueado se conciliado)"
                              aria-label="Excluir"
                              style={{ background: 'transparent', color: '#B91C1C', border: '0.5px solid rgba(185,28,28,0.25)', width: 26, height: 26, borderRadius: 4, cursor: 'pointer', fontSize: 12, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                            >
                              🗑️
                            </button>
                            <AjudaCampo chave={tipo === 'pagar' ? 'financeiro.pagar.acao_excluir' : 'financeiro.receber.acao_excluir'} alinhar="fim" />
                          </div>
                        </Td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Paginação */}
            <div
              style={{
                padding: '12px 20px',
                borderTop: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 12%, transparent)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 12,
                flexWrap: 'wrap',
                fontSize: 12,
                color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 65%, transparent)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <span>
                  Mostrando {pageStart + 1}–{Math.min(pageStart + pageSize, resultadosExibidos.length)} de {resultadosExibidos.length}
                  {listaTruncada && (
                    <span style={{ color: 'var(--ps-destaque,#C8941A)', fontWeight: 600 }}>
                      {' '}(lista limitada a {resultadosExibidos.length.toLocaleString('pt-BR')} de {totalReal.toLocaleString('pt-BR')} no período)
                    </span>
                  )}
                </span>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>Itens por página:<AjudaCampo chave={`financeiro.${tipo}.itens_por_pagina`} /></span>
                  <select
                    value={pageSize}
                    onChange={(e) => trocarPageSize(Number(e.target.value))}
                    style={{ ...inputStyle, width: 'auto', padding: '4px 8px', fontSize: 12 }}
                  >
                    {PAGE_SIZE_OPCOES.map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </label>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={pageSafe <= 1}
                  style={btnPaginacao(pageSafe <= 1)}
                >
                  Anterior
                </button>
                <span style={{ padding: '6px 4px' }}>
                  Página {pageSafe} de {totalPages}
                </span>
                <button
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={pageSafe >= totalPages}
                  style={btnPaginacao(pageSafe >= totalPages)}
                >
                  Próxima
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      <MarcarPagoModal
        open={!!pagandoItem}
        onClose={() => setPagandoItem(null)}
        onSucesso={() => { const alvo = pagandoItem; void aposBaixaOferecerCancelarBoleto(alvo).finally(() => setReloadKey((k) => k + 1)) }}
        companyId={companyId}
        tipo={tipo}
        itemId={pagandoItem?.id ?? ''}
        descricao={pagandoItem?.descricao ?? ''}
        valorTotal={pagandoItem ? (pagandoItem.valor_documento - (pagandoItem.valor_pago ?? 0)) : 0}
      />

      <ConciliarTituloModal
        open={!!conciliandoItem}
        onClose={() => setConciliandoItem(null)}
        onSucesso={() => setReloadKey((k) => k + 1)}
        tituloTabela={tipo === 'pagar' ? 'erp_pagar' : 'erp_receber'}
        tituloId={conciliandoItem?.id ?? ''}
        tituloDescricao={conciliandoItem?.descricao ?? ''}
        tituloValor={conciliandoItem ? (conciliandoItem.valor_documento - (conciliandoItem.valor_pago ?? 0)) : 0}
        tituloVencimento={conciliandoItem?.data_vencimento ?? ''}
      />

      {tipo === 'pagar' ? (
        <NovaDespesaModal
          aberto={!!editandoItem || criandoNovo}
          editarId={editandoItem?.id}
          companyId={companyId}
          onFechar={() => { setEditandoItem(null); setCriandoNovo(false) }}
          onSucesso={() => setReloadKey((k) => k + 1)}
        />
      ) : (
        <NovaReceitaModal
          aberto={!!editandoItem || criandoNovo}
          editarId={editandoItem?.id}
          companyId={companyId}
          onFechar={() => { setEditandoItem(null); setCriandoNovo(false) }}
          onSucesso={() => setReloadKey((k) => k + 1)}
        />
      )}

      {cartaoItem && (
        <CartaoRecebimentoModal
          companyId={companyId}
          receber={{ id: cartaoItem.id, descricao: cartaoItem.descricao, valor: cartaoItem.valor_documento, cliente: cartaoItem.nome_pessoa }}
          onClose={() => setCartaoItem(null)}
          onSucesso={(m) => { setCartaoItem(null); setAviso({ tipo: 'sucesso', texto: m }); setReloadKey((k) => k + 1) }}
        />
      )}

      <HistoricoLancamentoModal
        open={!!historicoItem}
        onClose={() => setHistoricoItem(null)}
        itemId={historicoItem?.id ?? ''}
        itemDescricao={historicoItem?.descricao ?? ''}
        tipo={tipo}
      />

      <HistoricoGlobalModal
        open={historicoGlobalAberto}
        onClose={() => setHistoricoGlobalAberto(false)}
        companyId={companyId}
      />

      <MarcarPagoLoteModal
        open={loteAberto}
        onClose={() => setLoteAberto(false)}
        onSucesso={() => { setReloadKey((k) => k + 1); setSelecionados(new Set()); setLoteAberto(false) }}
        companyId={companyId}
        tipo={tipo}
        ids={Array.from(selecionados)}
        valorTotal={valorPendenteSelecionados}
      />

      {/* Jordana #6 · Alterar em massa (campo + valor) */}
      {massaValorAberto && (
        <ModalMassa
          titulo="Alterar em massa"
          onClose={() => setMassaValorAberto(false)}
          confirmar={aplicarAlterarValorMassa}
          confirmarLabel={massaBusy ? 'Aplicando…' : 'Aplicar'}
          confirmarDisabled={massaBusy || !massaValorValido}
        >
          <label style={{ display: 'block' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, marginBottom: 6 }}>Campo a alterar<AjudaCampo chave={`financeiro.${tipo}.massa_campo`} /></span>
            <select
              value={massaCampo}
              onChange={(e) => { setMassaCampo(e.target.value); setMassaNovoValor('') }}
              style={{ width: '100%', padding: '10px 12px', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 25%, transparent)', borderRadius: 6, fontSize: 14, background: '#FFFFFF', color: 'var(--ps-estrutura,#3D2314)', boxSizing: 'border-box', marginBottom: 12 }}
            >
              {CAMPOS_MASSA.map((c) => <option key={c.v} value={c.v}>{c.l}</option>)}
            </select>
          </label>

          <label style={{ display: 'block' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, marginBottom: 6 }}>Novo valor · {campoMassaDef.l}<AjudaCampo chave={`financeiro.${tipo}.massa_valor`} /></span>
          {campoMassaDef.tipo === 'select' ? (
            <select value={massaNovoValor} onChange={(e) => setMassaNovoValor(e.target.value)}
              style={{ width: '100%', padding: '10px 12px', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 25%, transparent)', borderRadius: 6, fontSize: 14, background: '#FFFFFF', color: 'var(--ps-estrutura,#3D2314)', boxSizing: 'border-box' }}>
              <option value="">— escolher —</option>
              {FORMAS_PAGAMENTO.map((f) => <option key={f.v} value={f.v}>{f.l}</option>)}
            </select>
          ) : (
            <input
              type={campoMassaDef.tipo === 'date' ? 'date' : campoMassaDef.tipo === 'num' ? 'number' : 'text'}
              step={campoMassaDef.tipo === 'num' ? '0.01' : undefined}
              min={campoMassaDef.tipo === 'num' ? '0' : undefined}
              autoFocus
              value={massaNovoValor}
              onChange={(e) => setMassaNovoValor(e.target.value)}
              placeholder={campoMassaDef.tipo === 'num' ? '0,00' : ''}
              style={{ width: '100%', padding: '10px 12px', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 25%, transparent)', borderRadius: 6, fontSize: 14, background: '#FFFFFF', color: 'var(--ps-estrutura,#3D2314)', boxSizing: 'border-box' }}
            />
          )}
          </label>

          <div style={{ fontSize: 12, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 60%, transparent)', marginTop: 8 }}>
            {selecionados.size} lançamento{selecionados.size !== 1 ? 's' : ''} → <b>{campoMassaDef.l}</b>{massaNovoValor ? <> = <b>{massaNovoValor}</b></> : ''}.
            {(massaCampo === 'valor' || massaCampo === 'data_vencimento') && <> Contas <b>pagas/conciliadas</b> são puladas.</>}
          </div>
        </ModalMassa>
      )}

      {/* RD-41 · Excluir em massa */}
      {massaExcluirAberto && (
        <ModalMassa
          titulo={`Excluir ${selecionados.size} conta${selecionados.size !== 1 ? 's' : ''}?`}
          onClose={() => setMassaExcluirAberto(false)}
          confirmar={aplicarExcluirMassa}
          confirmarLabel={massaBusy ? 'Excluindo…' : `Excluir ${selecionados.size}`}
          confirmarDisabled={massaBusy}
        >
          <div style={{ fontSize: 13, color: 'var(--ps-estrutura,#3D2314)' }}>
            Contas <b>pagas</b> ou já <b>conciliadas</b> serão ignoradas. Esta ação registra histórico e pode ser auditada.
          </div>
          {tipo === 'receber' && (
            <div style={{ fontSize: 12, color: '#854F0B', marginTop: 8, background: '#FEF6E0', border: '1px solid var(--ps-destaque,#C8941A)', borderRadius: 6, padding: '8px 10px' }}>
              Títulos com <b>boleto emitido ativo</b> não serão excluídos — cancele o boleto no banco antes, senão o banco continua cobrando.
            </div>
          )}
        </ModalMassa>
      )}

      {massaMsg && (
        <div style={{ position: 'fixed', bottom: 20, right: 20, zIndex: 2000, background: 'var(--ps-estrutura,#3D2314)', color: '#FAF7F2', padding: '12px 18px', borderRadius: 10, fontSize: 13, fontWeight: 600, boxShadow: '0 8px 24px color-mix(in srgb, var(--ps-estrutura,#3D2314) 25%, transparent)' }}>
          {massaMsg}
        </div>
      )}
    </Wrapper>
  )
}

// Modal simples reusado pelas ações em massa (RD-41).
function ModalMassa({ titulo, children, onClose, confirmar, confirmarLabel, confirmarDisabled }: {
  titulo: string; children: React.ReactNode; onClose: () => void
  confirmar: () => void; confirmarLabel: string; confirmarDisabled?: boolean
}) {
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 50%, transparent)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1500, padding: 20 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: '#FFFFFF', borderRadius: 12, maxWidth: 420, width: '100%', overflow: 'hidden', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 15%, transparent)' }}>
        <div style={{ background: 'var(--ps-estrutura,#3D2314)', color: '#FAF7F2', padding: '12px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <b style={{ fontSize: 14 }}>{titulo}</b>
          <button onClick={onClose} aria-label="Fechar" style={{ background: 'transparent', border: 'none', color: '#FAF7F2', fontSize: 20, cursor: 'pointer', lineHeight: 1 }}>×</button>
        </div>
        <div style={{ padding: 16 }}>{children}</div>
        <div style={{ padding: '12px 16px', borderTop: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 12%, transparent)', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button onClick={onClose} style={{ background: 'transparent', color: 'var(--ps-estrutura,#3D2314)', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 25%, transparent)', padding: '8px 16px', borderRadius: 6, fontSize: 13, cursor: 'pointer' }}>Cancelar</button>
          <button onClick={confirmar} disabled={confirmarDisabled} style={{ background: 'var(--ps-destaque,#C8941A)', color: 'var(--ps-estrutura,#3D2314)', border: 'none', padding: '8px 16px', borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: confirmarDisabled ? 'not-allowed' : 'pointer', opacity: confirmarDisabled ? 0.55 : 1 }}>{confirmarLabel}</button>
        </div>
      </div>
    </div>
  )
}

// ──────────────────────────────────────────────────────────
// Subcomponentes & helpers

function labelsPorTipo(tipo: Tipo) {
  if (tipo === 'pagar') {
    return {
      breadcrumb: 'Financeiro · Despesas',
      titulo: 'Despesas a pagar',
      subtitulo: 'Acompanhe tudo que você tem para pagar',
      tipoPlural: 'despesas',
      pagosLabel: 'Pagas',
      vencidosLabel: 'Vencidas',
      hojeLabel: 'Vencem hoje',
      ctaNovo: 'Nova despesa',
      rotaNovo: '/dashboard/financeiro/nova-despesa',
    }
  }
  return {
    breadcrumb: 'Financeiro · Receitas',
    titulo: 'Receitas a receber',
    subtitulo: 'Acompanhe tudo que você tem para receber',
    tipoPlural: 'receitas',
    pagosLabel: 'Recebidas',
    vencidosLabel: 'Vencidas',
    hojeLabel: 'Vencem hoje',
    ctaNovo: 'Nova receita',
    rotaNovo: '/dashboard/financeiro/nova-receita',
  }
}

function Wrapper({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ background: '#FAF7F2', minHeight: '100vh', padding: '32px 28px' }}>
      <div style={{ maxWidth: 1200, margin: '0 auto' }}>{children}</div>
    </div>
  )
}

function Header({ labels, tipo, onHistorico, acaoExtra, onNovo }: {
  labels: ReturnType<typeof labelsPorTipo>
  tipo: Tipo
  onHistorico?: () => void
  acaoExtra?: React.ReactNode
  onNovo?: () => void
}) {
  const ctaStyle: React.CSSProperties = {
    background: 'var(--ps-destaque,#C8941A)', color: 'var(--ps-estrutura,#3D2314)', padding: '10px 22px', borderRadius: 6,
    fontSize: 13, fontWeight: 500, textDecoration: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit',
  }
  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'flex-end',
        gap: 16,
        flexWrap: 'wrap',
        marginBottom: 20,
      }}
    >
      <div>
        <div
          style={{
            fontSize: 11,
            color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)',
            textTransform: 'uppercase',
            letterSpacing: 1,
            marginBottom: 6,
          }}
        >
          {labels.breadcrumb}
        </div>
        <h1 style={{ fontSize: 24, color: 'var(--ps-estrutura,#3D2314)', margin: 0, fontWeight: 500 }}>{labels.titulo}</h1>
        <div style={{ fontSize: 13, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 65%, transparent)', marginTop: 4 }}>{labels.subtitulo}</div>
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        {acaoExtra}
        {onHistorico && (
          <button
            type="button"
            onClick={onHistorico}
            title="Histórico global de alterações, exclusões e duplicações"
            style={{
              background: '#FFFFFF', color: 'var(--ps-estrutura,#3D2314)',
              border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 25%, transparent)',
              padding: '9px 16px', borderRadius: 6,
              fontSize: 12, fontWeight: 600, cursor: 'pointer',
              display: 'inline-flex', alignItems: 'center', gap: 4,
            }}>
            🕐 Histórico
          </button>
        )}
        <AjudaCampo chave={`financeiro.${tipo}.header_historico`} alinhar="fim" />
        {onNovo ? (
          <button type="button" onClick={onNovo} style={ctaStyle}>+ {labels.ctaNovo}</button>
        ) : (
          <Link href={labels.rotaNovo + '?area=gestao_empresarial'} style={ctaStyle}>+ {labels.ctaNovo}</Link>
        )}
        <AjudaCampo chave={`financeiro.${tipo}.cta_novo`} alinhar="fim" />
      </div>
    </div>
  )
}

function KpiCard({ titulo, valor, qtd, cor, destaque = false, onClick, ativo = false, chave }: {
  titulo: string; valor: number; qtd: number; cor: string; destaque?: boolean; onClick?: () => void; ativo?: boolean; chave?: string
}) {
  const clicavel = !!onClick
  return (
    <div
      onClick={onClick}
      role={clicavel ? 'button' : undefined}
      tabIndex={clicavel ? 0 : undefined}
      onKeyDown={clicavel ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick!() } } : undefined}
      title={clicavel ? (ativo ? 'Clique para ver todos' : `Ver os ${qtd} lançamento(s) de ${titulo}`) : undefined}
      style={{
        background: ativo ? cor : destaque ? '#FCEBEB' : '#FFFFFF',
        border: `${ativo ? '1.5px' : '0.5px'} solid ${ativo || destaque ? cor : 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 12%, transparent)'}`,
        boxShadow: ativo ? `0 0 0 3px ${cor}22` : undefined,
        borderRadius: 12,
        padding: '16px 18px',
        cursor: clicavel ? 'pointer' : undefined,
        transition: 'box-shadow .12s, transform .12s',
      }}
    >
      <div
        style={{
          fontSize: 11,
          color: ativo ? 'rgba(255,255,255,0.85)' : 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)',
          textTransform: 'uppercase',
          letterSpacing: 1,
          marginBottom: 8,
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center' }} onClick={(e) => e.stopPropagation()}>
          {titulo}{ativo ? ' · filtrando' : ''}{chave && <AjudaCampo chave={chave} />}
        </span>
      </div>
      <div style={{ fontSize: 20, color: ativo ? '#FFFFFF' : cor, fontWeight: 600 }}>{fmtBRL(valor)}</div>
      <div style={{ fontSize: 11, color: ativo ? 'rgba(255,255,255,0.85)' : 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)', marginTop: 4 }}>
        {qtd} {qtd === 1 ? 'lançamento' : 'lançamentos'}
      </div>
    </div>
  )
}

function Pill({ situacao, tipo }: { situacao: Situacao; tipo?: Tipo }) {
  // Pilar 3 (linguagem do usuário): conta a RECEBER quitada = "Recebido" (entrou dinheiro),
  // não "Pago" (que é da conta a PAGAR). O VALOR do status no banco continua 'pago'.
  const map: Record<Situacao, { bg: string; cor: string; label: string }> = {
    pago: { bg: '#DCFCE7', cor: '#16A34A', label: tipo === 'receber' ? 'Recebido' : 'Pago' },
    conciliado: { bg: '#CCFBF1', cor: '#0D9488', label: 'Conciliado' },
    agendado: { bg: '#E8EEF9', cor: '#2F5AA8', label: 'Agendado' },
    incluido_remessa: { bg: '#EEF0FE', cor: '#4F46E5', label: 'Incluído na remessa' },
    a_vencer: { bg: '#FEF3C7', cor: 'var(--ps-destaque,#C8941A)', label: 'A vencer' },
    hoje: { bg: '#FEF3C7', cor: 'var(--ps-destaque,#C8941A)', label: 'Hoje' },
    vencido: { bg: '#FEE2E2', cor: '#DC2626', label: 'Vencido' },
  }
  const s = map[situacao] ?? map.a_vencer
  return (
    <span
      style={{
        background: s.bg,
        color: s.cor,
        padding: '3px 10px',
        borderRadius: 999,
        fontSize: 11,
        fontWeight: 500,
      }}
    >
      {s.label}
    </span>
  )
}

function EmptyState({
  labels,
  foraPeriodo,
  filtrosOcultaram,
  onVerVencidas,
  onAmpliarPeriodo,
  onNovo,
}: {
  labels: ReturnType<typeof labelsPorTipo>
  foraPeriodo?: { vencidasQtd: number; vencidasValor: number; totalFora: number } | null
  filtrosOcultaram?: boolean
  onVerVencidas?: () => void
  onAmpliarPeriodo?: () => void
  onNovo?: () => void
}) {
  const singular = labels.tipoPlural === 'despesas' ? 'despesa' : 'receita'
  const ctaNovoStyle: React.CSSProperties = {
    display: 'inline-block', background: 'var(--ps-destaque,#C8941A)', color: 'var(--ps-estrutura,#3D2314)', padding: '10px 22px',
    borderRadius: 6, fontSize: 13, fontWeight: 500, textDecoration: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit',
  }
  const ctaNovo = onNovo ? (
    <button type="button" onClick={onNovo} style={ctaNovoStyle}>+ {labels.ctaNovo}</button>
  ) : (
    <Link href={labels.rotaNovo + '?area=gestao_empresarial'} style={ctaNovoStyle}>+ {labels.ctaNovo}</Link>
  )
  const btnSecundario: React.CSSProperties = {
    background: '#FFFFFF',
    color: 'var(--ps-estrutura,#3D2314)',
    border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 30%, transparent)',
    padding: '10px 18px',
    borderRadius: 6,
    fontSize: 13,
    fontWeight: 500,
    cursor: 'pointer',
  }

  // #584 · a empresa TEM títulos fora do mês atual (vencidos/outros meses): não dizer "cadastre o primeiro".
  // Mostrar o que existe e levar aos vencidos — nunca esconder atraso numa tela de dinheiro.
  if (foraPeriodo && foraPeriodo.totalFora > 0) {
    const temVencidas = foraPeriodo.vencidasQtd > 0
    const mesAtual = new Date().toLocaleDateString('pt-BR', { month: 'long' })
    const partes: string[] = []
    if (temVencidas) {
      partes.push(
        `${foraPeriodo.vencidasQtd} vencida${foraPeriodo.vencidasQtd > 1 ? 's' : ''} (${fmtBRL(foraPeriodo.vencidasValor)})`,
      )
    }
    const outros = foraPeriodo.totalFora - foraPeriodo.vencidasQtd
    if (outros > 0) partes.push(`${outros} em outros meses`)
    return (
      <div style={{ padding: 32, textAlign: 'center' }}>
        <div style={{ fontSize: 14, color: 'var(--ps-estrutura,#3D2314)', fontWeight: 600, marginBottom: 6 }}>
          Nenhuma {singular} vence em {mesAtual}.
        </div>
        <div style={{ fontSize: 13, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 70%, transparent)', marginBottom: 16 }}>
          {partes.length ? `Você tem ${partes.join(' e ')}.` : 'Há títulos fora deste período.'}
        </div>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
          {temVencidas && onVerVencidas && (
            <button type="button" onClick={onVerVencidas} style={{ ...btnSecundario, borderColor: '#DC2626', color: '#DC2626' }}>
              Ver vencidas
            </button>
          )}
          {onAmpliarPeriodo && (
            <button type="button" onClick={onAmpliarPeriodo} style={btnSecundario}>
              Ampliar período
            </button>
          )}
          {ctaNovo}
        </div>
      </div>
    )
  }

  // Há títulos no período, mas os filtros aplicados esconderam todos.
  if (filtrosOcultaram) {
    return (
      <div style={{ padding: 32, textAlign: 'center' }}>
        <div style={{ fontSize: 14, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 70%, transparent)', marginBottom: 12 }}>
          Nenhuma {singular} encontrada com os filtros aplicados. Ajuste ou limpe os filtros acima.
        </div>
        {ctaNovo}
      </div>
    )
  }

  // Empresa realmente sem nenhum título: convidar a cadastrar o primeiro.
  return (
    <div style={{ padding: 32, textAlign: 'center' }}>
      <div style={{ fontSize: 14, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 70%, transparent)', marginBottom: 12 }}>
        Nenhuma {singular} encontrada neste período. Que tal cadastrar a primeira?
      </div>
      {ctaNovo}
    </div>
  )
}

// RD-41 · chip de filtro ativo (rótulo + × p/ remover)
function FiltroChip({ label, onX }: { label: string; onX: () => void }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: '#F0ECE3', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 20%, transparent)', borderRadius: 16, padding: '3px 6px 3px 10px', fontSize: 11, fontWeight: 600, color: 'var(--ps-estrutura,#3D2314)' }}>
      {label}
      <button type="button" onClick={onX} aria-label="remover filtro" style={{ background: 'transparent', border: 'none', color: '#A32D2D', fontSize: 13, lineHeight: 1, cursor: 'pointer', padding: '0 2px' }}>×</button>
    </span>
  )
}

function Campo({ label, children, ajuda }: { label: string; children: React.ReactNode; ajuda?: string }) {
  return (
    <div>
      <label
        style={{
          display: 'flex',
          alignItems: 'center',
          fontSize: 11,
          color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 65%, transparent)',
          marginBottom: 4,
          fontWeight: 500,
        }}
      >
        {label}{ajuda && <AjudaCampo chave={ajuda} />}
      </label>
      {children}
    </div>
  )
}

function Th({ children, align = 'left', chave }: { children: React.ReactNode; align?: 'left' | 'right'; chave?: string }) {
  return (
    <th
      style={{
        padding: '10px 14px',
        textAlign: align,
        fontSize: 11,
        color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)',
        textTransform: 'uppercase',
        letterSpacing: 1,
        fontWeight: 500,
      }}
    >
      {chave
        ? <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: align === 'right' ? 'flex-end' : 'flex-start' }}>{children}<AjudaCampo chave={chave} /></span>
        : children}
    </th>
  )
}

function Td({ children, align = 'left' }: { children: React.ReactNode; align?: 'left' | 'right' }) {
  return (
    <td
      style={{
        padding: '12px 14px',
        textAlign: align,
        fontSize: 13,
        color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 85%, transparent)',
        verticalAlign: 'top',
      }}
    >
      {children}
    </td>
  )
}

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '8px 10px',
  border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 25%, transparent)',
  borderRadius: 6,
  fontSize: 13,
  background: '#FFFFFF',
  color: 'var(--ps-estrutura,#3D2314)',
  fontFamily: 'inherit',
}

const btnPaginacao = (disabled: boolean): React.CSSProperties => ({
  background: disabled ? '#F3EFE8' : '#FFFFFF',
  color: disabled ? 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 35%, transparent)' : 'var(--ps-estrutura,#3D2314)',
  border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 25%, transparent)',
  padding: '6px 14px',
  borderRadius: 6,
  fontSize: 12,
  cursor: disabled ? 'not-allowed' : 'pointer',
})
