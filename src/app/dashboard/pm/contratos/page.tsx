'use client'
// CONTRATOS (P&M). O contrato oficial vive na GE (erp_contratos); agency_contratos estende via
// erp_contrato_id e o fee é LIDO da GE (fonte única). Escopo (agency_contrato_itens) amarrado à
// produção: contratado × realizado POR serviço, POR período (mês civil / trimestre / projeto).
// Conta CRIADO (compromisso); "Entregues" (publicado) é coluna extra. Avisa, não bloqueia. Tema Espresso.
import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { mensagemDeResultado, estiloBordaInput } from '@/components/ui/feedback/contratoSalvar'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { AlertTriangle, CheckCircle2, MinusCircle, Square, Link2, Circle, ChevronLeft, ChevronRight, FileText, X, type LucideIcon } from 'lucide-react'

// RD-106 (CEO 28/11): paleta do chrome vinda do padrão de tela no banco (tokens --ps-*, publicados pelo ThemeApplier).
// Fundo branco é o padrão; semáforo (verde/amarelo/vermelho) é FIXO. Nada de hex solto no chrome.
const ESPRESSO = 'var(--ps-estrutura)'; const OFFWHITE = 'var(--ps-fundo)'; const DOURADO = 'var(--ps-destaque)'
const BORDA = 'var(--ps-borda)'; const TEXTM = 'var(--ps-texto-suave)'; const GREEN = 'var(--ps-verde)'; const RED = 'var(--ps-vermelho)'; const AMBER = 'var(--ps-amarelo)'
const brl = (v: number | null | undefined) => (v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
// Datas em dd/mm/aaaa e "começa em …" quando o início é futuro (CEO 25/11, go-live P&M, item 5).
const dmy = (iso: string | null | undefined) => { const s = String(iso ?? '').slice(0, 10); const [y, m, d] = s.split('-'); return y && m && d ? `${d}/${m}/${y}` : (s || '') }
const hojeSP = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
// Dias corridos desde uma data (America/Sao_Paulo), p/ "pedido parado há N dias" (req d4eab5b8). null se sem data/futuro.
const diasDesde = (iso: string | null | undefined): number | null => {
  const s = String(iso ?? '').slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null
  const de = new Date(s + 'T00:00:00'); const hoje = new Date(hojeSP() + 'T00:00:00')
  const d = Math.floor((hoje.getTime() - de.getTime()) / 86400000); return d >= 0 ? d : null
}
const inp: CSSProperties = { padding: '8px 10px', fontSize: 'var(--ps-fs-sm, 14px)', border: `1px solid ${BORDA}`, borderRadius: 8, background: 'var(--ps-superficie)', color: ESPRESSO, outline: 'none' }
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const PERIODICIDADES = ['mensal', 'trimestral', 'projeto']

// Fundos dos selos de situação do fee (RD-106): tinta do token do semáforo sobre a superfície — sem cor cravada.
const STATUS: Record<string, { l: string; cor: string }> = {
  rascunho: { l: 'Rascunho', cor: 'color-mix(in srgb, var(--ps-texto-suave) 12%, var(--ps-superficie))' }, ativo: { l: 'Ativo', cor: 'color-mix(in srgb, var(--ps-verde) 14%, var(--ps-superficie))' },
  suspenso: { l: 'Suspenso', cor: 'color-mix(in srgb, var(--ps-amarelo) 14%, var(--ps-superficie))' }, encerrado: { l: 'Encerrado', cor: 'color-mix(in srgb, var(--ps-vermelho) 13%, var(--ps-superficie))' },
}
const stCfg = (v: string) => STATUS[v] ?? { l: v, cor: OFFWHITE }
// RD-106: ícone do kit (lucide) no lugar de emoji; a cor sai do token do semáforo.
const SIT: Record<string, { Ico: LucideIcon; cor: string; l: (s: number | null) => string }> = {
  em_dia: { Ico: CheckCircle2, cor: GREEN, l: () => 'em dia' },
  a_menos: { Ico: MinusCircle, cor: AMBER, l: (s) => `faltam ${s}` },
  a_mais: { Ico: AlertTriangle, cor: RED, l: (s) => `${Math.abs(s ?? 0)} além do contrato` },
  sem_limite: { Ico: Square, cor: TEXTM, l: () => 'sem limite contratado' },
}

type Contrato = {
  contrato_id: string; cliente_nome: string; tipo: string; fee_mensal: number | null; ge_valor_mensal: number | null
  erp_contrato_id: string | null; tem_contrato_ge: boolean; status: string; data_inicio: string | null
  itens_total: number; itens_a_mais: number; escopo_status: string; faltando: string[] | null
}
// CEO 18/11 (Parte B): o que falta p/ o contrato ir ao financeiro, em linguagem do usuário.
const FALTA_LABEL: Record<string, string> = {
  cliente: 'cliente vinculado', cnpj_cliente: 'CNPJ do cliente', servico: '1 serviço no escopo',
  fee_mensal: 'fee mensal', dia_vencimento: 'dia de vencimento', valor_projeto: 'valor do projeto', parcelas: 'nº de parcelas',
  contrato_nao_encontrado: 'contrato não encontrado',
}
const traduzFalta = (f: string) => FALTA_LABEL[f] ?? f
type Servico = { id: string; nome: string; unidade: string | null; periodicidade: string | null }
type GeContrato = { id: string; numero: string | null; cliente_nome: string | null; cliente_id: string | null; valor_atual: number | null; status: string | null; created_at: string | null }
type RealItem = {
  item_id: string; servico_id: string | null; tipo_servico: string; servico_nome: string
  quantidade_contratada: number | null; unidade: string | null; periodicidade: string | null; sem_limite: boolean
  criados: number; entregues: number; saldo: number | null; situacao: string
}
type RealState = { loading: boolean; itens: RealItem[]; jobs_sem_servico: { tipo: string; qtd: number }[]; ref: string; erro?: string }
type Esteira = { briefings: number; planId: string | null; jobsMes: number }
// Lembrete de faturar (tela 113 · req 79d9b0b6): por fee recorrente ativo, se a competência atual ainda NÃO tem
// cobrança válida (não estornada), lido de fn_pm_fee_lembrete_faturar (uma chamada). Só leitura; não lança cobrança.
type LembreteFaturarFee = { precisa_faturar: boolean; fee_mensal: number | null; ult_comp_faturada: string | null; competencia_atual: string | null }
// Queima do retainer (tela 113): contratado × criados do escopo no mês, lido de fn_pm_fee_queima (uma chamada).
type QueimaFee = { contratado: number; criados: number; pct: number | null; n_estouro: number; situacao: string; n_itens_limite: number }
// Rollover do retainer (tela 113 · req 79d9b0b6): saldo do período ANTERIOR que rolou para o mês, lido de
// fn_pm_fee_rollover (uma chamada). saldo_rollover = contratado_ant − usado_ant do período fechado.
type RolloverFee = { saldo_rollover: number; tem_rollover: boolean; contratado_ant: number; usado_ant: number; periodo_ini: string | null; periodo_fim: string | null }
// Assinatura eletrônica do contrato (tela 124 · req 3b85b6cb · estado honesto): a assinatura oficial acontece no
// contrato da Gestão Empresarial (erp_contrato_assinatura_envio). Aqui a tela só LÊ o estado real do último envio do
// contrato vinculado — sem iniciar assinatura (isso é a tela do contrato oficial). Sem envio = "assinatura não iniciada".
type AssinaturaContrato = { status: string; criado_em: string | null; concluido_em: string | null }
// Estado honesto por situação do envio: rótulo em linguagem do usuário + token do semáforo (nada cravado).
const ASSINATURA: Record<string, { l: string; cor: string }> = {
  _sem: { l: 'Assinatura não iniciada', cor: 'var(--ps-texto-suave)' },
  aguardando: { l: 'Aguardando assinaturas', cor: 'var(--ps-amarelo)' },
  visualizado: { l: 'Cliente abriu o contrato', cor: 'var(--ps-amarelo)' },
  pendente: { l: 'Enviado — ainda não aberto', cor: 'var(--ps-amarelo)' },
  assinado: { l: 'Assinado por todos', cor: 'var(--ps-verde)' },
  cancelado: { l: 'Assinatura cancelada', cor: 'var(--ps-vermelho)' },
  expirado: { l: 'Assinatura vencida', cor: 'var(--ps-vermelho)' },
}
const sigCfg = (v: string | null) => ASSINATURA[v ?? '_sem'] ?? ASSINATURA._sem

export default function ContratosPage() {
  const { selInfo, companyIds } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)
  const [contratos, setContratos] = useState<Contrato[]>([])
  const [servicos, setServicos] = useState<Servico[]>([])
  const [geContratos, setGeContratos] = useState<GeContrato[]>([])
  const [expand, setExpand] = useState<Record<string, RealState>>({})
  const [loading, setLoading] = useState(true); const [toast, setToast] = useState<string | null>(null)
  const [editEscopo, setEditEscopo] = useState<Contrato | null>(null)
  const [vincular, setVincular] = useState<Contrato | null>(null)
  const [esteira, setEsteira] = useState<Record<string, Esteira>>({})
  const [lembrete, setLembrete] = useState<Record<string, LembreteFaturarFee>>({})
  const [queima, setQueima] = useState<Record<string, QueimaFee>>({})
  const [rollover, setRollover] = useState<Record<string, RolloverFee>>({})
  const [planejando, setPlanejando] = useState<string | null>(null)
  const [enviando, setEnviando] = useState<string | null>(null)
  const [assinaturas, setAssinaturas] = useState<Record<string, AssinaturaContrato>>({})
  // tela 124 · req 2f0014b0 · Modelo pronto de CONTRATO escolhido na Cobrança ("Montar contrato" → ?modelo_pronto=<id>).
  // O contrato de fee nasce na Gestão Empresarial, então aqui o modelo não "cria" nada: ele aparece como PONTO DE
  // PARTIDA (cláusulas prontas) para o usuário copiar ao elaborar o contrato na GE — assim o dado escolhido CARREGA
  // para a tela de destino (critério b) em vez de a tela abrir sem o modelo. Catálogo do sistema (sem dado de empresa).
  const [modeloPartida, setModeloPartida] = useState<{ id: string; nome: string; descricao: string | null; clausulas: { titulo: string; texto?: string }[] } | null>(null)

  const carregar = async () => {
    if (!empresa) { setLoading(false); return }
    setLoading(true)
    const [c, sv, ge] = await Promise.all([
      supabase.rpc('fn_agency_contrato_listar', { p_company_id: empresa }),
      supabase.from('agency_servico').select('id, nome, unidade, periodicidade').eq('company_id', empresa).eq('ativo', true).order('ordem'),
      supabase.from('erp_contratos').select('id, numero, cliente_nome, cliente_id, valor_atual, status, created_at').eq('company_id', empresa).order('data_inicio', { ascending: false }),
    ])
    const lista = (c.data ?? []) as Contrato[]
    setContratos(lista)
    setServicos((sv.data ?? []) as Servico[])
    setGeContratos((ge.data ?? []) as GeContrato[])
    setExpand({}); setLoading(false)
    void carregarEsteira(lista.map((x) => x.contrato_id))
    void carregarLembrete()
    void carregarQueima()
    void carregarRollover()
    void carregarAssinaturas(lista.map((x) => x.erp_contrato_id).filter((x): x is string => !!x))
  }

  // Estado da assinatura eletrônica (tela 124 · req 3b85b6cb): só leitura do ÚLTIMO envio de cada contrato oficial
  // vinculado (erp_contrato_assinatura_envio, RLS por empresa). Uma chamada só. Sem envio = assinatura não iniciada.
  async function carregarAssinaturas(erpIds: string[]) {
    if (!empresa || erpIds.length === 0) { setAssinaturas({}); return }
    const { data, error } = await supabase
      .from('erp_contrato_assinatura_envio')
      .select('contrato_id, status, criado_em, concluido_em')
      .eq('company_id', empresa)
      .in('contrato_id', erpIds)
      .order('criado_em', { ascending: false })
    if (error || !data) { setAssinaturas({}); return }
    const map: Record<string, AssinaturaContrato> = {}
    for (const r of data as (AssinaturaContrato & { contrato_id: string })[]) {
      if (!map[r.contrato_id]) map[r.contrato_id] = { status: r.status, criado_em: r.criado_em, concluido_em: r.concluido_em }
    }
    setAssinaturas(map)
  }

  // Queima do mês por fee (tela 113 · retainer): uma chamada só (padrão BI). Se a RPC ainda não estiver no
  // banco, o selo simplesmente não aparece (sem quebrar a tela).
  async function carregarQueima() {
    if (!empresa) { setQueima({}); return }
    const { data, error } = await supabase.rpc('fn_pm_fee_queima', { p_company_id: empresa })
    const r = data as { ok?: boolean; fees?: (QueimaFee & { fee_id: string })[] } | null
    if (error || !r?.ok || !r.fees) { setQueima({}); return }
    setQueima(Object.fromEntries(r.fees.map((f) => [f.fee_id, f])))
  }

  // Rollover do mês por fee (tela 113 · retainer · req 79d9b0b6): uma chamada só (padrão BI). Se a RPC ainda
  // não estiver no banco, o selo simplesmente não aparece (sem quebrar a tela).
  async function carregarRollover() {
    if (!empresa) { setRollover({}); return }
    const { data, error } = await supabase.rpc('fn_pm_fee_rollover', { p_company_id: empresa })
    const r = data as { ok?: boolean; fees?: (RolloverFee & { fee_id: string })[] } | null
    if (error || !r?.ok || !r.fees) { setRollover({}); return }
    setRollover(Object.fromEntries(r.fees.map((f) => [f.fee_id, f])))
  }

  // Esteira do fee (CEO 28/10, V30 §00-F): Briefing → Planejamento do mês → Jobs.
  async function carregarEsteira(ids: string[]) {
    if (!empresa || ids.length === 0) { setEsteira({}); return }
    const mes = ymNow(); const [y, mo] = mes.split('-').map(Number); const prox = new Date(y, mo, 1).toISOString().slice(0, 10)
    const [br, pl, jb] = await Promise.all([
      supabase.from('agency_briefings').select('fee_id').eq('company_id', empresa).in('fee_id', ids),
      supabase.from('agency_planejamentos').select('id, fee_id').eq('company_id', empresa).in('fee_id', ids).eq('mes', mes).is('excluido_em', null),
      supabase.from('agency_jobs').select('contrato_id').eq('company_id', empresa).in('contrato_id', ids).gte('created_at', mes).lt('created_at', prox).is('excluido_em', null),
    ])
    const e: Record<string, Esteira> = Object.fromEntries(ids.map((id) => [id, { briefings: 0, planId: null, jobsMes: 0 }]))
    for (const r of (br.data ?? []) as { fee_id: string }[]) if (e[r.fee_id]) e[r.fee_id].briefings++
    for (const r of (pl.data ?? []) as { id: string; fee_id: string }[]) if (e[r.fee_id]) e[r.fee_id].planId = r.id
    for (const r of (jb.data ?? []) as { contrato_id: string }[]) if (e[r.contrato_id]) e[r.contrato_id].jobsMes++
    setEsteira(e)
  }

  // Lembrete de faturar por fee (tela 113 · retainer · req 79d9b0b6): uma chamada só (padrão BI). Se a RPC ainda
  // não estiver no banco, o selo simplesmente não aparece (sem quebrar a tela). Só leitura — não lança cobrança.
  async function carregarLembrete() {
    if (!empresa) { setLembrete({}); return }
    const { data, error } = await supabase.rpc('fn_pm_fee_lembrete_faturar', { p_company_id: empresa })
    const r = data as { ok?: boolean; fees?: (LembreteFaturarFee & { fee_id: string })[] } | null
    if (error || !r?.ok || !r.fees) { setLembrete({}); return }
    setLembrete(Object.fromEntries(r.fees.map((f) => [f.fee_id, f])))
  }

  async function planejarMes(c: Contrato) {
    setPlanejando(c.contrato_id)
    const { data, error } = await supabase.rpc('fn_pm_planejamento_do_fee', { p_fee_id: c.contrato_id, p_mes: ymNow() })
    setPlanejando(null)
    const r = data as { ok?: boolean; erro?: string; planejamento_id?: string; itens?: number; ja_existia?: boolean } | null
    if (error || !r?.ok || !r.planejamento_id) {
      const motivo: Record<string, string> = { fee_sem_cliente: 'o fee não tem cliente da Gestão Empresarial', fee_nao_ativo: 'o fee não está ativo', planejamento_de_outro_fee: 'já existe um planejamento deste cliente no mês ligado a outro fee' }
      setToast(error ? erroAmigavel(error, 'Não foi possível planejar o mês. Tente de novo.') : `Não deu para planejar: ${motivo[r?.erro ?? ''] ?? 'confira o fee e tente de novo'}.`); return
    }
    window.location.href = `/dashboard/pm/planejamento?p=${r.planejamento_id}`
  }
  useEffect(() => { void carregar() }, [empresa]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3500); return () => clearTimeout(t) }, [toast])
  // tela 124 · req 2f0014b0 · Lê ?modelo_pronto=<id> (vindo do "Montar contrato" da Cobrança) e carrega as cláusulas
  // do modelo de CONTRATO do catálogo do sistema para exibir como ponto de partida. Catálogo global (RPC sem
  // argumento de empresa); se a RPC ainda não existe ou o id não é um modelo de contrato, apenas não mostra o banner.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const id = new URLSearchParams(window.location.search).get('modelo_pronto')
    if (!id) return
    let cancelado = false
    void (async () => {
      const { data, error } = await supabase.rpc('fn_pm_modelo_pronto_listar', {})
      if (error || cancelado) return
      const j = (data ?? {}) as { ok?: boolean; modelos?: Array<{ id: string; tipo: string; nome: string; descricao?: string | null; conteudo?: Record<string, unknown> }> }
      const m = (j.modelos ?? []).find((x) => x.id === id && x.tipo === 'contrato')
      if (!m) return
      const c = (m.conteudo ?? {}) as Record<string, unknown>
      const clausulas = Array.isArray((c as { clausulas?: unknown }).clausulas)
        ? (c as { clausulas: Array<{ titulo?: string; texto?: string }> }).clausulas
            .map((x) => ({ titulo: String(x?.titulo ?? '').trim(), texto: x?.texto ? String(x.texto) : undefined }))
            .filter((x) => x.titulo)
        : []
      setModeloPartida({ id: m.id, nome: m.nome, descricao: m.descricao ?? null, clausulas })
    })()
    return () => { cancelado = true }
  }, [])

  const ymNow = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01` }

  async function carregarRealizado(id: string, ref: string) {
    setExpand((m) => ({ ...m, [id]: { ...(m[id] ?? { itens: [], jobs_sem_servico: [] }), loading: true, ref } }))
    const { data, error } = await supabase.rpc('fn_agency_contrato_realizado', { p_contrato_id: id, p_periodo_ref: ref })
    const j = data as { ok?: boolean; erro?: string; itens?: RealItem[]; jobs_sem_servico?: { tipo: string; qtd: number }[] } | null
    if (error || !j?.ok) { setExpand((m) => ({ ...m, [id]: { loading: false, itens: [], jobs_sem_servico: [], ref, erro: erroAmigavel(error, 'Não foi possível carregar o realizado. Tente de novo.') } })); return }
    setExpand((m) => ({ ...m, [id]: { loading: false, itens: j.itens ?? [], jobs_sem_servico: j.jobs_sem_servico ?? [], ref } }))
  }
  function toggle(id: string) {
    if (expand[id]) { setExpand((m) => { const n = { ...m }; delete n[id]; return n }); return }
    void carregarRealizado(id, ymNow())
  }
  function mudarMes(id: string, delta: number) {
    const cur = expand[id]?.ref ?? ymNow(); const [y, mo] = cur.split('-').map(Number)
    const d = new Date(y, mo - 1 + delta, 1); void carregarRealizado(id, `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`)
  }
  const rotuloMes = (ref: string) => { const [y, mo] = ref.split('-').map(Number); return `${MESES[mo - 1]}/${y}` }

  async function mudarStatus(c: Contrato, status: string) {
    // RD-98 (rastro): a mudança de status passa por RPC com audit_log_global (não grava direto na tabela).
    const { data, error } = await supabase.rpc('fn_agency_contrato_mudar_status', { p_contrato_id: c.contrato_id, p_status: status })
    if (error) {
      setToast(/permission|rls|policy|acesso/i.test(error.message) ? 'Sem permissão para alterar o status deste contrato.' : erroAmigavel(error, 'Não foi possível alterar o status do contrato. Tente de novo.'))
      return
    }
    const j = data as { ok?: boolean; erro?: string } | null
    if (j && j.ok === false) { setToast(`Erro ao alterar status: ${j.erro ?? 'falha'}`); return }
    setToast(`Contrato ALTERADO para ${stCfg(status).l}.`); void carregar()
  }

  // Elo contrato → financeiro (PDCA 06/11): um clique envia o fee recorrente ao financeiro (GE), que
  // RECEBE a solicitação (erp_contratos status 'solicitado', cliente+valor já carregados) e ativa sem
  // redigitar. Reusa fn_agency_contrato_solicitar_financeiro (idempotente: não duplica se já houver elo).
  async function enviarFinanceiro(c: Contrato) {
    setEnviando(c.contrato_id)
    const { data, error } = await supabase.rpc('fn_agency_contrato_solicitar_financeiro', { p_agency_contrato_id: c.contrato_id })
    setEnviando(null)
    if (error) {
      setToast(/permission|rls|policy|acesso/i.test(error.message) ? 'Sem permissão para enviar este contrato ao financeiro.' : erroAmigavel(error, 'Não foi possível enviar o contrato ao financeiro. Tente de novo.'))
      return
    }
    const j = data as { ok?: boolean; erro?: string; ja_vinculado?: boolean; faltando?: string[] } | null
    if (j && j.ok === false) {
      if (Array.isArray(j.faltando) && j.faltando.length > 0) {
        setToast('Falta para enviar ao financeiro: ' + j.faltando.map(traduzFalta).join(' · '))
        return
      }
      const motivo: Record<string, string> = {
        // legados (compat) + novos códigos da trava
        nao_recorrente: 'Só contratos recorrentes geram cobrança no financeiro. Para projeto, vincule a um contrato da GE.',
        sem_fee_mensal: 'Defina o fee mensal do contrato antes de enviar ao financeiro.',
        sem_cliente_financeiro: 'Vincule o cliente à Gestão Empresarial antes de enviar ao financeiro.',
        contrato_nao_encontrado: 'Contrato não encontrado.',
        sem_acesso: 'Sem permissão para enviar este contrato ao financeiro.',
      }
      setToast(motivo[j.erro ?? ''] ?? (FALTA_LABEL[j.erro ?? ''] ? `Falta: ${FALTA_LABEL[j.erro ?? '']}` : `Não foi possível enviar: ${j.erro ?? 'falha'}`))
      return
    }
    setToast(j?.ja_vinculado ? 'Este contrato já está no financeiro.' : 'Solicitação enviada ao financeiro — aguardando a equipe financeira ativar a cobrança.')
    void carregar()
  }

  // Status do contrato espelhado no financeiro (GE), por id, para o selo "aguardando ativar" × "ativo".
  const erpStatusById = useMemo(() => {
    const m = new Map<string, string | null>()
    for (const g of geContratos) m.set(g.id, g.status)
    return m
  }, [geContratos])
  // Quando o pedido virou solicitação ao financeiro (created_at do contrato na GE), p/ "parado há N dias".
  const erpCriadoById = useMemo(() => {
    const m = new Map<string, string | null>()
    for (const g of geContratos) m.set(g.id, g.created_at)
    return m
  }, [geContratos])

  const kpis = useMemo(() => ({
    ativos: contratos.filter((c) => c.status === 'ativo').length,
    mrr: contratos.filter((c) => c.status === 'ativo' && c.tipo === 'recorrente').reduce((s, c) => s + Number((c.tem_contrato_ge ? c.ge_valor_mensal : c.fee_mensal) ?? 0), 0),
    semGe: contratos.filter((c) => !c.tem_contrato_ge).length,
  }), [contratos])

  // Alerta de estouro do retainer (tela 113 · retainer): fees que já passaram do contratado no mês, lidos da
  // mesma fn_pm_fee_queima (situacao === 'estouro'). Só leitura/destaque — avisa, não bloqueia. Reusa o estado
  // `queima` (chave = contrato_id = fee_id); a soma de n_estouro é quantos itens, no total, estão além do contrato.
  const estouro = useMemo(() => {
    const fees = contratos.filter((c) => (queima[c.contrato_id]?.situacao) === 'estouro')
    const itens = fees.reduce((s, c) => s + Number(queima[c.contrato_id]?.n_estouro ?? 0), 0)
    return { fees, itens }
  }, [contratos, queima])

  // Divergência #3 (auditoria CEO 04/12): contrato ATIVO na Gestão Empresarial que ainda não virou fee aqui sumia
  // da tela (a lista mostra só fees/agency_contratos). Contrato ativo e faturando não pode sumir — aparece num aviso
  // read-only com a ação de vincular. Reusa geContratos (erp_contratos) já carregado, sem RPC nova.
  const orfaosGe = useMemo(() => {
    const comFee = new Set(contratos.map((c) => c.erp_contrato_id).filter(Boolean))
    return geContratos.filter((g) => g.status === 'ativo' && !comFee.has(g.id))
  }, [geContratos, contratos])

  if (!empresa) return <div style={{ padding: 32, color: TEXTM, background: OFFWHITE, minHeight: '100vh' }}>Selecione uma empresa no topo.</div>

  return (
    <PaginaPremium
      titulo="Fees"
      subtitulo="Cada contrato ativo na Gestão Empresarial vira um fee: o resumo do que foi contratado. A produção de cada fee segue Briefing → Planejamento do mês → Jobs, e aqui você vê o contratado × realizado por serviço."
      acaoPrincipal={
        // #59 PDOIS parte 2: atalho para solicitar/elaborar contratos de fee (fluxo na GE)
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <a href="/dashboard/contratos?tab=fee" style={{ display: 'inline-block', background: DOURADO, color: 'var(--ps-superficie)', fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, textDecoration: 'none', padding: '8px 14px', borderRadius: 8 }}>
            Solicitar / elaborar contrato de fee →
          </a>
          <AjudaCampo chave="pm.contratos.acao_solicitar_contrato" />
        </span>
      }
    >
        <FaixaKpi
          carregando={loading}
          itens={[
            { rotulo: 'Contratos ativos', valor: String(kpis.ativos), ajudaChave: 'pm.contratos.kpi_ativos' },
            { rotulo: 'MRR (fee da GE)', valor: brl(kpis.mrr), ajudaChave: 'pm.contratos.kpi_mrr' },
            ...(kpis.semGe > 0 ? [{ rotulo: 'Sem contrato na GE', valor: String(kpis.semGe), ajudaChave: 'pm.contratos.kpi_sem_ge' }] : []),
          ]}
        />

        {/* tela 102 · req 724550c6 — fronteira P&M × GE na tela de Fees (mesmo padrão de #8214/#8223):
            a tela diz o que é produção (P&M) e o que é faturamento/cobrança (GE), para não confundir o
            fee (contrato recorrente na GE) com a produção que ele paga. Nenhum número muda nem o dinheiro
            se move aqui. RD-106: tinta do token sobre a superfície, sem hex. RD-95: "?" com texto do banco. */}
        <div style={{ margin: '0 0 12px', border: `1px solid ${BORDA}`, borderLeft: `3px solid ${DOURADO}`, borderRadius: 'var(--ps-raio-cartao, 12px)', background: 'var(--ps-superficie)', padding: '10px 12px' }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 700, color: 'var(--ps-texto)', marginBottom: 2 }}>
            O fee é da GE; a produção é da P&M<AjudaCampo chave="pm.contratos.fronteira_ge" />
          </div>
          <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>
            O <strong>fee</strong> (contrato recorrente e a <strong>cobrança</strong> ao cliente) nasce e é faturado na <strong>Gestão Empresarial</strong>. Aqui na P&M você acompanha a <strong>produção</strong> de cada fee — Briefing → Planejamento do mês → Jobs, contratado × realizado. O MRR mostrado é o valor do contrato na GE (leitura), não é cobrado por esta tela.
          </div>
        </div>

        {/* tela 124 · req 2f0014b0 · Modelo pronto de contrato escolhido na Cobrança: ponto de partida read-only com as
            cláusulas prontas (o dado CARREGA para cá) + atalho para elaborar o contrato na Gestão Empresarial. Como o
            contrato de fee nasce na GE, o modelo não cria nada aqui — ele mostra o que copiar. Dispensável (X). RD-106:
            tinta do token destaque sobre a superfície, ícone do kit (sem emoji), sem hex. RD-95: "?" com texto do banco. */}
        {modeloPartida && (
          <div data-testid="contrato-modelo-partida" role="status" style={{ display: 'flex', alignItems: 'flex-start', gap: 10, margin: '0 0 12px', padding: '12px 14px', background: 'color-mix(in srgb, var(--ps-destaque) 10%, var(--ps-superficie))', border: `1px solid ${DOURADO}`, borderRadius: 12 }}>
            <FileText size={18} strokeWidth={1.9} color={DOURADO} aria-hidden style={{ flexShrink: 0, marginTop: 1 }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'inline-flex', alignItems: 'center', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 700, color: ESPRESSO }}>
                Modelo de contrato escolhido: {modeloPartida.nome}
                <AjudaCampo chave="pm.contratos.modelo_partida" />
              </div>
              <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginTop: 2 }}>
                {modeloPartida.descricao || 'Ponto de partida pronto. Use estas cláusulas ao elaborar o contrato de fee na Gestão Empresarial.'}
              </div>
              {modeloPartida.clausulas.length > 0 && (
                <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 'var(--ps-fs-xs, 12px)', color: ESPRESSO, display: 'grid', gap: 4 }}>
                  {modeloPartida.clausulas.map((cl, i) => (
                    <li key={i}><b>{cl.titulo}</b>{cl.texto ? <span style={{ color: TEXTM }}>: {cl.texto}</span> : null}</li>
                  ))}
                </ul>
              )}
              <a href="/dashboard/contratos?tab=fee" style={{ display: 'inline-block', marginTop: 10, background: DOURADO, color: 'var(--ps-superficie)', fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, textDecoration: 'none', padding: '8px 14px', borderRadius: 8 }}>
                Elaborar contrato de fee com este modelo →
              </a>
            </div>
            <button type="button" onClick={() => setModeloPartida(null)} aria-label="Dispensar o modelo de partida" style={{ flexShrink: 0, background: 'none', border: 'none', cursor: 'pointer', color: TEXTM, padding: 2, lineHeight: 0 }}>
              <X size={16} strokeWidth={2} aria-hidden />
            </button>
          </div>
        )}

        {/* Alerta de estouro do retainer no mês (tela 113 · retainer) — destaque read-only acima da lista: quais fees já
            passaram do contratado, para o gestor renegociar/cobrar o excedente antes de fechar o mês. Cor do token
            vermelho sobre a superfície (RD-106, sem hex). Avisa, não bloqueia. Reusa a ajuda da Queima do mês. */}
        {!loading && estouro.fees.length > 0 && (
          <div data-testid="fees-estouro-alerta" role="status" style={{ display: 'flex', alignItems: 'flex-start', gap: 10, margin: '0 0 12px', padding: '10px 14px', background: 'color-mix(in srgb, var(--ps-vermelho) 12%, var(--ps-superficie))', border: `1px solid ${RED}`, borderRadius: 12 }}>
            <AlertTriangle size={18} strokeWidth={1.9} color={RED} aria-hidden style={{ flexShrink: 0, marginTop: 1 }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'inline-flex', alignItems: 'center', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 700, color: ESPRESSO }}>
                {estouro.fees.length === 1 ? '1 fee estourou o contratado neste mês' : `${estouro.fees.length} fees estouraram o contratado neste mês`}
                {estouro.itens > 0 ? ` · ${estouro.itens} ${estouro.itens === 1 ? 'item' : 'itens'} além do contrato` : ''}
                <AjudaCampo chave="pm.contratos.fee_queima" />
              </div>
              <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginTop: 2 }}>
                {estouro.fees.map((c) => c.cliente_nome).join(' · ')}
              </div>
            </div>
          </div>
        )}

        {/* Divergência #3 (CEO 04/12): contrato ATIVO na GE sem fee vinculado aqui — não pode sumir. Aviso read-only
            com a ação de vincular (abre a aba de fee na Gestão Empresarial). Cor do token âmbar sobre a superfície
            (RD-106, sem hex). Avisa, não bloqueia. */}
        {!loading && orfaosGe.length > 0 && (
          <div data-testid="ge-sem-fee-alerta" role="status" style={{ display: 'flex', alignItems: 'flex-start', gap: 10, margin: '0 0 12px', padding: '10px 14px', background: 'color-mix(in srgb, var(--ps-amarelo) 12%, var(--ps-superficie))', border: `1px solid ${AMBER}`, borderRadius: 12 }}>
            <AlertTriangle size={18} strokeWidth={1.9} color={AMBER} aria-hidden style={{ flexShrink: 0, marginTop: 1 }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'inline-flex', alignItems: 'center', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 700, color: ESPRESSO }}>
                {orfaosGe.length === 1 ? '1 contrato ativo na Gestão Empresarial ainda sem fee aqui' : `${orfaosGe.length} contratos ativos na Gestão Empresarial ainda sem fee aqui`}
                <AjudaCampo chave="pm.contratos.ge_sem_fee" />
              </div>
              <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginTop: 4, display: 'flex', flexDirection: 'column', gap: 6 }}>
                {orfaosGe.map((g) => (
                  <div key={g.id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontWeight: 700, color: ESPRESSO }}>{g.numero ?? 'contrato'}</span>
                    <span>{g.cliente_nome ?? '—'}{g.valor_atual != null ? ` · ${brl(Number(g.valor_atual))}/mês` : ''}</span>
                    {!g.cliente_id && <span style={{ fontWeight: 700, color: AMBER }}>sem cliente vinculado</span>}
                    <a href="/dashboard/contratos?tab=fee" style={{ fontWeight: 700, color: DOURADO, textDecoration: 'none' }}>Vincular →</a>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {loading ? <div style={{ padding: 40, textAlign: 'center', color: TEXTM }}>Carregando…</div>
          : contratos.length === 0 ? (
            <div style={{ padding: '32px 24px', textAlign: 'center', color: TEXTM, background: 'var(--ps-superficie)', border: `1px dashed ${BORDA}`, borderRadius: 12 }} data-testid="contratos-vazio">
              <div style={{ fontSize: 'var(--ps-fs-md, 16px)', fontWeight: 700, color: ESPRESSO, marginBottom: 6 }}>Nenhum contrato de agência ainda</div>
              <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', maxWidth: 520, margin: '0 auto 14px', lineHeight: 1.5 }}>
                O contrato de fee nasce na <b>Gestão Empresarial</b>. Depois de criado, ele aparece aqui para você amarrar o <b>escopo à produção</b> — é a raiz da cadeia <b>contrato → job → fee</b>, que alimenta o MRR e a margem por job.
              </p>
              <a href="/dashboard/contratos?tab=fee" style={{ display: 'inline-block', background: DOURADO, color: 'var(--ps-superficie)', fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, textDecoration: 'none', padding: '9px 16px', borderRadius: 8 }}>
                Criar o primeiro contrato de fee →
              </a>
            </div>
          )
          : (
            <div style={{ display: 'grid', gap: 8 }}>
              {contratos.map((c) => {
                const exp = expand[c.contrato_id]
                const feeMostrar = c.tem_contrato_ge ? c.ge_valor_mensal : c.fee_mensal
                const erpSt = c.erp_contrato_id ? (erpStatusById.get(c.erp_contrato_id) ?? null) : null
                const diasParado = c.erp_contrato_id && erpSt === 'solicitado' ? diasDesde(erpCriadoById.get(c.erp_contrato_id)) : null
                return (
                  <div key={c.contrato_id} style={{ background: 'var(--ps-superficie)', border: `1px solid ${c.itens_a_mais > 0 ? RED : BORDA}`, borderRadius: 12, padding: '12px 14px' }}>
                    <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                      <div style={{ flex: 1, minWidth: 180 }}>
                        <div style={{ fontWeight: 700 }}>{c.cliente_nome} <span style={{ color: TEXTM, fontWeight: 400 }}>· {c.tipo === 'recorrente' ? 'recorrente' : 'projeto'}</span></div>
                        <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginTop: 2 }}>
                          {c.tipo === 'recorrente' ? `${brl(Number(feeMostrar ?? 0))}/mês` : brl(Number(c.ge_valor_mensal ?? c.fee_mensal ?? 0))}
                          {c.data_inicio ? ` · ${c.data_inicio.slice(0, 10) > hojeSP() ? 'começa em' : 'desde'} ${dmy(c.data_inicio)}` : ''}
                        </div>
                        {/* CEO 18/11 (Parte B) · elo contrato → financeiro: recorrente E projeto podem ir ao financeiro,
                            mas SÓ quando os obrigatórios estão completos. Falta algo → botão travado + lista do que falta. */}
                        {!c.erp_contrato_id && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
                            {c.faltando && c.faltando.length > 0 ? (
                              <span data-testid="contrato-faltando" style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: RED, background: 'color-mix(in srgb, var(--ps-vermelho) 18%, var(--ps-superficie))', border: `1px solid ${RED}`, borderRadius: 8, padding: '3px 8px', fontWeight: 600 }}>
                                <AlertTriangle size={12} strokeWidth={1.75} aria-hidden style={{ display: 'inline', verticalAlign: '-2px' }} /> falta p/ enviar ao financeiro: {c.faltando.map(traduzFalta).join(' · ')}
                              </span>
                            ) : (
                              <button data-testid="contrato-enviar-financeiro" disabled={enviando === c.contrato_id} onClick={() => void enviarFinanceiro(c)}
                                style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-superficie)', background: enviando === c.contrato_id ? 'color-mix(in srgb, var(--ps-destaque) 65%, var(--ps-superficie))' : DOURADO, border: 'none', borderRadius: 8, padding: '4px 10px', cursor: 'pointer', fontWeight: 700 }}>
                                {enviando === c.contrato_id ? 'Enviando…' : 'Enviar ao financeiro'}
                              </button>
                            )}
                            <AjudaCampo chave="pm.contratos.acao_enviar_financeiro" />
                            <button onClick={() => setVincular(c)} style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, background: 'none', border: 'none', textDecoration: 'underline', cursor: 'pointer' }}>
                              ou vincular a um contrato já criado
                            </button>
                            <AjudaCampo chave="pm.contratos.acao_vincular_ge" />
                          </span>
                        )}
                        {c.erp_contrato_id && erpSt === 'solicitado' && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', marginTop: 4 }} data-testid="contrato-aguardando-financeiro">
                            <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'color-mix(in srgb, var(--ps-amarelo) 55%, var(--ps-texto))', background: 'color-mix(in srgb, var(--ps-amarelo) 22%, var(--ps-superficie))', border: `1px solid ${AMBER}`, borderRadius: 8, padding: '3px 8px', fontWeight: 600 }}>
                              Enviado ao financeiro — aguardando ativar a cobrança{diasParado != null ? ` · parado há ${diasParado} ${diasParado === 1 ? 'dia' : 'dias'}` : ''}
                            </span>
                            <AjudaCampo chave="pm.contratos.status_financeiro" />
                          </span>
                        )}
                        {c.erp_contrato_id && erpSt === 'ativo' && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', marginTop: 4 }} data-testid="contrato-financeiro-ativo">
                            <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: GREEN, background: 'color-mix(in srgb, var(--ps-verde) 22%, var(--ps-superficie))', border: `1px solid ${GREEN}`, borderRadius: 8, padding: '3px 8px', fontWeight: 600 }}>
                              Ativo no financeiro — gera faturamento
                            </span>
                            <AjudaCampo chave="pm.contratos.status_financeiro" />
                          </span>
                        )}
                      </div>
                      <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                        <button onClick={() => toggle(c.contrato_id)}
                          style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: c.escopo_status === 'sem_escopo' ? TEXTM : (c.itens_a_mais > 0 ? RED : GREEN), background: c.escopo_status === 'sem_escopo' ? 'color-mix(in srgb, var(--ps-texto) 8%, var(--ps-superficie))' : (c.itens_a_mais > 0 ? 'color-mix(in srgb, var(--ps-vermelho) 18%, var(--ps-superficie))' : 'color-mix(in srgb, var(--ps-verde) 22%, var(--ps-superficie))'), border: `1px solid ${c.escopo_status === 'sem_escopo' ? BORDA : (c.itens_a_mais > 0 ? RED : GREEN)}`, borderRadius: 999, padding: '3px 10px', cursor: 'pointer' }}>
                          {exp ? '▾ ' : '▸ '}{c.escopo_status === 'sem_escopo' ? 'escopo não cadastrado' : c.itens_a_mais > 0 ? `${c.itens_a_mais} item(ns) a mais neste mês` : `escopo · ${c.itens_total} ${c.itens_total === 1 ? 'item' : 'itens'}`}
                        </button>
                        <AjudaCampo chave="pm.contratos.acao_ver_escopo" />
                      </span>
                      <span style={{ display: 'inline-flex', alignItems: 'center' }}><button onClick={() => setEditEscopo(c)} style={btnSec}>Editar escopo</button><AjudaCampo chave="pm.contratos.acao_editar_escopo" /></span>
                      <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: ESPRESSO, background: stCfg(c.status).cor, padding: '3px 10px', borderRadius: 999 }}>{stCfg(c.status).l}</span>
                      {c.erp_contrato_id && (() => {
                        const a = assinaturas[c.erp_contrato_id] ?? null
                        const cfg = sigCfg(a?.status ?? null)
                        const quando = a?.status === 'assinado' ? a?.concluido_em : a?.criado_em
                        return (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} data-testid="contrato-assinatura">
                            <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 600, color: cfg.cor, background: `color-mix(in srgb, ${cfg.cor} 16%, var(--ps-superficie))`, border: `1px solid ${cfg.cor}`, borderRadius: 999, padding: '3px 10px' }}>
                              {a?.status === 'assinado' ? <CheckCircle2 size={12} strokeWidth={1.75} aria-hidden style={{ display: 'inline', verticalAlign: '-2px', marginRight: 4 }} /> : null}
                              {cfg.l}{quando ? ` · ${dmy(quando)}` : ''}
                            </span>
                            <AjudaCampo chave="pm.contratos.assinatura_status" />
                          </span>
                        )
                      })()}
                      <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                        {c.status === 'ativo' ? <button onClick={() => mudarStatus(c, 'suspenso')} style={btnSec}>Suspender</button>
                          : c.status === 'suspenso' ? <button onClick={() => mudarStatus(c, 'ativo')} style={btnOk}>Reativar</button>
                          : c.status === 'rascunho' ? <button onClick={() => mudarStatus(c, 'ativo')} style={btnOk}>Ativar</button> : null}
                        {c.status !== 'encerrado' && <AjudaCampo chave="pm.contratos.acao_status" />}
                      </span>
                    </div>

                    {c.status === 'ativo' && (() => {
                      const es = esteira[c.contrato_id] ?? { briefings: 0, planId: null, jobsMes: 0 }
                      const passo: CSSProperties = { display: 'flex', alignItems: 'center', gap: 6, fontSize: 'var(--ps-fs-xs, 12px)', padding: '6px 10px', borderRadius: 10, border: `1px solid ${BORDA}`, background: OFFWHITE }
                      const feito = (v: boolean) => v
                        ? <CheckCircle2 size={14} style={{ color: GREEN, flexShrink: 0 }} aria-label="feito" />
                        : <Circle size={14} style={{ color: TEXTM, flexShrink: 0 }} aria-label="pendente" />
                      const q = queima[c.contrato_id]
                      const rv = rollover[c.contrato_id]
                      return (
                        <>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10, alignItems: 'center' }} data-testid="fee-esteira">
                          <div style={passo}>
                            {feito(es.briefings > 0)} <b>1 · Briefing</b><AjudaCampo chave="pm.fee.briefing" />
                            <a href={`/dashboard/pm/briefings?fee=${c.contrato_id}`} style={{ color: DOURADO, fontWeight: 700, textDecoration: 'none', marginLeft: 4 }} data-testid="fee-fazer-briefing">{es.briefings > 0 ? `ver (${es.briefings})` : 'Fazer briefing →'}</a>
                          </div>
                          <span style={{ color: TEXTM }}>→</span>
                          <div style={passo}>
                            {feito(!!es.planId)} <b>2 · Planejamento de {rotuloMes(ymNow())}</b><AjudaCampo chave="pm.fee.planejamento" />
                            {es.planId
                              ? <a href={`/dashboard/pm/planejamento?p=${es.planId}`} style={{ color: DOURADO, fontWeight: 700, textDecoration: 'none', marginLeft: 4 }} data-testid="fee-abrir-planejamento">abrir →</a>
                              : <button disabled={planejando === c.contrato_id} onClick={() => void planejarMes(c)} style={{ ...btnOk, marginLeft: 4, padding: '3px 10px', fontSize: 'var(--ps-fs-xs, 12px)' }} data-testid="fee-planejar">{planejando === c.contrato_id ? 'Planejando…' : 'Planejar o mês'}</button>}
                          </div>
                          <span style={{ color: TEXTM }}>→</span>
                          <div style={passo}>
                            {feito(es.jobsMes > 0)} <b>3 · Jobs do mês</b><AjudaCampo chave="pm.fee.jobs" />
                            <button onClick={() => toggle(c.contrato_id)} style={{ border: 'none', background: 'none', color: DOURADO, fontWeight: 700, cursor: 'pointer', fontSize: 'var(--ps-fs-xs, 12px)', marginLeft: 4 }} data-testid="fee-jobs-mes">{es.jobsMes} {es.jobsMes === 1 ? 'job' : 'jobs'} · ver contratado × realizado</button>
                          </div>
                        </div>
                        {(() => {
                          // Lembrete de faturar (tela 113 · req 79d9b0b6): avisa quando o fee recorrente ativo ainda NÃO
                          // tem a cobrança da competência atual (ou a última foi estornada). Só leitura — não lança nada;
                          // o lançamento segue pela via da GE. Cor pelo semáforo (token âmbar), sem hex. Só aparece quando falta.
                          const lf = lembrete[c.contrato_id]
                          if (!lf || !lf.precisa_faturar) return null
                          const compAtual = lf.competencia_atual ? rotuloMes(lf.competencia_atual.slice(0, 7)) : ''
                          const ult = lf.ult_comp_faturada ? rotuloMes(lf.ult_comp_faturada.slice(0, 7)) : null
                          return (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap' }} data-testid="fee-lembrete-faturar">
                              <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: TEXTM, textTransform: 'uppercase', letterSpacing: 0.3 }}>Falta faturar<AjudaCampo chave="pm.fees.lembrete_faturar" /></span>
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: AMBER, background: 'color-mix(in srgb, var(--ps-amarelo) 16%, var(--ps-superficie))', border: `1px solid ${AMBER}`, borderRadius: 999, padding: '3px 10px' }}><AlertTriangle size={13} aria-hidden style={{ flexShrink: 0 }} />{compAtual ? `cobrança de ${compAtual} não lançada` : 'cobrança do mês não lançada'}</span>
                              <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>{ult ? `última faturada: ${ult}` : 'nunca faturado'}{lf.fee_mensal ? ` · ${brl(lf.fee_mensal)}/mês` : ''}</span>
                            </div>
                          )
                        })()}
                        {q && q.n_itens_limite > 0 && (() => {
                          // Selo read-only da QUEIMA do retainer no mês (tela 113). Cor pelo semáforo (token), sem hex.
                          const pct = q.pct ?? 0
                          const cor = q.situacao === 'estouro' ? RED : q.situacao === 'completo' ? GREEN : DOURADO
                          const larg = Math.min(100, Math.max(0, pct))
                          return (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap' }} data-testid="fee-queima">
                              <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: TEXTM, textTransform: 'uppercase', letterSpacing: 0.3 }}>Queima do mês<AjudaCampo chave="pm.contratos.fee_queima" /></span>
                              <span style={{ position: 'relative', width: 120, height: 8, borderRadius: 999, background: 'color-mix(in srgb, var(--ps-texto-suave) 16%, var(--ps-superficie))', overflow: 'hidden', flexShrink: 0 }} aria-hidden>
                                <span style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${larg}%`, background: cor, borderRadius: 999 }} />
                              </span>
                              <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: cor, fontVariantNumeric: 'tabular-nums' }}>{pct}%</span>
                              <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>{q.criados} de {q.contratado} criados{q.n_estouro > 0 ? ` · ${q.n_estouro} ${q.n_estouro === 1 ? 'item' : 'itens'} além do contrato` : ''}</span>
                            </div>
                          )
                        })()}
                        {rv && rv.tem_rollover && rv.saldo_rollover > 0 && (
                          // Selo read-only do SALDO QUE ROLOU do período anterior (tela 113 · req 79d9b0b6). Cor pelo
                          // token de destaque (RD-106, sem hex). Só leitura — informa o saldo não usado que soma ao mês.
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap' }} data-testid="fee-rollover">
                            <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: TEXTM, textTransform: 'uppercase', letterSpacing: 0.3 }}>Saldo que rolou<AjudaCampo chave="pm.fees.rollover_saldo" /></span>
                            <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: DOURADO, background: 'color-mix(in srgb, var(--ps-destaque) 16%, var(--ps-superficie))', border: `1px solid ${DOURADO}`, borderRadius: 999, padding: '3px 10px', fontVariantNumeric: 'tabular-nums' }}>+{rv.saldo_rollover} {rv.saldo_rollover === 1 ? 'item' : 'itens'}</span>
                            <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>do período anterior: {rv.usado_ant} de {rv.contratado_ant} usados</span>
                          </div>
                        )}
                        </>
                      )
                    })()}

                    {exp && (
                      <div style={{ marginTop: 10, borderTop: `1px solid ${BORDA}`, paddingTop: 10 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                          <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', textTransform: 'uppercase', letterSpacing: 0.4, color: TEXTM, fontWeight: 700 }}>Contratado × realizado</div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginLeft: 'auto' }}>
                            <button onClick={() => mudarMes(c.contrato_id, -1)} style={arrow} aria-label="Mês anterior"><ChevronLeft size={14} /></button>
                            <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, minWidth: 74, textAlign: 'center' }}>{rotuloMes(exp.ref)}</span>
                            <button onClick={() => mudarMes(c.contrato_id, 1)} style={arrow} aria-label="Próximo mês"><ChevronRight size={14} /></button>
                            <AjudaCampo chave="pm.contratos.acao_navegar_mes" alinhar="fim" />
                          </div>
                        </div>
                        {exp.loading ? <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>Carregando…</div>
                          : exp.erro ? <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: RED }}>Erro: {exp.erro}</div>
                          : exp.itens.length === 0 ? <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>Escopo não cadastrado. Clique em <b>Editar escopo</b> para cadastrar os itens do contrato.</div>
                          : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                              <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px 70px 70px 130px', gap: 8, fontSize: 'var(--ps-fs-xs, 12px)', textTransform: 'uppercase', letterSpacing: 0.3, color: TEXTM, fontWeight: 700, padding: '2px 0' }}>
                                <span style={{ display: 'inline-flex', alignItems: 'center' }}>serviço<AjudaCampo chave="pm.contratos.col_servico" /></span><span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end' }}>contratado<AjudaCampo chave="pm.contratos.col_contratado" alinhar="fim" /></span><span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end' }}>criados<AjudaCampo chave="pm.contratos.col_criados" alinhar="fim" /></span><span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end' }}>entregues<AjudaCampo chave="pm.contratos.col_entregues" alinhar="fim" /></span><span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end' }}>situação<AjudaCampo chave="pm.contratos.col_situacao" alinhar="fim" /></span>
                              </div>
                              {exp.itens.map((it) => {
                                const s = SIT[it.situacao] ?? SIT.sem_limite
                                return (
                                  <div key={it.item_id} style={{ display: 'grid', gridTemplateColumns: '1fr 90px 70px 70px 130px', gap: 8, fontSize: 'var(--ps-fs-xs, 12px)', alignItems: 'center', borderTop: `1px solid ${OFFWHITE}`, padding: '5px 0' }}>
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><s.Ico size={13} style={{ color: s.cor, flexShrink: 0 }} /> {it.servico_nome}{it.servico_id ? '' : <AlertTriangle size={12} style={{ color: AMBER, flexShrink: 0 }} aria-label="sem serviço vinculado" />}<span style={{ color: TEXTM, fontSize: 'var(--ps-fs-xs, 12px)' }}>{it.periodicidade ? ` · ${it.periodicidade}` : ''}</span></span>
                                    <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: TEXTM }}>{it.sem_limite ? '—' : `${it.quantidade_contratada}${it.unidade ? ' ' + it.unidade : ''}`}</span>
                                    <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 700 }}>{it.criados}</span>
                                    <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: TEXTM }}>{it.entregues}</span>
                                    <span style={{ textAlign: 'right', color: s.cor, fontWeight: 700, fontSize: 'var(--ps-fs-xs, 12px)' }}>{s.l(it.saldo)}</span>
                                  </div>
                                )
                              })}
                              {exp.jobs_sem_servico.length > 0 && (
                                <div style={{ fontSize: 'var(--ps-fs-xs)', color: AMBER, marginTop: 6, background: 'color-mix(in srgb, var(--ps-amarelo) 14%, transparent)', border: '1px solid color-mix(in srgb, var(--ps-amarelo) 40%, transparent)', borderRadius: 8, padding: '6px 8px', display: 'flex', alignItems: 'flex-start', gap: 6 }}>
                                  <AlertTriangle size={13} strokeWidth={1.75} aria-hidden style={{ flexShrink: 0, marginTop: 1 }} /><span>jobs sem serviço vinculado (não contam no escopo): {exp.jobs_sem_servico.map((n) => `${n.qtd} ${n.tipo}`).join(' · ')}. Vincule o serviço no job para entrar no controle.</span>
                                </div>
                              )}
                            </div>
                          )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        <p style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginTop: 14, fontStyle: 'italic' }}>Conta o job CRIADO (compromisso contra o contrato); "Entregues" = publicado. Passar do contrato avisa, não bloqueia.</p>

      {editEscopo && <EscopoModal contrato={editEscopo} servicos={servicos} onClose={() => setEditEscopo(null)} onChanged={() => { void carregar() }} onToast={setToast} />}
      {vincular && <VincularModal contrato={vincular} geContratos={geContratos} onClose={() => setVincular(null)} onDone={() => { setVincular(null); setToast('Contrato vinculado à GE.'); void carregar() }} onToast={setToast} />}
      {toast && <div style={toastStyle}>{toast}</div>}
    </PaginaPremium>
  )
}

// ── Editor de escopo (de-para com o catálogo) ────────────────────────────────
function EscopoModal({ contrato, servicos, onClose, onChanged, onToast }: { contrato: Contrato; servicos: Servico[]; onClose: () => void; onChanged: () => void; onToast: (m: string) => void }) {
  const [itens, setItens] = useState<RealItem[]>([])
  const [loading, setLoading] = useState(true)
  const [novo, setNovo] = useState({ servico_id: '', tipo_servico: '', quantidade_contratada: '', unidade: '', periodicidade: 'mensal' })
  const [erro, setErro] = useState<string | null>(null); const [campo, setCampo] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // RD-98 p4: exclusão rastreável (soft-delete via RPC guardada) com "desfazer" do último item excluído nesta sessão.
  const [desfazer, setDesfazer] = useState<string | null>(null); const [restaurando, setRestaurando] = useState(false)
  // PDCA pm/contratos gap3: editar item de escopo já cadastrado (reusa a MESMA RPC — ramo UPDATE quando vem `id`).
  // valor_unitario é relido do item e reenviado para NÃO zerar o valor extraído do contrato (a RPC grava NULL
  // quando a chave não vem no payload). RLS do item já restringe por company_id.
  const [editId, setEditId] = useState<string | null>(null); const [valorUnit, setValorUnit] = useState('')
  // req c3e03273 (tela 11) · limite de rodadas de ajuste INCLUÍDAS no fee, DEFINIDO aqui (grava
  // agency_contratos.rodadas_incluidas). Leitura/escrita defensivas (RD-42): enquanto a coluna da #7847 não está na
  // main, a leitura cai no catch e o campo some — o resto do modal segue normal. NULL/em branco = sem limite.
  const [rodadasInc, setRodadasInc] = useState(''); const [rodadasRecurso, setRodadasRecurso] = useState(false)
  const [salvandoRod, setSalvandoRod] = useState(false); const [rodErr, setRodErr] = useState<string | null>(null)
  // RD-106: confirmação de exclusão por modal do kit (nada de window.confirm). Guarda o item a excluir.
  const [confirmarItem, setConfirmarItem] = useState<string | null>(null)

  const load = async () => {
    setLoading(true)
    const { data } = await supabase.rpc('fn_agency_contrato_realizado', { p_contrato_id: contrato.contrato_id, p_periodo_ref: new Date().toISOString().slice(0, 8) + '01' })
    const j = data as { itens?: RealItem[] } | null
    setItens(j?.itens ?? [])
    // Lê o limite de rodadas do próprio contrato (RLS por empresa). Defensivo: se a coluna ainda não existe no
    // banco (PR do banco não publicada), o erro cai no catch e o campo não aparece.
    try {
      const { data: cr, error: ce } = await supabase.from('agency_contratos')
        .select('rodadas_incluidas').eq('id', contrato.contrato_id).maybeSingle()
      if (ce) throw ce
      const v = (cr as { rodadas_incluidas: number | null } | null)?.rodadas_incluidas
      setRodadasInc(v != null ? String(v) : ''); setRodadasRecurso(true)
    } catch { setRodadasRecurso(false) }
    setLoading(false)
  }
  // Grava o limite de rodadas incluídas (em branco = sem limite). Inteiro >= 0. RLS por empresa filtra o UPDATE;
  // a coluna tem GRANT UPDATE só para authenticated (anon revogado). Erro do banco em linguagem do usuário (CEO 01/12).
  async function salvarRodadas() {
    setRodErr(null)
    const t = rodadasInc.trim()
    let val: number | null = null
    if (t !== '') {
      const n = Number(t)
      if (!Number.isInteger(n) || n < 0) { setRodErr('Digite um número inteiro a partir de 0, ou deixe em branco para sem limite.'); return }
      val = n
    }
    setSalvandoRod(true)
    const { error } = await supabase.from('agency_contratos').update({ rodadas_incluidas: val }).eq('id', contrato.contrato_id)
    setSalvandoRod(false)
    if (error) { setRodErr(/permission|rls|policy|acesso/i.test(error.message) ? 'Sem permissão para alterar este contrato de fee.' : erroAmigavel(error, 'Não foi possível salvar as rodadas incluídas agora. Tente de novo.')); return }
    onToast(val == null ? 'Rodadas incluídas no fee: sem limite.' : `Rodadas incluídas no fee: ${val}.`); onChanged()
  }
  useEffect(() => { void load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  function pickServico(id: string) {
    const sv = servicos.find((s) => s.id === id)
    setNovo((n) => ({ ...n, servico_id: id, tipo_servico: sv?.nome ?? n.tipo_servico, unidade: sv?.unidade ?? n.unidade, periodicidade: sv?.periodicidade ?? n.periodicidade }))
  }
  async function salvar() {
    setErro(null); setCampo(null)
    if (!novo.tipo_servico.trim()) { setErro('Escolha ou nomeie o serviço.'); setCampo('tipo_servico'); return }
    setBusy(true)
    const { data: { user } } = await supabase.auth.getUser()
    // Edição: reenvia `id` (ramo UPDATE) + valor_unitario relido (não perder o valor já extraído do contrato).
    const p_item = editId ? { ...novo, id: editId, valor_unitario: valorUnit } : novo
    const { data, error } = await supabase.rpc('fn_agency_contrato_item_salvar', { p_contrato_id: contrato.contrato_id, p_item, p_user: user?.id ?? null })
    setBusy(false)
    const r = data as { ok?: boolean; erro?: string; campo?: string } | null
    // CEO 01/12: erro do banco diz POR QUE não salvou (campo obrigatório, limite, permissão) via erroAmigavel,
    // nunca o genérico "Não foi possível salvar agora". Mostra inline (setErro), onde o usuário lê o motivo.
    if (error || !r?.ok) { if (error && !r) { setErro(erroAmigavel(error, 'Não foi possível salvar o item agora. Tente de novo.')); return } setErro(mensagemDeResultado(r)); setCampo(r?.campo ?? null); return }
    const eraEdicao = editId != null
    setEditId(null); setValorUnit('')
    setNovo({ servico_id: '', tipo_servico: '', quantidade_contratada: '', unidade: '', periodicidade: 'mensal' }); onToast(eraEdicao ? 'Item ALTERADO.' : 'Item adicionado.'); void load(); onChanged()
  }
  // O botão "excluir" só abre o modal de confirmação; a exclusão de fato (com desfazer) roda ao confirmar.
  // Mesmo padrão aprovado em pm/comissao (RD-106: sem window.confirm/alert/prompt).
  function excluir(item_id: string) { setConfirmarItem(item_id) }
  async function confirmarExclusao(item_id: string) {
    setConfirmarItem(null)
    const { data: { user } } = await supabase.auth.getUser()
    const { data } = await supabase.rpc('fn_agency_contrato_item_excluir', { p_item_id: item_id, p_user: user?.id ?? null })
    if ((data as { ok?: boolean } | null)?.ok) { setDesfazer(item_id); onToast('Item EXCLUÍDO.'); void load(); onChanged() }
    else onToast('Não consegui excluir agora. Tente de novo em instantes.')
  }
  async function desfazerExclusao() {
    if (!desfazer) return
    setRestaurando(true)
    const { data: { user } } = await supabase.auth.getUser()
    const { data } = await supabase.rpc('fn_agency_contrato_item_restaurar', { p_item_id: desfazer, p_user: user?.id ?? null })
    setRestaurando(false)
    if ((data as { ok?: boolean } | null)?.ok) { setDesfazer(null); onToast('Item RESTAURADO.'); void load(); onChanged() }
    else onToast('Não consegui desfazer agora. Tente de novo em instantes.')
  }
  // gap3: abre o item no formulário (modo edição). Relê os valores atuais da tabela (inclui valor_unitario,
  // que a lista não devolve) para reenviar sem perder dado. RLS do item já restringe por empresa.
  async function iniciarEdicao(it: RealItem) {
    setErro(null); setCampo(null)
    const { data } = await supabase
      .from('agency_contrato_itens')
      .select('servico_id, tipo_servico, quantidade_contratada, unidade, periodicidade, valor_unitario')
      .eq('id', it.item_id).maybeSingle()
    const row = (data ?? null) as { servico_id: string | null; tipo_servico: string | null; quantidade_contratada: number | null; unidade: string | null; periodicidade: string | null; valor_unitario: number | null } | null
    if (!row) { onToast('Não foi possível abrir o item para edição.'); return }
    setEditId(it.item_id)
    setValorUnit(row.valor_unitario != null ? String(row.valor_unitario) : '')
    setNovo({
      servico_id: row.servico_id ?? '',
      tipo_servico: row.tipo_servico ?? it.servico_nome ?? '',
      quantidade_contratada: row.quantidade_contratada != null ? String(row.quantidade_contratada) : '',
      unidade: row.unidade ?? '',
      periodicidade: row.periodicidade ?? 'mensal',
    })
  }
  function cancelarEdicao() {
    setEditId(null); setValorUnit(''); setErro(null); setCampo(null)
    setNovo({ servico_id: '', tipo_servico: '', quantidade_contratada: '', unidade: '', periodicidade: 'mensal' })
  }

  return (
    <Modal titulo={`Escopo — ${contrato.cliente_nome}`} onClose={onClose}>
      <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginBottom: 8 }}>Cada item casa com um serviço do catálogo (de-para). Sem quantidade = <b>sem limite contratado</b> (não gera alerta).</div>
      {/* req c3e03273 (tela 11) · Rodadas de ajuste incluídas no fee — definidas aqui (grava agency_contratos
          .rodadas_incluidas). Só aparece quando a coluna já está no banco (rodadasRecurso). Em branco = sem limite. */}
      {rodadasRecurso && (
        <div style={{ borderBottom: `1px solid ${OFFWHITE}`, paddingBottom: 10, marginBottom: 10 }}>
          <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: TEXTM, marginBottom: 6 }}>Rodadas de ajuste incluídas no fee</div>
          {rodErr && <div role="alert" style={{ background: 'color-mix(in srgb, var(--ps-vermelho) 18%, var(--ps-superficie))', color: RED, padding: '6px 10px', borderRadius: 7, fontSize: 'var(--ps-fs-xs, 12px)', marginBottom: 8 }}>{rodErr}</div>}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input value={rodadasInc} onChange={(e) => setRodadasInc(e.target.value)} placeholder="em branco = sem limite" inputMode="numeric" style={{ ...inp, maxWidth: 220, ...estiloBordaInput(rodErr ? 'x' : null) }} data-testid="contrato-rodadas-incluidas" />
            <AjudaCampo chave="pm.contratos.rodadas_incluidas" />
            <button disabled={salvandoRod} onClick={() => void salvarRodadas()} style={{ ...btnOk, background: salvandoRod ? 'color-mix(in srgb, var(--ps-texto) 25%, var(--ps-superficie))' : DOURADO, color: 'var(--ps-superficie)', border: 'none', fontWeight: 700 }} data-testid="contrato-rodadas-salvar">{salvandoRod ? 'Salvando…' : 'Salvar'}</button>
          </div>
          <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginTop: 4 }}>Quantas rodadas de ajuste cada job deste cliente pode ter dentro do fee. A Aprovação do cliente mostra &ldquo;rodada X de Y (escopo do fee)&rdquo; e avisa quando o job passa do escopo.</div>
        </div>
      )}
      {loading ? <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>Carregando…</div> : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 12 }}>
          {itens.length === 0 && <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, fontStyle: 'italic' }}>Nenhum item ainda.</div>}
          {itens.map((it) => (
            <div key={it.item_id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--ps-fs-xs, 12px)', borderTop: `1px solid ${OFFWHITE}`, padding: '5px 6px', borderRadius: 6, background: editId === it.item_id ? 'color-mix(in srgb, var(--ps-destaque) 12%, var(--ps-superficie))' : 'transparent' }}>
              <span style={{ flex: 1, display: 'inline-flex', alignItems: 'center', gap: 4 }}>{it.servico_id ? <Link2 size={13} style={{ color: TEXTM, flexShrink: 0 }} aria-label="serviço vinculado" /> : <AlertTriangle size={13} style={{ color: AMBER, flexShrink: 0 }} aria-label="sem serviço vinculado" />} {it.servico_nome} <span style={{ color: TEXTM }}>· {it.sem_limite ? 'sem limite' : `${it.quantidade_contratada}${it.unidade ? ' ' + it.unidade : ''}`}{it.periodicidade ? ` · ${it.periodicidade}` : ''}</span></span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                <button onClick={() => void iniciarEdicao(it)} style={{ border: 'none', background: 'none', color: DOURADO, cursor: 'pointer', fontSize: 'var(--ps-fs-xs, 12px)' }}>editar</button>
                <AjudaCampo chave="pm.contratos.acao_editar_escopo" />
                <button onClick={() => void excluir(it.item_id)} style={{ border: 'none', background: 'none', color: RED, cursor: 'pointer', fontSize: 'var(--ps-fs-xs, 12px)' }}>excluir</button>
                <AjudaCampo chave="pm.contratos.escopo_excluir" alinhar="fim" />
              </span>
            </div>
          ))}
        </div>
      )}
      {desfazer && (
        <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--ps-fs-xs, 12px)', color: ESPRESSO, background: 'var(--ps-superficie)', border: `1px solid ${DOURADO}`, borderRadius: 8, padding: '7px 10px', marginBottom: 10 }}>
          Item excluído.
          <button onClick={() => void desfazerExclusao()} disabled={restaurando} style={{ border: 'none', background: 'none', color: DOURADO, fontWeight: 700, cursor: 'pointer', textDecoration: 'underline' }}>{restaurando ? 'Desfazendo…' : 'Desfazer'}</button>
          <AjudaCampo chave="pm.contratos.escopo_desfazer" />
        </div>
      )}
      <div style={{ borderTop: `1px solid ${BORDA}`, paddingTop: 10 }}>
        <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: TEXTM, marginBottom: 6 }}>{editId ? 'Editar item' : 'Adicionar item'}</div>
        {erro && <div style={{ background: 'color-mix(in srgb, var(--ps-vermelho) 18%, var(--ps-superficie))', color: RED, padding: '6px 10px', borderRadius: 7, fontSize: 'var(--ps-fs-xs, 12px)', marginBottom: 8 }}>{erro}</div>}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <label style={{ ...campoLbl, gridColumn: '1 / -1' }}>
            <select value={novo.servico_id} onChange={(e) => pickServico(e.target.value)} style={{ ...inp, flex: 1 }}>
              <option value="">— serviço do catálogo (de-para) —</option>
              {servicos.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
            </select><AjudaCampo chave="pm.contratos.escopo_servico_catalogo" />
          </label>
          <label style={{ ...campoLbl, gridColumn: '1 / -1' }}>
            <input value={novo.tipo_servico} onChange={(e) => setNovo({ ...novo, tipo_servico: e.target.value })} placeholder="nome do item (do contrato) *" style={{ ...inp, flex: 1, ...estiloBordaInput(campo === 'tipo_servico' ? 'x' : null) }} /><AjudaCampo chave="pm.contratos.escopo_nome_item" />
          </label>
          <label style={campoLbl}>
            <input value={novo.quantidade_contratada} onChange={(e) => setNovo({ ...novo, quantidade_contratada: e.target.value })} placeholder="quantidade (vazio = sem limite)" inputMode="numeric" style={{ ...inp, flex: 1, ...estiloBordaInput(campo === 'quantidade_contratada' ? 'x' : null) }} /><AjudaCampo chave="pm.contratos.escopo_quantidade" />
          </label>
          <label style={campoLbl}>
            <input value={novo.unidade} onChange={(e) => setNovo({ ...novo, unidade: e.target.value })} placeholder="unidade (post, vídeo…)" style={{ ...inp, flex: 1 }} /><AjudaCampo chave="pm.contratos.escopo_unidade" />
          </label>
          <label style={{ ...campoLbl, gridColumn: '1 / -1' }}>
            <select value={novo.periodicidade} onChange={(e) => setNovo({ ...novo, periodicidade: e.target.value })} style={{ ...inp, flex: 1 }}>
              {PERIODICIDADES.map((p) => <option key={p} value={p}>{p}</option>)}
            </select><AjudaCampo chave="pm.contratos.escopo_periodicidade" />
          </label>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 8, marginTop: 10 }}>
          {editId && <button onClick={cancelarEdicao} style={btnSec}>Cancelar edição</button>}
          <button disabled={busy || !novo.tipo_servico.trim()} onClick={() => void salvar()} style={{ ...btnOk, background: busy || !novo.tipo_servico.trim() ? 'color-mix(in srgb, var(--ps-texto) 25%, var(--ps-superficie))' : DOURADO, color: 'var(--ps-superficie)', border: 'none', fontWeight: 700 }}>{busy ? 'Salvando…' : editId ? 'Salvar alterações' : '+ Adicionar item'}</button>
          <AjudaCampo chave="pm.contratos.escopo_adicionar" alinhar="fim" />
        </div>
      </div>
      {confirmarItem && (
        <Modal titulo="Excluir item do escopo" onClose={() => setConfirmarItem(null)}>
          <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM, margin: 0 }}>
            O item sai da lista e fica o registro de quem excluiu e quando (auditoria). Dá para desfazer logo depois.
          </p>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
            <button onClick={() => setConfirmarItem(null)} style={btnSec}>Cancelar</button>
            <button onClick={() => void confirmarExclusao(confirmarItem)} data-testid="contrato-escopo-excluir-confirmar" style={{ ...btnOk, border: 'none', background: RED, color: 'var(--ps-superficie)', fontWeight: 700 }}>Excluir item</button>
          </div>
        </Modal>
      )}
    </Modal>
  )
}

// ── Vincular ao contrato oficial da GE ───────────────────────────────────────
function VincularModal({ contrato, geContratos, onClose, onDone, onToast }: { contrato: Contrato; geContratos: GeContrato[]; onClose: () => void; onDone: () => void; onToast: (m: string) => void }) {
  const [sel, setSel] = useState(''); const [busy, setBusy] = useState(false); const [erro, setErro] = useState<string | null>(null)
  async function vincular() {
    if (!sel) { setErro('Escolha o contrato da GE.'); return }
    setBusy(true)
    const { data: { user } } = await supabase.auth.getUser()
    const { data, error } = await supabase.rpc('fn_agency_contrato_vincular_erp', { p_agency_contrato_id: contrato.contrato_id, p_erp_contrato_id: sel, p_user: user?.id ?? null })
    setBusy(false)
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) { setErro(r?.erro === 'contrato_ge_ja_vinculado' ? 'Este contrato da GE já está vinculado a outro contrato de agência.' : mensagemDeResultado(r)); return }
    onDone()
  }
  return (
    <Modal titulo="Vincular ao contrato da GE" onClose={onClose}>
      <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginBottom: 10 }}>O contrato oficial (com o PDF, a vigência e o faturamento) vive na Gestão Empresarial. Vincule para o fee vir de lá — uma fonte só.</div>
      {erro && <div style={{ background: 'color-mix(in srgb, var(--ps-vermelho) 18%, var(--ps-superficie))', color: RED, padding: '6px 10px', borderRadius: 7, fontSize: 'var(--ps-fs-xs, 12px)', marginBottom: 8 }}>{erro}</div>}
      {geContratos.length === 0 ? (
        <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: AMBER, background: 'color-mix(in srgb, var(--ps-amarelo) 16%, var(--ps-superficie))', borderRadius: 8, padding: '10px 12px' }}>Não há contrato da GE para esta empresa ainda. Crie o contrato na Gestão Empresarial primeiro — é ele que carrega o PDF e o faturamento.</div>
      ) : (
        <>
          <label style={campoLbl}>
            <select value={sel} onChange={(e) => setSel(e.target.value)} style={{ ...inp, flex: 1 }}>
              <option value="">— contrato da GE —</option>
              {geContratos.map((g) => <option key={g.id} value={g.id}>{g.numero ? `${g.numero} · ` : ''}{g.cliente_nome ?? '—'}{g.valor_atual ? ` · ${brl(g.valor_atual)}/mês` : ''}</option>)}
            </select><AjudaCampo chave="pm.contratos.vincular_contrato_ge" />
          </label>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
            <button onClick={onClose} style={btnSec}>Cancelar</button>
            <button disabled={busy || !sel} onClick={() => void vincular()} style={{ ...btnOk, background: busy || !sel ? 'color-mix(in srgb, var(--ps-texto) 25%, var(--ps-superficie))' : DOURADO, color: 'var(--ps-superficie)', border: 'none' }}>{busy ? 'Vinculando…' : 'Vincular'}</button>
          </div>
        </>
      )}
    </Modal>
  )
}

function Modal({ titulo, children, onClose }: { titulo: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'color-mix(in srgb, var(--ps-texto) 45%, transparent)', zIndex: 80, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, overflowY: 'auto' }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: 'var(--ps-superficie)', borderRadius: 12, padding: 18, width: 'min(560px,100%)', maxHeight: '92vh', overflowY: 'auto' }}>
        <div style={{ fontSize: 'var(--ps-fs-md, 16px)', fontWeight: 700, marginBottom: 12 }}>{titulo}</div>
        {children}
      </div>
    </div>
  )
}
const campoLbl: CSSProperties = { display: 'flex', alignItems: 'center', gap: 4 }
const btnSec: CSSProperties = { border: `1px solid ${BORDA}`, color: ESPRESSO, background: 'var(--ps-superficie)', borderRadius: 8, padding: '6px 12px', fontSize: 'var(--ps-fs-xs, 12px)', cursor: 'pointer', minHeight: 40 }
const btnOk: CSSProperties = { border: `1px solid ${GREEN}`, color: GREEN, background: 'var(--ps-superficie)', borderRadius: 8, padding: '6px 12px', fontSize: 'var(--ps-fs-xs, 12px)', cursor: 'pointer', fontWeight: 600, minHeight: 40 }
const arrow: CSSProperties = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: `1px solid ${BORDA}`, background: 'var(--ps-superficie)', color: ESPRESSO, borderRadius: 6, padding: '4px 8px', cursor: 'pointer', fontSize: 'var(--ps-fs-xs, 12px)' }
const toastStyle: CSSProperties = { position: 'fixed', bottom: 20, left: '50%', transform: 'translateX(-50%)', background: ESPRESSO, color: 'var(--ps-superficie)', padding: '10px 18px', borderRadius: 999, fontSize: 'var(--ps-fs-sm, 14px)', zIndex: 90 }
