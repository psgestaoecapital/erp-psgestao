'use client'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent } from 'react'
import { AlertTriangle, ChevronLeft, ChevronRight, Clock, FileText, Link2, Paperclip, Pencil, Phone, Trash2, User } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { comPrazo } from '@/lib/comPrazo'
import { labelUsuario } from '@/lib/usuarioLabel'
import { linkTelefone } from '@/lib/crm/oportunidadeCliente'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { erroAmigavel } from '@/lib/erroAmigavel'
import OportunidadeFormModal, { type OportunidadeRow } from './OportunidadeFormModal'
import KanbanConfigPanel from './KanbanConfigPanel'

type UsuarioOpt = { id: string; email: string | null; full_name?: string | null }
type Fechada = {
  id: string; titulo: string; cliente_id: string | null; valor: number
  data_fechamento: string | null; motivo_perda: string | null; orcamento_id: string | null
  responsavel: string | null; obra: string | null
}

// Etapas operacionais (V1): mostradas como colunas do Kanban.
// 'ganho'/'perdido' nao entram aqui — sao resumo lateral (ja vem em fn_crm_pipeline.resumo).
const ETAPAS_OPS: { v: string; l: string; bg: string; fg: string }[] = [
  { v: 'prospeccao',       l: 'Prospecção',       bg: '#F0E9DE', fg: '#6b5444' },
  { v: 'visita_agendada',  l: 'Visita Agendada',  bg: '#FFF3D6', fg: '#7A5A0F' },
  { v: 'visita_feita',     l: 'Visita Feita',     bg: '#E7DED3', fg: '#3D2314' },
  { v: 'orcando',          l: 'Orçando',          bg: '#FCE9C2', fg: '#7A5A0F' },
  { v: 'proposta_enviada', l: 'Proposta Enviada', bg: '#FAD18A', fg: '#5A3D08' },
  { v: 'negociacao',       l: 'Negociação',       bg: '#F4B860', fg: '#3D2314' },
]
const ETAPAS_DESTINOS = [
  ...ETAPAS_OPS,
  { v: 'ganho',   l: 'Ganho',   bg: '#DCEFD7', fg: '#1F5A1F' },
  { v: 'perdido', l: 'Perdido', bg: '#F4D6D6', fg: '#7A1F1F' },
]
const labelEtapa = (v: string) => ETAPAS_DESTINOS.find((e) => e.v === v)?.l ?? v

// F2.6 · semáforo 3/7 dias (mesmo padrão do Kanban P&M), autor e destino do link por etapa.
const semColor = (s: string) => (s === 'verde' ? '#1F5A1F' : s === 'amarelo' ? '#B45309' : '#B91C1C')
// #9474 · prazo (SLA) para elaborar o orçamento da fila "Orçando". Passou do prazo → card marcado em atraso.
const PRAZO_ORCAR_DIAS = 5
const ACAO_LBL: Record<string, string> = { etapa_mudou: 'moveu', criada: 'criou', ganha: 'ganhou', perdida: 'perdeu', retornou_funil: 'retornou' }
const fmtDiaMes = (iso: string | null) => { if (!iso) return ''; const d = new Date(iso); return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}` }
function linkDaEtapa(etapa: string): { href: string; tip: string } | null {
  if (etapa === 'orcando' || etapa === 'proposta_enviada') return { href: '/dashboard/projetos/orcamentos', tip: 'Ver orçamentos desta empresa' }
  if (etapa === 'visita_agendada' || etapa === 'visita_feita') return { href: '/dashboard/projetos/visitas?area=hub', tip: 'Ver visitas desta empresa' }
  if (etapa === 'ganho') return { href: '/dashboard/projetos/obras?area=hub', tip: 'Ver obras desta empresa' }
  return null
}
type TempoRow = { oportunidade_id: string; dias_na_etapa: number; origem: string; semaforo: string }
type QuemRow = { oportunidade_id: string; autor_nome: string; acao: string; quando: string }
type OrcRow = { oportunidade_id: string; orcamento_id: string; numero: string; status: string; total: number; itens: number }

const ESPRESSO = '#3D2314'
const OFFWHITE = '#FAF7F2'
const DOURADO  = '#C8941A'
const BORDA    = '#E7DED3'
const TEXTM    = '#6b5444'

const brl = (n: number | null | undefined) =>
  (n ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

type Card = {
  id: string
  titulo: string
  cliente: string | null
  cliente_telefone?: string | null
  valor_estimado: number | null
  probabilidade: number | null
  responsavel_id: string | null
  responsavel_nome?: string | null  // DELTA FC · fallback do texto legado (forward-compatible; usado se o RPC passar a enviá-lo)
  ordem: number | null
  data_prevista: string | null
  anexos?: number  // contagem de anexos (fn_crm_pipeline) — badge no card
}
type Etapa = {
  etapa: string
  qtd: number
  valor_total: number
  cards: Card[]
}
type Pipeline = {
  etapas: Etapa[] | null
}

interface Props {
  companyId: string
  usuarios: UsuarioOpt[]   // FIX 3 · p/ exibir o responsável por nome (via responsavel_id)
  refreshKey: number
  onMoved: (msg: string) => void
  onError: (msg: string) => void
  // Filtros herdados da antiga visão Lista (agora únicos, no topo da página).
  filtroEtapa: string
  filtroResp: string
  busca: string
  onCount: (n: number) => void
  // Ações por card (a página resolve o Row completo por id: abre modal / exclui).
  onEdit: (id: string) => void
  onExcluir: (id: string) => void
  excluindoId?: string | null
  // DELTA FC · coluna vazia ganha CTA "+ nova oportunidade" já na etapa da coluna (estado vazio M.8).
  onNova: (etapa: string) => void
}

export default function OportunidadesKanban({
  companyId, usuarios, refreshKey, onMoved, onError,
  filtroEtapa, filtroResp, busca, onCount, onEdit, onExcluir, excluindoId, onNova,
}: Props) {
  const router = useRouter()
  // FIX 3 · responsável exibido pelo NOME do usuário (via responsavel_id), não pelo texto legado.
  const nomeResp = (id: string | null): string | null => {
    if (!id) return null
    const u = usuarios.find((x) => x.id === id)
    return u ? labelUsuario(u, usuarios) : null
  }
  // DELTA FC · nome do responsável do card: usuário resolvido por id OU texto legado (responsavel_nome).
  const respCard = (c: Card): string | null => nomeResp(c.responsavel_id) ?? (c.responsavel_nome?.trim() || null)
  const [pipe, setPipe] = useState<Pipeline | null>(null)
  const [loading, setLoading] = useState(true)
  const [dragId, setDragId] = useState<string | null>(null)
  const [hoverEtapa, setHoverEtapa] = useState<string | null>(null)
  const [movendoId, setMovendoId] = useState<string | null>(null)
  // resumo lateral ganho/perdido (a RPC nao traz; consultamos direto)
  const [ganhos, setGanhos] = useState<{ qtd: number; total: number }>({ qtd: 0, total: 0 })
  const [perdidos, setPerdidos] = useState<{ qtd: number; total: number }>({ qtd: 0, total: 0 })
  // FIX (Angélica): clicar em Ganhas/Perdidas → lista das fechadas (cliente + orçamento).
  const [fechadas, setFechadas] = useState<null | { etapa: 'ganho' | 'perdido'; loading: boolean; itens: Fechada[] }>(null)
  const [nomesCliente, setNomesCliente] = useState<Record<string, string>>({})
  // DELTA FC · obra criada ao ganhar (oportunidade_id → obra): prova na lista de Ganhas que todo ganho tem obra.
  const [obrasGanhas, setObrasGanhas] = useState<Record<string, { id: string; numero: string }>>({})
  // PR-B · editar o VALOR de uma oportunidade GANHA (corrige erro de digitação) reusando o form; rastro automático
  // (trg_crm_oport_historico grava valor_antes/valor_depois/autor). Não remove o status "ganha".
  const [editarGanha, setEditarGanha] = useState<OportunidadeRow | null>(null)
  const [abrindoEdicao, setAbrindoEdicao] = useState<string | null>(null)
  // F2.6 · tempo na etapa (semáforo) e quem moveu por último, por oportunidade_id.
  const [tempoMap, setTempoMap] = useState<Record<string, TempoRow>>({})
  const [quemMap, setQuemMap] = useState<Record<string, QuemRow>>({})
  // F2.7 · orçamento vinculado por oportunidade_id.
  const [orcMap, setOrcMap] = useState<Record<string, OrcRow>>({})
  // #6729 · orçamentos do card que já têm PDF anexado (a RPC do card não devolve o anexo)
  const [pdfOrc, setPdfOrc] = useState<Record<string, boolean>>({})
  const [gerandoId, setGerandoId] = useState<string | null>(null)
  // Affordance de rolagem horizontal (auditor PDCA: "coluna cortada / scroll não óbvio"): quando o board
  // tem mais etapas do que cabem, aparece um degradê + seta de cada lado com conteúdo oculto; clicar rola.
  const boardRef = useRef<HTMLDivElement>(null)
  const [rolagem, setRolagem] = useState<{ esq: boolean; dir: boolean }>({ esq: false, dir: false })
  const medirRolagem = useCallback(() => {
    const el = boardRef.current
    if (!el) return
    setRolagem({ esq: el.scrollLeft > 2, dir: el.scrollWidth - el.clientWidth - el.scrollLeft > 2 })
  }, [])
  function rolar(dir: 1 | -1) {
    const el = boardRef.current
    if (el) el.scrollBy({ left: dir * Math.max(220, el.clientWidth * 0.8), behavior: 'smooth' })
  }

  async function abrirFechadas(etapa: 'ganho' | 'perdido') {
    setFechadas({ etapa, loading: true, itens: [] })
    const { data } = await supabase.rpc('fn_crm_oportunidades_fechadas', { p_company_id: companyId, p_etapa: etapa })
    const j = data as { ok?: boolean; itens?: Fechada[] } | null
    const itens = j?.ok ? (j.itens ?? []) : []
    setFechadas({ etapa, loading: false, itens })
    const ids = [...new Set(itens.map((i) => i.cliente_id).filter(Boolean))] as string[]
    if (ids.length) {
      const { data: cs } = await supabase.from('erp_clientes').select('id, razao_social, nome_fantasia').in('id', ids)
      const map: Record<string, string> = {}
      for (const c of (cs ?? []) as { id: string; razao_social: string | null; nome_fantasia: string | null }[])
        map[c.id] = c.razao_social || c.nome_fantasia || ''
      setNomesCliente((prev) => ({ ...prev, ...map }))
    }
    // DELTA FC · toda oportunidade ganha tem obra vinculada: busca a obra por oportunidade_id p/ o link "Ver obra".
    if (etapa === 'ganho' && itens.length) {
      const opIds = itens.map((i) => i.id)
      const { data: obs } = await supabase.from('projetos_obras').select('id, numero, oportunidade_id').in('oportunidade_id', opIds)
      const om: Record<string, { id: string; numero: string }> = {}
      for (const o of (obs ?? []) as { id: string; numero: string; oportunidade_id: string }[]) om[o.oportunidade_id] = { id: o.id, numero: o.numero }
      setObrasGanhas(om)
    }
  }

  // PR-B · abre o form (modo edição) para corrigir o valor de uma oportunidade ganha. Busca a linha completa
  // por id (a Fechada traz só o resumo). O form preserva a etapa 'ganho'; salvar dispara o rastro no histórico.
  async function abrirEditarValor(opId: string) {
    setAbrindoEdicao(opId)
    const { data, error } = await supabase.from('erp_crm_oportunidade')
      .select('id,company_id,cliente_id,titulo,etapa,valor_estimado,origem,obra_endereco,obra_cidade,obra_bairro,responsavel_id,responsavel_nome,data_prevista_fechamento,probabilidade,observacoes')
      .eq('id', opId).maybeSingle()
    setAbrindoEdicao(null)
    if (error || !data) { onError(erroAmigavel(error, 'Não foi possível abrir a oportunidade para editar.')); return }
    setEditarGanha(data as unknown as OportunidadeRow)
  }

  // FIX B · modal de motivo da perda (obrigatório)
  const [perda, setPerda] = useState<{ cardId: string; etapaAtual: string | null } | null>(null)
  const [perdaMotivo, setPerdaMotivo] = useState('')
  const [perdaObs, setPerdaObs] = useState('')
  // RD-106: a confirmação de gerar orçamento (arrastar para "Orçando") vai pelo modal do padrão PS,
  // nunca pelo window.confirm do navegador.
  const [confirmarOrcar, setConfirmarOrcar] = useState<{ cardId: string; etapaAtual: string | null; nome: string } | null>(null)

  async function executarOrcar() {
    const alvo = confirmarOrcar
    if (!alvo) return
    setConfirmarOrcar(null)
    const { cardId, etapaAtual } = alvo
    setGerandoId(cardId)
    const { data, error } = await supabase.rpc('fn_oportunidade_gerar_orcamento', { p_oportunidade_id: cardId })
    setGerandoId(null)
    const j = data as { ok?: boolean; erro?: string; mensagem?: string; orcamento_id?: string; numero?: string; ja_existia?: boolean } | null
    if (error || !j?.ok) {
      onError((j?.mensagem ?? (j?.erro === 'sem_cliente' ? 'Informe o cliente da oportunidade antes de gerar o orçamento.' : erroAmigavel(error, 'Não foi possível gerar o orçamento. Tente de novo.'))))
      return
    }
    await aplicarMove(cardId, 'orcando', etapaAtual, null)
    onMoved(j.ja_existia ? `Já existe o orçamento ${j.numero} — abrindo para anexar o PDF.` : `Orçamento ${j.numero} criado (envelope). Anexe o PDF do orçamento.`)
    if (j.orcamento_id) router.push(`/dashboard/projetos/orcamentos?id=${j.orcamento_id}`)
  }

  async function confirmarPerda() {
    if (!perda || !perdaMotivo) return
    const motivo = perdaObs.trim() ? `${perdaMotivo} — ${perdaObs.trim()}` : perdaMotivo
    const p = perda
    setPerda(null)
    await aplicarMove(p.cardId, 'perdido', p.etapaAtual, motivo)
  }

  // F2.7 · cria (ou devolve) o orçamento da oportunidade e abre nele.
  async function gerarOrcamento(oportunidadeId: string) {
    setGerandoId(oportunidadeId)
    const { data, error } = await supabase.rpc('fn_oportunidade_gerar_orcamento', { p_oportunidade_id: oportunidadeId })
    setGerandoId(null)
    const j = data as { ok?: boolean; erro?: string; mensagem?: string; orcamento_id?: string; numero?: string; ja_existia?: boolean } | null
    if (error || !j?.ok) {
      onError((j?.mensagem ?? (j?.erro === 'sem_cliente' ? 'Informe o cliente da oportunidade antes de gerar o orçamento.' : erroAmigavel(error, 'Não foi possível gerar o orçamento. Tente de novo.'))))
      return
    }
    onMoved(j.ja_existia ? `Orçamento ${j.numero} já existia — abrindo.` : `Orçamento ${j.numero} criado da oportunidade.`)
    if (j.orcamento_id) router.push(`/dashboard/projetos/orcamentos?id=${j.orcamento_id}`)
  }

  async function carregar() {
    setLoading(true)
    try {
      const [p, gp, tempo, quem, orc] = await comPrazo(() => Promise.all([
        supabase.rpc('fn_crm_pipeline', { p_company_id: companyId }),
        supabase
          .from('erp_crm_oportunidade')
          .select('etapa, valor_estimado')
          .eq('company_id', companyId)
          .is('deleted_at', null)
          .in('etapa', ['ganho', 'perdido']),
        supabase.rpc('fn_crm_tempo_etapa', { p_company_id: companyId }),
        supabase.rpc('fn_crm_quem_moveu', { p_company_id: companyId }),
        supabase.rpc('fn_crm_orcamento_do_card', { p_company_id: companyId }),
      ]), { ms: 8000, tentativas: 1, label: 'projetos_crm_kanban' })
      setPipe((p.data ?? { etapas: [] }) as Pipeline)
      // F2.6 · monta os mapas (se a RPC ainda não deployou, fica vazio — não quebra o board).
      const tm: Record<string, TempoRow> = {}
      for (const r of ((tempo.data ?? []) as TempoRow[])) tm[r.oportunidade_id] = r
      setTempoMap(tm)
      const qm: Record<string, QuemRow> = {}
      for (const r of ((quem.data ?? []) as QuemRow[])) qm[r.oportunidade_id] = r
      setQuemMap(qm)
      const om: Record<string, OrcRow> = {}
      for (const r of ((orc.data ?? []) as OrcRow[])) om[r.oportunidade_id] = r
      setOrcMap(om)
      const orcIds = Object.values(om).map((r) => r.orcamento_id)
      if (orcIds.length > 0) {
        const { data: pdfs } = await supabase.from('erp_orcamentos').select('id').in('id', orcIds).not('pdf_anexo_path', 'is', null)
        const pm: Record<string, boolean> = {}
        for (const r of ((pdfs ?? []) as Array<{ id: string }>)) pm[r.id] = true
        setPdfOrc(pm)
      } else setPdfOrc({})
      const rows = (gp.data ?? []) as Array<{ etapa: string; valor_estimado: number | null }>
      const g = rows.filter((r) => r.etapa === 'ganho')
      const pd = rows.filter((r) => r.etapa === 'perdido')
      setGanhos({ qtd: g.length, total: g.reduce((s, r) => s + Number(r.valor_estimado ?? 0), 0) })
      setPerdidos({ qtd: pd.length, total: pd.reduce((s, r) => s + Number(r.valor_estimado ?? 0), 0) })
    } catch {
      /* rede pendurou: não trava o board */
    } finally {
      setLoading(false)  // nunca "Carregando…" eterno
    }
  }

  useEffect(() => { carregar() }, [companyId, refreshKey]) // eslint-disable-line react-hooks/exhaustive-deps, react-hooks/set-state-in-effect

  const termo = busca.trim().toLowerCase()
  const cardVisivel = (c: Card): boolean => {
    if (filtroResp !== 'todos' && c.responsavel_id !== filtroResp) return false
    if (termo && !`${c.titulo} ${c.cliente ?? ''}`.toLowerCase().includes(termo)) return false
    return true
  }
  const cardsPorEtapa = (etapa: string): Card[] =>
    (pipe?.etapas?.find((e) => e.etapa === etapa)?.cards ?? []).filter(cardVisivel)

  // Alerta de card suspeito (caso Tryo R$ 3,5 mi): outlier = valor > 5× a mediana das abertas; duplicata = mesmo
  // cliente com outro card de mesmo título ou mesmo valor. Calculado na tela (não grava nada), por id do card.
  const alertas = useMemo(() => {
    const todos = (pipe?.etapas ?? []).flatMap((e) => e.cards)
    const valores = todos.map((c) => Number(c.valor_estimado ?? 0)).filter((v) => v > 0).sort((a, b) => a - b)
    let mediana = 0
    if (valores.length) { const m = Math.floor(valores.length / 2); mediana = valores.length % 2 ? valores[m] : (valores[m - 1] + valores[m]) / 2 }
    const chNome = (c: Card) => (c.cliente || c.titulo || '').trim().toUpperCase()
    const m = new Map<string, { outlier: boolean; duplicata: boolean }>()
    for (const c of todos) {
      const outlier = valores.length >= 4 && mediana > 0 && c.valor_estimado != null && c.valor_estimado > mediana * 5
      const duplicata = todos.some((o) => o.id !== c.id && chNome(o) === chNome(c) && chNome(c) !== ''
        && (((o.titulo ?? '').toUpperCase() === (c.titulo ?? '').toUpperCase() && (c.titulo ?? '') !== '')
          || (c.valor_estimado != null && Number(o.valor_estimado) === c.valor_estimado)))
      if (outlier || duplicata) m.set(c.id, { outlier, duplicata })
    }
    return m
  }, [pipe])

  // Filtro de etapa vira "foco": mostra só a coluna escolhida (equivalência com o filtro da lista).
  const colunasVisiveis = ETAPAS_OPS.filter((e) => filtroEtapa === 'todas' || e.v === filtroEtapa)

  const totalEtapa = (etapa: string): { qtd: number; valor: number } => {
    const cards = cardsPorEtapa(etapa)
    return { qtd: cards.length, valor: cards.reduce((s, c) => s + Number(c.valor_estimado ?? 0), 0) }
  }

  // Contador "N oportunidade(s)" herdado da lista → reporta ao topo da página.
  useEffect(() => {
    let n = 0
    for (const et of colunasVisiveis) n += cardsPorEtapa(et.v).length
    onCount(n)
  }, [pipe, filtroEtapa, filtroResp, busca]) // eslint-disable-line react-hooks/exhaustive-deps

  // Recalcula o indicador de rolagem sempre que o conteúdo ou a largura mudam (dados carregados, filtro de etapa).
  useEffect(() => {
    medirRolagem()
    const el = boardRef.current
    if (!el) return
    el.addEventListener('scroll', medirRolagem, { passive: true })
    window.addEventListener('resize', medirRolagem)
    return () => { el.removeEventListener('scroll', medirRolagem); window.removeEventListener('resize', medirRolagem) }
  }, [medirRolagem, pipe, filtroEtapa])

  async function moverPara(cardId: string, novaEtapa: string, etapaAtual: string | null) {
    if (etapaAtual === novaEtapa) return
    // Perdido EXIGE motivo (FIX B) — abre o modal com a lista; a baixa só ocorre ao confirmar.
    if (novaEtapa === 'perdido') { setPerda({ cardId, etapaAtual }); setPerdaMotivo(''); setPerdaObs(''); return }
    // DELTA FC (blueprint — defeito mais grave "ganho sem obra"): ganhar CRIA a obra vinculada
    // automaticamente, via fn_crm_oportunidade_ganhar (idempotente). Não passa pelo move genérico.
    if (novaEtapa === 'ganho') { await ganharCard(cardId); return }
    // ① (CEO 17/09) · arrastar para "Orçando" CRIA a linha de orçamento (envelope do PDF), com
    // confirmação e guarda se já existir. A RPC é idempotente: se a oportunidade já tem orçamento,
    // devolve o mesmo (ja_existia) em vez de criar um segundo. Abre o orçamento para anexar o PDF.
    if (novaEtapa === 'orcando') {
      // #263 · o card traz o nome em `cliente` (não `cliente_nome`): a confirmação mostrava só o título
      const card = pipe?.etapas?.flatMap((e) => e.cards).find((c) => c.id === cardId)
      const nome = card?.cliente || card?.titulo || 'esta oportunidade'
      setConfirmarOrcar({ cardId, etapaAtual, nome })
      return
    }
    await aplicarMove(cardId, novaEtapa, etapaAtual, null)
    // Chamado #3268 (Tryo): "Visita feita" segue sozinha para a fila do orçamento. A RPC é idempotente:
    // se a oportunidade já tem orçamento, devolve o mesmo (ja_existia) e nada é duplicado. Sem cliente
    // não cria — avisa; o card já está em "Visita feita" e o orçamento sai quando o cliente for informado.
    if (novaEtapa === 'visita_feita') {
      const { data, error } = await supabase.rpc('fn_oportunidade_gerar_orcamento', { p_oportunidade_id: cardId })
      const j = data as { ok?: boolean; erro?: string; mensagem?: string; numero?: string; ja_existia?: boolean } | null
      if (error || !j?.ok) {
        onError(`Visita feita registrada, mas o orçamento não foi criado: ${j?.erro === 'sem_cliente' ? 'informe o cliente da oportunidade.' : (j?.mensagem ?? error?.message ?? 'falha')}`)
        return
      }
      onMoved(j.ja_existia ? `Visita feita. O orçamento ${j.numero} já existia na fila.` : `Visita feita. Orçamento ${j.numero} criado em rascunho na fila.`)
    }
  }

  async function aplicarMove(cardId: string, novaEtapa: string, etapaAtual: string | null, motivo: string | null) {
    // Otimista: tira o card da etapa antiga e poe na nova.
    setMovendoId(cardId)
    setPipe((prev) => {
      if (!prev?.etapas) return prev
      const etapas = prev.etapas.map((e) => ({ ...e, cards: [...e.cards] }))
      let card: Card | null = null
      for (const e of etapas) {
        const idx = e.cards.findIndex((c) => c.id === cardId)
        if (idx >= 0) {
          card = e.cards[idx]
          e.cards.splice(idx, 1)
          e.qtd = Math.max(0, e.qtd - 1)
          e.valor_total = Math.max(0, e.valor_total - Number(card.valor_estimado ?? 0))
        }
      }
      if (card) {
        const destino = etapas.find((e) => e.etapa === novaEtapa)
        if (destino) {
          destino.cards.unshift(card)
          destino.qtd += 1
          destino.valor_total += Number(card.valor_estimado ?? 0)
        }
        // ganho/perdido somam no resumo lateral — atualiza local
        if (novaEtapa === 'ganho') setGanhos((g) => ({ qtd: g.qtd + 1, total: g.total + Number(card!.valor_estimado ?? 0) }))
        if (novaEtapa === 'perdido') setPerdidos((p) => ({ qtd: p.qtd + 1, total: p.total + Number(card!.valor_estimado ?? 0) }))
      }
      return { etapas }
    })

    const { data, error } = await supabase.rpc('fn_crm_mover_etapa', {
      p_id: cardId, p_etapa: novaEtapa, p_motivo_perda: motivo,
    })
    setMovendoId(null)
    if (error) {
      onError(erroAmigavel(error, 'Não foi possível mover a oportunidade. Tente de novo.'))
      carregar() // sincroniza com a verdade
      return
    }
    const r = data as { ok?: boolean; erro?: string; orientacao?: string } | null
    if (r && r.ok === false) {
      // Trava de coluna (CEO 27/11): mostra a orientação amigável; carregar() devolve o card à coluna.
      onError(r.orientacao ?? `Erro ao mover: ${r.erro ?? 'falha'}`)
      carregar()
      return
    }
    onMoved(`Oportunidade movida para ${labelEtapa(novaEtapa)}.`)
    // Refetch leve (resumo lateral + KPIs consistentes)
    carregar()
  }

  // DELTA FC · GANHAR = marca 'ganho' E abre a obra vinculada numa transação (fn_crm_oportunidade_ganhar).
  // Otimista: tira o card da coluna e soma no tile "Ganhas"; o toast nomeia a obra criada (ou a que já existia).
  async function ganharCard(cardId: string) {
    setMovendoId(cardId)
    let valorCard = 0
    setPipe((prev) => {
      if (!prev?.etapas) return prev
      const etapas = prev.etapas.map((e) => ({ ...e, cards: [...e.cards] }))
      for (const e of etapas) {
        const idx = e.cards.findIndex((c) => c.id === cardId)
        if (idx >= 0) {
          valorCard = Number(e.cards[idx].valor_estimado ?? 0)
          e.cards.splice(idx, 1)
          e.qtd = Math.max(0, e.qtd - 1)
          e.valor_total = Math.max(0, e.valor_total - valorCard)
        }
      }
      return { etapas }
    })
    setGanhos((g) => ({ qtd: g.qtd + 1, total: g.total + valorCard }))
    const { data, error } = await supabase.rpc('fn_crm_oportunidade_ganhar', { p_id: cardId })
    setMovendoId(null)
    const j = data as { ok?: boolean; erro?: string; numero?: string; ja_existia?: boolean } | null
    if (error || !j?.ok) {
      onError(erroAmigavel(error, 'Não foi possível marcar como ganho. Tente de novo.'))
      carregar() // desfaz o otimista pela verdade do banco
      return
    }
    onMoved(j.ja_existia
      ? `Oportunidade ganha — a obra ${j.numero} já estava aberta.`
      : `Oportunidade GANHA · obra ${j.numero} criada e vinculada automaticamente.`)
    carregar()
  }

  function onDragStart(e: DragEvent<HTMLDivElement>, cardId: string) {
    e.dataTransfer.setData('text/plain', cardId)
    e.dataTransfer.effectAllowed = 'move'
    setDragId(cardId)
  }
  function onDragOver(e: DragEvent<HTMLDivElement>, etapa: string) {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    if (hoverEtapa !== etapa) setHoverEtapa(etapa)
  }
  function onDragLeave(etapa: string) {
    if (hoverEtapa === etapa) setHoverEtapa(null)
  }
  function onDrop(e: DragEvent<HTMLDivElement>, etapa: string) {
    e.preventDefault()
    const cardId = e.dataTransfer.getData('text/plain') || dragId
    setDragId(null)
    setHoverEtapa(null)
    if (!cardId) return
    // descobre etapa atual
    let etapaAtual: string | null = null
    for (const col of (pipe?.etapas ?? [])) {
      if (col.cards.some((c) => c.id === cardId)) { etapaAtual = col.etapa; break }
    }
    moverPara(cardId, etapa, etapaAtual)
  }
  function onDragEnd() {
    setDragId(null)
    setHoverEtapa(null)
  }

  return (
    <div>
      {/* Config das regras das colunas (CEO 27/11) — acima do Kanban; só o dono edita. */}
      <KanbanConfigPanel companyId={companyId} etapas={ETAPAS_OPS.map((e) => ({ v: e.v, l: e.l }))} />
      {/* Resumo lateral ganho/perdido (V1 — colunas terminais como tiles) */}
      <div className="flex gap-2 mb-3 flex-wrap">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><ResumoTile titulo="Ganhas" qtd={ganhos.qtd} valor={ganhos.total} variante="ganho" onClick={() => void abrirFechadas('ganho')} /><AjudaCampo chave="projetos.oportunidades.resumo_ganhas" /></span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><ResumoTile titulo="Perdidas" qtd={perdidos.qtd} valor={perdidos.total} variante="perdido" onClick={() => void abrirFechadas('perdido')} /><AjudaCampo chave="projetos.oportunidades.resumo_perdidas" /></span>
        {loading && <span className="text-xs opacity-60 self-center">Carregando…</span>}
      </div>

      {/* Board com scroll horizontal mobile-first. Degradê + seta nas bordas quando há etapa oculta (clicar rola). */}
      <div style={{ position: 'relative' }}>
        {rolagem.esq && (
          <button type="button" onClick={() => rolar(-1)} aria-label="Ver etapas anteriores" style={{ ...setaRolar, left: 0 }}>
            <ChevronLeft size={18} aria-hidden />
          </button>
        )}
        {rolagem.dir && (
          <button type="button" onClick={() => rolar(1)} aria-label="Ver mais etapas" style={{ ...setaRolar, right: 0 }}>
            <ChevronRight size={18} aria-hidden />
          </button>
        )}
        {rolagem.esq && <div aria-hidden style={{ ...fadeBorda, left: 0, background: 'linear-gradient(to right, #F4EFE7, rgba(244,239,231,0))' }} />}
        {rolagem.dir && <div aria-hidden style={{ ...fadeBorda, right: 0, background: 'linear-gradient(to left, #F4EFE7, rgba(244,239,231,0))' }} />}
      <div ref={boardRef} style={boardWrap}>
        <div style={board}>
          {colunasVisiveis.map((et) => {
            const cards = cardsPorEtapa(et.v)
            const tot = totalEtapa(et.v)
            const hover = hoverEtapa === et.v
            // F2.7 · o link da coluna Orçando/Proposta filtra a lista pelos orçamentos DAQUELAS oportunidades.
            const _link = linkDaEtapa(et.v)
            const linkHref = _link
              ? ((et.v === 'orcando' || et.v === 'proposta_enviada')
                  ? `${_link.href}?oportunidades=${cards.map((c) => c.id).join(',')}`
                  : _link.href)
              : null
            return (
              <div
                key={et.v}
                style={{ ...col, ...(hover ? colHover : {}) }}
                onDragOver={(e) => onDragOver(e, et.v)}
                onDragLeave={() => onDragLeave(et.v)}
                onDrop={(e) => onDrop(e, et.v)}
              >
                <div style={colHead}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><span style={{ ...etapaChip, background: et.bg, color: et.fg }}>{et.l}</span><AjudaCampo chave="projetos.oportunidades.coluna_etapa" /></span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {_link && linkHref && (
                      <button type="button" onClick={() => router.push(linkHref)} title={_link.tip}
                        aria-label={_link.tip}
                        style={{ border: 'none', background: 'transparent', cursor: 'pointer', fontSize: 12, lineHeight: 1, padding: 0, color: DOURADO }}><Link2 size={14} aria-hidden /></button>
                    )}
                    <span style={{ fontSize: 11, color: TEXTM }}>{tot.qtd}</span>
                  </div>
                </div>
                <div style={colSubHead}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>{brl(tot.valor)}<AjudaCampo chave="projetos.oportunidades.coluna_total" /></span>
                </div>
                <div style={colList}>
                  {cards.length === 0 ? (
                    // DELTA FC · coluna vazia: CTA de estado vazio (padrão M.8) em vez de só "—" com muito branco.
                    <button type="button" onClick={() => onNova(et.v)} style={emptyCta} title={`Nova oportunidade em ${et.l}`}>
                      + nova oportunidade
                    </button>
                  ) : cards.map((c) => (
                    <div
                      key={c.id}
                      draggable
                      onDragStart={(e) => onDragStart(e, c.id)}
                      onDragEnd={onDragEnd}
                      onClick={() => router.push(`/dashboard/projetos/oportunidades/${c.id}`)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          router.push(`/dashboard/projetos/oportunidades/${c.id}`)
                        }
                      }}
                      style={{
                        ...cardSt,
                        opacity: movendoId === c.id ? 0.55 : (dragId === c.id ? 0.6 : 1),
                        cursor: movendoId === c.id ? 'wait' : 'grab',
                      }}
                    >
                      {/* #262 · o nome do cliente em destaque; a descrição do serviço embaixo. #110 · telefone para ligar */}
                      <div style={{ fontWeight: 600, color: ESPRESSO, fontSize: 13, lineHeight: 1.2 }} data-testid="card-oport-nome">{c.cliente || c.titulo}</div>
                      {c.cliente && c.titulo && c.titulo.toUpperCase() !== c.cliente.toUpperCase() && (
                        <div style={{ fontSize: 12, color: TEXTM, marginTop: 2 }}>{c.titulo}</div>
                      )}
                      {linkTelefone(c.cliente_telefone) && (
                        <a href={linkTelefone(c.cliente_telefone)} onClick={(e) => e.stopPropagation()} data-testid="card-oport-telefone"
                          style={{ display: 'inline-block', fontSize: 12, color: DOURADO, marginTop: 3, textDecoration: 'none' }}>
                          <Phone size={12} aria-hidden style={{ display: 'inline', verticalAlign: '-2px' }} /> {c.cliente_telefone}
                        </a>
                      )}
                      {/* #3423 · em coluna estreita (390px) o valor + badge de probabilidade cortavam; flexWrap deixa o
                          badge descer em vez de truncar. */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6, gap: 6, flexWrap: 'wrap', rowGap: 4 }}>
                        {/* DELTA FC · valor DENTRO do card; nulo → estado claro ("sem valor estimado"), nunca "R$ 0,00" (parecia bug) */}
                        {c.valor_estimado == null ? (
                          <span style={{ fontSize: 11.5, color: TEXTM, fontStyle: 'italic' }}>sem valor estimado</span>
                        ) : (
                          <span style={{ fontSize: 13, fontWeight: 700, color: DOURADO, fontVariantNumeric: 'tabular-nums' }}>{brl(c.valor_estimado)}</span>
                        )}
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          {/* badge de anexo no card (antes só na ficha/detalhe): nº de anexos da oportunidade (fn_crm_pipeline) */}
                          {(c.anexos ?? 0) > 0 && <span data-testid="card-oport-anexos" title={`${c.anexos} anexo(s)`} style={{ display: 'inline-flex', alignItems: 'center', gap: 2, fontSize: 11.5, color: TEXTM, fontWeight: 600 }}><Paperclip size={11} aria-hidden />{c.anexos}<span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}><AjudaCampo chave="projetos.oportunidades.card_anexos" /></span></span>}
                          {c.probabilidade != null && <span style={probBadge}>{c.probabilidade}%<span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}><AjudaCampo chave="projetos.oportunidades.card_probabilidade" /></span></span>}
                          {/* o "?" fica fora do clique/Enter do card (senão abriria a ficha) */}
                          <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}><AjudaCampo chave="projetos.oportunidades.card" /></span>
                        </span>
                      </div>
                      {/* alerta de card suspeito (outlier/duplicata) — não bloqueia, só sinaliza para conferência (caso Tryo) */}
                      {alertas.get(c.id) && (
                        <div data-testid="card-oport-alerta" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginTop: 6, padding: '2px 8px', borderRadius: 999, background: '#FBF3E0', border: '1px solid #E6CE97', color: '#8A5A00', fontSize: 11, fontWeight: 700 }}>
                          <AlertTriangle size={11} aria-hidden />
                          {alertas.get(c.id)!.duplicata && alertas.get(c.id)!.outlier ? 'Conferir: duplicata e valor atípico' : alertas.get(c.id)!.duplicata ? 'Possível duplicata' : 'Valor atípico'}
                          <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}><AjudaCampo chave="projetos.oportunidades.card_alerta" /></span>
                        </div>
                      )}
                      {/* DELTA FC · responsável em TODO card: nomeResp(id) → texto legado → "Sem responsável" (nunca ocultar) */}
                      <div style={{ fontSize: 11, color: TEXTM, marginTop: 4, display: 'flex', alignItems: 'center', gap: 4 }}>
                        <User size={12} aria-hidden />
                        {respCard(c) ?? <span style={{ fontStyle: 'italic', opacity: 0.8 }}>Sem responsável</span>}
                      </div>
                      {/* F2.6 · quem moveu por último (autor · ação · data) */}
                      {quemMap[c.id] && (
                        <div style={{ fontSize: 10.5, color: TEXTM, marginTop: 2 }}>
                          <User size={11} aria-hidden style={{ display: 'inline', verticalAlign: '-2px' }} /> {quemMap[c.id].autor_nome} · {ACAO_LBL[quemMap[c.id].acao] ?? quemMap[c.id].acao} em {fmtDiaMes(quemMap[c.id].quando)}
                        </div>
                      )}
                      {/* F2.6 · tempo parado na etapa com semáforo (RD-51: "desde a criação" quando não há histórico) */}
                      {tempoMap[c.id] && (
                        <div style={{ fontSize: 10.5, color: TEXTM, marginTop: 3, display: 'flex', alignItems: 'center', gap: 5 }}>
                          <span style={{ width: 8, height: 8, borderRadius: 999, background: semColor(tempoMap[c.id].semaforo), display: 'inline-block', flexShrink: 0 }} aria-hidden />
                          <Clock size={11} aria-hidden /> {tempoMap[c.id].dias_na_etapa} {tempoMap[c.id].dias_na_etapa === 1 ? 'dia' : 'dias'} {tempoMap[c.id].origem === 'created_at' ? '(desde a criação)' : 'nesta etapa'}
                        </div>
                      )}
                      {/* #9474 · prazo de elaboração do orçamento: a fila de "Orçando" tem SLA de PRAZO_ORCAR_DIAS dias.
                          Passou do prazo → alerta VERMELHO "em atraso" no card (cliente pediu sinalização de atraso). */}
                      {et.v === 'orcando' && tempoMap[c.id] && tempoMap[c.id].dias_na_etapa > PRAZO_ORCAR_DIAS && (
                        <div data-testid="card-oport-orcar-atrasado" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginTop: 4, padding: '2px 8px', borderRadius: 999, background: '#FBEAEA', border: '1px solid #E6B3B3', color: '#B91C1C', fontSize: 11, fontWeight: 700 }}>
                          <AlertTriangle size={11} aria-hidden />
                          Orçamento em atraso · prazo de {PRAZO_ORCAR_DIAS} dias
                          <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}><AjudaCampo chave="projetos.oportunidades.card_orcar_atrasado" /></span>
                        </div>
                      )}
                      {/* F2.7 · orçamento vinculado (chip clicável) ou botão de gerar */}
                      <div style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 4 }} onClick={(e) => e.stopPropagation()}>
                        {orcMap[c.id] ? (
                          <button
                            onClick={() => router.push(`/dashboard/projetos/orcamentos?id=${orcMap[c.id].orcamento_id}`)}
                            title="Abrir orçamento vinculado"
                            style={{
                              width: '100%', textAlign: 'left', cursor: 'pointer', fontSize: 11, fontWeight: 600,
                              borderRadius: 6, padding: '4px 8px',
                              border: `1px solid ${orcMap[c.id].itens === 0 ? '#D9A441' : BORDA}`,
                              background: orcMap[c.id].itens === 0 ? '#FBF0D8' : '#F6F1E8',
                              color: orcMap[c.id].itens === 0 ? '#7A5A0F' : ESPRESSO,
                            }}>
                            <FileText size={12} aria-hidden style={{ display: 'inline', verticalAlign: '-2px' }} /> {orcMap[c.id].numero} · {orcMap[c.id].itens > 0
                              ? `${brl(orcMap[c.id].total)} · ${orcMap[c.id].itens} ${orcMap[c.id].itens === 1 ? 'item' : 'itens'}`
                              : (Number(orcMap[c.id].total) > 0 ? `PDF · ${brl(orcMap[c.id].total)}` : (pdfOrc[orcMap[c.id].orcamento_id] ? 'PDF anexado · informe o valor' : 'aguardando o PDF do orçamento'))}
                          </button>
                        ) : (
                          <button
                            onClick={() => void gerarOrcamento(c.id)}
                            disabled={gerandoId === c.id}
                            style={{ width: '100%', cursor: gerandoId === c.id ? 'wait' : 'pointer', fontSize: 11, fontWeight: 700, borderRadius: 6, padding: '4px 8px', border: `1px solid ${DOURADO}`, background: '#FBF4E4', color: '#A57A15', opacity: gerandoId === c.id ? 0.6 : 1 }}>
                            {gerandoId === c.id ? 'Gerando…' : '+ Gerar orçamento'}
                          </button>
                        )}
                        <AjudaCampo chave="projetos.oportunidades.card_orcamento" />
                      </div>
                      {/* Fallback touch: select de etapa */}
                      <div style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 4 }} onClick={(e) => e.stopPropagation()}>
                        <select
                          value={et.v}
                          onChange={(e) => moverPara(c.id, e.target.value, et.v)}
                          aria-label="Mover para outra etapa"
                          style={moverSel}
                          disabled={movendoId === c.id}
                        >
                          {ETAPAS_DESTINOS.map((d) => (
                            <option key={d.v} value={d.v}>
                              {d.v === et.v ? `· ${d.l} (atual)` : `↳ ${d.l}`}
                            </option>
                          ))}
                        </select>
                        <AjudaCampo chave="projetos.oportunidades.kanban.mover_etapa" />
                      </div>
                      {/* Ações herdadas da lista: Editar · Orçamento/ficha · Excluir */}
                      <div style={cardActions} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                        <AjudaCampo chave="projetos.oportunidades.card_acoes" />
                        <button style={cardActBtn} onClick={() => onEdit(c.id)} title="Editar" aria-label="Editar"><Pencil size={14} aria-hidden /></button>
                        <button style={cardActBtn} onClick={() => router.push(`/dashboard/projetos/oportunidades/${c.id}`)} title="Orçamento / ficha" aria-label="Orçamento"><FileText size={14} aria-hidden /></button>
                        <button
                          style={{ ...cardActBtn, color: '#9A1F1F' }}
                          onClick={() => onExcluir(c.id)}
                          disabled={excluindoId === c.id}
                          title="Excluir" aria-label="Excluir"
                        ><Trash2 size={14} aria-hidden /></button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      </div>
      </div>

      {perda && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 60 }} onClick={() => setPerda(null)}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: '#fff', borderRadius: 12, padding: 20, width: '92%', maxWidth: 400, border: `1px solid ${BORDA}` }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: ESPRESSO, marginBottom: 4 }}>Por que perdeu?</div>
            <div style={{ fontSize: 12, color: TEXTM, marginBottom: 12 }}>Escolha o motivo — obrigatório para marcar como Perdido.</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
              {['preço', 'prazo', 'concorrente', 'desistência', 'sem retorno', 'outro'].map((m) => (
                <button key={m} onClick={() => setPerdaMotivo(m)} style={{ padding: '6px 12px', borderRadius: 999, fontSize: 12, fontWeight: 600, cursor: 'pointer', textTransform: 'capitalize', border: `1px solid ${perdaMotivo === m ? '#7A1F1F' : BORDA}`, background: perdaMotivo === m ? '#F4D6D6' : '#fff', color: perdaMotivo === m ? '#7A1F1F' : TEXTM }}>{m}</button>
              ))}
            </div>
            <label style={{ display: 'block', fontSize: 12, color: TEXTM }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginBottom: 4 }}>Observação (opcional) <AjudaCampo chave="projetos.oportunidades.perda.observacao" /></span>
              <textarea value={perdaObs} onChange={(e) => setPerdaObs(e.target.value)} placeholder="Ex.: fechou com outro fornecedor 12% mais barato" rows={2}
                style={{ width: '100%', border: `1px solid ${BORDA}`, borderRadius: 8, padding: '8px 10px', fontSize: 12.5, color: ESPRESSO, boxSizing: 'border-box', resize: 'vertical' }} />
            </label>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
              <button onClick={() => setPerda(null)} style={{ ...cardActBtn, padding: '7px 14px' }}>Cancelar</button>
              <button onClick={() => { void confirmarPerda() }} disabled={!perdaMotivo}
                style={{ padding: '7px 16px', borderRadius: 8, border: 'none', background: perdaMotivo ? '#7A1F1F' : '#ccc', color: '#fff', fontSize: 12.5, fontWeight: 700, cursor: perdaMotivo ? 'pointer' : 'not-allowed' }}>
                Marcar como Perdido
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmarOrcar && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 60 }} onClick={() => setConfirmarOrcar(null)} data-testid="oport-orcar-modal">
          <div onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" style={{ background: '#fff', borderRadius: 12, padding: 20, width: '92%', maxWidth: 400, border: `1px solid ${BORDA}` }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: ESPRESSO, marginBottom: 4 }}>Gerar orçamento?</div>
            <div style={{ fontSize: 12.5, color: TEXTM, lineHeight: 1.5, marginBottom: 14 }}>
              Vou criar o orçamento (envelope do PDF) de <b>{confirmarOrcar.nome}</b> e abrir a tela para você anexar o PDF. Se já existir orçamento desta oportunidade, abro o mesmo — não crio um segundo.
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={() => setConfirmarOrcar(null)} style={{ ...cardActBtn, padding: '7px 14px' }} data-testid="oport-orcar-voltar">Voltar</button>
              <button onClick={() => { void executarOrcar() }}
                style={{ padding: '7px 16px', borderRadius: 8, border: 'none', background: '#7A1F1F', color: '#fff', fontSize: 12.5, fontWeight: 700, cursor: 'pointer' }} data-testid="oport-orcar-confirmar">
                Gerar orçamento
              </button>
            </div>
          </div>
        </div>
      )}

      {/* FIX (Angélica): lista de Ganhas/Perdidas — cliente + valor + orçamento */}
      {fechadas && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 60, padding: 16 }} onClick={() => setFechadas(null)}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: '#fff', borderRadius: 14, width: '100%', maxWidth: 560, maxHeight: '86vh', display: 'flex', flexDirection: 'column', border: `1px solid ${BORDA}` }}>
            <div style={{ padding: '16px 18px', borderBottom: `1px solid ${BORDA}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <h3 style={{ margin: 0, fontFamily: 'Fraunces, Georgia, serif', fontWeight: 400, color: ESPRESSO }}>
                Oportunidades {fechadas.etapa === 'ganho' ? 'Ganhas' : 'Perdidas'} ({fechadas.itens.length})
              </h3>
              <button onClick={() => setFechadas(null)} style={{ ...cardActBtn, padding: '4px 10px' }}>Fechar</button>
            </div>
            <div style={{ padding: 14, overflowY: 'auto' }}>
              {fechadas.loading ? (
                <div style={{ padding: 20, textAlign: 'center', color: TEXTM, fontSize: 13 }}>Carregando…</div>
              ) : fechadas.itens.length === 0 ? (
                <div style={{ padding: 24, textAlign: 'center', color: TEXTM, fontSize: 13 }}>
                  Nenhuma oportunidade {fechadas.etapa === 'ganho' ? 'ganha' : 'perdida'} ainda.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {fechadas.itens.map((it) => {
                    const nome = (it.cliente_id && nomesCliente[it.cliente_id]) || null
                    return (
                      <div key={it.id} style={{ border: `1px solid ${BORDA}`, borderRadius: 10, padding: 12, background: OFFWHITE }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 700, color: ESPRESSO, fontSize: 13.5 }}>{nome ?? it.titulo}</div>
                            {nome && it.titulo && <div style={{ fontSize: 12, color: TEXTM }}>{it.titulo}</div>}
                            {it.obra && <div style={{ fontSize: 11, color: TEXTM, marginTop: 2 }}>{it.obra}</div>}
                          </div>
                          <div style={{ textAlign: 'right' }}>
                            <div style={{ fontSize: 14, fontWeight: 700, color: DOURADO }}>{brl(it.valor)}</div>
                            {it.data_fechamento && <div style={{ fontSize: 11, color: TEXTM }}>{it.data_fechamento.slice(0, 10).split('-').reverse().join('/')}</div>}
                          </div>
                        </div>
                        {fechadas.etapa === 'perdido' && it.motivo_perda && (
                          <div style={{ marginTop: 6, fontSize: 12, color: '#7A1F1F' }}>Motivo: <b>{it.motivo_perda}</b></div>
                        )}
                        <div style={{ marginTop: 8, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                          {fechadas.etapa === 'ganho' && (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                              <button data-testid="ganha-editar-valor" onClick={() => { setFechadas(null); void abrirEditarValor(it.id) }} disabled={abrindoEdicao === it.id}
                                style={{ ...cardActBtn, padding: '5px 12px', fontSize: 12, borderColor: DOURADO, color: '#A57A15', fontWeight: 600 }}>
                                {abrindoEdicao === it.id ? 'Abrindo…' : 'Editar valor'}
                              </button>
                              <AjudaCampo chave="projetos.oportunidades.editar_valor_ganha" />
                            </span>
                          )}
                          {it.orcamento_id ? (
                            <button onClick={() => router.push(`/dashboard/projetos/orcamentos?id=${it.orcamento_id}`)}
                              style={{ ...cardActBtn, padding: '5px 12px', fontSize: 12 }}>Ver orçamento →</button>
                          ) : (
                            <span style={{ fontSize: 11.5, color: TEXTM, fontStyle: 'italic' }}>sem orçamento vinculado</span>
                          )}
                          {/* DELTA FC · ganho sempre abre obra: link direto para o cockpit da obra vinculada. */}
                          {fechadas.etapa === 'ganho' && (obrasGanhas[it.id]
                            ? <button onClick={() => router.push(`/dashboard/projetos/obras/${obrasGanhas[it.id].id}/cockpit`)}
                                style={{ ...cardActBtn, padding: '5px 12px', fontSize: 12, borderColor: '#1F5A1F', color: '#1F5A1F' }}>Ver obra {obrasGanhas[it.id].numero} →</button>
                            : <span style={{ fontSize: 11.5, color: TEXTM, fontStyle: 'italic' }}>obra em abertura…</span>)}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* PR-B · editar o valor da oportunidade ganha (reusa o form; preserva 'ganho'; rastro automático no histórico) */}
      {editarGanha && (
        <OportunidadeFormModal
          companyId={companyId}
          initial={editarGanha}
          onClose={() => setEditarGanha(null)}
          onSaved={(_id, aviso) => { setEditarGanha(null); onMoved(aviso ?? 'Valor da oportunidade atualizado.'); carregar() }}
        />
      )}
    </div>
  )
}

function ResumoTile({
  titulo, qtd, valor, variante, onClick,
}: { titulo: string; qtd: number; valor: number; variante: 'ganho' | 'perdido'; onClick?: () => void }) {
  const bg = variante === 'ganho' ? '#DCEFD7' : '#F4D6D6'
  const fg = variante === 'ganho' ? '#1F5A1F' : '#7A1F1F'
  return (
    <button type="button" onClick={onClick} title={`Ver ${titulo.toLowerCase()}`}
      style={{ ...tileSt, background: bg, color: fg, cursor: onClick ? 'pointer' : 'default' }}>
      <span style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5, fontWeight: 600 }}>{titulo}</span>
      <span style={{ fontSize: 13, fontWeight: 700 }}>{qtd}</span>
      <span style={{ fontSize: 11, opacity: 0.85 }}>{brl(valor)}</span>
      {onClick && qtd > 0 && <span style={{ fontSize: 11, opacity: 0.7 }}>›</span>}
    </button>
  )
}

const tileSt: CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 8,
  borderRadius: 999, padding: '4px 12px', border: `1px solid ${BORDA}`,
}
const boardWrap: CSSProperties = {
  overflowX: 'auto',
  paddingBottom: 8,
  // folga à direita para a ÚLTIMA coluna nunca encostar/cortar na borda ao rolar (auditor PDCA: "coluna cortada").
  paddingRight: 6,
  WebkitOverflowScrolling: 'touch',
  scrollSnapType: 'x mandatory', // mobile: cada coluna "encaixa" ao rolar
}
const board: CSSProperties = {
  // Desktop: colunas flex ocupam a largura toda e cabem SEM scroll horizontal.
  // Mobile/estreito: minWidth por coluna força overflow → boardWrap rola (com snap).
  // paddingRight garante respiro depois da última coluna quando há overflow.
  display: 'flex', gap: 10, alignItems: 'stretch', width: '100%', paddingRight: 2,
}
const fadeBorda: CSSProperties = {
  position: 'absolute', top: 0, bottom: 10, width: 36, pointerEvents: 'none', zIndex: 3,
}
const setaRolar: CSSProperties = {
  position: 'absolute', top: '50%', transform: 'translateY(-50%)', zIndex: 4,
  width: 34, height: 34, borderRadius: 999, border: `1px solid ${BORDA}`, background: '#fff',
  color: ESPRESSO, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
  boxShadow: '0 1px 4px rgba(61,35,20,0.18)',
}
const col: CSSProperties = {
  flex: '1 1 0', minWidth: 176,
  scrollSnapAlign: 'start',
  background: OFFWHITE,
  border: `1px solid ${BORDA}`,
  borderRadius: 12,
  padding: 8,
  display: 'flex', flexDirection: 'column', gap: 6,
  height: 'calc(100vh - 250px)', // altura igual, ocupa a viewport (scroll interno por coluna)
}
const colHover: CSSProperties = {
  background: '#F3E9D8',
  borderColor: DOURADO,
}
const colHead: CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6,
}
const colSubHead: CSSProperties = {
  fontSize: 11, color: TEXTM, paddingBottom: 4, borderBottom: `1px dashed ${BORDA}`,
}
const colList: CSSProperties = {
  display: 'flex', flexDirection: 'column', gap: 6, overflowY: 'auto', flex: 1,
}
const etapaChip: CSSProperties = {
  fontSize: 11, padding: '2px 8px', borderRadius: 999, fontWeight: 600,
}
const cardSt: CSSProperties = {
  background: '#fff', border: `1px solid ${BORDA}`, borderRadius: 8,
  padding: 8, userSelect: 'none', transition: 'opacity .15s',
}
const cardActions: CSSProperties = {
  display: 'flex', gap: 4, marginTop: 6, justifyContent: 'flex-end', alignItems: 'center',
}
const cardActBtn: CSSProperties = {
  border: `1px solid ${BORDA}`, background: '#fff', borderRadius: 6,
  padding: '2px 7px', fontSize: 12, lineHeight: 1.1, cursor: 'pointer', minHeight: 26,
}
const probBadge: CSSProperties = {
  fontSize: 10, fontWeight: 600, color: TEXTM,
  background: '#FAF7F2', padding: '2px 8px', borderRadius: 999, border: `1px solid ${BORDA}`,
}
// DELTA FC · CTA de estado vazio da coluna (M.8): convida a criar na própria etapa, sem o "muito branco".
const emptyCta: CSSProperties = {
  width: '100%', textAlign: 'center', cursor: 'pointer',
  color: '#A57A15', fontSize: 12, fontWeight: 600,
  background: 'transparent', border: `1px dashed ${DOURADO}`, borderRadius: 8,
  padding: '12px 8px', marginTop: 4,
}
const moverSel: CSSProperties = {
  width: '100%', border: `1px solid ${BORDA}`, borderRadius: 6,
  padding: '4px 6px', fontSize: 11, color: ESPRESSO, background: '#fff',
  colorScheme: 'light' as CSSProperties['colorScheme'],
}
