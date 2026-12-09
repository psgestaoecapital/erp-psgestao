'use client'

// ONDA-A-INBOX-SELO-v1
// Blinda "Aplicar todos OURO" contra duplo-vinculo (via fn_conciliacao_rodar_lote),
// adiciona toggle de auto-conciliacao por empresa, selo de precisao em pendentes
// e aba "Conciliados". Linguagem CONCILIOU/CONCILIADO.

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import ExportarConciliacaoButton from '@/components/financeiro/ExportarConciliacaoButton'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { dataReferenciaSaldoOFX, rotuloDataSaldo, dtendDoOFX, saldoOFXValido, AVISO_SALDO_INVALIDO } from '@/lib/financeiro/saldoPorConta'
import { parseSaldoFechamento, ehLinhaSaldoOFX, parseValorOFX, decodificarOFX, mensagemErroOFX } from '@/lib/ofx-parser'
import { temConectorExtrato } from '@/lib/banco/extratoConector'
import ArquivarMovimentoModal from '@/components/conciliacao/ArquivarMovimentoModal'
import VincularVariosModal from '@/components/conciliacao/VincularVariosModal'
import AjustarValoresModal from '@/components/conciliacao/AjustarValoresModal'
import TransferenciaContaModal from '@/components/conciliacao/TransferenciaContaModal'
import PickerTituloExistenteModal from '@/components/conciliacao/PickerTituloExistenteModal'
import PagamentosDoTitulo from '@/components/conciliacao/PagamentosDoTitulo'
import RevisaoDuplicados from '@/components/conciliacao/RevisaoDuplicados'
import { valorReferencia, type BaixaTitulo, type TituloReceber } from '@/lib/conciliacao/baixasTitulo'
import { extrairContaOFX, contaOFXConfere, mensagemContaErrada, movimentosJaNoGrupo, type ContaOFX, type MovimentoExistente } from '@/lib/conciliacao/ofxContaConfere'
// #71 · Editar abre a MESMA tela da inclusão (NovaDespesaForm/NovaReceitaForm em modo edição)
import NovaDespesaModal from '@/components/financeiro/NovaDespesaModal'
import NovaReceitaModal from '@/components/financeiro/NovaReceitaModal'
import { rotuloLote } from '@/lib/conciliacao/rotuloLote'

// Tamanho da página da aba "Pendências do Sistema"
const PAGE_SISTEMA = 200

interface Item {
  movimento_id: string
  lote_nome: string | null
  tipo_lote: string | null
  data_transacao: string
  valor: number
  descricao: string | null
  natureza: string | null
  status: string
  sugestao_lancamento_tabela: string | null
  sugestao_lancamento_id: string | null
  sugestao_data: string | null
  sugestao_valor: number | null
  sugestao_contraparte: string | null
  sugestao_score: number | null
  sugestao_categoria: string | null
  // dupla-identificacao-v1: exato | ambiguo | revisar | quase_la | fraco
  sugestao_qualidade: string | null
  sugestao_qtd_candidatos: number | null
}

type IgnoradoMov = {
  id: string
  data_transacao: string | null
  valor: number
  descricao: string | null
  natureza: string | null
  motivo_status: string | null
}
const MOTIVO_IGNORADO: Record<string, string> = {
  saldo_informativo: 'Saldo informativo (ignorado automaticamente)',
  lancamento_futuro: 'Lançamento futuro',
  manual: 'Ignorado manualmente',
  // P0 duplicidade zero (CEO 09/12): repetidos separados na entrada do extrato — nunca somem, voltam com "Reincluir".
  duplicado_fitid: 'Repetido pelo código do banco',
  duplicado_exato: 'Repetido (já estava no extrato)',
  confirmado_duplicado: 'Confirmado como repetido',
  liquidou_no_extrato: 'Agendado que já saiu no extrato',
}
// Chave do "?" (RD-95) de cada motivo de repetido.
const AJUDA_MOTIVO_IGNORADO: Record<string, string> = {
  duplicado_fitid: 'conciliacao.motivo_repetido_codigo_banco',
  duplicado_exato: 'conciliacao.motivo_repetido_exato',
}
const motivoIgnoradoLabel = (m: string | null) =>
  MOTIVO_IGNORADO[m ?? ''] ?? (m ? `Ignorado · ${m}` : 'Ignorado')

interface Conciliado {
  movimento_id: string
  lote_id: string | null
  lote_nome: string | null
  data_transacao: string
  valor: number
  descricao: string | null
  natureza: string | null
  lancamento_tabela: string | null
  lancamento_id: string | null
  contraparte: string | null
  valor_lancamento: number | null
  data_lancamento: string | null
  precisao: number | null
  match_origem: string | null
  conciliado_em: string | null
}

// 2f1a465c item 1: movimento conciliado cujo título foi excluído (soft-delete) → órfão.
interface Orfao {
  movimento_id: string
  lote_id: string | null
  lote_nome: string | null
  data_transacao: string
  valor: number
  descricao: string | null
  natureza: string | null
  lancamento_tabela: string | null
  lancamento_id: string | null
  conciliado_em: string | null
}

// Títulos que compõem um movimento agrupado (fn_conciliacao_vinculos → itens[]).
interface VinculoItem {
  vinculo_id: string
  tabela: string | null
  lancamento_id: string | null
  valor: number | null
  contraparte: string | null
  descricao: string | null
  vencimento: string | null
}
type VinculosState = { loading: boolean; itens: VinculoItem[]; erro?: string }

// conciliacao-reorg-tela-v1
interface Lote {
  id: string
  nome: string | null
  tipo: string | null
  periodo_inicio: string | null
  periodo_fim: string | null
  total_movimentos: number | null
  total_conciliados: number | null
  total_pendentes: number | null
  total_ignorados: number | null
  created_at: string | null
}

interface PendenciaSistema {
  tabela: 'erp_pagar' | 'erp_receber' | string
  id: string
  natureza: 'debito' | 'credito' | string
  nome: string | null
  descricao: string | null
  categoria: string | null
  valor: number | null
  data_vencimento: string | null
  status: string | null
}

function fmt(n: number | null | undefined): string {
  return Number(n ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

// fix-conciliacao-exibicao-sinal-cor-por-natureza-v1
// Sinal/cor SEMPRE seguem `natureza` (debito = vermelho-, credito = verde+).
// valor positivo no banco; o sinal vem 100% da natureza.
function formatarValorMovimento(valor: number | null | undefined, natureza: string | null | undefined): { texto: string; cor: string } {
  const ehDebito = natureza === 'debito'
  const sinal = ehDebito ? '−' : '+'
  const cor = ehDebito ? 'var(--ps-vermelho,#A32D2D)' : '#3B6D11'
  return { texto: `${sinal} R$ ${fmt(Math.abs(Number(valor) || 0))}`, cor }
}

function fmtDate(s: string | null): string {
  if (!s) return '—'
  const d = s.split('T')[0]
  const [y, m, dd] = d.split('-')
  return `${dd}/${m}/${y}`
}

function fmtBR(d?: string | null): string {
  if (!d) return ''
  // Chamado #6733: data pura (YYYY-MM-DD) vira meia-noite UTC no new Date() e aparece um dia antes no fuso BR.
  const puro = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d)
  if (puro) return `${puro[3]}/${puro[2]}/${puro[1]}`
  return new Date(d).toLocaleDateString('pt-BR')
}

// ONDA-A-INBOX-SELO-v1: selo de precisao (escala 0-100, vinda de psgc_confianca/match_score)
function seloPrecisao(score?: number | null) {
  const s = Number(score ?? 0)
  if (s >= 90) return { emoji: '🟢', label: 'OURO',   cor: '#1B873F', bg: '#E7F4EC' }
  if (s >= 70) return { emoji: '🟡', label: 'PRATA',  cor: '#B7791F', bg: '#FBF3E0' }
  if (s >= 50) return { emoji: '🟠', label: 'BRONZE', cor: '#C05621', bg: '#FBEAE0' }
  return         { emoji: '🔴', label: 'BAIXA',  cor: '#C53030', bg: '#FCE8E8' }
}

function iconeOrigem(o?: string | null): string {
  return o === 'auto' ? '🤖 automático' : '👤 manual'
}

// dupla-identificacao-v1: selo de QUALIDADE do match (dupla identificação · RD-51).
// 'exato' auto-concilia; 'ambiguo' (empate) e 'revisar' (sem identificação) exigem humano.
function badgeQualidade(q?: string | null, qtd?: number | null): { label: string; cor: string; bg: string; forcaEscolha: boolean } | null {
  switch (q) {
    case 'ambiguo':
      return { label: `⚖️ EM DISPUTA · ${qtd ?? 2} candidatos`, cor: '#B23A00', bg: '#FBE9DE', forcaEscolha: true }
    case 'revisar':
      return { label: '🔎 REVISAR · confirme a identidade', cor: '#8A5A00', bg: '#FBEED2', forcaEscolha: false }
    case 'exato':
      return { label: '✅ IDENTIFICADO · único', cor: '#1B873F', bg: '#E7F4EC', forcaEscolha: false }
    default:
      return null
  }
}

// Sugestao_score do fn_conciliacao_inbox vem como 0-1 (legado). Normaliza para 0-100.
function scoreParaPercent(s: number | null | undefined): number {
  const v = Number(s ?? 0)
  if (v <= 1) return Math.round(v * 100)
  return Math.round(v)
}

// ONDA-A-IMPORTADOR-OFX-v1: parser OFX simples (regex sobre STMTTRN)
interface MovimentoOFX {
  data_transacao: string
  valor: number
  natureza: 'debito' | 'credito'
  descricao: string
  id_externo: string | null
}

// conciliacao-tela-sugestoes-acoes-v1
interface SugestaoMatch {
  lancamento_tabela: 'erp_pagar' | 'erp_receber' | string
  lancamento_id: string
  data_lancamento: string | null
  valor_lancamento: number | null
  descricao_lancamento: string | null
  contraparte: string | null
  match_score: number
  match_categoria: 'perfeito' | 'quase' | 'fraco' | string
  motivo: string | null
}

function parseOFX(text: string): MovimentoOFX[] {
  const movimentos: MovimentoOFX[] = []
  const blocos = text.split(/<STMTTRN>/i).slice(1)
  for (const b of blocos) {
    const tx = b.split(/<\/STMTTRN>/i)[0]
    const get = (tag: string) => {
      const m = tx.match(new RegExp('<' + tag + '>([^<\\r\\n]+)', 'i'))
      return m ? m[1].trim() : ''
    }
    const dt = get('DTPOSTED').slice(0, 8)
    if (dt.length < 8) continue
    const data_transacao = `${dt.slice(0, 4)}-${dt.slice(4, 6)}-${dt.slice(6, 8)}`
    const amtBruto = get('TRNAMT')
    const amt = parseValorOFX(amtBruto)
    if (amt === null) {
      throw new Error(`Valor inválido no lançamento ${movimentos.length + 1} do OFX (TRNAMT "${amtBruto}")`)
    }
    movimentos.push({
      data_transacao,
      valor: Math.abs(amt),
      natureza: amt < 0 ? 'debito' : 'credito',
      descricao: (get('MEMO') || get('NAME') || 'Movimento').slice(0, 200),
      // FITID é a chave forte de dedup; muitos bancos (ex.: Cresol) não mandam FITID → cai pra
      // CHECKNUM/REFNUM. Sem nenhum → null (a RPC deduplica por data+valor+descrição normalizada).
      id_externo: get('FITID') || get('CHECKNUM') || get('REFNUM') || null,
    })
  }
  return movimentos
}

export default function InboxPage() {
  const router = useRouter()
  const { companyIds, selInfo } = useCompanyIds()
  const empresaUnica = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : null

  const [items, setItems] = useState<Item[]>([])
  const [conciliados, setConciliados] = useState<Conciliado[]>([])
  // 2f1a465c item 1: conciliados cujo título foi excluído (soft-delete) — ver carregarOrfaos.
  const [orfaos, setOrfaos] = useState<Orfao[]>([])
  // expandir fatura agrupada → títulos (fn_conciliacao_vinculos), por movimento_id
  const [vinculosExp, setVinculosExp] = useState<Record<string, VinculosState>>({})
  // RD-41 · aba de ruído ignorado (saldo/futuro/manual), reversível.
  const [ignorados, setIgnorados] = useState<IgnoradoMov[]>([])
  const [avisoOk, setAvisoOk] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [soOuro, setSoOuro] = useState(false)
  const [aba, setAba] = useState<'pendentes' | 'conciliados' | 'ignorados'>('pendentes')
  // Camada1/Fatia1 estabilizacao conciliacao (08/07): busca, contador por natureza, editar linha sistema
  const [busca, setBusca] = useState('')
  const [filtroNatExtrato, setFiltroNatExtrato] = useState<'todos' | 'credito' | 'debito'>('todos')
  const [editando, setEditando] = useState<{ tipo: 'pagar' | 'receber'; itemId: string } | null>(null)
  // conciliacao-reorg-tela-v1: ancorar inbox no extrato (por lote) + aba "Sistema"
  const [modo, setModo] = useState<'extrato' | 'sistema'>('extrato')
  const [lotes, setLotes] = useState<Lote[]>([])
  const [tipoExtrato, setTipoExtrato] = useState<'bancario' | 'cartao_despesa'>('bancario')
  const [loteSelId, setLoteSelId] = useState<string | null>(null)
  const [filtroNat, setFiltroNat] = useState<'todos' | 'debito' | 'credito'>('todos')
  const [pendenciasSistema, setPendenciasSistema] = useState<PendenciaSistema[]>([])
  const [loadingSistema, setLoadingSistema] = useState(false)
  // Paginação da aba "Pendências do Sistema" (há empresas com dezenas de milhares de pendências; o teto fixo escondia o resto)
  const [pgSistema, setPgSistema] = useState(0)
  const [temProxSistema, setTemProxSistema] = useState(false)
  const [autoGlobal, setAutoGlobal] = useState(false)
  const [aplicandoIds, setAplicandoIds] = useState<Set<string>>(new Set())
  const [conciliandoLote, setConciliandoLote] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [arquivando, setArquivando] = useState<Item | null>(null)
  const [vinculandoVarios, setVinculandoVarios] = useState<Item | null>(null)
  const [transferindo, setTransferindo] = useState<Item | null>(null)
  const [pesquisandoConta, setPesquisandoConta] = useState<Item | null>(null)
  // conciliacao-ajuste-diferenca-no-conciliar-v1
  const [ajuste, setAjuste] = useState<null | {
    movimentoId: string
    lancamentoId: string
    tipo: 'pagar' | 'receber'
    valorOriginal: number
    valorBanco: number
    descricao?: string
    aplicar: () => Promise<void>
  }>(null)
  // conciliacao-tela-sugestoes-acoes-v1: top-N sugestoes via fn_conciliacao_sugerir_match
  const [sugestoesPorMov, setSugestoesPorMov] = useState<Record<string, SugestaoMatch[]>>({})
  const [carregandoSug, setCarregandoSug] = useState<Set<string>>(new Set())
  const [expandidos, setExpandidos] = useState<Set<string>>(new Set())
  // ONDA-A-IMPORTADOR-OFX-v1
  const [showImport, setShowImport] = useState(false)
  // Sincronizar extrato direto do banco (Sicoob-agnostic) — puxa via API
  const [sincExtratoBusy, setSincExtratoBusy] = useState(false)
  // #88: o botão só aparece se a empresa tem conexão ativa de um banco COM conector de extrato (hoje só Sicoob)
  const [temExtratoApi, setTemExtratoApi] = useState(false)
  const [contas, setContas] = useState<{ id: string; nome: string | null; banco: string | null; banco_codigo: string | null; agencia: string | null; conta: string | null }[]>([])
  const [contaImportId, setContaImportId] = useState<string>('')
  // Deep-link do Raio-X (caixa do grupo, item #5 go-live): ?conta=<id>&dif=<valor> chega direto nesta conta,
  // com a diferença sistema×banco a explicar. Lido do window.location (client-only, sem Suspense).
  const [deepLink, setDeepLink] = useState<{ conta: string; dif: number | null } | null>(null)
  const [arquivoOFX, setArquivoOFX] = useState<File | null>(null)
  const [importando, setImportando] = useState(false)

  async function carregar() {
    if (!empresaUnica) return
    if (!loteSelId) { setItems([]); setLoading(false); return }
    setLoading(true)
    const { data, error } = await supabase.rpc('fn_conciliacao_inbox', {
      p_lote_id: loteSelId,
      p_company_id: empresaUnica,
      p_status: 'pendente',
      p_limite: 200,
    })
    if (error) setErro(erroAmigavel(error))
    setItems((data ?? []) as Item[])
    setLoading(false)
  }

  // fix-conciliacao-pendentes-filtro-lote-v1: trocar tipo Banco/Cartao reseta lote
  function trocarTipo(t: 'bancario' | 'cartao_despesa') {
    setTipoExtrato(t)
    setLoteSelId(lotes.find((l) => l.tipo === t)?.id ?? null)
  }

  async function carregarLotes(seletor?: (lst: Lote[]) => Lote | undefined) {
    if (!empresaUnica) return
    const { data } = await supabase
      .from('conciliacao_lote')
      .select('id,nome,tipo,periodo_inicio,periodo_fim,total_movimentos,total_conciliados,total_pendentes,total_ignorados,created_at')
      .eq('company_id', empresaUnica)
      .order('created_at', { ascending: false })
    const lst = (data ?? []) as Lote[]
    setLotes(lst)
    if (seletor) {
      const escolhido = seletor(lst)
      if (escolhido) setLoteSelId(escolhido.id)
    } else if (loteSelId == null || !lst.some((l) => l.id === loteSelId)) {
      const primeiroDoTipo = lst.find((l) => l.tipo === tipoExtrato)
      setLoteSelId(primeiroDoTipo?.id ?? lst[0]?.id ?? null)
    }
  }

  async function carregarPendenciasSistema() {
    if (!empresaUnica) return
    setLoadingSistema(true)
    const loteSel = lotes.find((l) => l.id === loteSelId)
    const ini = loteSel?.periodo_inicio ?? new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10)
    const fim = loteSel?.periodo_fim ?? null
    // pede 1 a mais que a página para saber, sem um COUNT extra, se existe próxima página
    const { data, error } = await supabase.rpc('fn_conciliacao_pendencias_sistema', {
      p_company_id: empresaUnica,
      p_natureza: filtroNat === 'todos' ? null : filtroNat,
      p_data_ini: ini,
      p_data_fim: fim,
      p_limite: PAGE_SISTEMA + 1,
      p_offset: pgSistema * PAGE_SISTEMA,
    })
    if (error) {
      // criterio c/e (RD-98): nao deixar a aba "verde-vazia" quando a query falha —
      // erro != "sem pendencias". Avisa em linguagem do usuario e preserva a lista atual.
      setErro(erroAmigavel(error, 'Não foi possível carregar as pendências do sistema agora. Tente de novo em instantes.'))
      setLoadingSistema(false)
      return
    }
    // paginação: pedimos PAGE_SISTEMA + 1 p/ saber se há próxima, sem COUNT extra
    const linhas = (data ?? []) as PendenciaSistema[]
    setTemProxSistema(linhas.length > PAGE_SISTEMA)
    setPendenciasSistema(linhas.slice(0, PAGE_SISTEMA))
    setLoadingSistema(false)
  }

  async function carregarConciliados() {
    if (!empresaUnica) return
    const { data, error } = await supabase.rpc('fn_conciliacao_conciliados', {
      p_company_id: empresaUnica,
      p_limite: 500,
    })
    if (error) {
      // criterio c/e (RD-98): erro de query nao pode virar aba "Conciliados" vazia e silenciosa.
      setErro(erroAmigavel(error, 'Não foi possível carregar os conciliados agora. Tente de novo em instantes.'))
      return
    }
    setConciliados((data ?? []) as Conciliado[])
  }

  // 2f1a465c item 1: movimentos conciliados cujo título foi EXCLUÍDO (soft-delete).
  // A fn_conciliacao_conciliados os esconde de propósito (#71/#38: não vazar dado velho),
  // mas o contador do lote (total_conciliados) ainda os contava → a barra mentia
  // "extrato fechado". Listamos para (1) não contar como resolvidos e (2) permitir
  // desvincular (o movimento volta às Pendências e pode ser reconciliado com o título certo).
  async function carregarOrfaos() {
    if (!empresaUnica) { setOrfaos([]); return }
    const { data, error } = await supabase.rpc('fn_conciliacao_conciliados_orfaos', {
      p_company_id: empresaUnica,
      p_limite: 500,
    })
    if (!error) setOrfaos((data ?? []) as Orfao[])
  }

  // Desvincula um movimento órfão: volta a Pendências. 1:1 (lancamento_id) usa
  // fn_conciliacao_desvincular (reseta pelo próprio movimento, mesmo com o título já excluído);
  // agrupado (sem lancamento_id) usa fn_conciliacao_desvincular_movimento.
  async function desvincularOrfao(o: Orfao) {
    const falhou = (msg: string) => { setErro(msg); alert(msg) }
    if (!confirm('Desvincular este movimento? O título por trás foi excluído; o movimento volta para Pendências para você reconciliá-lo com o título certo.')) return
    let error: { message?: string } | null = null
    let r: { sucesso?: boolean; erro?: string; msg?: string } = {}
    if (o.lancamento_id && o.lancamento_tabela) {
      const res = await supabase.rpc('fn_conciliacao_desvincular', {
        p_lancamento_id: o.lancamento_id,
        p_tipo: o.lancamento_tabela.replace(/^erp_/, ''),
      })
      error = res.error; r = (res.data ?? {}) as typeof r
    } else {
      const res = await supabase.rpc('fn_conciliacao_desvincular_movimento', {
        p_movimento_id: o.movimento_id,
      })
      error = res.error; r = (res.data ?? {}) as typeof r
    }
    if (error) { falhou(erroAmigavel(error, 'Não consegui desvincular agora. Tente de novo em instantes.')); return }
    if (r.sucesso === false) { falhou('Não desvinculou: ' + (r.msg ?? r.erro ?? 'erro desconhecido')); return }
    await carregarConciliados()
    await carregarOrfaos()
    await carregar()
  }

  // Expande/recolhe os títulos de uma fatura agrupada (lancamento_id NULL).
  async function toggleVinculos(movId: string) {
    if (vinculosExp[movId]) {           // já aberto → recolhe
      setVinculosExp((m) => { const n = { ...m }; delete n[movId]; return n })
      return
    }
    setVinculosExp((m) => ({ ...m, [movId]: { loading: true, itens: [] } }))
    const { data, error } = await supabase.rpc('fn_conciliacao_vinculos', { p_movimento_id: movId })
    const j = data as { ok?: boolean; itens?: VinculoItem[]; erro?: string } | null
    if (error || !j?.ok) {
      setVinculosExp((m) => ({ ...m, [movId]: { loading: false, itens: [], erro: error?.message ?? j?.erro ?? 'falhou' } }))
      return
    }
    setVinculosExp((m) => ({ ...m, [movId]: { loading: false, itens: j.itens ?? [] } }))
  }

  // Ignorados (ruído) — leitura direta (RLS escopa por empresa) pra trazer motivo_status.
  async function carregarIgnorados() {
    if (!empresaUnica) return
    const { data } = await supabase.from('conciliacao_movimento')
      .select('id, data_transacao, valor, descricao, natureza, motivo_status')
      .eq('company_id', empresaUnica).eq('status', 'ignorado')
      .order('data_transacao', { ascending: false }).limit(500)
    setIgnorados((data ?? []) as IgnoradoMov[])
  }

  // Reincluir (desfaz) → volta pra pendentes. Reversibilidade Pilar 1.
  async function reincluir(id: string) {
    const { data, error } = await supabase.rpc('fn_conciliacao_reincluir_movimento', { p_movimento_id: id })
    if (error) { setErro(erroAmigavel(error, 'Não consegui reincluir o movimento agora. Tente de novo em instantes.')); return }
    const j = data as { sucesso?: boolean; erro?: string } | null
    if (!j?.sucesso) { setErro('Não foi possível reincluir: ' + (j?.erro ?? 'erro')); return }
    setAvisoOk('REINCLUIU · voltou para pendentes')
    await Promise.all([carregarIgnorados(), carregar()])
    setTimeout(() => setAvisoOk(null), 4000)
  }

  async function carregarConfig() {
    if (!empresaUnica) return
    const { data } = await supabase
      .from('erp_conciliacao_config')
      .select('auto_conciliar_global')
      .eq('company_id', empresaUnica)
      .maybeSingle()
    setAutoGlobal(data?.auto_conciliar_global ?? false)
  }

  async function carregarContas() {
    if (!empresaUnica) return
    const { data } = await supabase
      .from('erp_banco_contas')
      .select('id,nome,banco,banco_codigo,agencia,conta')
      .eq('company_id', empresaUnica)
      .eq('ativo', true)
      .order('nome')
    setContas(data ?? [])
    const { data: cfgs } = await supabase
      .from('erp_banco_provider_config')
      .select('provider')
      .eq('company_id', empresaUnica)
      .eq('ativo', true)
      .eq('cap_extrato', true)
    setTemExtratoApi(((cfgs ?? []) as { provider: string }[]).some((c) => temConectorExtrato(c.provider)))
  }

  async function sincronizarExtratoAgora() {
    if (!empresaUnica || sincExtratoBusy) return
    setSincExtratoBusy(true)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const r = await fetch('/api/banco/extrato/sync', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'content-type': 'application/json',
          authorization: session ? `Bearer ${session.access_token}` : '',
        },
        body: JSON.stringify({ company_id: empresaUnica }),
      })
      const j = await r.json()
      if (!j.ok) { alert(j.erro || 'Nao foi possivel sincronizar o extrato.'); return }
      const ins = Number(j.inseridos ?? 0)
      const ign = Number(j.ignorados ?? 0)
      const sug = Number(j.sugestoes ?? 0)
      alert(`Extrato SINCRONIZOU. ${ins} novo(s) movimento(s), ${ign} ignorado(s) (ja existiam). ${sug} sugestao(oes) geradas.`)
      // Recarregar lista de lotes/movimentos
      window.location.reload()
    } catch (e) {
      alert(`Falha ao sincronizar: ${(e as Error).message || 'erro de rede'}`)
    } finally {
      setSincExtratoBusy(false)
    }
  }

  // Trava do OFX (Jordana 20/10): de quem é a conta do arquivo, entre as contas que o usuário enxerga (RLS).
  async function acharContaDoOFX(ofx: ContaOFX): Promise<{ nome: string | null; empresa: string | null } | null> {
    const { data } = await supabase
      .from('erp_banco_contas')
      .select('nome,banco,banco_codigo,agencia,conta,company_id')
      .eq('ativo', true)
      .not('conta', 'is', null)
      .limit(1000)
    const achada = (data ?? []).find((c) => contaOFXConfere(ofx, c).confere === true)
    if (!achada) return null
    const { data: emp } = await supabase
      .from('companies')
      .select('nome_fantasia,razao_social')
      .eq('id', achada.company_id)
      .maybeSingle()
    return { nome: achada.nome, empresa: emp?.nome_fantasia || emp?.razao_social || null }
  }

  // Aviso (Jordana 20/10): movimentos do arquivo já importados em outra empresa do MESMO grupo
  // (mesmo FITID, ou mesma data + valor + descrição). Devolve o texto do aviso ou null.
  async function avisoMovimentosNoGrupo(movs: MovimentoOFX[]): Promise<string | null> {
    if (!empresaUnica || movs.length === 0) return null
    const { data: emp } = await supabase.from('companies').select('group_id').eq('id', empresaUnica).maybeSingle()
    if (!emp?.group_id) return null
    const { data: irmas } = await supabase
      .from('companies')
      .select('id,nome_fantasia,razao_social')
      .eq('group_id', emp.group_id)
      .neq('id', empresaUnica)
    if (!irmas || irmas.length === 0) return null
    const datas = movs.map((m) => m.data_transacao).sort()
    const { data: existentes } = await supabase
      .from('conciliacao_movimento')
      .select('company_id,id_externo,data_transacao,valor,natureza,descricao')
      .in('company_id', irmas.map((i) => i.id))
      .gte('data_transacao', datas[0])
      .lte('data_transacao', datas[datas.length - 1])
      .limit(5000)
    const contagem = movimentosJaNoGrupo(movs, (existentes ?? []) as MovimentoExistente[])
    const partes = irmas
      .filter((i) => contagem[i.id])
      .map((i) => `${contagem[i.id]} na empresa ${i.nome_fantasia || i.razao_social || i.id}`)
    if (partes.length === 0) return null
    return `Atenção: movimentos deste arquivo já foram importados em outra empresa do grupo (${partes.join('; ')}). ` +
      'Confira se o extrato é mesmo desta empresa e desta conta.\n\nImportar mesmo assim?'
  }

  async function importarOFX() {
    if (!empresaUnica || !contaImportId || !arquivoOFX) {
      alert('Escolha a conta e o arquivo OFX.')
      return
    }
    setImportando(true)
    try {
      const text = decodificarOFX(await arquivoOFX.arrayBuffer())
      const brutos = parseOFX(text)
      // Adendo #1541 "Saldo Anterior": alguns bancos emitem o saldo como uma LINHA <STMTTRN>
      // ("SALDO ANTERIOR" / "SALDO DO DIA" / só "SALDO"). Isso NÃO é movimento — separa aqui:
      // as linhas de saldo NUNCA viram conciliacao_movimento; a mais recente serve de fallback
      // do saldo de fechamento quando o arquivo não trouxe <LEDGERBAL>.
      const linhasSaldo = brutos.filter((m) => ehLinhaSaldoOFX(m.descricao))
      const movimentos = brutos.filter((m) => !ehLinhaSaldoOFX(m.descricao))
      if (movimentos.length === 0) {
        alert('Nenhuma transação encontrada no arquivo OFX.')
        setImportando(false)
        return
      }
      // Trava: o banco/conta do arquivo tem de ser a conta escolhida (extrato de outra empresa não entra).
      const contaArquivo = extrairContaOFX(text)
      const contaEscolhida = contas.find((c) => c.id === contaImportId)
      if (contaArquivo && contaEscolhida && contaOFXConfere(contaArquivo, contaEscolhida).confere === false) {
        alert(mensagemContaErrada(contaArquivo, contaEscolhida, await acharContaDoOFX(contaArquivo)))
        return
      }
      const avisoGrupo = await avisoMovimentosNoGrupo(movimentos)
      if (avisoGrupo && !window.confirm(avisoGrupo)) return
      const hash = `${text.length}-${movimentos[0]?.id_externo ?? ''}-${movimentos[movimentos.length - 1]?.id_externo ?? ''}`
      // Prévia (fix extrato sobreposto): confere período repetido e conta antes de gravar. Se o período
      // deste arquivo cruza um lote já importado da mesma conta, mostra o resumo e pede confirmação.
      const { data: prev } = await supabase.rpc('fn_conciliacao_previa_lote', {
        p_company_id: empresaUnica,
        p_movimentos: movimentos,
        p_conta_bancaria_id: contaImportId,
        p_cartao_id: null,
        p_arquivo_hash: hash,
      })
      const pv = (prev ?? {}) as { sobrepoe_periodo?: boolean; periodo_inicio?: string; periodo_fim?: string; lote_sobreposto_em?: string; novos?: number; ja_existiam?: number; possiveis_duplicados?: number; agendados?: number }
      if (pv.sobrepoe_periodo) {
        const ddmm = (s?: string) => (s ? s.split('-').reverse().slice(0, 2).join('/') : '—')
        const msg = `Este extrato repete o período ${ddmm(pv.periodo_inicio)}–${ddmm(pv.periodo_fim)}` +
          (pv.lote_sobreposto_em ? `, já importado em ${ddmm(pv.lote_sobreposto_em)}` : '') + '.\n' +
          `${pv.novos ?? 0} novos · ${pv.ja_existiam ?? 0} já existiam · ${pv.possiveis_duplicados ?? 0} parecem repetidos · ${pv.agendados ?? 0} agendados.\n\nImportar mesmo assim?`
        if (!window.confirm(msg)) { setImportando(false); return }
      }
      // Saldo Bancário: extrai o saldo de fechamento (LEDGERBAL) do OFX e deixa o backend gravá-lo
      // na MESMA transação do lote (ponto único de escrita, RD-65). Sem LEDGERBAL → segue sem saldo.
      // #3952: a data do saldo é o FIM do dia a que ele se refere (nunca antes do último movimento do arquivo).
      const saldo = parseSaldoFechamento(text)
      // #4969: DTASOF zerado (Bradesco "00000000") → último movimento ou DTEND; sem valor/data válidos → aviso, não grava.
      const saldoDataRef = saldo.presente ? dataReferenciaSaldoOFX(saldo.dtasof_bruto, movimentos.map((m) => m.data_transacao), dtendDoOFX(text)) : null
      const saldoLedgerOk = saldo.presente && saldoOFXValido(saldo.valor, saldoDataRef)
      // Fallback do saldo pela linha "SALDO ANTERIOR/DO DIA": só quando NÃO há LEDGERBAL (este tem
      // prioridade). Pega a linha de saldo mais recente do arquivo (>= mantém a última em empate de
      // data). O valor volta ao sinal contábil (débito → negativo). origem 'ofx_saldo_linha'.
      const saldoLinha = (() => {
        if (saldo.presente || linhasSaldo.length === 0) return null
        let melhor = linhasSaldo[0]
        for (const l of linhasSaldo) if (l.data_transacao >= melhor.data_transacao) melhor = l
        const valorAssinado = melhor.natureza === 'debito' ? -melhor.valor : melhor.valor
        return { valor: valorAssinado, dataISO: `${melhor.data_transacao}T00:00:00`, descricao: melhor.descricao }
      })()
      const temSaldo = saldo.presente || saldoLinha !== null
      const { data, error } = await supabase.rpc('fn_conciliacao_criar_lote', {
        p_company_id: empresaUnica,
        p_tipo: 'bancario',
        p_origem: 'ofx',
        p_nome: arquivoOFX.name,
        p_arquivo_nome: arquivoOFX.name,
        p_arquivo_hash: hash,
        p_storage_path: null,
        p_movimentos: movimentos,
        p_conta_bancaria_id: contaImportId,
        p_saldo_fechamento: saldo.presente ? (saldoLedgerOk ? saldo.valor : null) : (saldoLinha ? saldoLinha.valor : null),
        p_saldo_data: saldo.presente ? (saldoLedgerOk ? saldoDataRef : null) : (saldoLinha ? saldoLinha.dataISO : null),
        p_saldo_bruto: saldo.presente
          ? { balamt_bruto: saldo.balamt_bruto, dtasof_bruto: saldo.dtasof_bruto, origem: 'ofx' }
          : (saldoLinha ? { origem: 'ofx_saldo_linha', descricao_linha: saldoLinha.descricao } : null),
      })
      if (error) throw error
      const r = (data ?? {}) as { sucesso?: boolean; erro?: string; lote_id?: string | null; mensagem?: string; importados_novos?: number; ignorados_duplicados?: number; total_recebidos?: number; saldo?: { ok?: boolean; gravado?: boolean; motivo?: string; saldo_novo?: number } | null }
      if (r.sucesso === false) {
        if (r.erro === 'arquivo_duplicado') { alert('Esse arquivo já foi importado antes.'); return }
        throw new Error(r.erro ?? 'Falha ao criar lote')
      }
      // Resumo honesto (importados / ignorados / já existiam) — dedup por transação (FIX #8).
      const novos = r.importados_novos ?? 0, ign = r.ignorados_duplicados ?? 0
      // Linha de saldo do banco: gravado, mantido (leitura mais antiga) ou não veio no arquivo.
      // Valor/data efetivos: LEDGERBAL quando presente, senão a linha "SALDO ANTERIOR/DO DIA".
      const saldoValor = saldo.presente ? saldo.valor : (saldoLinha ? saldoLinha.valor : null)
      const saldoDataISO = saldo.presente ? saldoDataRef : (saldoLinha ? saldoLinha.dataISO : null)
      let linhaSaldo = ''
      if (!temSaldo) {
        linhaSaldo = '\nEste arquivo não trouxe o saldo do banco.'
      } else if (saldo.presente && !saldoLedgerOk) {
        linhaSaldo = `\n${AVISO_SALDO_INVALIDO}`
      } else if (r.saldo?.gravado === false && r.saldo?.motivo === 'leitura_mais_antiga') {
        linhaSaldo = '\nSaldo mais antigo que o já registrado — mantido.'
      } else if (r.saldo?.ok && saldoValor != null) {
        const dia = saldoDataISO ? rotuloDataSaldo(saldoDataISO) : '—'
        const val = saldoValor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
        const fonte = saldo.presente ? '' : ' (linha de saldo do extrato)'
        linhaSaldo = `\nSaldo do banco (${dia}): ${val}${fonte}`
      }
      alert((r.mensagem ?? (novos === 0
        ? `Nenhum lançamento novo — todos os ${r.total_recebidos ?? movimentos.length} já estavam no sistema.`
        : ign > 0
          ? `✅ ${novos} novos importados. ${ign} já existiam e foram ignorados (sem duplicar).`
          : `✅ ${novos} lançamentos importados.`)) + linhaSaldo)
      setShowImport(false)
      setArquivoOFX(null)
      setContaImportId('')
      // re-carrega lotes e seleciona o novo (lote_id é null quando 0 novos)
      await carregarLotes((lst) =>
        r.lote_id ? lst.find((l) => l.id === r.lote_id) : lst[0],
      )
    } catch (e) {
      alert('Erro ao importar OFX: ' + mensagemErroOFX(e))
    } finally {
      setImportando(false)
    }
  }

  async function toggleAutoGlobal(v: boolean) {
    if (!empresaUnica) return
    setAutoGlobal(v)
    const { error } = await supabase.from('erp_conciliacao_config').upsert({
      company_id: empresaUnica,
      auto_conciliar_global: v,
      updated_at: new Date().toISOString(),
    })
    if (error) {
      setErro(erroAmigavel(error, 'Não consegui salvar a preferência agora. Tente de novo em instantes.'))
      setAutoGlobal(!v)
    }
  }

  useEffect(() => {
    /* eslint-disable-next-line react-hooks/set-state-in-effect */
    void carregarLotes()
    void carregarConfig()
    void carregarContas()
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [empresaUnica])

  // Deep-link do Raio-X: ao abrir com ?conta=<id>, pré-seleciona a conta no importador e abre o painel,
  // mostrando a diferença a explicar. Só na montagem (client-only); nunca derruba a tela se vier vazio.
  useEffect(() => {
    try {
      const sp = new URLSearchParams(window.location.search)
      const conta = sp.get('conta')
      if (!conta) return
      const difRaw = sp.get('dif')
      const dif = difRaw != null && difRaw !== '' && Number.isFinite(Number(difRaw)) ? Number(difRaw) : null
      /* eslint-disable-next-line react-hooks/set-state-in-effect */
      setDeepLink({ conta, dif })
      setContaImportId(conta)
      setShowImport(true)
    } catch { /* sem window/URL — ignora */ }
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [])

  useEffect(() => {
    // quando troca o tipo de extrato, escolher o 1o lote daquele tipo
    if (lotes.length === 0) return
    const sel = lotes.find((l) => l.tipo === tipoExtrato)
    /* eslint-disable-next-line react-hooks/set-state-in-effect */
    setLoteSelId(sel?.id ?? null)
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [tipoExtrato])

  useEffect(() => {
    if (modo !== 'extrato') return
    /* eslint-disable-next-line react-hooks/set-state-in-effect */
    void carregar()
    void carregarConciliados()
    void carregarOrfaos()
    void carregarIgnorados()
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [loteSelId, modo])

  useEffect(() => {
    /* eslint-disable-next-line react-hooks/set-state-in-effect */
    if (modo === 'sistema') void carregarPendenciasSistema()
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [modo, filtroNat, loteSelId, pgSistema])

  // trocar filtro de natureza ou lote volta para a 1ª página (senão o offset ficaria num vazio)
  useEffect(() => {
    /* eslint-disable-next-line react-hooks/set-state-in-effect */
    setPgSistema(0)
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [filtroNat, loteSelId, modo])

  const filtrados = useMemo(() => {
    let base = soOuro ? items.filter((i) => (i.sugestao_score ?? 0) >= 0.8) : items
    if (filtroNatExtrato !== 'todos') base = base.filter((i) => i.natureza === filtroNatExtrato)
    const q = busca.trim().toLowerCase()
    if (q) base = base.filter((i) =>
      (i.descricao ?? '').toLowerCase().includes(q) ||
      fmt(i.valor).includes(q) || String(i.valor ?? '').includes(q))
    return base
  }, [items, soOuro, filtroNatExtrato, busca])

  // conciliacao-ajuste-diferenca-no-conciliar-v1: tolerancia 1 centavo
  const TOL_DIF = 0.01
  function conciliarComAjuste(p: {
    movimentoId: string
    valorBanco: number
    valorLancamento: number
    lancamentoId: string
    lancamentoTabela: string
    descricao?: string
    aplicar: () => Promise<void>
  }) {
    if (Math.abs(p.valorBanco - p.valorLancamento) <= TOL_DIF) {
      void p.aplicar()
      return
    }
    setAjuste({
      movimentoId: p.movimentoId,
      lancamentoId: p.lancamentoId,
      tipo: p.lancamentoTabela === 'erp_receber' ? 'receber' : 'pagar',
      valorOriginal: p.valorLancamento,
      valorBanco: p.valorBanco,
      descricao: p.descricao,
      aplicar: p.aplicar,
    })
  }

  // Trava ao conciliar (fix extrato sobreposto, item d): aplicar_match devolve status_resultado
  // 'duplicidade' quando já existe outro conciliado igual (conta+data+valor+natureza). Pede o motivo
  // e, se informado, reenvia com p_motivo (fica no histórico). Retorno: { cancelado?, erro? }.
  async function conciliarComTravaDuplicidade(
    movimentoId: string, lancTabela: string, lancId: string, operadorId: string,
  ): Promise<{ cancelado?: boolean; erro?: string }> {
    type MatchRow = { status_resultado?: string; mensagem?: string }
    const chamar = (motivo?: string) =>
      supabase.rpc('fn_conciliacao_aplicar_match', {
        p_movimento_id: movimentoId,
        p_lancamento_tabela: lancTabela,
        p_lancamento_id: lancId,
        p_operador_id: operadorId,
        p_origem: 'manual',
        ...(motivo ? { p_motivo: motivo } : {}),
      })
    let { data, error } = await chamar()
    let row: MatchRow | null = Array.isArray(data) ? (data[0] as MatchRow) : (data as MatchRow | null)
    if (!error && row?.status_resultado === 'duplicidade') {
      const motivo = window.prompt(
        (row.mensagem ?? 'Possível duplicidade com um lançamento já conciliado.') +
          '\n\nSe NÃO for cópia, escreva o motivo para conciliar assim mesmo (fica no histórico):',
        '',
      )
      if (!motivo || !motivo.trim()) return { cancelado: true }
      ;({ data, error } = await chamar(motivo.trim()))
      row = Array.isArray(data) ? (data[0] as MatchRow) : (data as MatchRow | null)
    }
    if (error) return { erro: erroAmigavel(error) }
    if (row?.status_resultado === 'erro' || row?.status_resultado === 'duplicidade') {
      return { erro: row.mensagem ?? 'Não foi possível aplicar o match.' }
    }
    return {}
  }

  async function aplicarMatch(it: Item) {
    if (!it.sugestao_lancamento_tabela || !it.sugestao_lancamento_id) return
    const { data: userResp } = await supabase.auth.getUser()
    const operadorId = userResp.user?.id ?? null
    if (!operadorId) { setErro('Sessão expirada · faça login novamente'); return }
    const lancTabela = it.sugestao_lancamento_tabela
    const lancId = it.sugestao_lancamento_id
    const valorBanco = Math.abs(Number(it.valor) || 0)
    // #106: título a receber com pagamento já registrado → compara o crédito com o pagamento/saldo, não com o valor cheio
    let valorLancamento = Number(it.sugestao_valor ?? 0)
    if (lancTabela === 'erp_receber') {
      const [{ data: t }, { data: b }] = await Promise.all([
        supabase.from('erp_receber').select('valor, juros, multa, desconto, valor_pago').eq('id', lancId).maybeSingle(),
        supabase.from('erp_receber_baixa').select('id, valor, data, forma, movimento_banco_id').eq('receber_id', lancId).is('deleted_at', null),
      ])
      if (t && (b ?? []).length > 0) valorLancamento = valorReferencia(t as TituloReceber, (b ?? []) as BaixaTitulo[], valorBanco)
    }

    conciliarComAjuste({
      movimentoId: it.movimento_id,
      valorBanco,
      valorLancamento,
      lancamentoId: lancId,
      lancamentoTabela: lancTabela,
      descricao: it.descricao ?? undefined,
      aplicar: async () => {
        setAplicandoIds(new Set([...aplicandoIds, it.movimento_id]))
        const r = await conciliarComTravaDuplicidade(it.movimento_id, lancTabela, lancId, operadorId)
        if (r.cancelado) {
          await carregar()
          const nsc = new Set(aplicandoIds); nsc.delete(it.movimento_id); setAplicandoIds(nsc)
          return
        }
        if (r.erro) setErro(r.erro)
        await carregar()
        const ns = new Set(aplicandoIds); ns.delete(it.movimento_id); setAplicandoIds(ns)
      },
    })
  }

  async function rejeitar(it: Item) {
    if (!it.sugestao_lancamento_tabela || !it.sugestao_lancamento_id) return
    const { data: userResp } = await supabase.auth.getUser()
    const operadorId = userResp.user?.id ?? null
    if (!operadorId) { setErro('Sessão expirada · faça login novamente'); return }

    setAplicandoIds(new Set([...aplicandoIds, it.movimento_id]))
    const { error } = await supabase.rpc('fn_conciliacao_rejeitar_sugestao', {
      p_movimento_id: it.movimento_id,
      p_lancamento_tabela: it.sugestao_lancamento_tabela,
      p_lancamento_id: it.sugestao_lancamento_id,
      p_operador_id: operadorId,
    })
    if (error) setErro(erroAmigavel(error))
    await carregar()
    const ns = new Set(aplicandoIds); ns.delete(it.movimento_id); setAplicandoIds(ns)
  }

  // conciliacao-tela-sugestoes-acoes-v1: top-N sugestoes (cached por mov)
  async function carregarSugestoes(movId: string) {
    if (sugestoesPorMov[movId] !== undefined) return
    setCarregandoSug(new Set([...carregandoSug, movId]))
    const { data, error } = await supabase.rpc('fn_conciliacao_sugerir_match', {
      p_movimento_id: movId,
      p_max_sugestoes: 5,
    })
    if (error) {
      setErro(erroAmigavel(error, 'Não consegui carregar as sugestões agora. Tente de novo em instantes.'))
      setSugestoesPorMov({ ...sugestoesPorMov, [movId]: [] })
    } else {
      setSugestoesPorMov({ ...sugestoesPorMov, [movId]: (data ?? []) as SugestaoMatch[] })
    }
    const ns = new Set(carregandoSug); ns.delete(movId); setCarregandoSug(ns)
  }

  async function toggleExpandir(it: Item) {
    const ns = new Set(expandidos)
    if (ns.has(it.movimento_id)) {
      ns.delete(it.movimento_id)
    } else {
      ns.add(it.movimento_id)
      await carregarSugestoes(it.movimento_id)
    }
    setExpandidos(ns)
  }

  // #106: valorReferencia = o pagamento (baixa) ou o saldo escolhido no título parcial; sem ele, o valor do título.
  async function aplicarSugestao(it: Item, sug: SugestaoMatch, valorReferencia?: number) {
    const { data: userResp } = await supabase.auth.getUser()
    const operadorId = userResp.user?.id ?? null
    if (!operadorId) { setErro('Sessão expirada · faça login novamente'); return }
    const movId = it.movimento_id

    conciliarComAjuste({
      movimentoId: movId,
      valorBanco: Math.abs(Number(it.valor) || 0),
      valorLancamento: valorReferencia ?? Number(sug.valor_lancamento ?? 0),
      lancamentoId: sug.lancamento_id,
      lancamentoTabela: sug.lancamento_tabela,
      descricao: it.descricao ?? undefined,
      aplicar: async () => {
        setAplicandoIds(new Set([...aplicandoIds, movId]))
        const r = await conciliarComTravaDuplicidade(movId, sug.lancamento_tabela, sug.lancamento_id, operadorId)
        if (r.cancelado) {
          await carregar()
          const nsc = new Set(aplicandoIds); nsc.delete(movId); setAplicandoIds(nsc)
          return
        }
        if (r.erro) { setErro(r.erro) }
        else {
          // limpa cache e fecha expand
          const novo = { ...sugestoesPorMov }; delete novo[movId]; setSugestoesPorMov(novo)
          const ne = new Set(expandidos); ne.delete(movId); setExpandidos(ne)
        }
        await carregar()
        await carregarConciliados()
        const ns = new Set(aplicandoIds); ns.delete(movId); setAplicandoIds(ns)
      },
    })
  }

  async function rejeitarSugestao(movId: string, sug: SugestaoMatch) {
    const { data: userResp } = await supabase.auth.getUser()
    const operadorId = userResp.user?.id ?? null
    if (!operadorId) { setErro('Sessão expirada · faça login novamente'); return }
    const { error } = await supabase.rpc('fn_conciliacao_rejeitar_sugestao', {
      p_movimento_id: movId,
      p_lancamento_tabela: sug.lancamento_tabela,
      p_lancamento_id: sug.lancamento_id,
      p_operador_id: operadorId,
    })
    if (error) { setErro(erroAmigavel(error)); return }
    // remove a sugestao da lista local
    setSugestoesPorMov({
      ...sugestoesPorMov,
      [movId]: (sugestoesPorMov[movId] ?? []).filter((s) => !(s.lancamento_id === sug.lancamento_id && s.lancamento_tabela === sug.lancamento_tabela)),
    })
  }

  function abrirNovaConta(it: Item) {
    // natureza credito => receita (a receber) · debito => despesa (a pagar)
    const tipo = it.natureza === 'credito' ? 'receita' : 'despesa'
    const params = new URLSearchParams({
      valor: String(Math.abs(Number(it.valor) || 0)),
      data: it.data_transacao,
      descricao: it.descricao ?? '',
      origem_conciliacao: it.movimento_id,
    })
    router.push(`/dashboard/financeiro/nova-${tipo}?${params.toString()}`)
  }

  function pesquisarConta(it: Item) {
    // fix-picker-reverso-v1: abre modal inline com titulos compativeis
    // (fluxo REVERSO — movimento -> titulo). Ao selecionar, chama
    // fn_conciliacao_aplicar_match; trigger dispara a baixa.
    setPesquisandoConta(it)
  }

  // ONDA-A-INBOX-SELO-v1: agora usa fn_conciliacao_rodar_lote (blindado anti-colisao)
  // em vez de loop client-side. Override manual: auto=true, score>=80 (cobre OURO).
  async function aplicarTodosOuro() {
    const companyId = empresaUnica
    if (!companyId) return
    if (!confirm('AUTO: conciliar automaticamente os matches perfeitos (score ≥ 90)? Movimentos em disputa ficam pra revisão manual.')) return
    setConciliandoLote(true)
    setErro(null)
    try {
      const { data, error } = await supabase.rpc('fn_conciliacao_rodar_lote', {
        p_company_id: companyId,
        p_lote_id: loteSelId,
        p_auto_aplicar: true,
        p_score_auto: 90,
      })
      if (error) throw error
      const r = (data ?? {}) as {
        auto_conciliados?: number
        colisao_pulada?: number
      }
      alert(`CONCILIOU ${r.auto_conciliados ?? 0} movimento(s) automaticamente. ${r.colisao_pulada ?? 0} em disputa ficaram pra revisão manual.`)
      await carregar()
      await carregarConciliados()
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setErro('Erro ao conciliar em lote: ' + msg)
    } finally {
      setConciliandoLote(false)
    }
  }

  // Item 6 (Jordana): o desvincular NÃO apaga a baixa feita à mão (fn_conciliacao_desvincular só limpa o vínculo e
  // o flag conciliado do título). Quando sobra uma baixa manual ativa (fora do extrato), o pagamento continua lançado
  // — avisa onde desfazer, SEM mudar o comportamento.
  async function avisarSePagamentoManualMantido(tabela: string | null, lancamentoId: string | null) {
    if (!tabela || !lancamentoId) return
    const tb = tabela === 'erp_pagar' ? 'erp_pagar_baixa' : tabela === 'erp_receber' ? 'erp_receber_baixa' : null
    if (!tb) return
    const fk = tabela === 'erp_pagar' ? 'pagar_id' : 'receber_id'
    const { count } = await supabase.from(tb).select('id', { count: 'exact', head: true })
      .eq(fk, lancamentoId).is('deleted_at', null).is('movimento_banco_id', null)
    if ((count ?? 0) > 0) {
      setAvisoOk('O pagamento registrado à mão foi mantido. Para desfazer, estorne pelo Histórico de pagamentos do título.')
    }
  }

  async function desvincularConciliado(c: Conciliado) {
    // #3963: a caixa de erro fica no topo da página, longe do botão — a recusa também abre um aviso na hora.
    const falhou = (msg: string) => { setErro(msg); alert(msg) }
    // Fatura AGRUPADA (lancamento_id NULL): os vínculos ficam em conciliacao_vinculo, não no 1:1.
    // Antes o botão virava um aviso inerte ("use Ignorar") — não desfazia nada. Agora chama a RPC
    // de movimento, que estorna a baixa dos N títulos + limpa vínculos + volta o movimento p/ Pendentes.
    if (!c.lancamento_id || !c.lancamento_tabela) {
      if (!confirm('Desvincular esta fatura agrupada? Os títulos vinculados voltam a Aberto e o movimento volta para Pendentes.')) return
      const { data, error } = await supabase.rpc('fn_conciliacao_desvincular_movimento', {
        p_movimento_id: c.movimento_id,
      })
      if (error) { falhou(erroAmigavel(error, 'Não consegui desvincular agora. Tente de novo em instantes.')); return }
      const r = (data ?? {}) as { sucesso?: boolean; erro?: string; msg?: string; aviso?: string }
      if (r.sucesso === false) { falhou('Não desvinculou: ' + (r.msg ?? r.erro ?? 'erro desconhecido')); return }
      await carregarConciliados()
      await carregar()
      if (r.aviso) setErro(r.aviso) // aviso não-bloqueante: título(s) com ajuste — confira o valor manualmente
      return
    }
    if (!confirm(`Desvincular este lançamento conciliado? O movimento volta para pendente.`)) return
    // fn_conciliacao_desvincular(p_lancamento_id uuid, p_tipo text)
    // p_tipo espera 'pagar'/'receber' — c.lancamento_tabela vem como 'erp_pagar'/'erp_receber',
    // então tira o prefixo (antes ia "erp_pagar" e a RPC devolvia tipo_invalido em silêncio).
    const { data, error } = await supabase.rpc('fn_conciliacao_desvincular', {
      p_lancamento_id: c.lancamento_id,
      p_tipo: c.lancamento_tabela.replace(/^erp_/, ''),
    })
    if (error) { falhou(erroAmigavel(error, 'Não consegui desvincular agora. Tente de novo em instantes.')); return }
    // a RPC retorna {sucesso:false, erro} sem erro SQL — antes era engolido
    const r = (data ?? {}) as { sucesso?: boolean; erro?: string }
    if (r.sucesso === false) { falhou('Não desvinculou: ' + (r.erro ?? 'erro desconhecido')); return }
    await carregarConciliados()
    await carregar()
    await avisarSePagamentoManualMantido(c.lancamento_tabela, c.lancamento_id)
  }

  // #6731: desvincular UM título de uma fatura agrupada, sem desfazer os demais.
  // Os outros títulos continuam vinculados; se era o último, o movimento volta a Pendentes.
  async function desvincularTitulo(c: Conciliado, it: VinculoItem) {
    const falhou = (msg: string) => { setErro(msg); alert(msg) }
    if (!it.tabela || !it.lancamento_id) { falhou('Título sem referência; use "Desvincular fatura".'); return }
    const nome = it.contraparte ?? it.descricao ?? 'este título'
    if (!confirm(`Desvincular "${nome}" desta conciliação? Ele volta a Aberto e os demais títulos continuam vinculados.`)) return
    const { data, error } = await supabase.rpc('fn_conciliacao_desvincular_titulo', {
      p_movimento_id: c.movimento_id,
      p_lancamento_tabela: it.tabela,
      p_lancamento_id: it.lancamento_id,
    })
    if (error) { falhou(erroAmigavel(error, 'Não consegui desvincular este título agora. Tente de novo em instantes.')); return }
    const r = (data ?? {}) as { sucesso?: boolean; erro?: string; msg?: string; aviso?: string; movimento_liberado?: boolean }
    if (r.sucesso === false) { falhou('Não desvinculou: ' + (r.msg ?? r.erro ?? 'erro desconhecido')); return }
    // recarrega os títulos da fatura (sem recolher) e as listas
    setVinculosExp((m) => ({ ...m, [c.movimento_id]: { loading: true, itens: [] } }))
    const { data: vd } = await supabase.rpc('fn_conciliacao_vinculos', { p_movimento_id: c.movimento_id })
    const vj = vd as { ok?: boolean; itens?: VinculoItem[] } | null
    if (vj?.ok) setVinculosExp((m) => ({ ...m, [c.movimento_id]: { loading: false, itens: vj.itens ?? [] } }))
    else setVinculosExp((m) => { const n = { ...m }; delete n[c.movimento_id]; return n })
    await carregarConciliados()
    await carregar()
    if (r.aviso) setErro(r.aviso) // aviso não-bloqueante: título com ajuste — confira o valor manualmente
    await avisarSePagamentoManualMantido(it.tabela, it.lancamento_id)
  }

  if (!empresaUnica) {
    return <div style={infoBox}>Selecione uma empresa para ver a inbox.</div>
  }

  const qtdOuro = items.filter((i) => (i.sugestao_score ?? 0) >= 0.8).length
  const lotesDoTipo = lotes.filter((l) => l.tipo === tipoExtrato)
  const loteSel = lotes.find((l) => l.id === loteSelId) ?? null
  const conciliadosLote = loteSelId
    ? conciliados.filter((c) => c.lote_id === loteSelId)
    : conciliados
  // 2f1a465c item 1: órfãos = conciliados cujo título foi excluído (soft-delete). O contador
  // armazenado total_conciliados os inclui, mas a lista (fn_conciliacao_conciliados) não — por
  // isso descontamos aqui, para "resolvidos"/"% fechado"/"extrato fechado" não mentirem.
  const orfaosLote = loteSelId
    ? orfaos.filter((o) => o.lote_id === loteSelId)
    : orfaos
  const orfaosCount = orfaosLote.length
  // #60: "resolvido" = conciliado + ignorado (ignorado é decisão tomada, não pendência).
  // O contador e a % devem fechar em N/N quando não há pendentes — antes só contava conciliados.
  const totConc = Math.max(0, (loteSel?.total_conciliados ?? conciliadosLote.length) - orfaosCount)
  const totIgn = loteSel?.total_ignorados ?? ignorados.length
  const totResolv = totConc + totIgn
  const totalMov = loteSel?.total_movimentos ?? 0
  // não-resolvidos = pendentes reais + órfãos (que precisam de desvínculo). Usado na barra
  // em vez de total_pendentes armazenado (que não conta os órfãos conciliados).
  const naoResolv = Math.max(0, totalMov - totResolv)
  const pctFech = totalMov ? Math.round(100 * totResolv / totalMov) : 0
  // fix-conciliacao-pendentes-filtro-lote-v1: contadores por lote, nao global
  const totPend = loteSel?.total_pendentes ?? items.length
  // Camada1/Fatia1 (08/07): indicadores aditivos da conciliacao
  const valorPendente = items.reduce((s, i) => s + Math.abs(Number(i.valor) || 0), 0)      // item 1
  const qtdReceb = items.filter((i) => i.natureza === 'credito').length                     // item 4
  const qtdPag = items.filter((i) => i.natureza === 'debito').length
  const ultimoLancamento = [...items.map((i) => i.data_transacao), ...conciliadosLote.map((c) => c.data_transacao)]
    .filter(Boolean).sort().slice(-1)[0] ?? null                                            // item 3
  const ultimaAtualizacao = conciliadosLote.map((c) => c.conciliado_em).filter(Boolean).sort().slice(-1)[0] ?? null
  const qBusca = busca.trim().toLowerCase()                                                  // item 2 (conciliados)
  const conciliadosView = qBusca
    ? conciliadosLote.filter((c) =>
        (c.descricao ?? '').toLowerCase().includes(qBusca) ||
        (c.contraparte ?? '').toLowerCase().includes(qBusca) ||
        fmt(c.valor).includes(qBusca))
    : conciliadosLote

  return (
    <div style={{ background: 'var(--ps-fundo,#FAF7F2)', minHeight: '100vh', padding: '24px 16px' }}>
      <div style={{ maxWidth: 1000, margin: '0 auto' }}>
        <button onClick={() => router.push('/dashboard/financeiro/conciliacao')} style={backLink}>
          ← Conciliação
        </button>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: 16, marginBottom: 16 }}>
          <div>
            <h1 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 28, fontWeight: 400, color: 'var(--ps-estrutura,#3D2314)', margin: '0 0 6px' }}>
              Conciliação
            </h1>
            <p style={{ color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 65%, transparent)', fontSize: 13, margin: 0 }}>
              {modo === 'extrato'
                ? `${totPend} pendentes · ${qtdOuro} com match OURO (score ≥ 0.8)`
                : `${pendenciasSistema.length}${temProxSistema || pgSistema > 0 ? ` nesta página · página ${pgSistema + 1}` : ''} pendência${pendenciasSistema.length === 1 ? '' : 's'} no sistema (não vinculadas ao extrato)`}
            </p>
          </div>
          {modo === 'extrato' && qtdOuro > 0 && aba === 'pendentes' && (
            <button onClick={aplicarTodosOuro} disabled={conciliandoLote} style={primaryBtnLoad(conciliandoLote)}>
              {conciliandoLote ? 'Conciliando…' : `⚡ AUTO (${qtdOuro})`}
            </button>
          )}
        </div>

        {/* Banner do deep-link do Raio-X (item #5 go-live): conta pré-selecionada + diferença a explicar. */}
        {deepLink && (() => {
          const c = contas.find((x) => x.id === deepLink.conta)
          const nomeConta = c ? (c.nome || [c.banco, c.agencia, c.conta].filter(Boolean).join(' · ') || 'conta selecionada') : 'conta selecionada'
          return (
            <div data-testid="inbox-deeplink-raiox" role="status" style={{ background: '#FBF1DD', border: '1px solid #E6C78A', borderRadius: 8, padding: '10px 14px', marginBottom: 12, fontSize: 13, color: 'var(--ps-estrutura,#3D2314)', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 700 }}>Raio-X financeiro:</span>
              <span>
                conta <b>{nomeConta}</b> pré-selecionada.
                {deepLink.dif != null
                  ? ` O saldo do sistema diverge do banco em ${Math.abs(deepLink.dif).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}. Importe o extrato desta conta e concilie os lançamentos para explicar a diferença.`
                  : ' Importe o extrato desta conta e concilie os lançamentos para explicar a diferença entre sistema e banco.'}
              </span>
            </div>
          )
        })()}

        {/* conciliacao-reorg-tela-v1: tabs de modo (Extrato | Sistema) */}
        <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
          <button onClick={() => setModo('extrato')} style={modo === 'extrato' ? tabActive : tabInactive}>
            🧾 Conciliação do Extrato
          </button>
          <button onClick={() => setModo('sistema')} style={modo === 'sistema' ? tabActive : tabInactive}>
            📥 Pendências do Sistema
          </button>
          <AjudaCampo chave="financeiro.conciliacao.modo" />
        </div>

        {modo === 'extrato' && (
          <>
            {/* tipo de extrato + seletor de lote + placar */}
            <div style={{ display: 'flex', gap: 6, marginBottom: 8, flexWrap: 'wrap' }}>
              <button
                onClick={() => trocarTipo('bancario')}
                style={{
                  background: tipoExtrato === 'bancario' ? 'var(--ps-estrutura,#3D2314)' : 'var(--ps-fundo,#FAF7F2)',
                  color: tipoExtrato === 'bancario' ? 'var(--ps-fundo,#FAF7F2)' : 'var(--ps-estrutura,#3D2314)',
                  border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 20%, transparent)', padding: '6px 14px', borderRadius: 20,
                  fontSize: 12, fontWeight: 600, cursor: 'pointer',
                }}
              >🏦 Banco</button>
              <button
                onClick={() => trocarTipo('cartao_despesa')}
                style={{
                  background: tipoExtrato === 'cartao_despesa' ? 'var(--ps-estrutura,#3D2314)' : 'var(--ps-fundo,#FAF7F2)',
                  color: tipoExtrato === 'cartao_despesa' ? 'var(--ps-fundo,#FAF7F2)' : 'var(--ps-estrutura,#3D2314)',
                  border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 20%, transparent)', padding: '6px 14px', borderRadius: 20,
                  fontSize: 12, fontWeight: 600, cursor: 'pointer',
                }}
              >💳 Cartão</button>
              <AjudaCampo chave="financeiro.conciliacao.tipo_extrato" />
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <select
              value={loteSelId ?? ''}
              onChange={(e) => setLoteSelId(e.target.value || null)}
              style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '0.5px solid #E7DED3', fontSize: 13, background: '#FFF', color: 'var(--ps-estrutura,#3D2314)', marginBottom: 12, fontFamily: 'inherit' }}
            >
              {lotesDoTipo.length === 0 && <option value="">Nenhum lote {tipoExtrato === 'bancario' ? 'bancário' : 'de cartão'} importado</option>}
              {lotesDoTipo.map((l) => (
                <option key={l.id} value={l.id}>
                  {rotuloLote(l)}
                </option>
              ))}
            </select>
            <AjudaCampo chave="financeiro.conciliacao.lote" />
            </label>

            {loteSel && (
              <div style={{ background: 'var(--ps-fundo,#FAF7F2)', border: '0.5px solid #E7DED3', borderRadius: 10, padding: 12, marginBottom: 12 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ps-estrutura,#3D2314)', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span>Extrato {loteSel.nome ?? '—'}
                  {loteSel.periodo_inicio && <> · {fmtDate(loteSel.periodo_inicio)} a {fmtDate(loteSel.periodo_fim)}</>}</span>
                  <AjudaCampo chave="financeiro.conciliacao.progresso_fechamento" />
                </div>
                <div style={{ fontSize: 12, color: 'var(--ps-estrutura,#3D2314)', marginTop: 4 }}>
                  {/* #60: resolvidos = conciliados + ignorados (ignorado é decisão, não pendência) */}
                  <b style={{ color: 'var(--ps-destaque,#C8941A)' }}>{totResolv}</b> de {loteSel.total_movimentos ?? 0} resolvidos
                  {totIgn > 0 && <> ({totConc} conciliados + {totIgn} ignorados)</>}
                  {naoResolv > 0
                    ? <> · faltam <b>{naoResolv}</b></>
                    : <> · ✅ extrato fechado</>}
                </div>
                <div style={{ height: 8, borderRadius: 4, marginTop: 8, background: '#E7DED3', overflow: 'hidden' }}>
                  <div style={{ height: '100%', width: `${pctFech}%`, background: 'var(--ps-destaque,#C8941A)', transition: 'width 0.2s' }} />
                </div>
                {orfaosCount > 0 && (
                  <div style={{ background: '#FDF3F3', border: '0.5px solid #E7B4B4', borderRadius: 8, padding: 10, marginTop: 10 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: '#8B2E2E', display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span>⚠️ {orfaosCount} movimento{orfaosCount > 1 ? 's' : ''} conciliado{orfaosCount > 1 ? 's' : ''} com título excluído</span>
                      <AjudaCampo chave="financeiro.conciliacao.titulo_excluido" />
                    </div>
                    <div style={{ fontSize: 12, color: '#5B4636', marginTop: 4 }}>
                      O título por trás foi excluído do sistema; estes movimentos não contam como resolvidos. Desvincule para o movimento voltar às Pendências.
                    </div>
                    <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {orfaosLote.map((o) => (
                        <div key={o.movimento_id} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12, color: 'var(--ps-estrutura,#3D2314)', flexWrap: 'wrap' }}>
                          <span style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>{fmtDate(o.data_transacao)}</span>
                          <span style={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{(o.valor || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</span>
                          <span style={{ color: '#6B5B4D', flex: 1, minWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{o.descricao ?? '—'}</span>
                          <button
                            onClick={() => void desvincularOrfao(o)}
                            style={{ padding: '4px 10px', borderRadius: 6, border: '0.5px solid #8B2E2E', background: '#fff', color: '#8B2E2E', fontSize: 12, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap' }}
                          >Desvincular</button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {modo === 'extrato' && (<>
        {/* Toggles agrupados, alinhados a direita */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-end', marginBottom: 16, fontSize: 13, color: 'var(--ps-estrutura,#3D2314)' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, justifyContent: 'flex-end', cursor: 'pointer' }}>
            <input type="checkbox" checked={autoGlobal} onChange={(e) => void toggleAutoGlobal(e.target.checked)} />
            Auto-conciliar OURO desta empresa (perfeitos 1:1 entram sozinhos)
            <AjudaCampo chave="financeiro.conciliacao.auto_ouro" />
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, justifyContent: 'flex-end', cursor: 'pointer' }}>
            <input type="checkbox" checked={soOuro} onChange={(e) => setSoOuro(e.target.checked)} />
            Mostrar só matches OURO
            <AjudaCampo chave="financeiro.conciliacao.so_ouro" />
          </label>
        </div>

        {/* Abas + botao Importar OFX */}
        <div style={{ display: 'flex', gap: 8, marginBottom: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <button
            onClick={() => setAba('pendentes')}
            style={aba === 'pendentes' ? tabActive : tabInactive}
          >Pendentes ({totPend})</button>
          <button
            onClick={() => setAba('conciliados')}
            style={aba === 'conciliados' ? tabActive : tabInactive}
          >Conciliados ({totConc})</button>
          <button
            onClick={() => setAba('ignorados')}
            style={aba === 'ignorados' ? tabActive : tabInactive}
          >Ignorados ({ignorados.length})</button>
          <AjudaCampo chave="financeiro.conciliacao.abas" />
          {temExtratoApi && (
            <button
              onClick={sincronizarExtratoAgora}
              disabled={sincExtratoBusy || !empresaUnica}
              style={{
                marginLeft: 'auto', padding: '6px 12px',
                background: sincExtratoBusy || !empresaUnica ? 'color-mix(in srgb, var(--ps-destaque,#C8941A) 40%, transparent)' : 'var(--ps-destaque,#C8941A)',
                color: 'var(--ps-estrutura,#3D2314)', border: 'none', borderRadius: 6,
                fontSize: 12, fontWeight: 700,
                cursor: sincExtratoBusy ? 'wait' : !empresaUnica ? 'not-allowed' : 'pointer',
                whiteSpace: 'nowrap',
              }}
              title={empresaUnica ? 'Puxa o extrato direto do banco (Sicoob)' : 'Selecione uma empresa'}
              data-testid="inbox-sincronizar-extrato"
            >{sincExtratoBusy ? 'Sincronizando…' : '↻ Sincronizar extrato agora'}</button>
          )}
          {empresaUnica && <AjudaCampo chave="financeiro.conciliacao.sincronizar_extrato" />}
          <button
            onClick={() => setShowImport((v) => !v)}
            style={{ ...tabInactive, borderStyle: 'dashed' }}
            data-testid="inbox-importar-ofx"
          >+ Importar extrato (OFX)</button>
          <AjudaCampo chave="financeiro.conciliacao.importar_ofx" />
          {empresaUnica && (
            <>
              <ExportarConciliacaoButton
                companyId={empresaUnica}
                loteNome={loteSel?.nome ?? null}
                periodo={loteSel ? `${fmtDate(loteSel.periodo_inicio)} a ${fmtDate(loteSel.periodo_fim)}` : null}
                vista={aba === 'conciliados' ? 'conciliados' : aba === 'ignorados' ? 'ignorados' : 'extrato'}
                extrato={items}
                sistema={pendenciasSistema}
                conciliados={conciliados}
                ignorados={ignorados}
                kpis={[{ label: 'Valor pendente', valor: valorPendente, qtd: totPend }]}
              />
              <AjudaCampo chave="financeiro.conciliacao.exportar" />
            </>
          )}
        </div>

        {/* Camada1/Fatia1: barra de indicadores (item 1 valor pendente + item 3 datas) */}
        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center', background: '#FFFFFF', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 12%, transparent)', borderRadius: 8, padding: '10px 14px', marginBottom: 12 }}>
          <div>
            <div style={{ fontSize: 10, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)', textTransform: 'uppercase', letterSpacing: 0.5, display: 'flex', alignItems: 'center', gap: 4 }}>Valor pendente de conciliação <AjudaCampo chave="financeiro.conciliacao.valor_pendente" /></div>
            <div style={{ fontSize: 18, fontWeight: 700, color: valorPendente > 0 ? 'var(--ps-destaque,#C8941A)' : '#3B6D11', fontVariantNumeric: 'tabular-nums' }}>
              R$ {fmt(valorPendente)} <span style={{ fontSize: 11, fontWeight: 500, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)' }}>· {totPend} movimento(s)</span>
            </div>
          </div>
          <div style={{ marginLeft: 'auto', textAlign: 'right', fontSize: 11, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 60%, transparent)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, justifyContent: 'flex-end' }}>
              <span>Última atualização: <b>{ultimaAtualizacao ? fmtBR(ultimaAtualizacao) : '—'}</b></span>
              <AjudaCampo chave="financeiro.conciliacao.datas_referencia" alinhar="fim" />
            </div>
            <div>Último lançamento: <b>{ultimoLancamento ? fmtDate(ultimoLancamento) : '—'}</b></div>
          </div>
        </div>

        {/* Camada1/Fatia1: busca (item 2) */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 12 }}>
        <input
          type="text"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Pesquise descrição ou valor…"
          style={{ width: '100%', padding: '8px 12px', borderRadius: 8, border: '0.5px solid #E7DED3', fontSize: 13, background: '#FFF', color: 'var(--ps-estrutura,#3D2314)', fontFamily: 'inherit' }}
          data-testid="inbox-busca"
        />
        <AjudaCampo chave="financeiro.conciliacao.busca" />
        </div>

        {/* Camada1/Fatia1: contadores por natureza (item 4) — filtram a aba Pendentes */}
        {aba === 'pendentes' && empresaUnica && (
          <RevisaoDuplicados
            companyId={empresaUnica}
            loteId={loteSelId}
            onChange={() => { void carregar(); void carregarConciliados() }}
          />
        )}

        {aba === 'pendentes' && (
          <div style={{ display: 'flex', gap: 6, marginBottom: 12, flexWrap: 'wrap' }}>
            {([
              ['todos', `Todos (${items.length})`],
              ['credito', `Recebimentos (${qtdReceb})`],
              ['debito', `Pagamentos (${qtdPag})`],
            ] as const).map(([n, label]) => (
              <button
                key={n}
                onClick={() => setFiltroNatExtrato(n)}
                style={{
                  background: filtroNatExtrato === n ? 'var(--ps-estrutura,#3D2314)' : 'var(--ps-fundo,#FAF7F2)',
                  color: filtroNatExtrato === n ? 'var(--ps-fundo,#FAF7F2)' : 'var(--ps-estrutura,#3D2314)',
                  border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 20%, transparent)', padding: '6px 14px', borderRadius: 20,
                  fontSize: 12, fontWeight: 600, cursor: 'pointer',
                }}
              >{label}</button>
            ))}
            <AjudaCampo chave="financeiro.conciliacao.filtro_natureza" />
          </div>
        )}

        {/* Painel: Importar OFX */}
        {showImport && (
          <div style={{ border: '1px solid #E3D9CC', borderRadius: 8, padding: 16, marginBottom: 16, background: 'var(--ps-fundo,#FAF7F2)' }}>
            <div style={{ fontWeight: 600, marginBottom: 8, color: 'var(--ps-estrutura,#3D2314)' }}>Importar extrato bancário (.ofx)</div>
            <div data-ajuda="financeiro.conciliacao.import_conta" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 600, color: 'var(--ps-estrutura,#3D2314)' }}>
                Conta bancária do extrato<AjudaCampo chave="financeiro.conciliacao.import_conta" />
              </div>
              <select
                value={contaImportId}
                onChange={(e) => setContaImportId(e.target.value)}
                style={{ padding: '8px 10px', border: '1px solid #E3D9CC', borderRadius: 6, fontSize: 13, background: '#FFF', color: 'var(--ps-estrutura,#3D2314)' }}
              >
                <option value="">Selecione a conta bancária…</option>
                {contas.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nome ?? '(sem nome)'}{c.banco ? ` · ${c.banco}` : ''}
                  </option>
                ))}
              </select>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 600, color: 'var(--ps-estrutura,#3D2314)', marginTop: 4 }}>
                Arquivo .OFX do banco<AjudaCampo chave="financeiro.conciliacao.import_arquivo" />
              </div>
              <input
                type="file"
                accept=".ofx,application/x-ofx,text/plain"
                onChange={(e) => setArquivoOFX(e.target.files?.[0] ?? null)}
                style={{ fontSize: 13 }}
              />
              <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                <button
                  disabled={importando}
                  onClick={() => void importarOFX()}
                  style={primaryBtnLoad(importando)}
                  data-testid="inbox-importar-confirmar"
                >
                  {importando ? 'Importando…' : 'Importar e conciliar'}
                </button>
                <button
                  onClick={() => { setShowImport(false); setArquivoOFX(null) }}
                  style={secondaryBtn(false)}
                >Cancelar</button>
              </div>
              <div style={{ fontSize: 12, color: '#7A6B5A', marginTop: 2 }}>
                Baixe o extrato em .OFX no internet banking do seu banco e suba aqui. Funciona com qualquer banco.
              </div>
            </div>
          </div>
        )}

        {erro && (
          <div style={{ background: '#FCEBEB', color: 'var(--ps-vermelho,#A32D2D)', padding: '10px 14px', borderRadius: 6, marginBottom: 16, fontSize: 12 }}>
            {erro}
          </div>
        )}
        {avisoOk && (
          <div style={{ background: '#EAF3DE', color: '#3B6D11', padding: '10px 14px', borderRadius: 6, marginBottom: 16, fontSize: 12, fontWeight: 600 }}>
            {avisoOk}
          </div>
        )}

        {aba === 'ignorados' ? (
          ignorados.length === 0 ? (
            <div style={emptyBox}>
              <div style={{ fontSize: 14, color: 'var(--ps-estrutura,#3D2314)', fontWeight: 600, marginBottom: 6 }}>Nenhum movimento ignorado</div>
              <div style={{ fontSize: 12, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)' }}>Saldo informativo e lançamentos futuros do extrato caem aqui automaticamente.</div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {ignorados.map((ig) => {
                const v = formatarValorMovimento(ig.valor, ig.natureza)
                return (
                  <div key={ig.id} style={{ background: '#FFFFFF', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 12%, transparent)', borderRadius: 8, padding: '14px 16px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
                      <div style={{ flex: 1, minWidth: 200 }}>
                        <div style={{ fontSize: 11, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)', marginBottom: 4 }}>{ig.data_transacao ? fmtBR(ig.data_transacao) : '—'}</div>
                        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ps-estrutura,#3D2314)', marginBottom: 6, wordBreak: 'break-word' }}>{ig.descricao ?? '(sem descrição)'}</div>
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                          <span style={{ fontSize: 18, fontWeight: 600, color: v.cor, fontVariantNumeric: 'tabular-nums' }}>{v.texto}</span>
                          <span style={{ fontSize: 10.5, fontWeight: 600, padding: '2px 8px', borderRadius: 999, background: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 7%, transparent)', color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 70%, transparent)' }}>
                            {motivoIgnoradoLabel(ig.motivo_status)}
                          </span>
                          {ig.motivo_status && AJUDA_MOTIVO_IGNORADO[ig.motivo_status] && (
                            <AjudaCampo chave={AJUDA_MOTIVO_IGNORADO[ig.motivo_status]} />
                          )}
                        </div>
                      </div>
                      <button onClick={() => void reincluir(ig.id)} style={secondaryBtn(false)}>↩ Reincluir</button>
                    </div>
                  </div>
                )
              })}
            </div>
          )
        ) : aba === 'pendentes' ? (
          loading ? (
            <div style={emptyBox}>Carregando…</div>
          ) : filtrados.length === 0 ? (
            <div style={emptyBox}>
              <div style={{ fontSize: 14, color: 'var(--ps-estrutura,#3D2314)', fontWeight: 600, marginBottom: 6 }}>
                {items.length === 0 ? 'Inbox vazia · todos movimentos conciliados' : 'Nenhum match OURO no momento'}
              </div>
              <div style={{ fontSize: 12, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)' }}>
                {items.length === 0 ? 'Importe um novo lote para começar.' : 'Desmarque o filtro pra ver outros.'}
              </div>
              {items.length === 0 && (
                <button
                  onClick={() => setShowImport(true)}
                  data-testid="inbox-empty-importar-ofx"
                  style={{ marginTop: 14, padding: '9px 18px', borderRadius: 8, border: 'none', background: 'var(--ps-estrutura,#3D2314)', color: '#FFFFFF', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
                >+ Importar extrato (OFX)</button>
              )}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {filtrados.map((it) => {
                const aplicando = aplicandoIds.has(it.movimento_id)
                const temSugestao = !!it.sugestao_lancamento_id
                const selo = seloPrecisao(scoreParaPercent(it.sugestao_score))
                return (
                  <div key={it.movimento_id} style={{ background: '#FFFFFF', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 12%, transparent)', borderRadius: 8, padding: '14px 16px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
                      <div style={{ flex: 1, minWidth: 200 }}>
                        <div style={{ fontSize: 11, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)', marginBottom: 4 }}>
                          {fmtDate(it.data_transacao)} · {it.lote_nome ?? '—'} · {it.natureza ?? '—'}
                        </div>
                        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ps-estrutura,#3D2314)', marginBottom: 6, wordBreak: 'break-word' }}>
                          {it.descricao ?? '(sem descrição)'}
                        </div>
                        {(() => {
                          const v = formatarValorMovimento(it.valor, it.natureza)
                          return (
                            <div style={{ fontSize: 18, fontWeight: 600, color: v.cor, fontVariantNumeric: 'tabular-nums' }}>
                              {v.texto}
                            </div>
                          )
                        })()}
                      </div>

                      <div style={{ flex: 1, minWidth: 200, borderLeft: '1px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 8%, transparent)', paddingLeft: 16 }}>
                        {temSugestao && (
                          <span style={{ display: 'inline-block', background: selo.bg, color: selo.cor, padding: '2px 8px', borderRadius: 8, fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
                            {selo.emoji} {selo.label} · {scoreParaPercent(it.sugestao_score)}%
                          </span>
                        )}
                        {/* dupla-identificacao-v1: selo de qualidade (dupla identificação) */}
                        {(() => {
                          const bq = badgeQualidade(it.sugestao_qualidade, it.sugestao_qtd_candidatos)
                          return bq ? (
                            <span style={{ display: 'inline-block', marginLeft: 6, background: bq.bg, color: bq.cor, padding: '2px 8px', borderRadius: 8, fontSize: 12, fontWeight: 700, marginBottom: 6 }}>
                              {bq.label}
                            </span>
                          ) : null
                        })()}
                        {temSugestao ? (
                          <>
                            <div style={{ fontSize: 13, color: 'var(--ps-estrutura,#3D2314)', marginBottom: 2 }}>
                              {it.sugestao_contraparte ?? '(sem contraparte)'}
                            </div>
                            <div style={{ fontSize: 11, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 65%, transparent)' }}>
                              {it.sugestao_categoria ?? '—'} · {fmtDate(it.sugestao_data)} · R$ {fmt(it.sugestao_valor)}
                            </div>
                            <div style={{ fontSize: 10, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 45%, transparent)', marginTop: 4 }}>
                              origem: {it.sugestao_lancamento_tabela}
                            </div>
                          </>
                        ) : /LIQ.*COBRANC/i.test(it.descricao ?? '') && it.natureza === 'credito' ? (
                          // #9418 · crédito único de boletos liquidados por API (ex.: Sicredi "LIQ.COBRANCA ...COBnn") sugere o lote de boletos liquidados p/ conciliar agrupado
                          <LoteLiquidacaoCard mov={it} onConciliado={() => { void carregar() }} />
                        ) : (
                          // RD-41 · débito de remessa (DEB.COB.ELETR-NN) sugere o lote de títulos pagos p/ conciliar agrupado
                          <LoteRemessaCard mov={it} onConciliado={() => { void carregar() }} />
                        )}
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: 8, marginTop: 12, justifyContent: 'flex-end', flexWrap: 'wrap', alignItems: 'center' }}>
                      <AjudaCampo chave="financeiro.conciliacao.acoes_linha" alinhar="fim" />
                      <button onClick={() => setArquivando(it)} disabled={aplicando} style={secondaryBtn(aplicando)}>
                        ✕ Ignorar
                      </button>
                      <button onClick={() => void toggleExpandir(it)} disabled={aplicando} style={secondaryBtn(aplicando)} data-testid="conc-toggle-expand">
                        {expandidos.has(it.movimento_id) ? '▲ Recolher' : '▼ Ver opções'}
                      </button>
                      {temSugestao && (
                        it.sugestao_qualidade === 'ambiguo' ? (
                          // Empate: nunca concilia no escuro. Só permite ESCOLHER entre os candidatos.
                          <button
                            onClick={() => void toggleExpandir(it)}
                            disabled={aplicando}
                            style={primaryBtnLoad(aplicando)}
                            data-testid="conc-escolher-ambiguo"
                            title="Há mais de um título com este mesmo valor e data. Escolha o correto."
                          >
                            ⚖️ Escolher entre {it.sugestao_qtd_candidatos ?? 2}
                          </button>
                        ) : (
                          <>
                            <button onClick={() => rejeitar(it)} disabled={aplicando} style={secondaryBtn(aplicando)}>
                              Não é essa
                            </button>
                            <button onClick={() => aplicarMatch(it)} disabled={aplicando} style={primaryBtnLoad(aplicando)}>
                              {aplicando ? 'Conciliando…' : (it.sugestao_qualidade === 'revisar' ? 'Confirmar e conciliar' : 'Conciliar')}
                            </button>
                          </>
                        )
                      )}
                    </div>

                    {/* conciliacao-tela-sugestoes-acoes-v1: painel expand · top-N sugestoes + acoes */}
                    {expandidos.has(it.movimento_id) && (
                      <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px dashed color-mix(in srgb, var(--ps-estrutura,#3D2314) 15%, transparent)' }}>
                        {carregandoSug.has(it.movimento_id) ? (
                          <div style={{ fontSize: 12, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)', padding: 8 }}>Buscando sugestões…</div>
                        ) : (
                          <>
                            {(sugestoesPorMov[it.movimento_id] ?? []).length > 0 && (
                              <div style={{ fontSize: 11, fontWeight: 600, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 65%, transparent)', marginBottom: 8 }}>
                                Opções rankeadas:
                              </div>
                            )}
                            {(sugestoesPorMov[it.movimento_id] ?? []).map((sug) => {
                              const seloSug = seloPrecisao(sug.match_score)
                              return (
                                <div key={`${sug.lancamento_tabela}:${sug.lancamento_id}`} style={{
                                  display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                                  gap: 10, padding: '8px 10px', background: 'var(--ps-fundo,#FAF7F2)', borderRadius: 6, marginBottom: 6, flexWrap: 'wrap',
                                }}>
                                  <div style={{ flex: 1, minWidth: 200 }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 2 }}>
                                      <span style={{ background: seloSug.bg, color: seloSug.cor, padding: '1px 6px', borderRadius: 4, fontSize: 10, fontWeight: 700 }}>
                                        {seloSug.emoji} {seloSug.label} · {Math.round(Number(sug.match_score ?? 0))}
                                      </span>
                                      <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ps-estrutura,#3D2314)' }}>
                                        {sug.contraparte ?? sug.descricao_lancamento ?? '(sem nome)'}
                                      </span>
                                    </div>
                                    <div style={{ fontSize: 11, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 65%, transparent)' }}>
                                      {sug.lancamento_tabela} · venc {fmtDate(sug.data_lancamento)} · R$ {fmt(sug.valor_lancamento)}
                                    </div>
                                    {sug.descricao_lancamento && (
                                      <div style={{ fontSize: 10, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 50%, transparent)', marginTop: 2, wordBreak: 'break-word' }}>
                                        {sug.descricao_lancamento}
                                      </div>
                                    )}
                                    {sug.lancamento_tabela === 'erp_receber' && (
                                      <PagamentosDoTitulo
                                        receberId={sug.lancamento_id}
                                        credito={Math.abs(Number(it.valor) || 0)}
                                        desabilitado={aplicando}
                                        onConciliar={(v) => void aplicarSugestao(it, sug, v)}
                                      />
                                    )}
                                  </div>
                                  <div style={{ display: 'flex', gap: 6 }}>
                                    <button onClick={() => void rejeitarSugestao(it.movimento_id, sug)} disabled={aplicando} style={secondaryBtn(aplicando)}>Não é essa</button>
                                    <button onClick={() => void aplicarSugestao(it, sug)} disabled={aplicando} style={primaryBtnLoad(aplicando)}>Conciliar</button>
                                  </div>
                                </div>
                              )
                            })}
                            {(sugestoesPorMov[it.movimento_id] ?? []).length === 0 && (
                              <div style={{ fontSize: 12, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 65%, transparent)', padding: 8 }}>
                                Sem sugestões automáticas pra este movimento. Use os botões abaixo:
                              </div>
                            )}
                            <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
                              <button onClick={() => abrirNovaConta(it)} disabled={aplicando} style={primaryBtnLoad(aplicando)} data-testid="conc-nova-conta">
                                ➕ Incluir nova conta a {it.natureza === 'credito' ? 'receber' : 'pagar'}
                              </button>
                              <button onClick={() => pesquisarConta(it)} disabled={aplicando} style={secondaryBtn(aplicando)} data-testid="conc-pesquisar">
                                🔍 Pesquisar conta existente
                              </button>
                              <button onClick={() => setVinculandoVarios(it)} disabled={aplicando} style={secondaryBtn(aplicando)} data-testid="conc-vincular-varios">
                                🔗 Vincular vários (fatura)
                              </button>
                              <button onClick={() => setTransferindo(it)} disabled={aplicando} style={secondaryBtn(aplicando)} data-testid="conc-transferencia">
                                🔄 Transferência entre contas
                              </button>
                              <AjudaCampo chave="financeiro.conciliacao.acoes_painel" alinhar="fim" />
                            </div>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )
        ) : (
          /* Aba CONCILIADOS */
          conciliadosView.length === 0 ? (
            <div style={emptyBox}>
              <div style={{ fontSize: 14, color: 'var(--ps-estrutura,#3D2314)', fontWeight: 600, marginBottom: 6 }}>
                {qBusca ? 'Nenhum conciliado bate com a busca' : 'Nenhum movimento conciliado ainda'}
              </div>
              <div style={{ fontSize: 12, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)' }}>
                {qBusca ? 'Ajuste o termo pesquisado.' : 'Concilie pendentes da aba anterior para popular aqui.'}
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {conciliadosView.map((c) => {
                const selo = seloPrecisao(c.precisao)
                const v = formatarValorMovimento(c.valor, c.natureza)
                return (
                  <div key={c.movimento_id} style={{ background: '#FFFFFF', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 12%, transparent)', borderRadius: 8, padding: '14px 16px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
                      <div style={{ flex: 1, minWidth: 200 }}>
                        <div style={{ fontSize: 11, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)', marginBottom: 4 }}>
                          {fmtBR(c.data_transacao)} · {c.lote_nome ?? '—'}
                        </div>
                        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ps-estrutura,#3D2314)', marginBottom: 6, wordBreak: 'break-word' }}>
                          {c.descricao ?? '(sem descrição)'}
                        </div>
                        <div style={{ fontSize: 18, fontWeight: 600, color: v.cor, fontVariantNumeric: 'tabular-nums' }}>
                          {v.texto}
                        </div>
                      </div>

                      <div style={{ flex: 1, minWidth: 200, borderLeft: '1px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 8%, transparent)', paddingLeft: 16 }}>
                        <span style={{ display: 'inline-block', background: selo.bg, color: selo.cor, padding: '2px 8px', borderRadius: 8, fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
                          {selo.emoji} {selo.label} · {Math.round(Number(c.precisao ?? 0))}%
                        </span>
                        <div style={{ fontSize: 13, color: 'var(--ps-estrutura,#3D2314)', marginBottom: 2, display: 'flex', alignItems: 'center', gap: 6 }}>
                          {c.lancamento_id === null && (
                            <button onClick={() => void toggleVinculos(c.movimento_id)}
                              title="Ver títulos da fatura" aria-label="Ver títulos"
                              style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--ps-destaque,#C8941A)', fontSize: 12, padding: '0 2px', lineHeight: 1 }}>
                              {vinculosExp[c.movimento_id] ? '▾' : '▸'}
                            </button>
                          )}
                          {c.contraparte ?? '(sem contraparte)'}
                        </div>
                        <div style={{ fontSize: 11, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 65%, transparent)' }}>
                          {c.lancamento_tabela ?? '—'} · {fmtBR(c.data_lancamento)} · R$ {fmt(c.valor_lancamento)}
                        </div>
                        <div style={{ fontSize: 10, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 45%, transparent)', marginTop: 4 }}>
                          {iconeOrigem(c.match_origem)} · conciliado em {fmtBR(c.conciliado_em)}
                        </div>
                      </div>
                    </div>

                    {c.lancamento_id === null && vinculosExp[c.movimento_id] && (
                      <div style={{ marginTop: 12, borderTop: '1px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 8%, transparent)', paddingTop: 10 }}>
                        {vinculosExp[c.movimento_id].loading ? (
                          <div style={{ fontSize: 12, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)' }}>Carregando títulos…</div>
                        ) : vinculosExp[c.movimento_id].erro ? (
                          <div style={{ fontSize: 12, color: '#7A1F1F' }}>Erro: {vinculosExp[c.movimento_id].erro}</div>
                        ) : (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                            <div style={{ fontSize: 11, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)', textTransform: 'uppercase', letterSpacing: 0.4 }}>
                              Títulos da fatura ({vinculosExp[c.movimento_id].itens.length})
                            </div>
                            {vinculosExp[c.movimento_id].itens.map((it) => (
                              <div key={it.vinculo_id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, fontSize: 12.5 }}>
                                <span style={{ color: 'var(--ps-estrutura,#3D2314)', wordBreak: 'break-word', flex: 1 }}>
                                  {it.contraparte ?? it.descricao ?? '(título)'}
                                  {it.vencimento ? <span style={{ color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 50%, transparent)' }}> · venc {fmtBR(it.vencimento)}</span> : null}
                                </span>
                                <span style={{ fontVariantNumeric: 'tabular-nums', color: 'var(--ps-estrutura,#3D2314)', whiteSpace: 'nowrap' }}>R$ {fmt(it.valor)}</span>
                                <button
                                  type="button"
                                  onClick={() => void desvincularTitulo(c, it)}
                                  title="Desvincular só este título (os demais continuam)"
                                  style={{ background: 'transparent', border: '1px solid rgba(122,31,31,0.35)', color: '#7A1F1F', borderRadius: 7, padding: '2px 8px', fontSize: 11.5, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap' }}
                                >
                                  Desvincular
                                </button>
                                <AjudaCampo chave="conc.inbox.acao_desvincular_titulo" rota="/dashboard/financeiro/conciliacao/inbox" />
                              </div>
                            ))}
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, fontWeight: 700, borderTop: '1px dashed color-mix(in srgb, var(--ps-estrutura,#3D2314) 15%, transparent)', paddingTop: 6 }}>
                              <span>Soma dos títulos</span>
                              <span style={{ fontVariantNumeric: 'tabular-nums' }}>R$ {fmt(vinculosExp[c.movimento_id].itens.reduce((s, i) => s + Number(i.valor ?? 0), 0))}</span>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    <div style={{ display: 'flex', gap: 8, marginTop: 12, justifyContent: 'flex-end' }}>
                      <button onClick={() => void desvincularConciliado(c)} style={secondaryBtn(false)} title={c.lancamento_id === null ? 'Desfaz a fatura inteira (todos os títulos voltam a Aberto)' : 'Desvincular este lançamento conciliado'}>
                        {c.lancamento_id === null ? 'Desvincular fatura' : 'Desvincular'}
                      </button>
                      <AjudaCampo chave="conc.inbox.acao_desvincular_conciliado" rota="/dashboard/financeiro/conciliacao/inbox" />
                    </div>
                  </div>
                )
              })}
            </div>
          )
        )}
        </>)}

        {modo === 'sistema' && (
          <>
            <div style={{ display: 'flex', gap: 6, marginBottom: 12, flexWrap: 'wrap' }}>
              {(['todos', 'debito', 'credito'] as const).map((n) => (
                <button
                  key={n}
                  onClick={() => setFiltroNat(n)}
                  style={{
                    background: filtroNat === n ? 'var(--ps-estrutura,#3D2314)' : 'var(--ps-fundo,#FAF7F2)',
                    color: filtroNat === n ? 'var(--ps-fundo,#FAF7F2)' : 'var(--ps-estrutura,#3D2314)',
                    border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 20%, transparent)', padding: '6px 14px', borderRadius: 20,
                    fontSize: 12, fontWeight: 600, cursor: 'pointer',
                  }}
                >{n === 'todos' ? 'Todos' : n === 'debito' ? 'A pagar' : 'A receber'}</button>
              ))}
              <AjudaCampo chave="financeiro.conciliacao.filtro_natureza_sistema" />
              {empresaUnica && (
                <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 4 }}>
                  <ExportarConciliacaoButton
                    companyId={empresaUnica}
                    loteNome={loteSel?.nome ?? null}
                    periodo={loteSel ? `${fmtDate(loteSel.periodo_inicio)} a ${fmtDate(loteSel.periodo_fim)}` : null}
                    vista="sistema"
                    sistema={pendenciasSistema}
                    kpis={[{ label: 'Valor pendente', valor: valorPendente, qtd: totPend }]}
                  />
                  <AjudaCampo chave="financeiro.conciliacao.exportar" />
                </div>
              )}
            </div>

            <div style={{ fontSize: 11, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)', marginBottom: 12 }}>
              {loteSel?.periodo_inicio
                ? <>Período do lote selecionado: <b>{fmtDate(loteSel.periodo_inicio)}</b> a <b>{fmtDate(loteSel.periodo_fim)}</b></>
                : <>Últimos 90 dias · selecione um lote no modo Extrato para fixar o período.</>}
            </div>

            {loadingSistema ? (
              <div style={emptyBox}>Carregando…</div>
            ) : pendenciasSistema.length === 0 ? (
              <div style={emptyBox}>
                <div style={{ fontSize: 14, color: 'var(--ps-estrutura,#3D2314)', fontWeight: 600, marginBottom: 6 }}>
                  Nenhuma pendência no período
                </div>
                <div style={{ fontSize: 12, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)' }}>
                  Todas as contas a {filtroNat === 'credito' ? 'receber' : filtroNat === 'debito' ? 'pagar' : 'pagar/receber'} foram conciliadas ou vinculadas.
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {pendenciasSistema.map((p) => {
                  const v = formatarValorMovimento(p.valor, p.natureza)
                  const ehReceber = p.natureza === 'credito'
                  return (
                    <div key={`${p.tabela}:${p.id}`} style={{ background: '#FFFFFF', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 12%, transparent)', borderRadius: 8, padding: '14px 16px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
                        <div style={{ flex: 1, minWidth: 200 }}>
                          <div style={{ fontSize: 11, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)', marginBottom: 4, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <span style={{
                              display: 'inline-block',
                              background: ehReceber ? '#EAF3DE' : '#FCEBEB',
                              color: ehReceber ? '#3B6D11' : 'var(--ps-vermelho,#A32D2D)',
                              padding: '1px 8px', borderRadius: 8, fontSize: 10, fontWeight: 700,
                            }}>{ehReceber ? 'A receber' : 'A pagar'}</span>
                            {p.data_vencimento && <span>venc {fmtDate(p.data_vencimento)}</span>}
                            {p.categoria && <span>· {p.categoria}</span>}
                            {p.status && <span>· {p.status}</span>}
                          </div>
                          <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ps-estrutura,#3D2314)', marginBottom: 2, wordBreak: 'break-word' }}>
                            {p.nome ?? '(sem contraparte)'}
                          </div>
                          {p.descricao && (
                            <div style={{ fontSize: 12, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 65%, transparent)', wordBreak: 'break-word' }}>
                              {p.descricao}
                            </div>
                          )}
                        </div>
                        <div style={{ fontSize: 18, fontWeight: 600, color: v.cor, fontVariantNumeric: 'tabular-nums' }}>
                          {v.texto}
                        </div>
                      </div>
                      {/* Camada1/Fatia1 item 5: editar o lançamento (linha do sistema) direto */}
                      <div style={{ display: 'flex', gap: 8, marginTop: 10, justifyContent: 'flex-end' }}>
                        <button
                          onClick={() => setEditando({ tipo: p.tabela === 'erp_receber' ? 'receber' : 'pagar', itemId: p.id })}
                          style={secondaryBtn(false)}
                          data-testid="conc-sistema-editar"
                        >✏️ Editar</button>
                        <AjudaCampo chave="conc.inbox.acao_editar_sistema" rota="/dashboard/financeiro/conciliacao/inbox" />
                      </div>
                    </div>
                  )
                })}
              </div>
            )}

            {!loadingSistema && (pgSistema > 0 || temProxSistema) && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 12, marginTop: 16 }}>
                <button
                  onClick={() => setPgSistema((n) => Math.max(0, n - 1))}
                  disabled={pgSistema === 0}
                  style={{ ...secondaryBtn(false), opacity: pgSistema === 0 ? 0.4 : 1, cursor: pgSistema === 0 ? 'not-allowed' : 'pointer' }}
                  data-testid="conc-sistema-anterior"
                >← Anterior</button>
                <span style={{ fontSize: 12, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 65%, transparent)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  Página {pgSistema + 1}
                  <AjudaCampo chave="financeiro.conciliacao.paginacao_sistema" />
                </span>
                <button
                  onClick={() => setPgSistema((n) => n + 1)}
                  disabled={!temProxSistema}
                  style={{ ...secondaryBtn(false), opacity: !temProxSistema ? 0.4 : 1, cursor: !temProxSistema ? 'not-allowed' : 'pointer' }}
                  data-testid="conc-sistema-proxima"
                >Próxima →</button>
              </div>
            )}
          </>
        )}
      </div>

      <ArquivarMovimentoModal
        open={!!arquivando}
        onClose={() => setArquivando(null)}
        onSucesso={() => { setArquivando(null); setAvisoOk('IGNOROU · saiu das pendências'); void carregar(); void carregarIgnorados(); setTimeout(() => setAvisoOk(null), 4000) }}
        movimentoId={arquivando?.movimento_id ?? ''}
        descricao={arquivando ? `${arquivando.descricao ?? '(sem descrição)'} · R$ ${Math.abs(arquivando.valor).toFixed(2)}` : undefined}
      />

      {editando && empresaUnica && (editando.tipo === 'pagar' ? (
        <NovaDespesaModal
          aberto
          editarId={editando.itemId}
          companyId={empresaUnica}
          onFechar={() => setEditando(null)}
          onSucesso={() => { void carregarPendenciasSistema() }}
        />
      ) : (
        <NovaReceitaModal
          aberto
          editarId={editando.itemId}
          companyId={empresaUnica}
          onFechar={() => setEditando(null)}
          onSucesso={() => { void carregarPendenciasSistema() }}
        />
      ))}

      {transferindo && empresaUnica && (
        <TransferenciaContaModal
          open
          onClose={() => setTransferindo(null)}
          onConciliado={() => { setTransferindo(null); setAvisoOk('Transferência registrada · movimento conciliado'); void carregar(); void carregarConciliados(); setTimeout(() => setAvisoOk(null), 4000) }}
          companyId={empresaUnica}
          movimentoId={transferindo.movimento_id}
          descricao={transferindo.descricao}
          valor={Number(transferindo.valor) || 0}
          natureza={transferindo.natureza === 'credito' ? 'credito' : 'debito'}
        />
      )}

      {vinculandoVarios && empresaUnica && (
        <VincularVariosModal
          movimentoId={vinculandoVarios.movimento_id}
          companyId={empresaUnica}
          valorMovimento={Number(vinculandoVarios.valor)}
          natureza={(vinculandoVarios.natureza === 'credito' ? 'credito' : 'debito')}
          descricao={vinculandoVarios.descricao}
          onClose={() => setVinculandoVarios(null)}
          onConciliado={() => { setVinculandoVarios(null); void carregar() }}
        />
      )}

      {ajuste && (
        <AjustarValoresModal
          open
          onClose={() => setAjuste(null)}
          onSucesso={() => { const a = ajuste; setAjuste(null); void a.aplicar() }}
          onConciliado={() => { setAjuste(null); void carregar(); void carregarConciliados() }}
          movimentoId={ajuste.movimentoId}
          lancamentoId={ajuste.lancamentoId}
          tipo={ajuste.tipo}
          valorOriginal={ajuste.valorOriginal}
          valorBanco={ajuste.valorBanco}
          descricao={ajuste.descricao}
        />
      )}

      {pesquisandoConta && empresaUnica && (
        <PickerTituloExistenteModal
          open
          onClose={() => setPesquisandoConta(null)}
          onSucesso={() => { setPesquisandoConta(null); void carregar(); void carregarConciliados() }}
          companyId={empresaUnica}
          movimentoId={pesquisandoConta.movimento_id}
          movimentoDescricao={pesquisandoConta.descricao ?? '(sem descrição)'}
          movimentoValor={Math.abs(Number(pesquisandoConta.valor) || 0)}
          movimentoData={pesquisandoConta.data_transacao}
          movimentoNatureza={pesquisandoConta.natureza ?? 'debito'}
        />
      )}
    </div>
  )
}

const primaryBtn: React.CSSProperties = {
  background: 'var(--ps-destaque,#C8941A)', color: 'var(--ps-estrutura,#3D2314)', border: 'none',
  padding: '10px 18px', borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: 'pointer',
}

function primaryBtnLoad(loading: boolean): React.CSSProperties {
  return {
    ...primaryBtn,
    background: loading ? 'color-mix(in srgb, var(--ps-destaque,#C8941A) 50%, transparent)' : 'var(--ps-destaque,#C8941A)',
    cursor: loading ? 'wait' : 'pointer',
  }
}

function secondaryBtn(disabled: boolean): React.CSSProperties {
  return {
    background: 'transparent',
    color: disabled ? 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 30%, transparent)' : 'var(--ps-estrutura,#3D2314)',
    border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 20%, transparent)',
    padding: '8px 14px', borderRadius: 6, fontSize: 12, fontWeight: 600,
    cursor: disabled ? 'not-allowed' : 'pointer',
  }
}

const tabActive: React.CSSProperties = {
  background: 'var(--ps-estrutura,#3D2314)', color: 'var(--ps-fundo,#FAF7F2)', border: 'none',
  padding: '8px 14px', borderRadius: 6, fontSize: 12, fontWeight: 700, cursor: 'pointer',
}

const tabInactive: React.CSSProperties = {
  background: 'transparent', color: 'var(--ps-estrutura,#3D2314)', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 20%, transparent)',
  padding: '8px 14px', borderRadius: 6, fontSize: 12, fontWeight: 400, cursor: 'pointer',
}

const backLink: React.CSSProperties = {
  background: 'transparent', border: 'none', color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)',
  fontSize: 12, cursor: 'pointer', padding: 0, marginBottom: 16,
}

const infoBox: React.CSSProperties = {
  padding: 40, background: 'var(--ps-fundo,#FAF7F2)', minHeight: '100vh', color: 'var(--ps-estrutura,#3D2314)', textAlign: 'center',
}

const emptyBox: React.CSSProperties = {
  background: '#FFFFFF', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 12%, transparent)', borderRadius: 8,
  padding: 48, textAlign: 'center', color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 65%, transparent)',
}

// RD-41 · Melhoria 2: débito de cobrança eletrônica de remessa (DEB.COB.ELETR-NN) sugere o LOTE de
// títulos pagos daquela remessa p/ conciliar agrupado. Guarda de valor: o subconjunto selecionado deve
// somar ao débito (tolerância mínima p/ tarifa). Como uma remessa gera múltiplos débitos (por banco
// destino), pré-seleciona o subconjunto ÚNICO que bate; senão a Jordana marca (soma × débito à vista).
type LoteCand = { lancamento_id: string; lancamento_tabela: string; descricao: string | null; fornecedor: string | null; valor: number; vencimento: string | null }

function subsetUnico(itens: { lancamento_id: string; valor: number }[], alvoCents: number): string[] | null {
  const n = itens.length
  if (n === 0 || n > 20) return null // acima disso, força seleção manual (evita custo/ambiguidade)
  const cents = itens.map((i) => Math.round((i.valor || 0) * 100))
  let achado = -1; let qtd = 0
  for (let mask = 1; mask < (1 << n); mask++) {
    let s = 0
    for (let b = 0; b < n; b++) if (mask & (1 << b)) s += cents[b]
    if (Math.abs(s - alvoCents) <= 5) { qtd++; achado = mask; if (qtd > 1) return null } // único
  }
  if (qtd !== 1 || achado < 0) return null
  const ids: string[] = []
  for (let b = 0; b < n; b++) if (achado & (1 << b)) ids.push(itens[b].lancamento_id)
  return ids
}

function LoteRemessaCard({ mov, onConciliado }: { mov: Item; onConciliado: () => void }) {
  const [fase, setFase] = useState<'idle' | 'load' | 'ready' | 'busy' | 'na'>('idle')
  const [rem, setRem] = useState<number | null>(null)
  const [itens, setItens] = useState<LoteCand[]>([])
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [erroL, setErroL] = useState<string | null>(null)
  const alvo = Math.round(Math.abs(mov.valor) * 100)
  const ehDeb = /COB\.?\s*ELETR/i.test(mov.descricao ?? '') && mov.natureza === 'debito'

  useEffect(() => {
    if (!ehDeb) return   // não é débito de remessa → render mostra o texto padrão (sem setState síncrono no effect)
    let alive = true
    void (async () => {
      setFase('load')
      const { data, error } = await supabase.rpc('fn_conciliacao_lote_remessa_candidatos', { p_movimento_id: mov.movimento_id })
      if (!alive) return
      const r = data as { ok?: boolean; aplicavel?: boolean; encontrada?: boolean; remessa?: number; itens?: LoteCand[] } | null
      if (error || !r?.ok || !r.aplicavel || !r.encontrada || !(r.itens && r.itens.length)) { setFase('na'); return }
      setRem(r.remessa ?? null); setItens(r.itens)
      setSel(new Set(subsetUnico(r.itens, alvo) ?? []))
      setFase('ready')
    })()
    return () => { alive = false }
  }, [ehDeb, mov.movimento_id, alvo])

  const somaSel = Math.round(itens.filter((i) => sel.has(i.lancamento_id)).reduce((a, i) => a + (i.valor || 0), 0) * 100)
  const bate = sel.size > 0 && Math.abs(somaSel - alvo) <= 5
  const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

  async function conciliar() {
    setFase('busy'); setErroL(null)
    for (const id of Array.from(sel)) {
      const it = itens.find((x) => x.lancamento_id === id)
      if (!it) continue
      const { data, error } = await supabase.rpc('fn_conciliacao_vincular', { p_movimento_id: mov.movimento_id, p_lancamento_tabela: it.lancamento_tabela, p_lancamento_id: id, p_valor: null })
      const rv = data as { ok?: boolean; erro?: string; msg?: string } | null
      if (error || rv?.ok === false) { setErroL('Falha ao vincular: ' + (error?.message || rv?.msg || rv?.erro || '')); setFase('ready'); return }
    }
    const { data, error } = await supabase.rpc('fn_conciliacao_fechar_agrupado', { p_movimento_id: mov.movimento_id })
    const rf = data as { ok?: boolean; erro?: string } | null
    if (error || rf?.ok === false) { setErroL('Falha ao fechar o lote: ' + (error?.message || rf?.erro || '')); setFase('ready'); return }
    onConciliado()
  }

  if (!ehDeb || fase === 'na') return <div style={{ fontSize: 12, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)' }}>Sem sugestão automática. Conciliar manualmente.</div>
  if (fase === 'idle' || fase === 'load') return <div style={{ fontSize: 12, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)' }}>Verificando lote da remessa…</div>
  return (
    <div style={{ border: '1px solid #0D9488', borderRadius: 8, padding: 10, background: '#F0FDFA' }}>
      <div style={{ fontSize: 12.5, fontWeight: 700, color: '#0D9488' }}>Remessa Nº {rem} — {itens.length} título(s) pago(s) neste lote</div>
      <div style={{ fontSize: 11.5, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 60%, transparent)', marginTop: 2, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        Marque os títulos deste débito · selecionado {brl(somaSel)} · débito {brl(alvo)}{bate ? ' ✓ bate' : ' — ainda não bate'}<AjudaCampo chave="financeiro.conciliacao.match_titulo" />
      </div>
      <div style={{ maxHeight: 168, overflowY: 'auto', marginTop: 6 }}>
        {itens.map((i, idx) => {
          const on = sel.has(i.lancamento_id)
          return (
            // RD-41 · 3 colunas ALINHADAS: [checkbox extrema-esquerda] · [favorecido flex] · [valor à direita],
            // cores escuras de alto contraste (o valor herdava cinza-claro e sumia). align-items:center.
            <label key={i.lancamento_id} data-ajuda="financeiro.conciliacao.match_titulo" style={{ display: 'grid', gridTemplateColumns: 'auto minmax(0,1fr) auto', columnGap: 10, alignItems: 'center', padding: '8px 4px', fontSize: 12.5, cursor: 'pointer', borderTop: idx ? '1px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 8%, transparent)' : 'none' }}>
              <input type="checkbox" checked={on} aria-label="Marcar este título" style={{ width: 16, height: 16, margin: 0, accentColor: 'var(--ps-destaque,#C8941A)' }}
                onChange={() => setSel((s) => { const n = new Set(s); if (n.has(i.lancamento_id)) n.delete(i.lancamento_id); else n.add(i.lancamento_id); return n })} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, color: 'var(--ps-estrutura,#3D2314)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{i.fornecedor || i.descricao || 'título'}</div>
                {i.vencimento && <div style={{ fontSize: 10.5, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)' }}>venc {fmtDate(i.vencimento)}</div>}
              </div>
              <span style={{ fontWeight: 800, color: 'var(--ps-estrutura,#3D2314)', whiteSpace: 'nowrap', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{(i.valor || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</span>
            </label>
          )
        })}
      </div>
      {erroL && <div style={{ fontSize: 11.5, color: 'var(--ps-vermelho,#A32D2D)', marginTop: 4 }}>{erroL}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 6 }}>
        <button onClick={() => void conciliar()} disabled={fase === 'busy' || !bate}
          style={{ fontSize: 12, fontWeight: 700, color: '#fff', background: bate ? '#0D9488' : 'rgba(13,148,136,0.4)', border: 'none', borderRadius: 6, padding: '7px 12px', cursor: bate ? 'pointer' : 'not-allowed' }}>
          {fase === 'busy' ? 'Conciliando…' : `Conciliar lote (${sel.size})`}
        </button>
      </div>
    </div>
  )
}

// #9418 (jordana-chat) · F2 — crédito ÚNICO de boletos liquidados por API (ex.: Sicredi "LIQ.COBRANCA
// SIMPLES-COBnnnnnn"): o banco credita o valor agrupado e o usuário precisava descobrir sozinho quais
// boletos formam o crédito. Este card chama fn_conciliacao_lote_liquidacao_candidatos (F1, só-leitura),
// mostra os boletos liquidados ainda não conciliados da MESMA conta pagos na janela do crédito, soma
// viva × alvo, e concilia o subconjunto marcado (fn_conciliacao_vincular + fn_conciliacao_fechar_agrupado,
// RD-26). Espelha LoteRemessaCard (lado débito). NUNCA concilia sozinho: pré-seleciona o subconjunto
// ÚNICO que bate (subsetUnico) quando existe; senão o usuário marca.
type LoteLiqCand = { lancamento_id: string; lancamento_tabela: string; cliente: string | null; valor: number; pago_em: string | null; vencimento: string | null }

function LoteLiquidacaoCard({ mov, onConciliado }: { mov: Item; onConciliado: () => void }) {
  const [fase, setFase] = useState<'idle' | 'load' | 'ready' | 'busy' | 'na'>('idle')
  const [nn, setNn] = useState<number | null>(null)
  const [itens, setItens] = useState<LoteLiqCand[]>([])
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [erroL, setErroL] = useState<string | null>(null)
  const alvo = Math.round(Math.abs(mov.valor) * 100)
  // crédito de liquidação de cobrança: mesmo reconhecedor da F1 (LIQ...COBRANC + crédito)
  const ehLiq = /LIQ.*COBRANC/i.test(mov.descricao ?? '') && mov.natureza === 'credito'

  useEffect(() => {
    if (!ehLiq) return   // não é crédito de liquidação → render mostra o texto padrão
    let alive = true
    void (async () => {
      setFase('load')
      const { data, error } = await supabase.rpc('fn_conciliacao_lote_liquidacao_candidatos', { p_movimento_id: mov.movimento_id })
      if (!alive) return
      const r = data as { ok?: boolean; aplicavel?: boolean; nn?: number | null; itens?: LoteLiqCand[] } | null
      if (error || !r?.ok || !r.aplicavel || !(r.itens && r.itens.length)) { setFase('na'); return }
      setNn(r.nn ?? null); setItens(r.itens)
      setSel(new Set(subsetUnico(r.itens, alvo) ?? []))
      setFase('ready')
    })()
    return () => { alive = false }
  }, [ehLiq, mov.movimento_id, alvo])

  const somaSel = Math.round(itens.filter((i) => sel.has(i.lancamento_id)).reduce((a, i) => a + (i.valor || 0), 0) * 100)
  const bate = sel.size > 0 && Math.abs(somaSel - alvo) <= 5
  const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

  async function conciliar() {
    setFase('busy'); setErroL(null)
    for (const id of Array.from(sel)) {
      const it = itens.find((x) => x.lancamento_id === id)
      if (!it) continue
      const { data, error } = await supabase.rpc('fn_conciliacao_vincular', { p_movimento_id: mov.movimento_id, p_lancamento_tabela: it.lancamento_tabela, p_lancamento_id: id, p_valor: null })
      const rv = data as { ok?: boolean; erro?: string; msg?: string } | null
      if (error || rv?.ok === false) { setErroL('Falha ao vincular: ' + (error?.message || rv?.msg || rv?.erro || '')); setFase('ready'); return }
    }
    const { data, error } = await supabase.rpc('fn_conciliacao_fechar_agrupado', { p_movimento_id: mov.movimento_id })
    const rf = data as { ok?: boolean; erro?: string } | null
    if (error || rf?.ok === false) { setErroL('Falha ao fechar o lote: ' + (error?.message || rf?.erro || '')); setFase('ready'); return }
    onConciliado()
  }

  if (!ehLiq || fase === 'na') return <div style={{ fontSize: 12, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)' }}>Sem sugestão automática. Conciliar manualmente.</div>
  if (fase === 'idle' || fase === 'load') return <div style={{ fontSize: 12, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)' }}>Verificando boletos liquidados…</div>
  return (
    <div style={{ border: '1px solid #0D9488', borderRadius: 8, padding: 10, background: '#F0FDFA' }}>
      <div style={{ fontSize: 12.5, fontWeight: 700, color: '#0D9488' }}>Crédito de cobrança liquidada{nn ? ` — ${nn} boleto(s) neste crédito` : ''}</div>
      <div style={{ fontSize: 11.5, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 60%, transparent)', marginTop: 2, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        Marque os boletos deste crédito · selecionado {brl(somaSel)} · crédito {brl(alvo)}{bate ? ' ✓ bate' : ' — ainda não bate'}<AjudaCampo chave="financeiro.conciliacao.match_titulo" />
      </div>
      <div style={{ maxHeight: 168, overflowY: 'auto', marginTop: 6 }}>
        {itens.map((i, idx) => {
          const on = sel.has(i.lancamento_id)
          return (
            <label key={i.lancamento_id} data-ajuda="financeiro.conciliacao.match_titulo" style={{ display: 'grid', gridTemplateColumns: 'auto minmax(0,1fr) auto', columnGap: 10, alignItems: 'center', padding: '8px 4px', fontSize: 12.5, cursor: 'pointer', borderTop: idx ? '1px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 8%, transparent)' : 'none' }}>
              <input type="checkbox" checked={on} aria-label="Marcar este boleto" style={{ width: 16, height: 16, margin: 0, accentColor: 'var(--ps-destaque,#C8941A)' }}
                onChange={() => setSel((s) => { const n = new Set(s); if (n.has(i.lancamento_id)) n.delete(i.lancamento_id); else n.add(i.lancamento_id); return n })} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, color: 'var(--ps-estrutura,#3D2314)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{i.cliente || 'boleto'}</div>
                <div style={{ fontSize: 10.5, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)' }}>{i.pago_em ? `pago ${fmtDate(i.pago_em)}` : ''}{i.pago_em && i.vencimento ? ' · ' : ''}{i.vencimento ? `venc ${fmtDate(i.vencimento)}` : ''}</div>
              </div>
              <span style={{ fontWeight: 800, color: 'var(--ps-estrutura,#3D2314)', whiteSpace: 'nowrap', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{(i.valor || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</span>
            </label>
          )
        })}
      </div>
      {erroL && <div style={{ fontSize: 11.5, color: 'var(--ps-vermelho,#A32D2D)', marginTop: 4 }}>{erroL}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 6 }}>
        <button onClick={() => void conciliar()} disabled={fase === 'busy' || !bate}
          style={{ fontSize: 12, fontWeight: 700, color: '#fff', background: bate ? '#0D9488' : 'rgba(13,148,136,0.4)', border: 'none', borderRadius: 6, padding: '7px 12px', cursor: bate ? 'pointer' : 'not-allowed' }}>
          {fase === 'busy' ? 'Conciliando…' : `Conciliar crédito (${sel.size})`}
        </button>
      </div>
    </div>
  )
}
