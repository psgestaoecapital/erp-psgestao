'use client'
import React, { Suspense, useState, useEffect, useRef, type CSSProperties, type DragEvent } from 'react'
import { useSearchParams } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { labelUsuario } from '@/lib/usuarioLabel'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { ClienteBusca } from '@/components/pm/ClienteBusca'
import { BriefingEditor } from '@/components/pm/BriefingEditor'
import { BriefingLigado } from '@/components/pm/BriefingLigado'
import { CopiarJob, JobsParecidos, type ResultadoCopia } from '@/components/pm/CopiarJob'
import { JobModelos, SalvarModeloJob, type ConteudoModeloJob } from '@/components/pm/JobModelos'
import { MarcaDoCliente } from '@/components/pm/MarcaDoCliente'
import { CamposDoCliente } from '@/components/pm/CamposDoCliente'
import { StatusBadgePm } from '@/components/pm/StatusBadgePm'
import { etapaJobPm, etapasJobPm } from '@/lib/pmStatus'
import { CampoMoeda } from '@/components/comum/CampoMoeda'
import { CampoDecimal } from '@/components/comum/CampoDecimal'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { Esqueleto } from '@/components/comum/EstadosTela'
import { moedaParaNumero, numeroParaMoeda } from '@/lib/moeda-mascara'
import { erroAmigavel, codigoAmigavel } from '@/lib/erroAmigavel'
import { AlertTriangle, ArrowLeft, Clock, MoreHorizontal, X } from 'lucide-react'

// Padrão de tela PS (RD-106): a paleta lê os tokens de ui_padrao_tela, com
// fallback só de segurança. Troca de fundo bege por superfície única e habilita
// o modo escuro (os tokens escuros entram sozinhos pelo conjunto Escuro).
const ESPRESSO = 'var(--ps-texto, #2A1E16)'
const OFFWHITE = 'var(--ps-superficie, #FFFFFF)'
const DOURADO  = 'var(--ps-destaque, #C8941A)'
const BORDA    = 'var(--ps-borda, #E7DED3)'
const TEXTM    = 'var(--ps-texto-suave, #6B5D50)'
const TEXTD    = 'var(--ps-texto-suave, #9A8E80)'
const GREEN    = 'var(--ps-verde, #1F5A1F)'
const YELLOW   = 'var(--ps-amarelo, #7A5A0F)'
const RED      = 'var(--ps-vermelho, #7A1F1F)'
// Tinta de aviso derivada do token (RD-106, padrão color-mix do #6693): sem cor cravada —
// acompanha a Aparência do usuário e o modo escuro.
const AVISO_BG     = 'color-mix(in srgb, var(--ps-amarelo) 14%, var(--ps-superficie))'
const AVISO_BORDA  = 'color-mix(in srgb, var(--ps-amarelo) 45%, var(--ps-superficie))'
// Borda do botão de ação destrutiva derivada do token vermelho (mesmo padrão color-mix do aviso): sem cor cravada.
const PERIGO_BORDA = 'color-mix(in srgb, var(--ps-vermelho) 45%, var(--ps-superficie))'

const brl = (v: number) => v === 0 || v == null
  ? '—'
  : (v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

type Cliente = {
  id: string; nome: string; nome_fantasia: string; cnpj_cpf: string
  email: string; telefone: string; contato_principal: string; segmento: string
  fee_mensal: number; tipo_contrato: string; status: string; observacoes: string
  contrato_id: string | null; responsavel_id: string | null; grupo_id: string | null
}
// Campos adicionais da carteira (tela 17 · req 01cb4f46): definição e valor por cliente.
type CampoDef = { id: string; chave: string; rotulo: string; tipo: string; opcoes: string[] | null; ordem: number }
type CampoValor = { cliente_id: string; campo_id: string; valor_texto: string | null; valor_num: number | null; valor_data: string | null; valor_bool: boolean | null }
type Job = {
  id: string; numero: string; titulo: string; tipo: string; status: string
  prioridade: string; cliente_id: string; responsavel_id: string; responsavel_nome: string | null
  atendimento_id?: string | null
  data_inicio: string | null; data_prazo: string; valor_job: number; horas_estimadas: number; horas_realizadas: number
  percentual_comissao: number | null; descricao: string | null; created_at: string
  briefing_id?: string | null; contato?: string | null
}

// Preview seguro do briefing no card: tira qualquer tag HTML (defensivo p/ dados antigos),
// normaliza espaços e trunca. NUNCA renderiza HTML — o briefing é texto/markdown puro.
function previewBriefing(s: string | null | undefined, max = 90): string {
  if (!s) return ''
  const limpo = s.replace(/<[^>]*>/g, ' ').replace(/[*_#>`-]/g, ' ').replace(/\s+/g, ' ').trim()
  return limpo.length > max ? limpo.slice(0, max) + '…' : limpo
}
type Timesheet = {
  id: string; job_id: string; user_id: string; data: string
  horas: number; descricao: string; tipo_atividade: string
}
type ContratoOpt = { id: string; numero: string | null; nome: string | null; valor_mensal: number | null; status: string | null }
type ServicoOpt = { id: string; nome: string; area: string | null; valor_base: number | null; horas_estimadas: number | null; responsavel_padrao_id: string | null }
type Tarefa = {
  id: string; job_id: string; titulo: string; descricao: string | null
  responsavel_id: string | null; status: string; prioridade: string; ordem: number
  data_prazo: string | null; data_conclusao: string | null
  horas_estimadas: number | null; horas_realizadas: number | null
}

// Tintas do semáforo de status derivadas dos tokens (RD-106, color-mix padrão do #6693): sem cor cravada,
// acompanham a Aparência do usuário e o modo escuro. O comentário ao lado mostra a cor fixa que substituem.
const TINTA_NEUTRA  = 'color-mix(in srgb, var(--ps-borda) 55%, var(--ps-superficie))'    // era #F0E9DE
const TINTA_AMARELA = 'color-mix(in srgb, var(--ps-amarelo) 16%, var(--ps-superficie))'  // era #FFF3D6
const TINTA_AMBAR   = 'color-mix(in srgb, var(--ps-amarelo) 28%, var(--ps-superficie))'  // era #FCE9C2
const TINTA_VERDE   = 'color-mix(in srgb, var(--ps-verde) 16%, var(--ps-superficie))'    // era #DCEFD7
const TINTA_PUBLIC  = 'var(--ps-borda, #E7DED3)'                                          // era #E7DED3 (= borda)
const TINTA_EXTRA   = 'color-mix(in srgb, var(--ps-destaque) 14%, var(--ps-superficie))' // era #FBE4D8
const TINTA_HOVER   = 'color-mix(in srgb, var(--ps-destaque) 12%, var(--ps-superficie))' // era #F3E9D8

// Status das ETAPAS do job (agency_tarefas). Sem trava — a equipe começa a usar agora.
const ETAPA_STATUS: { v: string; l: string; bg: string; fg: string }[] = [
  { v: 'pendente',     l: 'A fazer',     bg: TINTA_NEUTRA, fg: TEXTM },
  { v: 'em_andamento', l: 'Fazendo',     bg: TINTA_AMARELA, fg: YELLOW },
  { v: 'concluida',    l: 'Concluída',   bg: TINTA_VERDE, fg: GREEN },
]
const etapaStatusCfg = (v: string) => ETAPA_STATUS.find((e) => e.v === v) ?? { v, l: v, bg: OFFWHITE, fg: ESPRESSO }

// 5 estagios oficiais (spec). Ordem: esquerda -> direita.
// chamado #14616: o rótulo sai de etapaJobPm (Não iniciado · Em produção · Em aprovação · Concluído · Publicado) — o MESMO
// da Pauta, do job aberto e dos filtros.
const ESTAGIOS: { v: string; l: string; bg: string; fg: string }[] = [
  { v: 'nao_iniciada',  l: etapaJobPm('nao_iniciada').rotulo,  bg: TINTA_NEUTRA, fg: TEXTM },
  { v: 'em_producao',   l: etapaJobPm('em_producao').rotulo,   bg: TINTA_AMARELA, fg: YELLOW },
  { v: 'em_aprovacao',  l: etapaJobPm('em_aprovacao').rotulo,  bg: TINTA_AMBAR, fg: YELLOW },
  { v: 'concluida',     l: etapaJobPm('concluida').rotulo,     bg: TINTA_VERDE, fg: GREEN },
  { v: 'publicado',     l: etapaJobPm('publicado').rotulo,     bg: TINTA_PUBLIC, fg: ESPRESSO },
]
const estagioCfg = (v: string) => ESTAGIOS.find((e) => e.v === v) ?? { v, l: v, bg: OFFWHITE, fg: ESPRESSO }

const PRIORIDADES: Record<string, { l: string; cor: string }> = {
  baixa:   { l: 'Baixa',   cor: TEXTD },
  normal:  { l: 'Normal',  cor: TEXTM },
  alta:    { l: 'Alta',    cor: YELLOW },
  urgente: { l: 'Urgente', cor: RED },
}

// Higiene do job (tela 10 · go-live P&M): o título carrega o trabalho, não a data. Data no título (ex.: "( 01/12)")
// vira texto solto que não entra em prazo/agenda e bagunça a busca. Detecta dd/mm, dd/mm/aa(aa) e dd-mm — e sugere
// usar o campo Prazo. É só um aviso claro (nunca erro cru): o usuário pode criar o job mesmo assim.
function dataNoTitulo(titulo: string): string | null {
  const m = (titulo || '').match(/\(?\s*\b(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?\b\s*\)?/)
  return m ? m[0].trim() : null
}
// Higiene do job (tela 10 · go-live P&M): job PUBLICADO com prazo no futuro é incoerente — a entrega já saiu,
// mas o prazo ainda "está por vir". Avisa (nunca erro cru) para o usuário corrigir o prazo ou o estágio.
// Higiene do job (tela 10 · go-live P&M): job sem prazo é "planejamento sem fim" — não entra na agenda nem nos
// avisos e tende a arrastar sem nunca fechar. Avisa (nunca erro cru) quando o job ainda está em aberto e sem prazo.
function planejamentoSemFim(status: string | undefined, dataPrazo: string | undefined): boolean {
  if (dataPrazo) return false
  return !['concluida', 'publicado', 'cancelado'].includes(status ?? '')
}
function prazoAposPublicacao(status: string | undefined, dataPrazo: string | undefined): boolean {
  if (status !== 'publicado' || !dataPrazo) return false
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0)
  const prazo = new Date(dataPrazo + 'T00:00:00')
  return !Number.isNaN(prazo.getTime()) && prazo.getTime() > hoje.getTime()
}

function ProducaoPageInner() {
  const searchParams = useSearchParams()
  const empresaParam = searchParams.get('empresa')

  const [companies, setCompanies] = useState<Array<{ id: string; nome_fantasia: string | null; razao_social: string | null }>>([])
  const [sel, setSel] = useState('')
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<'clientes' | 'jobs' | 'kanban' | 'calendario' | 'timeline' | 'mapa' | 'timesheet'>('kanban')

  const [clientes, setClientes] = useState<Cliente[]>([])
  const [jobs, setJobs] = useState<Job[]>([])
  const [timesheets, setTimesheets] = useState<Timesheet[]>([])
  const [contratos, setContratos] = useState<ContratoOpt[]>([])
  const [grupos, setGrupos] = useState<Array<{ id: string; nome: string }>>([])   // grupos/segmentação da carteira (tela 17 · req 01cb4f46)
  // Campos adicionais da carteira (tela 17 · req 01cb4f46): defs ativas + valores por cliente, p/ filtrar a carteira por campo.
  const [campoDefs, setCampoDefs] = useState<CampoDef[]>([])
  const [campoValores, setCampoValores] = useState<CampoValor[]>([])
  // Fees ativos (agency_contratos) p/ o aviso "job de fee nasce do planejamento" (Z1 · tela 113)
  const [fees, setFees] = useState<Array<{ id: string; cliente_id: string | null; label: string }>>([])
  const [servicos, setServicos] = useState<ServicoOpt[]>([])   // catálogo p/ irrigar o job (horas/responsável/valor)
  const [responsaveis, setResponsaveis] = useState<Array<{ id: string; email: string | null; full_name?: string | null }>>([])
  // #12648: equipe para o seletor de Atendimento (atendimento primeiro — fn_pm_equipe_atendimento)
  const [atendOpts, setAtendOpts] = useState<Array<{ id: string; nome: string }>>([])

  const [showForm, setShowForm] = useState<'cliente' | 'job' | 'timesheet' | null>(null)
  const [editId, setEditId] = useState<string | null>(null)
  const [form, setForm] = useState<Record<string, unknown>>({})
  const [toast, setToast] = useState<string | null>(null)
  const [movendoId, setMovendoId] = useState<string | null>(null)
  const [dragId, setDragId] = useState<string | null>(null)
  const [hoverCol, setHoverCol] = useState<string | null>(null)

  const [metrics, setMetrics] = useState({ clientes: 0, jobs_ativos: 0, horas_mes: 0, receita_mes: 0 })

  // Etapas do job (agency_tarefas)
  const [jobEtapas, setJobEtapas] = useState<Job | null>(null)
  const [etapas, setEtapas] = useState<Tarefa[]>([])
  const [etapasLoading, setEtapasLoading] = useState(false)
  const [novaEtapa, setNovaEtapa] = useState<{ titulo: string; responsavel_id: string; data_prazo: string; horas_estimadas: string }>({ titulo: '', responsavel_id: '', data_prazo: '', horas_estimadas: '' })
  const [etapaBusy, setEtapaBusy] = useState<string | null>(null)
  // RD-106: exclusão por MODAL de confirmação (nunca window.confirm). alvo = registro escolhido; a baixa real é confirmarExcluir().
  const [excluirAlvo, setExcluirAlvo] = useState<{ table: string; id: string } | null>(null)
  const [excluirEtapaAlvo, setExcluirEtapaAlvo] = useState<Tarefa | null>(null)
  const [excluindo, setExcluindo] = useState(false)
  const [maisDetalhesJob, setMaisDetalhesJob] = useState(false)
  // Alerta amarelo (nunca bloqueia) quando o job novo ultrapassa o contratado do item (RD-38, blueprint)
  const [previaContratado, setPreviaContratado] = useState<string | null>(null)
  // "Copiar de um job pronto" (CEO 03/10): null = fechado; '' = busca; id = já na prévia desse job
  const [copiar, setCopiar] = useState<string | null>(null)
  // chamado #14613: "Modelos salvos" (padrão do sistema + da empresa); versão recarrega a lista depois de salvar um modelo
  const [versaoModelos, setVersaoModelos] = useState(0)

  useEffect(() => { void loadCompanies() }, [])
  useEffect(() => { if (sel) void loadAll() }, [sel]) // eslint-disable-line react-hooks/exhaustive-deps
  // Prévia do contratado ao montar um job novo: avisa (sem bloquear) se o job ultrapassa o contratado do item.
  useEffect(() => {
    if (showForm !== 'job' || editId || !sel || !form.cliente_id || !form.tipo) { setPreviaContratado(null); return }
    let cancel = false
    void (async () => {
      const { data } = await supabase.rpc('fn_pm_job_previa_contratado', { p_company_id: sel, p_cliente_id: form.cliente_id as string, p_tipo: form.tipo as string, p_servico_id: null })
      if (cancel) return
      const r = data as { estouraria?: boolean; mensagem?: string } | null
      setPreviaContratado(r?.estouraria ? (r.mensagem ?? 'Atenção: este job ultrapassa o contratado do item no período. Segue permitido.') : null)
    })()
    return () => { cancel = true }
  }, [showForm, editId, sel, form.cliente_id, form.tipo]) // eslint-disable-line react-hooks/exhaustive-deps
  // Bloco 1: /dashboard/producao?novo=job (botão "Novo job" da Pauta) já abre o formulário
  const novoDoLink = useRef(false)
  useEffect(() => {
    if (!sel || novoDoLink.current || searchParams.get('novo') !== 'job') return
    novoDoLink.current = true
    setForm({ status: 'nao_iniciada', prioridade: 'normal' }); setEditId(null); setShowForm('job'); setTab('kanban')
  }, [sel, searchParams])
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 3500)
    return () => clearTimeout(t)
  }, [toast])

  async function loadCompanies() {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { setLoading(false); return }
    const { data: up } = await supabase.from('users').select('role').eq('id', user.id).single()
    let d: Array<{ id: string; nome_fantasia: string | null; razao_social: string | null }> = []
    if (up?.role === 'adm' || up?.role === 'acesso_total') {
      const r = await supabase.from('companies').select('id,nome_fantasia,razao_social').order('nome_fantasia')
      d = r.data ?? []
    } else {
      const r = await supabase.from('user_companies').select('companies(id,nome_fantasia,razao_social)').eq('user_id', user.id)
      d = ((r.data ?? []) as unknown as Array<{ companies: { id: string; nome_fantasia: string | null; razao_social: string | null } | null }>)
        .map((u) => u.companies).filter(Boolean) as typeof d
      // determinístico: ordena a lista do usuário não-admin (o banco não garante ordem)
      d.sort((a, b) => (a.nome_fantasia ?? a.razao_social ?? '').localeCompare(b.nome_fantasia ?? b.razao_social ?? ''))
    }
    const s = empresaParam || (typeof window !== 'undefined' ? localStorage.getItem('ps_empresa_sel') : '') || ''
    // Seletor só com as empresas que USAM P&M (têm job ou cliente de agência). Numa conta com
    // muitas empresas (o admin vê todas), a lista trazia todas e o gestor caía numa empresa sem
    // P&M, com o Workspace zerado. A fonte é a fn_pm_empresas_com_agencia (SECURITY DEFINER, uma
    // consulta por empresa, sem teto de linhas). Mantém sempre a empresa já escolhida
    // (param/localStorage). Se NENHUMA usa P&M ainda, não esvazia o seletor — estado honesto
    // (RD-98 pilar 1): mantém a lista como está.
    let comJobs = new Set<string>()
    if (d.length > 1) {
      const ids = d.map((c) => c.id)
      const { data: ag } = await supabase.rpc('fn_pm_empresas_com_agencia', { p_company_ids: ids })
      const rows = (ag ?? []) as Array<{ company_id: string; tem_job: boolean }>
      const comData = new Set(rows.map((r) => r.company_id))
      comJobs = new Set(rows.filter((r) => r.tem_job).map((r) => r.company_id))
      const filtrada = d.filter((c) => comData.has(c.id) || c.id === s)
      if (filtrada.length > 0) d = filtrada
    }
    setCompanies(d)
    const m = s ? d.find((c) => c.id === s) : null
    // Sem escolha explícita (param/localStorage): preferir a empresa que TEM job (Workspace cheio),
    // depois qualquer uma da lista (que já só tem empresa com P&M).
    let padrao = d[0]?.id ?? ''
    if (!m && d.length > 1) padrao = d.find((c) => comJobs.has(c.id))?.id ?? padrao
    setSel(m ? m.id : padrao)
    setLoading(false)
  }

  async function loadAll() {
    // Janela do mês atual para o KPI "Horas no mês" — calculada ANTES do fetch para
    // consultar o somatório direto no banco (filtrado por data), sem depender da lista
    // de timesheet da aba, que é limitada (teto padrão do PostgREST). Com muitos
    // lançamentos, o teto cortava linhas do mês e o KPI zerava falsamente (falso-zero).
    const now = new Date()
    const mesAtual = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
    const inicioMes = `${mesAtual}-01`
    const prox = new Date(now.getFullYear(), now.getMonth() + 1, 1)
    const inicioProxMes = `${prox.getFullYear()}-${String(prox.getMonth() + 1).padStart(2, '0')}-01`

    const [cl, jb, ts, tsMes, us, at, ct, sv, ac, clAtivos, bi, gr, cDef, cVal] = await Promise.all([
      supabase.from('agency_clientes').select('*').eq('company_id', sel).is('excluido_em', null).order('nome'),
      supabase.from('agency_jobs').select('*').eq('company_id', sel).is('excluido_em', null).order('created_at', { ascending: false }),
      supabase.from('agency_timesheet').select('id, company_id, job_id, tarefa_id, user_id, data, horas, descricao, tipo_atividade, aprovado, aprovado_por, created_at, inicio_em, fim_em, etapa_tipo, cliente_id').eq('company_id', sel).is('excluido_em', null).order('data', { ascending: false }),
      // Somatório do mês (FALLBACK): só a coluna horas, filtrado por data no servidor.
      supabase.from('agency_timesheet').select('horas').eq('company_id', sel).is('excluido_em', null).gte('data', inicioMes).lt('data', inicioProxMes).limit(20000),
      supabase.rpc('fn_usuarios_da_empresa', { p_company_id: sel }),
      supabase.rpc('fn_pm_equipe_atendimento', { p_company_id: sel }),  // #12648
      supabase.from('erp_contratos').select('id,numero,nome,valor_mensal,status').eq('company_id', sel).order('numero', { ascending: false }),
      supabase.rpc('fn_agency_servico_listar_proposta', { p_company_id: sel }),
      supabase.rpc('fn_agency_contrato_listar', { p_company_id: sel }),
      // KPI "Clientes ativos" (FALLBACK): contagem no servidor (head:true/count exact), não cl.data.length.
      supabase.from('agency_clientes').select('*', { count: 'exact', head: true }).eq('company_id', sel).is('excluido_em', null).eq('status', 'ativo'),
      // RD-38 (05c, CEO 29/11): os 4 KPIs vêm da MESMA função do BI da Agência (fn_pm_bi_kpis), agregada no
      // servidor. A soma de horas no navegador subcontava (o fetch da lista bate no teto de linhas do PostgREST,
      // mesmo com .limit(20000): DEMO P&M mostrava 80,3 h com o banco/BI em 127,6 h). Fonte única = sem divergência.
      supabase.rpc('fn_pm_bi_kpis', { p_company_ids: [sel] }),
      // Grupos da carteira (tela 17 · req 01cb4f46): classificar o cliente na ficha.
      supabase.from('agency_grupos_clientes').select('id, nome').eq('company_id', sel).order('nome'),
      // Campos adicionais (tela 17 · req 01cb4f46): defs ativas + valores por cliente, p/ filtrar a carteira por campo.
      supabase.from('agency_cliente_campo_def').select('id, chave, rotulo, tipo, opcoes, ordem').eq('company_id', sel).eq('ativo', true).order('ordem'),
      supabase.from('agency_cliente_campo_valor').select('cliente_id, campo_id, valor_texto, valor_num, valor_data, valor_bool').eq('company_id', sel),
    ])
    setGrupos(((gr.data ?? []) as Array<{ id: string; nome: string }>))
    setCampoDefs((cDef.data ?? []) as CampoDef[])
    setCampoValores((cVal.data ?? []) as CampoValor[])
    setClientes((cl.data ?? []) as Cliente[])
    setJobs((jb.data ?? []) as Job[])
    setTimesheets((ts.data ?? []) as Timesheet[])
    type U = { id: string; email: string | null; full_name?: string | null }
    setResponsaveis((us.data ?? []) as U[])
    setAtendOpts(((at.data ?? []) as { id: string; nome: string | null }[]).map((u) => ({ id: u.id, nome: u.nome || 'usuário' })))  // #12648
    setContratos((ct.data ?? []) as ContratoOpt[])
    setServicos(((sv.data as { servicos?: ServicoOpt[] } | null)?.servicos ?? []) as ServicoOpt[])

    // Receita recorrente (MRR): mesma fonte de verdade de /dashboard/pm/contratos
    // (fn_agency_contrato_listar + idêntica fórmula): contratos recorrentes ATIVOS,
    // usando o valor da GE quando o fee está vinculado, senão o fee local. Antes somava
    // agency_clientes.fee_mensal, divergindo do Hub/Contratos (RD-38: 41.000 vs 17.300).
    type ContratoMrr = { status?: string; tipo?: string; tem_contrato_ge?: boolean; fee_mensal?: number | null; ge_valor_mensal?: number | null }
    const mrr = ((ac.data ?? []) as ContratoMrr[])
      .filter((c) => c.status === 'ativo' && c.tipo === 'recorrente')
      .reduce((s, c) => s + Number((c.tem_contrato_ge ? c.ge_valor_mensal : c.fee_mensal) ?? 0), 0)
    // Fees ativos para o seletor do job (Z1 · tela 113): job de fee nasce do planejamento, não aqui.
    type ContratoOp = { contrato_id: string; cliente_nome?: string | null; erp_cliente_id?: string | null; tipo?: string; fee_mensal?: number | null; status?: string }
    setFees(((ac.data ?? []) as ContratoOp[])
      .filter((c) => c.status === 'ativo')
      .map((c) => ({
        id: c.contrato_id,
        cliente_id: c.erp_cliente_id ?? null,
        label: [c.cliente_nome || 'Cliente', c.tipo === 'projeto' ? 'projeto' : 'fee', c.fee_mensal ? brl(c.fee_mensal) : ''].filter(Boolean).join(' · '),
      })))
    // FALLBACK local (raro: usuário sem acesso à empresa → BI devolve empty_state). A soma no navegador pode
    // subcontar por teto de linhas; por isso o caminho normal usa o BI (agregado no servidor).
    const horasMesLocal = ((tsMes.data ?? []) as Array<{ horas?: number | string }>).reduce((s, t) => s + Number(t.horas ?? 0), 0)
    const jobsAtivosLocal = (jb.data ?? []).filter((j: { status?: string }) => !['concluida', 'publicado', 'cancelado'].includes(j.status ?? '')).length
    // Fonte única = BI da Agência (fn_pm_bi_kpis). Com empty_state (ou erro) cai no fallback local.
    const b = (bi.data ?? {}) as { empty_state?: boolean; mrr?: number; clientes_ativos?: number; jobs_andamento?: number; horas_mes?: number }
    const temBi = b.empty_state === false
    setMetrics({
      clientes: temBi ? Number(b.clientes_ativos ?? 0) : (clAtivos.count ?? 0),
      jobs_ativos: temBi ? Number(b.jobs_andamento ?? 0) : jobsAtivosLocal,
      horas_mes: temBi ? Number(b.horas_mes ?? 0) : horasMesLocal,
      receita_mes: temBi ? Number(b.mrr ?? 0) : mrr,
    })
  }

  async function saveCliente() {
    const data = { ...form, company_id: sel }
    const res = editId
      ? await supabase.from('agency_clientes').update(data).eq('id', editId)
      : await supabase.from('agency_clientes').insert(data)
    if (res.error) { setToast(erroAmigavel(res.error)); return }
    setToast(editId ? 'Cliente ALTERADO.' : 'Cliente CRIADO.')
    setShowForm(null); setEditId(null); setForm({}); loadAll()
  }
  async function saveJob() {
    const { cliente_nome_tmp: _nomeTmp, ...semTmp } = form
    void _nomeTmp
    const data = { ...semTmp, company_id: sel }
    const res = editId
      ? await supabase.from('agency_jobs').update(data).eq('id', editId)
      : await supabase.from('agency_jobs').insert(data)
    if (res.error) { setToast(erroAmigavel(res.error)); return }
    setToast(editId ? 'Job ALTERADO.' : 'Job CRIADO.')
    setShowForm(null); setEditId(null); setForm({}); loadAll()
  }
  function abrirEdicaoJob(j: Job) {
    setForm({
      titulo: j.titulo, tipo: j.tipo, status: j.status, prioridade: j.prioridade,
      cliente_id: j.cliente_id, responsavel_id: j.responsavel_id, responsavel_nome: j.responsavel_nome,
      atendimento_id: j.atendimento_id ?? null,
      data_inicio: j.data_inicio, data_prazo: j.data_prazo, valor_job: j.valor_job,
      horas_estimadas: j.horas_estimadas, percentual_comissao: j.percentual_comissao,
      descricao: j.descricao, briefing_id: j.briefing_id ?? null, contato: j.contato ?? null,
    })
    setMaisDetalhesJob(false); setEditId(j.id); setShowForm('job')
  }
  // job criado a partir de um pronto: fecha o Novo Job e abre o job novo para revisar
  // chamado #14613: aplicar um modelo preenche a peça, o título e o briefing SÓ no que está vazio (nunca apaga o que já foi escrito)
  function aplicarModelo(c: ConteudoModeloJob, nome: string) {
    const tinhaBriefing = !!String(form.descricao ?? '').trim()
    setForm((f) => ({
      ...f,
      tipo: (f.tipo as string) || c.tipo || null,
      titulo: String(f.titulo ?? '').trim() ? f.titulo : (c.titulo ?? ''),
      descricao: String(f.descricao ?? '').trim() ? f.descricao : (c.descricao ?? ''),
    }))
    setToast(tinhaBriefing ? `Modelo "${nome}" aplicado — o briefing que você já escreveu foi mantido.` : `Modelo "${nome}" aplicado — complete o briefing e escolha cliente, prazo e responsável.`)
  }

  async function aposCopiar(r: ResultadoCopia) {
    setCopiar(null)
    setToast(`Job ${r.numero ?? ''} criado a partir do ${r.origem_numero ?? 'job pronto'}${r.tarefas ? ` (${r.tarefas} tarefa${r.tarefas === 1 ? '' : 's'})` : ''}.`)
    setShowForm(null); setEditId(null); setForm({})
    await loadAll()
    if (!r.job_id) return
    const { data } = await supabase.from('agency_jobs').select('*').eq('id', r.job_id).maybeSingle()
    if (data) abrirEdicaoJob(data as Job)
  }
  async function saveTimesheet() {
    const { data: { user } } = await supabase.auth.getUser()
    // RD-98 p2: Timesheet tem Incluir/Editar/Excluir — edição altera só os campos do form (RLS por empresa),
    // preservando autor (user_id) e empresa do registro original.
    const res = editId
      ? await supabase.from('agency_timesheet').update(form).eq('id', editId)
      : await supabase.from('agency_timesheet').insert({ ...form, company_id: sel, user_id: user?.id })
    if (res.error) { setToast(erroAmigavel(res.error)); return }
    setToast(editId ? 'Horas ALTERADAS.' : 'Horas REGISTRADAS.')
    setShowForm(null); setEditId(null); setForm({}); loadAll()
  }
  function abrirEdicaoTimesheet(t: Timesheet) {
    setForm({ job_id: t.job_id, data: t.data, horas: t.horas, tipo_atividade: t.tipo_atividade, descricao: t.descricao })
    setEditId(t.id); setShowForm('timesheet')
  }
  // RD-106: abre o modal de confirmação (sem window.confirm); a exclusão real é confirmarExcluir().
  function excluir(table: string, id: string) { if (!excluindo) setExcluirAlvo({ table, id }) }
  async function confirmarExcluir() {
    const alvo = excluirAlvo
    if (!alvo || excluindo) return
    setExcluindo(true)
    // RD-98 p4: exclusão rastreável (soft-delete + audit_log) — nunca DELETE físico de dado de cliente.
    const { error } = await supabase.rpc('fn_pm_registro_excluir', { p_tabela: alvo.table, p_id: alvo.id })
    setExcluindo(false)
    if (error) { setToast(erroAmigavel(error)); return }
    setExcluirAlvo(null)
    setToast('Registro excluído.')
    loadAll()
  }

  // ─── Etapas do job (agency_tarefas) ────────────────────────
  async function abrirEtapas(job: Job) {
    setJobEtapas(job)
    setNovaEtapa({ titulo: '', responsavel_id: '', data_prazo: '', horas_estimadas: '' })
    await carregarEtapas(job.id)
  }
  async function carregarEtapas(jobId: string) {
    setEtapasLoading(true)
    const { data } = await supabase
      .from('agency_tarefas')
      .select('id, job_id, titulo, descricao, responsavel_id, status, prioridade, ordem, data_prazo, data_conclusao, horas_estimadas, horas_realizadas')
      .eq('company_id', sel).eq('job_id', jobId).is('excluido_em', null)
      .order('ordem', { ascending: true }).order('created_at', { ascending: true })
    setEtapas((data ?? []) as Tarefa[])
    setEtapasLoading(false)
  }
  async function addEtapa() {
    if (!jobEtapas || !novaEtapa.titulo.trim()) { setToast('Dê um título à etapa.'); return }
    const proxOrdem = etapas.length ? Math.max(...etapas.map((e) => e.ordem ?? 0)) + 1 : 0
    setEtapaBusy('nova')
    const { error } = await supabase.from('agency_tarefas').insert({
      company_id: sel, job_id: jobEtapas.id, titulo: novaEtapa.titulo.trim(),
      responsavel_id: novaEtapa.responsavel_id || null,
      data_prazo: novaEtapa.data_prazo || null,
      horas_estimadas: novaEtapa.horas_estimadas ? parseFloat(novaEtapa.horas_estimadas) : 0,
      ordem: proxOrdem, status: 'pendente',
    })
    setEtapaBusy(null)
    if (error) { setToast(erroAmigavel(error)); return }
    setNovaEtapa({ titulo: '', responsavel_id: '', data_prazo: '', horas_estimadas: '' })
    await carregarEtapas(jobEtapas.id)
  }
  async function mudarStatusEtapa(t: Tarefa, novo: string) {
    if (!jobEtapas) return
    setEtapaBusy(t.id)
    const patch: Record<string, unknown> = { status: novo, updated_at: new Date().toISOString() }
    patch.data_conclusao = novo === 'concluida' ? new Date().toISOString().slice(0, 10) : null
    const { error } = await supabase.from('agency_tarefas').update(patch).eq('id', t.id)
    if (error) { setEtapaBusy(null); setToast(erroAmigavel(error)); return }
    const atualizadas = etapas.map((e) => e.id === t.id ? { ...e, status: novo } : e)
    setEtapas(atualizadas)
    // Concluir a ÚLTIMA etapa move o job (todas concluídas → avança um estágio).
    if (novo === 'concluida' && atualizadas.length > 0 && atualizadas.every((e) => e.status === 'concluida')) {
      const idx = ESTAGIOS.findIndex((s) => s.v === jobEtapas.status)
      const prox = idx >= 0 && idx < ESTAGIOS.length - 1 ? ESTAGIOS[idx + 1].v : null
      if (prox) {
        const { error: e2 } = await supabase.rpc('fn_pm_job_mover_status', { p_job_id: jobEtapas.id, p_status: prox })
        if (!e2) {
          setJobEtapas({ ...jobEtapas, status: prox })
          setToast(`Todas as etapas concluídas — job movido para ${estagioCfg(prox).l}.`)
          void loadAll()
        } else { setToast('Etapa concluída.') }
      } else { setToast('Etapa concluída — job já no último estágio.') }
    } else {
      setToast(novo === 'concluida' ? 'Etapa concluída.' : 'Etapa atualizada.')
    }
    setEtapaBusy(null)
  }
  async function moverEtapaOrdem(t: Tarefa, dir: -1 | 1) {
    if (!jobEtapas) return
    const idx = etapas.findIndex((e) => e.id === t.id)
    const alvo = idx + dir
    if (alvo < 0 || alvo >= etapas.length) return
    const outra = etapas[alvo]
    setEtapaBusy(t.id)
    await Promise.all([
      supabase.from('agency_tarefas').update({ ordem: outra.ordem }).eq('id', t.id),
      supabase.from('agency_tarefas').update({ ordem: t.ordem }).eq('id', outra.id),
    ])
    setEtapaBusy(null)
    await carregarEtapas(jobEtapas.id)
  }
  // RD-106: abre o modal de confirmação (sem window.confirm); a exclusão real é confirmarExcluirEtapa().
  function excluirEtapa(t: Tarefa) { if (!excluindo) setExcluirEtapaAlvo(t) }
  async function confirmarExcluirEtapa() {
    const t = excluirEtapaAlvo
    if (!jobEtapas || !t || excluindo) return
    setExcluindo(true)
    // RD-98 p4: exclusão rastreável (soft-delete + audit_log) — nunca DELETE físico.
    const { error } = await supabase.rpc('fn_pm_registro_excluir', { p_tabela: 'agency_tarefas', p_id: t.id })
    setExcluindo(false)
    if (error) { setToast(erroAmigavel(error)); return }
    setExcluirEtapaAlvo(null)
    await carregarEtapas(jobEtapas.id)
  }

  // ─── Kanban: drag-and-drop + move ──────────────────────────
  async function moverEstagio(jobId: string, novo: string, atual: string | null) {
    if (atual === novo) return
    setMovendoId(jobId)
    // otimista
    setJobs((prev) => prev.map((j) => j.id === jobId ? { ...j, status: novo } : j))
    const { data, error } = await supabase.rpc('fn_pm_job_mover_status', { p_job_id: jobId, p_status: novo })
    setMovendoId(null)
    if (error) { setToast(erroAmigavel(error, 'Não foi possível mover o job. Tente de novo.')); loadAll(); return }
    const r = data as { ok?: boolean; erro?: string } | null
    if (r && r.ok === false) { setToast(codigoAmigavel(r.erro, 'Não foi possível mover o job. Tente de novo.')); loadAll(); return }
    setToast(`Job movido para ${estagioCfg(novo).l}.`)
    // Alerta amarelo "contratado ultrapassado" TAMBÉM ao MOVER o job (não só ao criar) — auditor_pdca_2 · Z1.
    // Avisa (nunca bloqueia) se o cliente/tipo do job ultrapassa o contratado do item no período. Mesma RPC
    // da criação, de Briefings e da tela Contratado × realizado (RD-26 reúso, RD-38 provado no dado).
    const jobMovido = jobs.find((j) => j.id === jobId)
    if (sel && jobMovido?.cliente_id && jobMovido.tipo) {
      const { data: pc } = await supabase.rpc('fn_pm_job_previa_contratado', { p_company_id: sel, p_cliente_id: jobMovido.cliente_id, p_tipo: jobMovido.tipo, p_servico_id: null })
      const rc = pc as { estouraria?: boolean; mensagem?: string } | null
      if (rc?.estouraria) setToast(`Job movido para ${estagioCfg(novo).l}. ${rc.mensagem ?? 'Este job ultrapassa o contratado do item no período.'} O job seguiu mesmo assim.`)
    }
    loadAll()
  }
  function onDragStart(e: DragEvent<HTMLDivElement>, jobId: string) {
    e.dataTransfer.setData('text/plain', jobId)
    e.dataTransfer.effectAllowed = 'move'
    setDragId(jobId)
  }
  function onDragOver(e: DragEvent<HTMLDivElement>, etapa: string) {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    if (hoverCol !== etapa) setHoverCol(etapa)
  }
  function onDrop(e: DragEvent<HTMLDivElement>, etapa: string) {
    e.preventDefault()
    const jobId = e.dataTransfer.getData('text/plain') || dragId
    setDragId(null); setHoverCol(null)
    if (!jobId) return
    const atual = jobs.find((j) => j.id === jobId)?.status ?? null
    moverEstagio(jobId, etapa, atual)
  }

  // Carregamento no padrão do kit (RD-106): esqueleto dentro da PaginaPremium, sem texto solto.
  if (loading) return (
    <PaginaPremium
      titulo="Workspace · Produção & Marketing"
      subtitulo="Clientes, jobs, kanban e timesheet da agência."
    >
      <Esqueleto linhas={6} />
    </PaginaPremium>
  )

  // Controles do cabeçalho no kit (RD-106): seletor de empresa + atalho ao painel.
  const acoesTopo = (
    <div className="flex items-center gap-2">
      <select
        value={sel}
        onChange={(e) => {
          setSel(e.target.value)
          if (typeof window !== 'undefined') localStorage.setItem('ps_empresa_sel', e.target.value)
        }}
        style={selEmp}
        aria-label="Empresa"
      >
        {companies.map((c) => (
          <option key={c.id} value={c.id}>{c.nome_fantasia || c.razao_social}</option>
        ))}
      </select>
      <AjudaCampo chave="pm.jobs.empresa" />
      <a href="/dashboard" style={btnLink}><ArrowLeft size={14} aria-hidden /> Dashboard</a>
    </div>
  )

  return (
    <PaginaPremium
      titulo="Workspace · Produção & Marketing"
      subtitulo="Clientes, jobs, kanban, calendário, linha do tempo e timesheet da agência."
      acaoPrincipal={acoesTopo}
    >
      {/* KPIs — faixa do kit (RD-106). Fonte única = fn_pm_bi_kpis (RD-38, #6631): mesmo número do BI da Agência. */}
      <FaixaKpi
        carregando={loading}
        itens={[
          { rotulo: 'Clientes ativos', valor: String(metrics.clientes), ajudaChave: 'pm.jobs.kpi_clientes_ativos' },
          { rotulo: 'Jobs em andamento', valor: String(metrics.jobs_ativos), ajudaChave: 'pm.jobs.kpi_jobs_andamento' },
          { rotulo: 'Horas no mês', valor: `${metrics.horas_mes.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} h`, ajudaChave: 'pm.jobs.kpi_horas_mes' },
          { rotulo: 'Receita recorrente (fees)', valor: brl(metrics.receita_mes), ajudaChave: 'pm.jobs.kpi_receita_fees' },
        ]}
      />

      {/* TABS */}
      <nav style={tabBar}>
        {(['kanban', 'jobs', 'calendario', 'timeline', 'mapa', 'clientes', 'timesheet'] as const).map((id) => (
          <button key={id} onClick={() => setTab(id)} style={tabBtn(tab === id)}>
            {id === 'kanban' ? 'Kanban' : id === 'jobs' ? 'Jobs (lista)' : id === 'calendario' ? 'Calendário' : id === 'timeline' ? 'Linha do tempo' : id === 'mapa' ? 'Mapa' : id === 'clientes' ? 'Clientes' : 'Timesheet'}
          </button>
        ))}
        <span style={{ display: 'inline-flex', alignItems: 'center', marginLeft: 4, flexShrink: 0 }}><AjudaCampo chave="pm.jobs.abas" /></span>
      </nav>

      {/* ─── TAB: KANBAN ─── */}
      {tab === 'kanban' && (
        <KanbanBoard
          jobs={jobs}
          clientes={clientes}
          dragId={dragId}
          hoverCol={hoverCol}
          movendoId={movendoId}
          onDragStart={onDragStart}
          onDragOver={onDragOver}
          onDragLeave={(c) => { if (hoverCol === c) setHoverCol(null) }}
          onDrop={onDrop}
          onMover={moverEstagio}
          onEtapas={abrirEtapas}
          onEditar={abrirEdicaoJob}
          onExcluir={(j) => excluir('agency_jobs', j.id)}
          onApontar={(j) => { setForm({ job_id: j.id, data: new Date().toISOString().slice(0, 10) }); setEditId(null); setShowForm('timesheet') }}
          onAdd={() => { setForm({ status: 'nao_iniciada', prioridade: 'normal' }); setEditId(null); setShowForm('job') }}
        />
      )}

      {/* ─── TAB: JOBS (lista) ─── */}
      {tab === 'jobs' && (
        <JobsTabela
          jobs={jobs}
          clientes={clientes}
          responsaveis={responsaveis}
          onNovo={() => { setForm({ status: 'nao_iniciada', prioridade: 'normal' }); setEditId(null); setShowForm('job') }}
          onEditar={abrirEdicaoJob}
          onEtapas={abrirEtapas}
          onExcluir={(j) => excluir('agency_jobs', j.id)}
        />
      )}

      {/* ─── TAB: CALENDÁRIO ─── */}
      {tab === 'calendario' && (
        <CalendarView
          jobs={jobs}
          clientes={clientes}
          onEditar={abrirEdicaoJob}
          onAdd={() => { setForm({ status: 'nao_iniciada', prioridade: 'normal' }); setEditId(null); setShowForm('job') }}
        />
      )}

      {/* ─── TAB: LINHA DO TEMPO ─── */}
      {tab === 'timeline' && (
        <TimelineView
          jobs={jobs}
          clientes={clientes}
          onEditar={abrirEdicaoJob}
          onAdd={() => { setForm({ status: 'nao_iniciada', prioridade: 'normal' }); setEditId(null); setShowForm('job') }}
        />
      )}

      {/* ─── TAB: MAPA ─── */}
      {tab === 'mapa' && (
        <MapaView
          companyId={sel}
          jobs={jobs}
          clientes={clientes}
          onEditar={abrirEdicaoJob}
          onAdd={() => { setForm({ status: 'nao_iniciada', prioridade: 'normal' }); setEditId(null); setShowForm('job') }}
        />
      )}

      {/* ─── TAB: CLIENTES ─── */}
      {tab === 'clientes' && (
        <ClientesTabela
          clientes={clientes}
          contratos={contratos}
          grupos={grupos}
          campoDefs={campoDefs}
          campoValores={campoValores}
          onNovo={() => { setForm({ status: 'ativo', tipo_contrato: 'fee_mensal' }); setEditId(null); setShowForm('cliente') }}
          onEditar={(c) => {
            setForm({
              nome: c.nome, nome_fantasia: c.nome_fantasia, cnpj_cpf: c.cnpj_cpf,
              email: c.email, telefone: c.telefone, contato_principal: c.contato_principal,
              segmento: c.segmento, fee_mensal: c.fee_mensal, tipo_contrato: c.tipo_contrato,
              status: c.status, observacoes: c.observacoes, contrato_id: c.contrato_id,
              grupo_id: c.grupo_id,
            })
            setEditId(c.id); setShowForm('cliente')
          }}
          onExcluir={(c) => excluir('agency_clientes', c.id)}
        />
      )}

      {/* ─── TAB: TIMESHEET ─── */}
      {tab === 'timesheet' && (
        <TimesheetTabela
          timesheets={timesheets}
          jobs={jobs}
          responsaveis={responsaveis}
          onNovo={() => { setEditId(null); setForm({ data: new Date().toISOString().slice(0, 10) }); setShowForm('timesheet') }}
          onEditar={abrirEdicaoTimesheet}
          onExcluir={(t) => excluir('agency_timesheet', t.id)}
        />
      )}

      {/* ─── FORM modal: cliente ─── */}
      {showForm === 'cliente' && (
        <Modal titulo={editId ? 'Editar cliente' : 'Novo cliente'} onClose={() => { setShowForm(null); setEditId(null); setForm({}) }}>
          <div style={grid2}>
            <Field label="Razão Social *" v={form.nome} on={(v) => setForm({ ...form, nome: v })} />
            <Field label="Nome Fantasia" v={form.nome_fantasia} on={(v) => setForm({ ...form, nome_fantasia: v })} />
            <Field label="CNPJ/CPF" v={form.cnpj_cpf} on={(v) => setForm({ ...form, cnpj_cpf: v })} />
            <Field label="E-mail" v={form.email} on={(v) => setForm({ ...form, email: v })} />
            <Field label="Telefone" v={form.telefone} on={(v) => setForm({ ...form, telefone: v })} />
            <Field label="Contato principal" v={form.contato_principal} on={(v) => setForm({ ...form, contato_principal: v })} />
            <Field label="Segmento" v={form.segmento} on={(v) => setForm({ ...form, segmento: v })} />
            <Field label="Fee mensal (R$)" moeda v={form.fee_mensal} on={(v) => setForm({ ...form, fee_mensal: parseFloat(v) || 0 })} />
            <Select label="Tipo de contrato" v={(form.tipo_contrato as string) ?? 'fee_mensal'} on={(v) => setForm({ ...form, tipo_contrato: v })}
              opts={[['fee_mensal', 'Fee mensal'], ['projeto', 'Projeto'], ['avulso', 'Avulso']]} />
            <Select label="Status" v={(form.status as string) ?? 'ativo'} on={(v) => setForm({ ...form, status: v })}
              opts={[['ativo', 'Ativo'], ['inativo', 'Inativo'], ['prospect', 'Prospect']]} />
            <Select label="Grupo" ajuda="pm.cliente.grupo" v={(form.grupo_id as string) ?? ''} on={(v) => setForm({ ...form, grupo_id: v || null })}
              opts={[['', '— sem grupo —'], ...grupos.map((g) => [g.id, g.nome] as [string, string])]} />
            <Select label="Contrato GE vinculado" v={(form.contrato_id as string) ?? ''} on={(v) => setForm({ ...form, contrato_id: v || null })}
              opts={[['', '— nenhum —'], ...contratos.map((c) => [c.id, `${c.numero ?? c.id.slice(0, 8)}${c.nome ? ' · ' + c.nome : ''}${c.valor_mensal ? ' · ' + brl(c.valor_mensal) : ''}`] as [string, string])]} />
          </div>
          <Field label="Observações" v={form.observacoes} on={(v) => setForm({ ...form, observacoes: v })} multiline />
          {form.contrato_id ? (
            <p style={hintBox}>
              Este cliente está vinculado a um contrato recorrente da Gestão Empresarial. As cobranças são geradas pelo motor da GE — a P&M não duplica financeiro.
            </p>
          ) : null}
          {editId ? (
            <details style={{ marginTop: 16, border: `1px solid ${BORDA}`, borderRadius: 10, padding: '10px 12px', background: OFFWHITE }}>
              <summary style={{ cursor: 'pointer', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 700, color: DOURADO, display: 'flex', alignItems: 'center', gap: 6 }}>
                Marca <span style={{ fontWeight: 400, color: TEXTM }}>— kit da marca do cliente</span>
                <AjudaCampo chave="pm.marca.aba" rota="/dashboard/producao" />
              </summary>
              <MarcaDoCliente clienteId={editId} />
            </details>
          ) : (
            <p style={hintBox}>Salve o cliente para liberar a aba <b>Marca</b> (kit da marca: tom de voz, cores, fontes, termos e exemplos).</p>
          )}
          {editId ? (
            <details style={{ marginTop: 12, border: `1px solid ${BORDA}`, borderRadius: 10, padding: '10px 12px', background: OFFWHITE }}>
              <summary style={{ cursor: 'pointer', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 700, color: DOURADO, display: 'flex', alignItems: 'center', gap: 6 }}>
                Campos adicionais <span style={{ fontWeight: 400, color: TEXTM }}>— campos personalizados definidos em Configurações</span>
                <AjudaCampo chave="pm.cliente.campo_adicional" rota="/dashboard/producao" />
              </summary>
              <div style={{ marginTop: 10 }}><CamposDoCliente clienteId={editId} /></div>
            </details>
          ) : null}
          <div style={actions}>
            <button onClick={() => { setShowForm(null); setEditId(null); setForm({}) }} style={btnGhost}>Cancelar</button>
            <button onClick={saveCliente} style={btnPrimary}>{editId ? 'SALVAR' : 'CRIAR'}</button>
          </div>
        </Modal>
      )}

      {/* ─── FORM modal: job ─── */}
      {showForm === 'job' && (
        <Modal largo titulo={editId ? 'Editar job' : 'Novo job'} onClose={() => { setShowForm(null); setEditId(null); setForm({}); setMaisDetalhesJob(false) }}>
          {/* #12649 (também em Produção › Jobs): o job abre em tela maior; o fluxo completo (etapas, Alterar, aprovação,
              histórico) está no job da Pauta — um toque leva para lá. */}
          {editId && (
            <a href={`/dashboard/pm/pauta?job=${editId}`} data-testid="job-abrir-pauta" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginBottom: 10, fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, color: ESPRESSO, textDecoration: 'underline' }}>
              Abrir o job completo (etapas, Alterar e histórico)
            </a>
          )}
          {/* #144 (Pdois · CEO 01/10): ordem do SIGA — Cliente → Peça/tipo → Título (grande) → Prazo → Responsável → Briefing */}
          {/* chamado #14613: "Modelos salvos" no topo do Novo job — padrão do sistema + da minha empresa */}
          {!editId && sel && <JobModelos empresa={sel} onAplicar={aplicarModelo} versao={versaoModelos} />}
          {!editId && (
            <button type="button" onClick={() => setCopiar('')} data-testid="job-copiar-abrir" style={copiarBtn}>
              <span style={{ fontSize: 'var(--ps-fs-base, 16px)' }}>⧉</span>
              <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', textAlign: 'left' }}>
                <b style={{ fontSize: 'var(--ps-fs-sm, 14px)' }}>Copiar de um job pronto</b>
                <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, fontWeight: 400 }}>Busque um job parecido e aproveite briefing, peça e tarefas.</span>
              </span>
            </button>
          )}
          <div style={{ display: 'grid', gap: 10, marginBottom: 10 }}>
            {/* Bloco 1 (CEO 02/10): cliente do cadastro da empresa (erp_clientes), com busca por nome/CNPJ */}
            <ClienteBusca empresa={sel} testId="job-cliente"
              valorNome={(() => { const c = clientes.find((x) => x.id === form.cliente_id); return c ? (c.nome_fantasia || c.nome) : ((form.cliente_nome_tmp as string) ?? '') })()}
              onEscolher={(id, nome) => setForm((f) => {
                const next: Record<string, unknown> = { ...f, cliente_id: id, cliente_nome_tmp: nome }
                // req acfa5bf5 · herda Responsável e Contato do cadastro do cliente SÓ quando o campo está
                // vazio — nunca troca o que já foi escolhido. Fonte: agency_clientes do MESMO cliente do job
                // (provado em dado: 26008/26008 jobs referenciam agency_clientes). Front-only; editável.
                if (id) {
                  const cli = clientes.find((x) => x.id === id)
                  if (!f.responsavel_id && cli?.responsavel_id && responsaveis.some((u) => u.id === cli.responsavel_id)) {
                    next.responsavel_id = cli.responsavel_id
                    next.responsavel_nome = null
                  }
                  const contatoAtual = typeof f.contato === 'string' ? f.contato.trim() : ''
                  if (!contatoAtual && cli?.contato_principal?.trim()) next.contato = cli.contato_principal.trim()
                }
                return next
              })}
              onLimpar={() => setForm({ ...form, cliente_id: null, cliente_nome_tmp: '' })} />
            <Select label="Peça / tipo" testId="job-tipo" v={(form.tipo as string) ?? ''} on={(v) => setForm({ ...form, tipo: v || null })}
              opts={[['', '— que peça vai ser feita —'], ...TIPOS_PECA]} />
            {previaContratado && (
              <div data-testid="job-alerta-contratado" style={{ display: 'flex', alignItems: 'flex-start', gap: 8, background: AVISO_BG, border: `1px solid ${AVISO_BORDA}`, borderRadius: 10, padding: '9px 12px', color: YELLOW, fontSize: 'var(--ps-fs-xs, 12px)' }}>
                <AlertTriangle size={16} strokeWidth={1.75} aria-hidden style={{ color: 'var(--ps-amarelo)', flexShrink: 0, marginTop: 1 }} />
                <span style={{ flex: 1 }}>{previaContratado} <b>Você pode criar o job mesmo assim.</b></span>
                <AjudaCampo chave="pm.producao.alerta_contratado" />
              </div>
            )}
            <label style={lbl}>
              <span style={{ display: 'flex', alignItems: 'center' }}>Título *<AjudaCampo chave="pm.job.titulo" /></span>
              <textarea data-testid="job-titulo" rows={2} value={(form.titulo as string) ?? ''}
                onChange={(e) => setForm({ ...form, titulo: e.target.value.replace(/\s*\n\s*/g, ' ') })}
                placeholder="Ex.: Post Dia das Crianças — carrossel 3 cards"
                style={{ ...inp, fontSize: 'var(--ps-fs-sm, 14px)', resize: 'vertical' }} />
            </label>
            {dataNoTitulo((form.titulo as string) ?? '') && (
              <div data-testid="job-aviso-data-titulo" style={{ display: 'flex', alignItems: 'flex-start', gap: 8, background: AVISO_BG, border: `1px solid ${AVISO_BORDA}`, borderRadius: 10, padding: '8px 11px', color: YELLOW, fontSize: 'var(--ps-fs-xs, 12px)' }}>
                <AlertTriangle size={16} strokeWidth={1.75} aria-hidden style={{ color: 'var(--ps-amarelo)', flexShrink: 0, marginTop: 1 }} />
                <span style={{ flex: 1 }}>Parece que o título tem uma data (<b>{dataNoTitulo((form.titulo as string) ?? '')}</b>). Use o campo <b>Prazo</b> abaixo para a data entrar na agenda e nos avisos — o título fica só com o trabalho. <b>Você pode criar o job mesmo assim.</b></span>
              </div>
            )}
            {!editId && <JobsParecidos empresa={sel} titulo={(form.titulo as string) ?? ''} onAbrir={(id) => setCopiar(id)} />}
          </div>
          <div style={grid2}>
            <Field label="Prazo" type="date" testId="job-prazo" v={form.data_prazo} on={(v) => setForm({ ...form, data_prazo: v })} />
            <Select label="Responsável" ajuda="pm.job.responsavel" testId="job-responsavel" v={(form.responsavel_id as string) ?? ''} on={(v) => setForm({ ...form, responsavel_id: v || null, responsavel_nome: v ? null : (form.responsavel_nome ?? null) })}
              opts={[['', '—'], ...responsaveis.map((u) => [u.id, labelUsuario(u, responsaveis)] as [string, string])]} />
            {/* #12648: quem cuida da conta do cliente (atendimento), separado do responsável pela execução */}
            <Select label="Atendimento" ajuda="pm.job.atendimento" testId="job-atendimento" v={(form.atendimento_id as string) ?? ''} on={(v) => setForm({ ...form, atendimento_id: v || null })}
              opts={[['', '—'], ...atendOpts.map((u) => [u.id, u.nome] as [string, string])]} />
          </div>
          {/* req acfa5bf5 · Contato do cliente herdado (editável): pré-preenchido do cadastro do cliente
              quando vazio — evita redigitar o contato em cada job; nunca apaga o que você digitou. */}
          <Field label="Contato do cliente" ajuda="pm.job.contato" testId="job-contato" v={form.contato}
            on={(v) => setForm({ ...form, contato: v })} />
          {typeof form.contato === 'string' && form.contato.trim() && form.cliente_id ? (
            <span style={{ marginTop: -4, display: 'block', fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }} data-testid="job-contato-herdado">Herdado do cadastro do cliente — você pode trocar.</span>
          ) : null}
          {prazoAposPublicacao(form.status as string | undefined, form.data_prazo as string | undefined) && (
            <div data-testid="job-aviso-prazo-publicado" style={{ display: 'flex', alignItems: 'flex-start', gap: 8, background: AVISO_BG, border: `1px solid ${AVISO_BORDA}`, borderRadius: 10, padding: '8px 11px', color: YELLOW, fontSize: 'var(--ps-fs-xs, 12px)', marginTop: 8 }}>
              <AlertTriangle size={16} strokeWidth={1.75} aria-hidden style={{ color: 'var(--ps-amarelo)', flexShrink: 0, marginTop: 1 }} />
              <span style={{ flex: 1 }}>Este job está <b>Publicado</b>, mas o <b>Prazo</b> é uma data futura. Ajuste o prazo para a data real da entrega ou reveja o estágio. <b>Você pode salvar mesmo assim.</b></span>
            </div>
          )}
          {planejamentoSemFim(form.status as string | undefined, form.data_prazo as string | undefined) && (
            <div data-testid="job-aviso-sem-prazo" style={{ display: 'flex', alignItems: 'flex-start', gap: 8, background: AVISO_BG, border: `1px solid ${AVISO_BORDA}`, borderRadius: 10, padding: '8px 11px', color: YELLOW, fontSize: 'var(--ps-fs-xs, 12px)', marginTop: 8 }}>
              <AlertTriangle size={16} strokeWidth={1.75} aria-hidden style={{ color: 'var(--ps-amarelo)', flexShrink: 0, marginTop: 1 }} />
              <span style={{ flex: 1 }}>Este job está <b>sem prazo</b>: sem uma data de fim ele não entra na agenda nem nos avisos e tende a arrastar sem fechar. Defina um <b>Prazo</b> acima. <b>Você pode salvar mesmo assim.</b></span>
            </div>
          )}

          {/* BRIEFING — por último, área grande */}
          <div style={{ marginTop: 12 }}>
            {/* chamado #14617: job já salvo e sem briefing (veio do sistema anterior sem a coluna) — diz o porquê e o que fazer */}
            {editId && !form.briefing_id && !String(form.descricao ?? '').trim() && (
              <div data-testid="job-aviso-sem-briefing" style={{ display: 'flex', alignItems: 'flex-start', gap: 8, background: AVISO_BG, border: `1px solid ${AVISO_BORDA}`, borderRadius: 10, padding: '8px 11px', color: YELLOW, fontSize: 'var(--ps-fs-xs, 12px)', marginBottom: 8 }}>
                <AlertTriangle size={16} strokeWidth={1.75} aria-hidden style={{ color: 'var(--ps-amarelo)', flexShrink: 0, marginTop: 1 }} />
                <span style={{ flex: 1 }}><b>O briefing não veio do sistema anterior</b> — preencha aqui ou <a href="/dashboard/pm/importar-sistema-anterior" style={{ color: YELLOW, fontWeight: 600, textDecoration: 'underline' }}>reimporte a planilha</a> em “Completar jobs já importados”.</span>
              </div>
            )}
            <BriefingEditor value={(form.descricao as string) ?? ''} onChange={(v) => setForm({ ...form, descricao: v })} ajuda="pm.job.briefing" testid="job-briefing" linhas={8}
              placeholder="Descreva o job para quem vai executar: contexto, entregáveis e formatos, prazos e o que evitar…" />
          </div>

          {/* Briefing ligado (CEO 07/10 · Marciana): o briefing de onde o job nasceu, formatado e sempre o atual */}
          {editId && form.briefing_id ? <BriefingLigado briefingId={form.briefing_id as string} /> : null}

          {/* MAIS DETALHES — colapsado */}
          <button type="button" onClick={() => setMaisDetalhesJob(!maisDetalhesJob)} style={maisDetalhesBtn}>
            {maisDetalhesJob ? '▾' : '▸'} Mais detalhes
          </button>
          {maisDetalhesJob && (
            <>
            <div style={grid2}>
              {fees.length > 0 && (
                <Select label="Fee (contrato)" ajuda="pm.job.fee" testId="job-fee" v={(form.fee_id as string) ?? ''}
                  on={(v) => { const f = fees.find((x) => x.id === v); setForm({ ...form, fee_id: v || null, cliente_id: (v && f?.cliente_id) ? f.cliente_id : form.cliente_id }) }}
                  opts={[['', '— nenhum (job avulso) —'], ...fees.map((f) => [f.id, f.label] as [string, string])]} />
              )}
              {servicos.length > 0 && (
                <Select label="Serviço (catálogo)" v={(form.servico_id as string) ?? ''}
                  on={(v) => {
                    const s = servicos.find((x) => x.id === v)
                    if (!s) { setForm({ ...form, servico_id: null }); return }
                    setForm({
                      ...form, servico_id: s.id,
                      titulo: form.titulo || s.nome,
                      valor_job: form.valor_job || s.valor_base || 0,
                      horas_estimadas: form.horas_estimadas || s.horas_estimadas || 0,
                      responsavel_id: (form.responsavel_id as string) || s.responsavel_padrao_id || null,
                    })
                  }}
                  opts={[['', '— do catálogo (herda horas/responsável) —'], ...servicos.map((s) => [s.id, s.nome] as [string, string])]} />
              )}
              <Select label="Estágio" v={(form.status as string) ?? 'nao_iniciada'} on={(v) => setForm({ ...form, status: v })}
                opts={ESTAGIOS.map((e) => [e.v, e.l])} />
              <Select label="Prioridade" v={(form.prioridade as string) ?? 'normal'} on={(v) => setForm({ ...form, prioridade: v })}
                opts={Object.entries(PRIORIDADES).map(([k, p]) => [k, p.l])} />
              <Field label="Início" type="date" v={form.data_inicio} on={(v) => setForm({ ...form, data_inicio: v || null })} />
              <Field label="Responsável (sem login)" v={form.responsavel_nome as string | undefined}
                on={(v) => setForm({ ...form, responsavel_nome: v || null, responsavel_id: v ? null : (form.responsavel_id ?? null) })} />
              <Field label="Valor (R$)" moeda v={form.valor_job} on={(v) => setForm({ ...form, valor_job: parseFloat(v) || 0 })} />
              <Field label="Horas estimadas" decimal v={form.horas_estimadas} on={(v) => setForm({ ...form, horas_estimadas: parseFloat(v) || 0 })} />
              <Field label="% Comissão (preview)" decimal v={form.percentual_comissao} on={(v) => setForm({ ...form, percentual_comissao: v === '' ? null : parseFloat(v) })} />
            </div>
            {form.fee_id ? (
              <div data-testid="job-aviso-fee-planejamento" style={{ display: 'flex', alignItems: 'flex-start', gap: 8, background: AVISO_BG, border: `1px solid ${AVISO_BORDA}`, borderRadius: 10, padding: '9px 12px', color: YELLOW, fontSize: 'var(--ps-fs-xs, 12px)', marginTop: 8 }}>
                <AlertTriangle size={16} strokeWidth={1.75} aria-hidden style={{ color: 'var(--ps-amarelo)', flexShrink: 0, marginTop: 1 }} />
                <span style={{ flex: 1 }}>O <b>job de um fee nasce do Planejamento do mês</b>: gere o mês a partir do fee em <a href="/dashboard/pm/planejamento" style={{ color: YELLOW, fontWeight: 600, textDecoration: 'underline' }}>Planejamento</a> e use <b>Gerar job</b> em cada post — assim ele conta contra o escopo contratado. <b>Você pode criar o job avulso mesmo assim.</b></span>
              </div>
            ) : null}
            </>
          )}
          {(form.valor_job && form.percentual_comissao) ? (
            <p style={hintBox}>
              Comissão calculada (preview): <b>{brl(Number(form.valor_job) * Number(form.percentual_comissao) / 100)}</b>.
              Quando o job for marcado como <b>publicado</b>, a comissão será lançada em <b>Contas a Pagar</b> da GE (em PR futuro — sem gravação automática nesta versão).
            </p>
          ) : null}
          {/* chamado #14613: o job do formulário vira modelo da empresa (peça, título e briefing; sem cliente/prazo/responsável) */}
          {sel && (
            <div style={{ marginTop: 12 }}>
              <SalvarModeloJob empresa={sel}
                conteudo={{ tipo: (form.tipo as string) || null, titulo: (form.titulo as string) || null, descricao: (form.descricao as string) || null }}
                onSalvo={(msg) => { setToast(msg); setVersaoModelos((v) => v + 1) }} />
            </div>
          )}
          <div style={actions}>
            <button onClick={() => { setShowForm(null); setEditId(null); setForm({}); setMaisDetalhesJob(false) }} style={btnGhost}>Cancelar</button>
            <button onClick={saveJob} style={btnPrimary}>{editId ? 'SALVAR' : 'CRIAR'}</button>
          </div>
        </Modal>
      )}

      {/* ─── FORM modal: timesheet ─── */}
      {showForm === 'timesheet' && (
        <Modal titulo={editId ? 'Editar horas' : 'Registrar horas'} onClose={() => { setShowForm(null); setEditId(null); setForm({}) }}>
          <div style={grid2}>
            <Select label="Job *" ajuda="pm.timesheet.job" v={(form.job_id as string) ?? ''} on={(v) => setForm({ ...form, job_id: v || null })}
              opts={[['', '— selecionar —'], ...jobs
                .filter((j) => !['concluida', 'publicado', 'cancelado'].includes(j.status))
                .map((j) => [j.id, j.titulo] as [string, string])]} />
            <Field label="Data *" ajuda="pm.timesheet.data" type="date" v={form.data} on={(v) => setForm({ ...form, data: v })} />
            <Field label="Horas *" ajuda="pm.timesheet.horas" decimal v={form.horas} on={(v) => setForm({ ...form, horas: parseFloat(v) || 0 })} />
            <Select label="Atividade" ajuda="pm.timesheet.atividade" v={(form.tipo_atividade as string) ?? ''} on={(v) => setForm({ ...form, tipo_atividade: v || null })}
              opts={[['', '— tipo —'], ['criacao', 'Criação'], ['atendimento', 'Atendimento'],
                ['producao', 'Produção'], ['edicao', 'Edição'], ['revisao', 'Revisão'],
                ['reuniao', 'Reunião'], ['planejamento', 'Planejamento']]} />
          </div>
          <Field label="Descrição" ajuda="pm.timesheet.descricao" v={form.descricao} on={(v) => setForm({ ...form, descricao: v })} />
          <div style={actions}>
            <button onClick={() => { setShowForm(null); setEditId(null); setForm({}) }} style={btnGhost}>Cancelar</button>
            <button onClick={saveTimesheet} style={btnPrimary}>{editId ? 'SALVAR' : 'REGISTRAR'}</button>
          </div>
        </Modal>
      )}

      {/* ─── Painel: ETAPAS do job ─── */}
      {jobEtapas && (
        <Modal titulo={`Etapas · ${jobEtapas.titulo}`} onClose={() => { setJobEtapas(null); setEtapas([]) }}>
          <div style={{ marginBottom: 8, fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>
            Estágio do job: <span style={{ ...etapaChip, background: estagioCfg(jobEtapas.status).bg, color: estagioCfg(jobEtapas.status).fg }}>{estagioCfg(jobEtapas.status).l}</span>
            {etapas.length > 0 && <span style={{ marginLeft: 8 }}>· {etapas.filter((e) => e.status === 'concluida').length}/{etapas.length} concluídas</span>}
          </div>

          {etapasLoading ? (
            <div style={{ padding: 20, textAlign: 'center', color: TEXTM }}>Carregando etapas…</div>
          ) : etapas.length === 0 ? (
            <div style={{ ...hintBox, textAlign: 'center' }}>Nenhuma etapa ainda. Adicione a primeira abaixo.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {etapas.map((t, i) => {
                const cfg = etapaStatusCfg(t.status)
                const resp = responsaveis.find((u) => u.id === t.responsavel_id)
                const prazoDias = t.data_prazo ? Math.ceil((new Date(t.data_prazo).getTime() - Date.now()) / 86400000) : null
                const busy = etapaBusy === t.id
                return (
                  <div key={t.id} style={etapaRow}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <button onClick={() => moverEtapaOrdem(t, -1)} disabled={i === 0 || busy} style={{ ...ordBtn, opacity: i === 0 ? 0.3 : 1 }} aria-label="Subir">▲</button>
                      <button onClick={() => moverEtapaOrdem(t, 1)} disabled={i === etapas.length - 1 || busy} style={{ ...ordBtn, opacity: i === etapas.length - 1 ? 0.3 : 1 }} aria-label="Descer">▼</button>
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600, color: ESPRESSO, fontSize: 'var(--ps-fs-sm, 14px)', textDecoration: t.status === 'concluida' ? 'line-through' : 'none' }}>{i + 1}. {t.titulo}</div>
                      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 3, fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>
                        <span>{resp ? labelUsuario(resp, responsaveis) : '— sem responsável'}</span>
                        {t.data_prazo && <span style={{ color: prazoDias !== null && prazoDias < 0 && t.status !== 'concluida' ? RED : prazoDias !== null && prazoDias <= 3 && t.status !== 'concluida' ? YELLOW : TEXTM }}>
                          {t.status === 'concluida' ? `prazo ${t.data_prazo}` : prazoDias! < 0 ? `${Math.abs(prazoDias!)}d atrasada` : prazoDias === 0 ? 'vence hoje' : `${prazoDias}d`}
                        </span>}
                        {(t.horas_estimadas ?? 0) > 0 && <span>{t.horas_estimadas}h est.</span>}
                      </div>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-end' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <select value={t.status} onChange={(e) => mudarStatusEtapa(t, e.target.value)} disabled={busy}
                          aria-label="Status da etapa" style={{ ...moverSel, width: 120, background: cfg.bg, color: cfg.fg, fontWeight: 600 }}>
                          {ETAPA_STATUS.map((s) => <option key={s.v} value={s.v}>{s.l}</option>)}
                        </select>
                        <AjudaCampo chave="pm.producao.etapa_status" rota="/dashboard/producao" />
                      </span>
                      <button onClick={() => excluirEtapa(t)} disabled={busy} style={{ ...btnDanger, minHeight: 28, padding: '2px 8px' }}>excluir</button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {/* Adicionar etapa */}
          <div style={{ marginTop: 14, borderTop: `1px solid ${BORDA}`, paddingTop: 12 }}>
            <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: ESPRESSO, marginBottom: 6 }}>+ Adicionar etapa</div>
            <div style={grid2}>
              <Field label="Título da etapa *" v={novaEtapa.titulo} on={(v) => setNovaEtapa({ ...novaEtapa, titulo: v })} />
              <Select label="Responsável" v={novaEtapa.responsavel_id} on={(v) => setNovaEtapa({ ...novaEtapa, responsavel_id: v })}
                opts={[['', '—'], ...responsaveis.map((u) => [u.id, labelUsuario(u, responsaveis)] as [string, string])]} />
              <Field label="Prazo" type="date" v={novaEtapa.data_prazo} on={(v) => setNovaEtapa({ ...novaEtapa, data_prazo: v })} />
              <Field label="Horas estimadas" decimal v={novaEtapa.horas_estimadas} on={(v) => setNovaEtapa({ ...novaEtapa, horas_estimadas: v })} />
            </div>
            <div style={actions}>
              <button onClick={addEtapa} disabled={etapaBusy === 'nova'} style={btnPrimary}>{etapaBusy === 'nova' ? 'Adicionando…' : 'Adicionar etapa'}</button>
            </div>
          </div>
        </Modal>
      )}

      {copiar !== null && sel && (
        <CopiarJob empresa={sel} jobInicial={copiar || null} responsaveis={responsaveis}
          onFechar={() => setCopiar(null)} onCopiado={(r) => { void aposCopiar(r) }} />
      )}

      {excluirAlvo && (
        <Modal titulo="Excluir registro?" onClose={() => { if (!excluindo) setExcluirAlvo(null) }}>
          <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM, margin: '0 0 4px', lineHeight: 1.5 }}>
            Tem certeza que quer excluir {EXCLUIR_ROTULO[excluirAlvo.table] ?? 'este registro'}?
          </p>
          <p style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTD, margin: 0, lineHeight: 1.5 }}>
            A exclusão fica registrada (rastreável) e pode ser auditada depois.
          </p>
          <div style={actions}>
            <button type="button" onClick={() => setExcluirAlvo(null)} disabled={excluindo} style={btnGhost}>Cancelar</button>
            <button type="button" onClick={() => void confirmarExcluir()} disabled={excluindo} style={btnDanger}>{excluindo ? 'Excluindo…' : 'Excluir'}</button>
          </div>
        </Modal>
      )}

      {excluirEtapaAlvo && (
        <Modal titulo="Excluir etapa?" onClose={() => { if (!excluindo) setExcluirEtapaAlvo(null) }}>
          <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM, margin: '0 0 4px', lineHeight: 1.5 }}>
            Tem certeza que quer excluir a etapa <b style={{ color: ESPRESSO }}>{excluirEtapaAlvo.titulo || 'sem título'}</b>?
          </p>
          <p style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTD, margin: 0, lineHeight: 1.5 }}>
            A exclusão fica registrada (rastreável) e pode ser auditada depois.
          </p>
          <div style={actions}>
            <button type="button" onClick={() => setExcluirEtapaAlvo(null)} disabled={excluindo} style={btnGhost}>Cancelar</button>
            <button type="button" onClick={() => void confirmarExcluirEtapa()} disabled={excluindo} style={btnDanger}>{excluindo ? 'Excluindo…' : 'Excluir'}</button>
          </div>
        </Modal>
      )}

      {toast && <div style={toastStyle}>{toast}</div>}
    </PaginaPremium>
  )
}

// ─────────────────────────────────────────────────────────────
function KanbanBoard({
  jobs, clientes, dragId, hoverCol, movendoId,
  onDragStart, onDragOver, onDragLeave, onDrop, onMover, onEtapas, onAdd, onEditar, onExcluir, onApontar,
}: {
  jobs: Job[]; clientes: Cliente[]; dragId: string | null; hoverCol: string | null; movendoId: string | null
  onDragStart: (e: DragEvent<HTMLDivElement>, id: string) => void
  onDragOver: (e: DragEvent<HTMLDivElement>, etapa: string) => void
  onDragLeave: (etapa: string) => void
  onDrop: (e: DragEvent<HTMLDivElement>, etapa: string) => void
  onMover: (id: string, novo: string, atual: string | null) => void
  onEtapas: (job: Job) => void
  onAdd: () => void
  onEditar: (job: Job) => void
  onExcluir: (job: Job) => void
  onApontar: (job: Job) => void
}) {
  const cliNome = (id: string) => {
    const c = clientes.find((x) => x.id === id)
    return c?.nome_fantasia || c?.nome || null
  }
  // RD-98 p1: nenhum job real pode sumir do board. Jobs com status fora dos 5 estágios
  // oficiais (ex.: 'aguardando', legado) não apareciam em nenhuma coluna. Mostramos uma
  // coluna extra para esses status; ela NÃO é destino de arraste (fn_pm_job_mover_status
  // só aceita os 5 oficiais), mas o seletor do card deixa mover o job para um estágio válido.
  const ESTAGIO_VS = ESTAGIOS.map((e) => e.v)
  // req 4b99c6da · vocabulário único: a coluna extra (status fora dos 5 estágios do board, ex.: 'aguardando' ou
  // legado) exibia o status CRU ('aguardando', 'enviada'…). Agora o rótulo sai do statusPm() — a MESMA fonte
  // canônica usada no selo da lista de Jobs, Briefings e Propostas — para a situação ter um único nome em toda a P&M.
  const extras = Array.from(new Set(jobs.map((j) => j.status)))
    .filter((s) => !!s && s !== 'cancelado' && !ESTAGIO_VS.includes(s))
  const colunasExtra = extras.map((s) => ({ v: s, l: etapaJobPm(s).etapa === 'sem_etapa' ? s : etapaJobPm(s).rotulo, bg: TINTA_EXTRA, fg: ESPRESSO, extra: true }))
  const colunas: { v: string; l: string; bg: string; fg: string; extra?: boolean }[] = [...colunasExtra, ...ESTAGIOS]
  return (
    <div>
      <div className="flex items-center justify-between mb-3 gap-2 flex-wrap">
        <span className="text-sm" style={{ color: TEXTM, display: 'inline-flex', alignItems: 'center', gap: 4 }}>Arraste o card entre colunas pra mudar o estágio.<AjudaCampo chave="pm.jobs.kanban_estagios" /></span>
        <button onClick={onAdd} style={btnPrimary}>+ Novo job</button>
      </div>
      <div style={boardWrap}>
        <div style={board}>
          {colunas.map((et) => {
            const cards = jobs.filter((j) => j.status === et.v)
            // RD-38: valor_job é numeric (string via PostgREST) — Number() evita concatenar texto no total da coluna
            const valor = cards.reduce((s, j) => s + Number(j.valor_job ?? 0), 0)
            const hover = hoverCol === et.v
            return (
              <div
                key={et.v}
                style={{ ...col, ...(hover ? colHover : {}) }}
                onDragOver={et.extra ? undefined : (e) => onDragOver(e, et.v)}
                onDragLeave={et.extra ? undefined : () => onDragLeave(et.v)}
                onDrop={et.extra ? undefined : (e) => onDrop(e, et.v)}
              >
                <div style={colHead}>
                  <span style={{ ...etapaChip, background: et.bg, color: et.fg }}>{et.l}</span>
                  <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>{cards.length}</span>
                </div>
                <div style={colSub}>{brl(valor)}</div>
                <div style={colList}>
                  {cards.length === 0 ? (
                    <div style={emptyHint}>—</div>
                  ) : cards.map((j) => {
                    const comissao = j.valor_job && j.percentual_comissao
                      ? (j.valor_job * Number(j.percentual_comissao)) / 100
                      : 0
                    const prazoDias = j.data_prazo
                      ? Math.ceil((new Date(j.data_prazo).getTime() - Date.now()) / 86400000)
                      : null
                    return (
                      <div
                        key={j.id}
                        draggable
                        onDragStart={(e) => onDragStart(e, j.id)}
                        style={{
                          ...kanbanCard,
                          opacity: movendoId === j.id ? 0.55 : (dragId === j.id ? 0.6 : 1),
                          cursor: movendoId === j.id ? 'wait' : 'grab',
                        }}
                      >
                        <div style={{ fontWeight: 600, color: ESPRESSO, fontSize: 'var(--ps-fs-sm, 14px)' }}>{j.titulo}</div>
                        {j.cliente_id && cliNome(j.cliente_id) && (
                          <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginTop: 2 }}>{cliNome(j.cliente_id)}</div>
                        )}
                        {previewBriefing(j.descricao) && (
                          <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTD, marginTop: 4, lineHeight: 1.35 }}>{previewBriefing(j.descricao)}</div>
                        )}
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6, gap: 6 }}>
                          <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 700, color: DOURADO }}>{brl(j.valor_job ?? 0)}</span>
                          {prazoDias !== null && (
                            <span style={{
                              fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 600,
                              color: prazoDias < 0 ? RED : prazoDias <= 3 ? YELLOW : TEXTM,
                            }}>
                              {prazoDias < 0 ? `${Math.abs(prazoDias)}d atrasado` : prazoDias === 0 ? 'Hoje' : `${prazoDias}d`}
                            </span>
                          )}
                        </div>
                        {comissao > 0 && (
                          <div style={{ marginTop: 4, fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>
                            Comissão: <b style={{ color: ESPRESSO }}>{brl(comissao)}</b>
                          </div>
                        )}
                        {/* Fallback touch */}
                        <div onClick={(e) => e.stopPropagation()} style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            <select
                              value={et.v}
                              onChange={(e) => onMover(j.id, e.target.value, et.v)}
                              disabled={movendoId === j.id}
                              aria-label="Mover para outro estágio"
                              style={{ ...moverSel, flex: 1 }}
                            >
                              {et.extra && (
                                <option value={et.v} disabled>· {et.l} (atual)</option>
                              )}
                              {ESTAGIOS.map((d) => (
                                <option key={d.v} value={d.v}>
                                  {d.v === et.v ? `· ${d.l} (atual)` : `↳ ${d.l}`}
                                </option>
                              ))}
                            </select>
                            <AjudaCampo chave="pm.producao.mover_estagio" rota="/dashboard/producao" />
                          </span>
                          {/* req 0377bab7: 1 ação principal à vista (Apontar hora em 1 toque); o resto no "⋯" */}
                          <button onClick={() => onApontar(j)} style={apontarBtn} data-testid="job-apontar-hora">
                            <Clock size={14} aria-hidden /> Apontar hora
                          </button>
                          <details style={{ width: '100%' }}>
                            <summary style={maisSummary} aria-label={`Mais ações do job ${j.titulo}`}>
                              <MoreHorizontal size={16} aria-hidden /> Mais
                            </summary>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                              <button onClick={() => onEtapas(j)} style={etapasBtn}>Etapas do job</button>
                              <div style={{ display: 'flex', gap: 6 }}>
                                <button onClick={() => onEditar(j)} style={{ ...btnSec, flex: 1, minHeight: 36 }}>Editar</button>
                                <button onClick={() => onExcluir(j)} style={{ ...btnDanger, minHeight: 36 }} aria-label={`Excluir job ${j.titulo}`}>Excluir</button>
                              </div>
                            </div>
                          </details>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────
// Calendário dos jobs (tela 10 · go-live P&M): a MESMA base de jobs (agency_jobs) vista por data de prazo.
// Front-only — não lê nada novo do banco, só reorganiza os jobs que o kanban/lista já carregam.
// Jobs sem prazo não somem (RD-98 p1): ficam numa lista "Sem prazo" com atalho pra abrir e dar o prazo.
function CalendarView({
  jobs, clientes, onEditar, onAdd,
}: {
  jobs: Job[]; clientes: Cliente[]
  onEditar: (job: Job) => void
  onAdd: () => void
}) {
  const cliNome = (id: string) => {
    const c = clientes.find((x) => x.id === id)
    return c?.nome_fantasia || c?.nome || null
  }
  const hoje = new Date()
  const [ref, setRef] = useState(() => new Date(hoje.getFullYear(), hoje.getMonth(), 1))
  const ano = ref.getFullYear()
  const mes = ref.getMonth()

  // data_prazo chega como 'YYYY-MM-DD' (date): comparo por string de DIA para não escorregar de fuso.
  const diaStr = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const soDia = (iso: string | null | undefined) => (iso || '').slice(0, 10)
  const hojeStr = diaStr(hoje)

  const porDia = new Map<string, Job[]>()
  const semPrazo: Job[] = []
  for (const j of jobs) {
    if (j.status === 'cancelado') continue
    const d = soDia(j.data_prazo)
    if (!d) { semPrazo.push(j); continue }
    if (!porDia.has(d)) porDia.set(d, [])
    porDia.get(d)!.push(j)
  }

  // Grade: domingo da semana do dia 1 + 42 células (6 semanas cobrem qualquer mês).
  const primeiro = new Date(ano, mes, 1)
  const inicioGrade = new Date(ano, mes, 1 - primeiro.getDay())
  const celulas: Date[] = Array.from({ length: 42 }, (_, i) =>
    new Date(inicioGrade.getFullYear(), inicioGrade.getMonth(), inicioGrade.getDate() + i))

  const nomeMes = ref.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })
  const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
  const prefixoMes = `${ano}-${String(mes + 1).padStart(2, '0')}`
  const jobsNoMes = jobs.filter((j) => j.status !== 'cancelado' && soDia(j.data_prazo).startsWith(prefixoMes))

  return (
    <div>
      {/* Toolbar: navegação de mês + novo job */}
      <div style={calToolbar}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button onClick={() => setRef(new Date(ano, mes - 1, 1))} style={calNavBtn} aria-label="Mês anterior">‹</button>
          <span style={{ fontWeight: 700, color: ESPRESSO, fontSize: 'var(--ps-fs-sm, 14px)', textTransform: 'capitalize', minWidth: 140, textAlign: 'center' }}>{nomeMes}</span>
          <button onClick={() => setRef(new Date(ano, mes + 1, 1))} style={calNavBtn} aria-label="Próximo mês">›</button>
          <button onClick={() => setRef(new Date(hoje.getFullYear(), hoje.getMonth(), 1))} style={{ ...btnSec, minHeight: 36 }}>Hoje</button>
          <span style={{ display: 'inline-flex', alignItems: 'center', color: TEXTM, fontSize: 'var(--ps-fs-xs, 12px)', gap: 4 }}>
            Jobs pela data de prazo.<AjudaCampo chave="pm.jobs.abas" />
          </span>
        </div>
        <button onClick={onAdd} style={btnPrimary}>+ Novo job</button>
      </div>

      {jobsNoMes.length === 0 && (
        <div style={{ ...hintBox, marginBottom: 12 }}>
          Nenhum job com prazo em <b style={{ textTransform: 'capitalize' }}>{nomeMes}</b>. Use ‹ › para ver outros meses{semPrazo.length > 0 ? ' ou dê um prazo aos jobs da lista “Sem prazo” abaixo' : ' ou crie um job com prazo'}.
        </div>
      )}

      {/* Grade do mês — rola na horizontal no celular (mesmo padrão do Kanban) */}
      <div style={boardWrap}>
        <div style={calGrade}>
          {DIAS.map((d) => <div key={d} style={calCabDia}>{d}</div>)}
          {celulas.map((d) => {
            const k = diaStr(d)
            const noMes = d.getMonth() === mes
            const ehHoje = k === hojeStr
            const doDia = porDia.get(k) ?? []
            return (
              <div key={k} style={{ ...calCel, opacity: noMes ? 1 : 0.4, ...(ehHoje ? calCelHoje : {}) }}>
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 2 }}>
                  <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: ehHoje ? 700 : 500, color: ehHoje ? DOURADO : TEXTM }}>{d.getDate()}</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                  {doDia.map((j) => {
                    const cfg = estagioCfg(j.status)
                    const atrasado = k < hojeStr && !['concluida', 'publicado'].includes(j.status)
                    return (
                      <button
                        key={j.id}
                        onClick={() => onEditar(j)}
                        title={`${j.titulo}${cliNome(j.cliente_id) ? ' · ' + cliNome(j.cliente_id) : ''}${atrasado ? ' (atrasado)' : ''} — abrir`}
                        style={{ ...calChip, background: cfg.bg, color: cfg.fg, border: `1px solid ${atrasado ? PERIGO_BORDA : 'transparent'}` }}
                      >
                        <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{j.titulo}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* RD-98 p1: job real não pode sumir — os sem prazo ficam aqui, com atalho pra abrir e dar o prazo */}
      {semPrazo.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: ESPRESSO, marginBottom: 6 }}>Sem prazo ({semPrazo.length}) — abra para dar uma data e entrar no calendário</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {semPrazo.map((j) => {
              const cfg = estagioCfg(j.status)
              return (
                <button
                  key={j.id}
                  onClick={() => onEditar(j)}
                  style={{ ...calChip, maxWidth: 240, background: cfg.bg, color: cfg.fg, border: '1px solid transparent' }}
                  title={`${j.titulo} — defina o prazo`}
                >
                  <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{j.titulo}{cliNome(j.cliente_id) ? ` · ${cliNome(j.cliente_id)}` : ''}</span>
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────
// Linha do tempo (tela 10 · go-live P&M): a MESMA base de jobs (agency_jobs) vista como barras no mês,
// do início ao prazo (data_inicio..data_prazo). Front-only — não lê nada novo do banco, só reorganiza os
// jobs que o kanban/lista já carregam. Complementa o Calendário (que mostra o prazo num dia): aqui vê-se a
// DURAÇÃO de cada job e a sobreposição entre eles ao longo do mês.
// RD-98 p1: job real não some — job sem prazo fica numa lista "Sem prazo" com atalho pra abrir e dar a data.
function TimelineView({
  jobs, clientes, onEditar, onAdd,
}: {
  jobs: Job[]; clientes: Cliente[]
  onEditar: (job: Job) => void
  onAdd: () => void
}) {
  const cliNome = (id: string) => {
    const c = clientes.find((x) => x.id === id)
    return c?.nome_fantasia || c?.nome || null
  }
  const hoje = new Date()
  const [ref, setRef] = useState(() => new Date(hoje.getFullYear(), hoje.getMonth(), 1))
  const ano = ref.getFullYear()
  const mes = ref.getMonth()

  // Datas chegam como 'YYYY-MM-DD'; comparo por string de DIA para não escorregar de fuso.
  const diaStr = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const soDia = (iso: string | null | undefined) => (iso || '').slice(0, 10)
  const hojeStr = diaStr(hoje)

  const diasNoMes = new Date(ano, mes + 1, 0).getDate()
  const mesIni = diaStr(new Date(ano, mes, 1))
  const mesFim = diaStr(new Date(ano, mes, diasNoMes))
  // posição (0..diasNoMes) de uma data-dia; fora do mês, fixa na borda
  const posDoDia = (d: string) => {
    if (d < mesIni) return 0
    if (d > mesFim) return diasNoMes
    return Number(d.slice(8, 10)) - 1
  }

  // Jobs que cruzam o mês (início ≤ fim-do-mês e prazo ≥ início-do-mês). Sem início = barra de 1 dia no prazo.
  const semPrazo: Job[] = []
  const noMes = jobs
    .filter((j) => j.status !== 'cancelado')
    .flatMap((j) => {
      const prazo = soDia(j.data_prazo)
      if (!prazo) { semPrazo.push(j); return [] }
      const inicio = soDia(j.data_inicio) || prazo
      const ini = inicio <= prazo ? inicio : prazo // defensivo: início não passa do prazo
      if (ini > mesFim || prazo < mesIni) return []
      return [{ job: j, ini, prazo }]
    })
    .sort((a, b) => (a.ini < b.ini ? -1 : a.ini > b.ini ? 1 : 0))

  const nomeMes = ref.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })
  const ticks = Array.from({ length: diasNoMes }, (_, i) => i + 1)
  const posHoje = hojeStr >= mesIni && hojeStr <= mesFim ? posDoDia(hojeStr) : null

  return (
    <div>
      {/* Toolbar: navegação de mês + novo job (mesmo padrão do Calendário) */}
      <div style={calToolbar}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button onClick={() => setRef(new Date(ano, mes - 1, 1))} style={calNavBtn} aria-label="Mês anterior">‹</button>
          <span style={{ fontWeight: 700, color: ESPRESSO, fontSize: 'var(--ps-fs-sm, 14px)', textTransform: 'capitalize', minWidth: 140, textAlign: 'center' }}>{nomeMes}</span>
          <button onClick={() => setRef(new Date(ano, mes + 1, 1))} style={calNavBtn} aria-label="Próximo mês">›</button>
          <button onClick={() => setRef(new Date(hoje.getFullYear(), hoje.getMonth(), 1))} style={{ ...btnSec, minHeight: 36 }}>Hoje</button>
          <span style={{ display: 'inline-flex', alignItems: 'center', color: TEXTM, fontSize: 'var(--ps-fs-xs, 12px)', gap: 4 }}>
            Jobs do início ao prazo.<AjudaCampo chave="pm.jobs.abas" />
          </span>
        </div>
        <button onClick={onAdd} style={btnPrimary}>+ Novo job</button>
      </div>

      {noMes.length === 0 && (
        <div style={{ ...hintBox, marginBottom: 12 }}>
          Nenhum job em <b style={{ textTransform: 'capitalize' }}>{nomeMes}</b>. Use ‹ › para ver outros meses{semPrazo.length > 0 ? ' ou dê um prazo aos jobs da lista “Sem prazo” abaixo' : ' ou crie um job com início e prazo'}.
        </div>
      )}

      {/* Gráfico — rola na horizontal no celular (mesmo padrão do Kanban/Calendário) */}
      {noMes.length > 0 && (
        <div style={boardWrap}>
          <div style={tlGrade}>
            {/* cabeçalho: dias do mês */}
            <div style={tlCantoCab}>Job</div>
            <div style={tlEixo}>
              {ticks.map((d) => (
                <div key={d} style={{ ...tlTick, ...(posDoDia(diaStr(new Date(ano, mes, d))) === posHoje ? tlTickHoje : {}) }}>{d}</div>
              ))}
            </div>
            {/* linhas: 1 job por linha */}
            {noMes.map(({ job, ini, prazo }) => {
              const cfg = estagioCfg(job.status)
              const atrasado = prazo < hojeStr && !['concluida', 'publicado'].includes(job.status)
              const left = (posDoDia(ini) / diasNoMes) * 100
              const width = Math.max(((posDoDia(prazo) - posDoDia(ini) + 1) / diasNoMes) * 100, 100 / diasNoMes)
              const cli = cliNome(job.cliente_id)
              return (
                <React.Fragment key={job.id}>
                  <button onClick={() => onEditar(job)} style={tlRotulo} title={`${job.titulo}${cli ? ' · ' + cli : ''} — abrir`}>
                    <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{job.titulo}</span>
                    {cli && <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: TEXTM, fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 500 }}>{cli}</span>}
                  </button>
                  <div style={tlTrilha}>
                    {posHoje !== null && <div style={{ ...tlHojeLinha, left: `calc(${(posHoje / diasNoMes) * 100}% + ${(0.5 / diasNoMes) * 100}%)` }} aria-hidden />}
                    <button
                      onClick={() => onEditar(job)}
                      title={`${job.titulo}${cli ? ' · ' + cli : ''} — ${ini === prazo ? 'prazo ' + ini.slice(8, 10) + '/' + ini.slice(5, 7) : ini.slice(8, 10) + '/' + ini.slice(5, 7) + ' → ' + prazo.slice(8, 10) + '/' + prazo.slice(5, 7)}${atrasado ? ' (atrasado)' : ''} — abrir`}
                      style={{ ...tlBarra, left: `${left}%`, width: `${width}%`, background: cfg.bg, color: cfg.fg, border: `1px solid ${atrasado ? PERIGO_BORDA : 'transparent'}` }}
                    >
                      <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{estagioCfg(job.status).l}</span>
                    </button>
                  </div>
                </React.Fragment>
              )
            })}
          </div>
        </div>
      )}

      {/* RD-98 p1: job real não pode sumir — os sem prazo ficam aqui, com atalho pra abrir e dar a data */}
      {semPrazo.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: ESPRESSO, marginBottom: 6 }}>Sem prazo ({semPrazo.length}) — abra para dar início e prazo e entrar na linha do tempo</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {semPrazo.map((j) => {
              const cfg = estagioCfg(j.status)
              return (
                <button
                  key={j.id}
                  onClick={() => onEditar(j)}
                  style={{ ...calChip, maxWidth: 240, background: cfg.bg, color: cfg.fg, border: '1px solid transparent' }}
                  title={`${j.titulo} — defina início e prazo`}
                >
                  <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{j.titulo}{cliNome(j.cliente_id) ? ` · ${cliNome(j.cliente_id)}` : ''}</span>
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

// Mapa (tela 10): mostra os jobs por endereço. Hoje agency_jobs/agency_clientes não têm
// coluna de local, então todo job cai no estado vazio honesto (RD-38/RD-98: sem mapa falso) e
// a lista de jobs — na mesma base das outras abas — segue à mão, agrupada por cliente.
function MapaView({
  companyId, jobs, clientes, onEditar, onAdd,
}: {
  companyId: string | null
  jobs: Job[]; clientes: Cliente[]
  onEditar: (job: Job) => void
  onAdd: () => void
}) {
  // Mapa de verdade (tela 10 · req 4c4fbbab): posiciona cada job pela cidade/UF do CADASTRO ÚNICO do cliente
  // (public.erp_clientes), lida por fn_pm_jobs_mapa (uma chamada, só leitura; o P&M não copia endereço). Jobs cujo
  // cliente ainda não tem cidade/UF caem no grupo "Sem local" com o próximo passo (cadastrar o endereço do cliente).
  const [local, setLocal] = useState<Record<string, { cidade: string | null; uf: string | null }>>({})
  const [carregando, setCarregando] = useState(false)
  useEffect(() => {
    let vivo = true
    if (!companyId) { setLocal({}); return }
    setCarregando(true)
    void supabase.rpc('fn_pm_jobs_mapa', { p_company_id: companyId }).then(({ data }) => {
      if (!vivo) return
      const rows = (data ?? []) as { job_id: string; cidade: string | null; uf: string | null }[]
      setLocal(Object.fromEntries(rows.map((r) => [r.job_id, { cidade: r.cidade, uf: r.uf }])))
      setCarregando(false)
    })
    return () => { vivo = false }
  }, [companyId])

  const cliNome = (id: string) => {
    const c = clientes.find((x) => x.id === id)
    return c?.nome_fantasia || c?.nome || 'Sem cliente'
  }
  const SEM_LOCAL = 'Sem local'
  const localKey = (j: Job): string => {
    const l = local[j.id]
    if (!l || (!l.cidade && !l.uf)) return SEM_LOCAL
    if (l.cidade && l.uf) return `${l.cidade} · ${l.uf}`
    return (l.cidade || l.uf) as string
  }
  const ativos = jobs.filter((j) => j.status !== 'cancelado')
  // Agrupa por LOCAL (cidade · UF); dentro do grupo ordena os jobs pelo cliente. "Sem local" por último.
  const grupos = Array.from(
    ativos.reduce((m, j) => {
      const k = localKey(j)
      ;(m.get(k) ?? m.set(k, []).get(k)!).push(j)
      return m
    }, new Map<string, Job[]>()),
  ).sort((a, b) => {
    if (a[0] === SEM_LOCAL) return 1
    if (b[0] === SEM_LOCAL) return -1
    return a[0].localeCompare(b[0], 'pt-BR')
  })
  const comLocal = ativos.filter((j) => localKey(j) !== SEM_LOCAL).length

  return (
    <div>
      <div style={calToolbar}>
        <span style={{ display: 'inline-flex', alignItems: 'center', color: TEXTM, fontSize: 'var(--ps-fs-xs, 12px)', gap: 4 }}>
          Jobs por cidade/UF do cliente.<AjudaCampo chave="pm.jobs.abas" />
        </span>
        <button onClick={onAdd} style={btnPrimary}>+ Novo job</button>
      </div>

      {/* Estado honesto (RD-38/RD-98): a cidade/UF vem do cadastro único do cliente; sem ela, o job fica em "Sem local". */}
      <div style={{ ...hintBox, marginBottom: 12 }}>
        O mapa agrupa cada job pela <b>cidade/UF do cliente</b> (cadastro único — a P&M não duplica endereço).
        {comLocal === 0
          ? ' Nenhum cliente com job ativo tem cidade/UF cadastrada ainda: abra o cliente e preencha o endereço para posicioná-lo.'
          : ' Jobs cujo cliente ainda não tem cidade/UF aparecem em “Sem local” — preencha o endereço do cliente para posicioná-los.'}
      </div>

      {carregando ? (
        <EmptyBox titulo="Carregando locais…" sub="Buscando a cidade/UF dos clientes." />
      ) : ativos.length === 0 ? (
        <EmptyBox titulo="Nenhum job para mostrar" sub="Crie o primeiro job para ele aparecer aqui." />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {grupos.map(([loc, lista]) => (
            <div key={loc}>
              <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: loc === SEM_LOCAL ? TEXTM : ESPRESSO, marginBottom: 6 }}>
                {loc === SEM_LOCAL ? 'Sem local (cliente sem cidade/UF)' : loc} ({lista.length})
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {lista
                  .slice()
                  .sort((a, b) => cliNome(a.cliente_id).localeCompare(cliNome(b.cliente_id), 'pt-BR'))
                  .map((j) => {
                    const cfg = estagioCfg(j.status)
                    return (
                      <button
                        key={j.id}
                        onClick={() => onEditar(j)}
                        style={{ ...calChip, maxWidth: 260, background: cfg.bg, color: cfg.fg, border: '1px solid transparent' }}
                        title={`${j.titulo} — ${cliNome(j.cliente_id)} — abrir`}
                      >
                        <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{j.titulo}</span>
                      </button>
                    )
                  })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function JobsTabela({
  jobs, clientes, responsaveis, onNovo, onEditar, onEtapas, onExcluir,
}: {
  jobs: Job[]; clientes: Cliente[]; responsaveis: Array<{ id: string; email: string | null; full_name?: string | null }>
  onNovo: () => void; onEditar: (j: Job) => void; onEtapas: (j: Job) => void; onExcluir: (j: Job) => void
}) {
  // Busca + filtros (RD-99 "achar um job em <=3 toques"): a lista crua de dezenas/centenas de jobs
  // vira pesquisável por texto (título/cliente) e filtrável por cliente, responsável e estágio.
  const [q, setQ] = useState('')
  const [fCli, setFCli] = useState('')
  const [fResp, setFResp] = useState('')
  const [fEst, setFEst] = useState('')
  const termo = q.trim().toLowerCase()
  const cliById = (id: string) => clientes.find((c) => c.id === id)
  const filtrados = jobs.filter((j) => {
    if (fCli && j.cliente_id !== fCli) return false
    if (fResp && j.responsavel_id !== fResp) return false
    // req 4b99c6da · vocabulário único: filtra pela SITUAÇÃO canônica (a mesma do selo StatusBadgePm), não pelo status
    // cru — assim um job 'aguardando' é achado em "Aguardando aprovação", o mesmo nome que a lista mostra.
    // chamado #14616: o filtro usa as etapas do JOB (as mesmas do selo, do kanban e da Pauta)
    if (fEst && etapaJobPm(j.status).etapa !== fEst) return false
    if (termo) {
      const c = cliById(j.cliente_id)
      const alvo = `${j.titulo ?? ''} ${j.numero ?? ''} ${c?.nome_fantasia ?? ''} ${c?.nome ?? ''}`.toLowerCase()
      if (!alvo.includes(termo)) return false
    }
    return true
  })
  const filtrando = !!(termo || fCli || fResp || fEst)
  const limpar = () => { setQ(''); setFCli(''); setFResp(''); setFEst('') }
  // req 4b99c6da · vocabulário único: as opções do filtro de situação saem das situações canônicas PRESENTES nos jobs
  // (statusPm), na ordem da jornada — o mesmo vocabulário do selo, sem status cru nem nome divergente.
  const presentes = new Set(jobs.map((j) => etapaJobPm(j.status).etapa))
  const situacoes = [...etapasJobPm(), ...(['aguardando', 'cancelado', 'sem_etapa'] as const).map((e) => etapaJobPm(e === 'sem_etapa' ? '' : e))]
    .filter((e) => presentes.has(e.etapa))
  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-sm font-semibold">Jobs ({filtrando ? `${filtrados.length} de ${jobs.length}` : jobs.length})</h2>
        <button onClick={onNovo} style={btnPrimary}>+ Novo job</button>
      </div>
      {jobs.length > 0 && (
        <FiltroBarra onLimpar={filtrando ? limpar : undefined}>
          <BuscaCampo chave="pm.jobs.filtro_busca" valor={q} on={setQ} placeholder="Buscar por título ou cliente…" />
          <Select label="Cliente" ajuda="pm.jobs.filtro_cliente" v={fCli} on={setFCli}
            opts={[['', 'Todos os clientes'], ...clientes.map((c) => [c.id, c.nome_fantasia || c.nome] as [string, string])]} />
          <Select label="Responsável" ajuda="pm.jobs.filtro_responsavel" v={fResp} on={setFResp}
            opts={[['', 'Todos os responsáveis'], ...responsaveis.map((u) => [u.id, labelUsuario(u, responsaveis)] as [string, string])]} />
          <Select label="Situação" ajuda="pm.jobs.filtro_estagio" v={fEst} on={setFEst}
            opts={[['', 'Todas as etapas'], ...situacoes.map((s) => [s.etapa, s.rotulo] as [string, string])]} />
        </FiltroBarra>
      )}
      {jobs.length === 0 ? (
        <EmptyBox titulo="Nenhum job ainda" sub="Comece criando o primeiro." />
      ) : filtrados.length === 0 ? (
        <EmptyBox titulo="Nenhum job com esse filtro" sub="Ajuste a busca ou limpe os filtros para ver todos." />
      ) : (
        <div style={tableWrap}>
          <table style={tableSt}>
            <thead style={{ background: OFFWHITE }}>
              <tr>
                <Th ajuda="pm.producao.col_job">Job</Th><Th ajuda="pm.producao.col_cliente">Cliente</Th><Th ajuda="pm.producao.col_situacao">Situação</Th>
                <Th align="right" ajuda="pm.producao.col_valor">Valor</Th><Th align="right" ajuda="pm.producao.col_comissao">% Com.</Th>
                <Th ajuda="pm.producao.col_responsavel">Resp.</Th><Th ajuda="pm.producao.col_prazo">Prazo</Th><Th align="center" ajuda="pm.producao.col_acoes">Ações</Th>
              </tr>
            </thead>
            <tbody>
              {filtrados.map((j) => {
                const cli = clientes.find((c) => c.id === j.cliente_id)
                const resp = responsaveis.find((u) => u.id === j.responsavel_id)
                return (
                  <tr key={j.id} style={{ borderTop: `1px solid ${BORDA}` }}>
                    <Td><strong style={{ color: ESPRESSO }}>{j.titulo}</strong></Td>
                    <Td>{cli?.nome_fantasia || cli?.nome || '—'}</Td>
                    {/* req 4b99c6da · vocabulário único: o selo de situação do job sai do StatusBadgePm
                        (rótulo canônico fn_pm_status_canonico + tom→token RD-106), o mesmo de Propostas/Briefings.
                        O kanban (colunas) segue com os 5 estágios operacionais; aqui é só o rótulo exibido. */}
                    <Td><StatusBadgePm status={j.status} vocab="job" testId={`jobs-lista-status-${j.id}`} /></Td>
                    <Td align="right">{brl(j.valor_job ?? 0)}</Td>
                    <Td align="right">{j.percentual_comissao != null ? `${j.percentual_comissao}%` : '—'}</Td>
                    <Td>{resp ? labelUsuario(resp, responsaveis) : (j.responsavel_nome ?? '—')}</Td>
                    <Td>{j.data_prazo ?? '—'}</Td>
                    <Td align="center">
                      <button onClick={() => onEtapas(j)} style={btnSec}>Etapas</button>
                      <button onClick={() => onEditar(j)} style={{ ...btnSec, marginLeft: 4 }}>Editar</button>
                      <button onClick={() => onExcluir(j)} style={{ ...btnDanger, marginLeft: 4 }}>X</button>
                    </Td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function ClientesTabela({
  clientes, contratos, grupos, campoDefs, campoValores, onNovo, onEditar, onExcluir,
}: {
  clientes: Cliente[]; contratos: ContratoOpt[]; grupos: Array<{ id: string; nome: string }>
  campoDefs: CampoDef[]; campoValores: CampoValor[]
  onNovo: () => void; onEditar: (c: Cliente) => void; onExcluir: (c: Cliente) => void
}) {
  // Busca + filtro de status + grupo + campo adicional (RD-99): achar 1 cliente em <=3 toques, mesmo com centenas na lista.
  const [q, setQ] = useState('')
  const [fStatus, setFStatus] = useState('')
  const [fGrupo, setFGrupo] = useState('')   // filtrar a carteira por grupo (tela 17 · req 01cb4f46)
  const [fCampo, setFCampo] = useState('')   // campo adicional escolhido p/ filtrar (id da def)
  const [fCampoValor, setFCampoValor] = useState('') // valor procurado nesse campo
  const nomeGrupo = (id: string | null) => grupos.find((g) => g.id === id)?.nome ?? null
  const defSel = campoDefs.find((d) => d.id === fCampo) ?? null
  // valor do campo escolhido, por cliente, como texto comparável (minúsculo)
  const valorCampoCliente = (clienteId: string): string => {
    if (!defSel) return ''
    const v = campoValores.find((x) => x.cliente_id === clienteId && x.campo_id === defSel.id)
    if (!v) return ''
    if (defSel.tipo === 'numero') return v.valor_num == null ? '' : String(v.valor_num)
    if (defSel.tipo === 'data') return v.valor_data ?? ''
    if (defSel.tipo === 'booleano') return v.valor_bool == null ? '' : (v.valor_bool ? 'sim' : 'nao')
    return (v.valor_texto ?? '').toLowerCase()
  }
  const termo = q.trim().toLowerCase()
  const termoCampo = fCampoValor.trim().toLowerCase()
  const filtrados = clientes.filter((c) => {
    if (fStatus && c.status !== fStatus) return false
    if (fGrupo && (fGrupo === '__sem__' ? c.grupo_id != null : c.grupo_id !== fGrupo)) return false
    if (fCampo && termoCampo) {
      const val = valorCampoCliente(c.id)
      // lista/booleano: igualdade exata; texto/número/data: "contém" para busca flexível
      if (defSel && (defSel.tipo === 'lista' || defSel.tipo === 'booleano')) { if (val !== termoCampo) return false }
      else if (!val.includes(termoCampo)) return false
    }
    if (termo) {
      const alvo = `${c.nome ?? ''} ${c.nome_fantasia ?? ''} ${c.contato_principal ?? ''} ${c.cnpj_cpf ?? ''} ${c.email ?? ''} ${c.segmento ?? ''}`.toLowerCase()
      if (!alvo.includes(termo)) return false
    }
    return true
  })
  const filtrando = !!(termo || fStatus || fGrupo || (fCampo && termoCampo))
  const limpar = () => { setQ(''); setFStatus(''); setFGrupo(''); setFCampo(''); setFCampoValor('') }
  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-sm font-semibold">Clientes da agência ({filtrando ? `${filtrados.length} de ${clientes.length}` : clientes.length})</h2>
        <button onClick={onNovo} style={btnPrimary}>+ Novo cliente</button>
      </div>
      {clientes.length > 0 && (
        <FiltroBarra onLimpar={filtrando ? limpar : undefined}>
          <BuscaCampo chave="pm.clientes.filtro_busca" valor={q} on={setQ} placeholder="Buscar por nome, contato ou CNPJ/CPF…" />
          <Select label="Status" ajuda="pm.clientes.filtro_status" v={fStatus} on={setFStatus}
            opts={[['', 'Todos os status'], ['ativo', 'Ativo'], ['prospect', 'Prospect'], ['inativo', 'Inativo']]} />
          {grupos.length > 0 && (
            <Select label="Grupo" ajuda="pm.clientes.filtro_grupo" v={fGrupo} on={setFGrupo}
              opts={[['', 'Todos os grupos'], ['__sem__', 'Sem grupo'], ...grupos.map((g) => [g.id, g.nome] as [string, string])]} />
          )}
          {campoDefs.length > 0 && (
            <Select label="Campo adicional" ajuda="pm.clientes.filtro_campo" v={fCampo}
              on={(v) => { setFCampo(v); setFCampoValor('') }}
              opts={[['', 'Nenhum'], ...campoDefs.map((d) => [d.id, d.rotulo] as [string, string])]} />
          )}
          {defSel && (defSel.tipo === 'lista'
            ? <Select label={`${defSel.rotulo}: valor`} ajuda="pm.clientes.filtro_campo_valor" v={fCampoValor} on={setFCampoValor}
                opts={[['', 'Qualquer valor'], ...((defSel.opcoes ?? []).map((o) => [o.toLowerCase(), o] as [string, string]))]} />
            : defSel.tipo === 'booleano'
            ? <Select label={`${defSel.rotulo}: valor`} ajuda="pm.clientes.filtro_campo_valor" v={fCampoValor} on={setFCampoValor}
                opts={[['', 'Qualquer valor'], ['sim', 'Sim'], ['nao', 'Não']]} />
            : <BuscaCampo chave="pm.clientes.filtro_campo_valor" valor={fCampoValor} on={setFCampoValor} placeholder={`Valor em "${defSel.rotulo}"…`} />)}
        </FiltroBarra>
      )}
      {clientes.length === 0 ? (
        <EmptyBox titulo="Nenhum cliente ainda" sub="Cadastre os clientes da agência para começar." />
      ) : filtrados.length === 0 ? (
        <EmptyBox titulo="Nenhum cliente com esse filtro" sub="Ajuste a busca ou limpe os filtros para ver todos." />
      ) : (
        <div style={tableWrap}>
          <table style={tableSt}>
            <thead style={{ background: OFFWHITE }}>
              <tr>
                <Th ajuda="pm.producao.cli_col_cliente">Cliente</Th><Th ajuda="pm.producao.cli_col_contato">Contato</Th><Th ajuda="pm.producao.cli_col_segmento">Segmento</Th>
                <Th align="right" ajuda="pm.producao.cli_col_fee">Fee mensal</Th><Th ajuda="pm.producao.cli_col_contrato_ge">Contrato GE</Th>
                <Th align="center" ajuda="pm.producao.cli_col_status">Status</Th><Th align="center" ajuda="pm.producao.cli_col_acoes">Ações</Th>
              </tr>
            </thead>
            <tbody>
              {filtrados.map((c) => {
                const ct = contratos.find((x) => x.id === c.contrato_id)
                return (
                  <tr key={c.id} style={{ borderTop: `1px solid ${BORDA}` }}>
                    <Td>
                      <strong style={{ color: ESPRESSO }}>{c.nome_fantasia || c.nome}</strong>
                      {c.nome_fantasia && <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>{c.nome}</div>}
                      {nomeGrupo(c.grupo_id) && <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>Grupo: {nomeGrupo(c.grupo_id)}</div>}
                    </Td>
                    <Td>{c.contato_principal || '—'}<br /><span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>{c.email}</span></Td>
                    <Td>{c.segmento || '—'}</Td>
                    <Td align="right">{c.fee_mensal > 0 ? brl(c.fee_mensal) : '—'}</Td>
                    <Td>{ct ? <span style={contratoChip}>{ct.numero ?? ct.id.slice(0, 8)}</span> : '—'}</Td>
                    <Td align="center">
                      <span style={{ ...statusChip, ...(c.status === 'ativo' ? statusOk : c.status === 'prospect' ? statusPend : statusOff) }}>
                        {c.status}
                      </span>
                    </Td>
                    <Td align="center">
                      <button onClick={() => onEditar(c)} style={btnSec}>Editar</button>
                      <button onClick={() => onExcluir(c)} style={{ ...btnDanger, marginLeft: 4 }}>X</button>
                    </Td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function TimesheetTabela({
  timesheets, jobs, responsaveis, onNovo, onEditar, onExcluir,
}: { timesheets: Timesheet[]; jobs: Job[]; responsaveis: Array<{ id: string; email: string | null; full_name?: string | null }>; onNovo: () => void; onEditar: (t: Timesheet) => void; onExcluir: (t: Timesheet) => void }) {
  // Busca + filtros (RD-99): achar os lançamentos de um job/responsável sem rolar centenas de linhas.
  const [q, setQ] = useState('')
  const [fJob, setFJob] = useState('')
  const [fResp, setFResp] = useState('')
  const termo = q.trim().toLowerCase()
  const jobById = (id: string) => jobs.find((j) => j.id === id)
  const filtrados = timesheets.filter((t) => {
    if (fJob && t.job_id !== fJob) return false
    if (fResp && t.user_id !== fResp) return false
    if (termo) {
      const j = jobById(t.job_id)
      const alvo = `${j?.titulo ?? ''} ${t.descricao ?? ''} ${t.tipo_atividade ?? ''}`.toLowerCase()
      if (!alvo.includes(termo)) return false
    }
    return true
  })
  const filtrando = !!(termo || fJob || fResp)
  const limpar = () => { setQ(''); setFJob(''); setFResp('') }
  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-sm font-semibold">Timesheet{filtrando ? ` (${filtrados.length} de ${timesheets.length})` : ''}</h2>
        <button onClick={onNovo} style={btnPrimary}>+ Registrar horas</button>
      </div>
      {timesheets.length > 0 && (
        <FiltroBarra onLimpar={filtrando ? limpar : undefined}>
          <BuscaCampo chave="pm.timesheet.filtro_busca" valor={q} on={setQ} placeholder="Buscar por job, atividade ou descrição…" />
          <Select label="Job" ajuda="pm.timesheet.filtro_job" v={fJob} on={setFJob}
            opts={[['', 'Todos os jobs'], ...jobs.map((j) => [j.id, j.titulo] as [string, string])]} />
          <Select label="Responsável" ajuda="pm.timesheet.filtro_responsavel" v={fResp} on={setFResp}
            opts={[['', 'Todos os responsáveis'], ...responsaveis.map((u) => [u.id, labelUsuario(u, responsaveis)] as [string, string])]} />
        </FiltroBarra>
      )}
      {timesheets.length === 0 ? (
        <EmptyBox titulo="Nenhum registro de horas" sub="Registre as horas pra calcular rentabilidade." />
      ) : filtrados.length === 0 ? (
        <EmptyBox titulo="Nenhum lançamento com esse filtro" sub="Ajuste a busca ou limpe os filtros para ver todos." />
      ) : (
        <div style={tableWrap}>
          <table style={tableSt}>
            <thead style={{ background: OFFWHITE }}>
              <tr>
                <Th ajuda="pm.producao.ts_col_data">Data</Th><Th ajuda="pm.producao.ts_col_job">Job</Th><Th ajuda="pm.producao.ts_col_atividade">Atividade</Th>
                <Th ajuda="pm.producao.ts_col_descricao">Descrição</Th><Th align="right" ajuda="pm.producao.ts_col_horas">Horas</Th><Th align="center" ajuda="pm.producao.ts_col_acoes">Ações</Th>
              </tr>
            </thead>
            <tbody>
              {filtrados.slice(0, 100).map((t) => {
                const job = jobs.find((j) => j.id === t.job_id)
                return (
                  <tr key={t.id} style={{ borderTop: `1px solid ${BORDA}` }}>
                    <Td>{t.data}</Td>
                    <Td>{job?.titulo ?? '—'}</Td>
                    <Td>{t.tipo_atividade || '—'}</Td>
                    <Td>{t.descricao || '—'}</Td>
                    <Td align="right"><b style={{ color: DOURADO }}>{t.horas}h</b></Td>
                    <Td align="center">
                      <button onClick={() => onEditar(t)} style={btnSec}>Editar</button>
                      <button onClick={() => onExcluir(t)} style={{ ...btnDanger, marginLeft: 4 }} aria-label="Excluir registro de horas">X</button>
                    </Td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

// Peça/tipo do job (#144 · Pdois): as peças do dia a dia da agência primeiro, depois os projetos maiores.
// agency_jobs.tipo é texto livre — as chaves antigas (site, video, arte…) continuam valendo.
// A busca do "Copiar de um job pronto" (src/lib/pm/copiarJob.ts e fn_pm_peca_rotulo) usa as mesmas chaves — o gate
// check-pm-copiar-job confere.
const TIPOS_PECA: Array<[string, string]> = [
  ['post_rede_social', 'Post de rede social'], ['arte_avulsa', 'Arte avulsa'], ['capa_rede_social', 'Capa de rede social (Facebook, YouTube…)'],
  ['story', 'Story / Reels'], ['arte', 'Arte/Design'], ['social_media', 'Social Media (pacote)'], ['campanha', 'Campanha'],
  ['video', 'Vídeo'], ['site', 'Site'], ['lp', 'Landing Page'], ['logomarca', 'Logomarca'], ['catalogo', 'Catálogo'],
  ['assessoria', 'Assessoria'], ['outro', 'Outro'],
]

// ─── helpers de UI ───────────────────────────────────────────
function Modal({ titulo, children, onClose, largo }: { titulo: string; children: React.ReactNode; onClose: () => void; largo?: boolean }) {
  return (
    <div style={overlay}>
      <div style={largo ? { ...card, maxWidth: 'min(1200px, 92vw)' } : card}>
        <div style={head}>
          <h2 style={{ fontSize: 'var(--ps-fs-lg, 20px)', fontWeight: 700, color: ESPRESSO, margin: 0 }}>{titulo}</h2>
          <button onClick={onClose} style={closeBtn} aria-label="Fechar"><X size={18} aria-hidden /></button>
        </div>
        {children}
      </div>
    </div>
  )
}
function Field({ label, v, on, type = 'text', multiline, moeda, decimal, testId, ajuda }: { label: string; v: unknown; on: (v: string) => void; type?: string; multiline?: boolean; moeda?: boolean; decimal?: boolean; testId?: string; ajuda?: string }) {
  return (
    <label style={lbl}>
      <span style={{ display: 'flex', alignItems: 'center' }}>{label}{ajuda && <AjudaCampo chave={ajuda} />}</span>
      {multiline ? (
        <textarea rows={3} value={(v as string) ?? ''} onChange={(e) => on(e.target.value)} data-testid={testId} style={{ ...inp, resize: 'vertical' }} />
      ) : moeda ? (
        // #6874 — valor em R$ com máscara ao digitar; devolve o número (string) p/ o parse do chamador
        <CampoMoeda value={numeroParaMoeda(v === '' || v == null ? null : Number(v))} onChange={(m) => on(String(moedaParaNumero(m) ?? ''))} testId={testId} placeholder="R$ 0,00" style={inp} />
      ) : decimal ? (
        // #5660 — valor/percentual/horas decimal que ACEITA vírgula BR (e ponto); devolve o número (string) p/ o parse do chamador
        <CampoDecimal value={v as number | string | null | undefined} onChange={(n) => on(n == null ? '' : String(n))} testId={testId} style={inp} />
      ) : (
        <input type={type} value={(v as string | number) ?? ''} onChange={(e) => on(e.target.value)} data-testid={testId} style={inp} />
      )}
    </label>
  )
}
function Select({ label, v, on, opts, testId, ajuda }: { label: string; v: string; on: (v: string) => void; opts: Array<[string, string]>; testId?: string; ajuda?: string }) {
  return (
    <label style={lbl}>
      <span style={{ display: 'flex', alignItems: 'center' }}>{label}{ajuda && <AjudaCampo chave={ajuda} />}</span>
      <select value={v} onChange={(e) => on(e.target.value)} data-testid={testId} style={inp}>
        {opts.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
    </label>
  )
}
// Barra de busca/filtros das listas (Jobs, Clientes, Timesheet). Em coluna no celular (390px), em linha no desktop.
function FiltroBarra({ children, onLimpar }: { children: React.ReactNode; onLimpar?: () => void }) {
  return (
    <div style={filtroBarra}>
      {children}
      {onLimpar && (
        <button onClick={onLimpar} style={filtroLimpar} aria-label="Limpar filtros"><X size={13} aria-hidden /> Limpar</button>
      )}
    </div>
  )
}
// Campo de busca por texto, com o "?" padrão (RD-95).
function BuscaCampo({ chave, valor, on, placeholder }: { chave: string; valor: string; on: (v: string) => void; placeholder: string }) {
  return (
    <label style={{ ...lbl, minWidth: 0 }}>
      <span style={{ display: 'flex', alignItems: 'center' }}>Buscar<AjudaCampo chave={chave} /></span>
      <input type="search" value={valor} onChange={(e) => on(e.target.value)} placeholder={placeholder} style={inp} />
    </label>
  )
}
function EmptyBox({ titulo, sub }: { titulo: string; sub: string }) {
  return (
    <div style={{ background: OFFWHITE, border: `1px solid ${BORDA}`, borderRadius: 12, padding: 32, textAlign: 'center' }}>
      <p style={{ fontWeight: 600, color: ESPRESSO, margin: 0 }}>{titulo}</p>
      <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM, marginTop: 6 }}>{sub}</p>
    </div>
  )
}
// RD-95: cabeçalho de coluna com o "?" opcional (AjudaCampo) ao lado do rótulo. Alinha o "?" junto do texto
// conforme o `align` da coluna, para não quebrar o alinhamento das colunas de número (Valor, % Com.).
function Th({ children, align, ajuda }: { children: React.ReactNode; align?: 'left' | 'right' | 'center'; ajuda?: string }) {
  const just = align === 'right' ? 'flex-end' : align === 'center' ? 'center' : 'flex-start'
  return (
    <th style={{ padding: '10px 12px', fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, textAlign: align ?? 'left', fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.5 }}>
      {ajuda ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, justifyContent: just }}>{children}<AjudaCampo chave={ajuda} /></span> : children}
    </th>
  )
}
function Td({ children, align }: { children: React.ReactNode; align?: 'left' | 'right' | 'center' }) {
  return <td style={{ padding: '10px 12px', fontSize: 'var(--ps-fs-sm, 14px)', color: ESPRESSO, textAlign: align ?? 'left', verticalAlign: 'top' }}>{children}</td>
}

// ─── estilos ──────────────────────────────────────────────────
const selEmp: CSSProperties = {
  background: OFFWHITE, border: `1px solid ${BORDA}`, color: ESPRESSO,
  borderRadius: 10, padding: '8px 12px', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600,
  colorScheme: 'light' as CSSProperties['colorScheme'],
}
const btnLink: CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 6,
  padding: '8px 14px', border: `1px solid ${BORDA}`, borderRadius: 10,
  color: ESPRESSO, fontSize: 'var(--ps-fs-sm, 14px)', textDecoration: 'none', background: OFFWHITE,
}
// A barra de abas rola DENTRO de si no tablet/celular (overflowX) em vez de empurrar a página inteira.
// Antes, as 7 abas numa linha fixa (flex sem wrap/scroll) estouravam a largura em 871 px e criavam
// rolagem lateral na tela toda (auditoria 11/12). Mesmo padrão contido do Kanban/tabelas desta tela.
const tabBar: CSSProperties = {
  display: 'flex', gap: 4, marginBottom: 16, borderBottom: `1px solid ${BORDA}`,
  flexWrap: 'nowrap', overflowX: 'auto', WebkitOverflowScrolling: 'touch', scrollbarWidth: 'thin',
}
function tabBtn(active: boolean): CSSProperties {
  return {
    border: 'none', background: 'transparent', cursor: 'pointer',
    padding: '10px 16px', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: active ? 600 : 400,
    color: active ? DOURADO : ESPRESSO,
    borderBottom: active ? `2px solid ${DOURADO}` : '2px solid transparent',
    marginBottom: -1, minHeight: 44, flexShrink: 0, whiteSpace: 'nowrap',
  }
}
const boardWrap: CSSProperties = {
  overflowX: 'auto', paddingBottom: 8, margin: '0 -16px',
  paddingLeft: 16, paddingRight: 16, WebkitOverflowScrolling: 'touch',
}
const board: CSSProperties = {
  display: 'flex', gap: 12, alignItems: 'flex-start', minWidth: 'max-content',
}
const col: CSSProperties = {
  width: 260, flexShrink: 0, background: OFFWHITE,
  border: `1px solid ${BORDA}`, borderRadius: 12, padding: 10,
  display: 'flex', flexDirection: 'column', gap: 6,
  maxHeight: 'calc(100vh - 320px)',
}
const colHover: CSSProperties = { background: TINTA_HOVER, borderColor: DOURADO }
const colHead: CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6,
}
const colSub: CSSProperties = {
  fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, paddingBottom: 4, borderBottom: `1px dashed ${BORDA}`,
}
const colList: CSSProperties = {
  display: 'flex', flexDirection: 'column', gap: 8, overflowY: 'auto', flex: 1,
}
const etapaChip: CSSProperties = {
  fontSize: 'var(--ps-fs-xs, 12px)', padding: '2px 8px', borderRadius: 999, fontWeight: 600,
}
const kanbanCard: CSSProperties = {
  background: OFFWHITE, border: `1px solid ${BORDA}`, borderRadius: 10,
  padding: 10, userSelect: 'none', transition: 'opacity .15s',
}
const moverSel: CSSProperties = {
  width: '100%', border: `1px solid ${BORDA}`, borderRadius: 6,
  padding: '4px 6px', fontSize: 'var(--ps-fs-xs, 12px)', color: ESPRESSO, background: OFFWHITE,
  colorScheme: 'light' as CSSProperties['colorScheme'],
}
const emptyHint: CSSProperties = {
  textAlign: 'center', color: TEXTM, fontSize: 'var(--ps-fs-xs, 12px)', opacity: 0.6, padding: '12px 0',
}
// Calendário (tela 10): toolbar + grade de 7 colunas. A grade tem largura mínima e rola na horizontal
// no celular (envolta em boardWrap), mesmo padrão do Kanban — garante legibilidade em 390px sem media query.
const calToolbar: CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginBottom: 12,
}
const calNavBtn: CSSProperties = {
  border: `1px solid ${BORDA}`, background: OFFWHITE, color: ESPRESSO, cursor: 'pointer',
  borderRadius: 8, width: 36, height: 36, fontSize: 'var(--ps-fs-sm, 14px)', lineHeight: 1,
}
const calGrade: CSSProperties = {
  display: 'grid', gridTemplateColumns: 'repeat(7, minmax(96px, 1fr))', gap: 6, minWidth: 700,
}
const calCabDia: CSSProperties = {
  textAlign: 'center', fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: TEXTM, padding: '2px 0',
}
const calCel: CSSProperties = {
  minHeight: 92, background: OFFWHITE, border: `1px solid ${BORDA}`, borderRadius: 10, padding: 6,
  display: 'flex', flexDirection: 'column',
}
const calCelHoje: CSSProperties = {
  borderColor: DOURADO, boxShadow: `inset 0 0 0 1px ${DOURADO}`,
}
const calChip: CSSProperties = {
  width: '100%', textAlign: 'left', cursor: 'pointer', borderRadius: 6, padding: '3px 6px',
  fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 600, minHeight: 24,
}
// Linha do tempo (tela 10): grade de 2 colunas (rótulo do job + trilha do mês). Largura mínima -> rola
// na horizontal no celular (dentro de boardWrap), mesmo padrão do Kanban/Calendário, sem media query.
const tlGrade: CSSProperties = {
  display: 'grid', gridTemplateColumns: '180px 1fr', gap: '6px 10px', minWidth: 760, alignItems: 'center',
}
const tlCantoCab: CSSProperties = {
  fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: TEXTM, padding: '2px 0',
}
const tlEixo: CSSProperties = {
  display: 'grid', gridAutoFlow: 'column', gridAutoColumns: '1fr', gap: 0,
  borderBottom: `1px solid ${BORDA}`, paddingBottom: 2,
}
const tlTick: CSSProperties = {
  textAlign: 'center', fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, fontWeight: 500,
}
const tlTickHoje: CSSProperties = {
  color: DOURADO, fontWeight: 700,
}
const tlRotulo: CSSProperties = {
  textAlign: 'left', cursor: 'pointer', background: 'transparent', border: 'none', padding: 0,
  color: ESPRESSO, fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, overflow: 'hidden',
}
const tlTrilha: CSSProperties = {
  position: 'relative', height: 28, background: OFFWHITE, border: `1px solid ${BORDA}`, borderRadius: 8,
}
const tlBarra: CSSProperties = {
  position: 'absolute', top: 3, bottom: 3, cursor: 'pointer', borderRadius: 6, padding: '0 6px',
  fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 600, display: 'flex', alignItems: 'center', minWidth: 20,
}
const tlHojeLinha: CSSProperties = {
  position: 'absolute', top: -2, bottom: -2, width: 2, background: DOURADO, opacity: 0.7,
}
const tableWrap: CSSProperties = {
  background: OFFWHITE, border: `1px solid ${BORDA}`, borderRadius: 12, overflow: 'auto',
}
const tableSt: CSSProperties = { width: '100%', borderCollapse: 'collapse', fontSize: 'var(--ps-fs-sm, 14px)' }
const overlay: CSSProperties = {
  position: 'fixed', inset: 0, background: 'color-mix(in srgb, var(--ps-texto, #2A1E16) 45%, transparent)',
  display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
  padding: 16, zIndex: 50, overflow: 'auto',
}
const card: CSSProperties = { background: OFFWHITE, borderRadius: 16, padding: 20, width: '100%', maxWidth: 'var(--ps-formulario-max, 720px)' }
const head: CSSProperties = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }
const closeBtn: CSSProperties = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: 'none', background: 'none', color: ESPRESSO, cursor: 'pointer', minWidth: 44, minHeight: 44 }
const grid2: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10, marginBottom: 10 }
const lbl: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }
const inp: CSSProperties = {
  border: `1px solid ${BORDA}`, borderRadius: 8, padding: '8px 10px', fontSize: 'var(--ps-fs-sm, 14px)',
  minHeight: 40, background: OFFWHITE, color: ESPRESSO,
  colorScheme: 'light' as CSSProperties['colorScheme'],
}
// Rótulo humano por tabela para o modal de exclusão (RD-106 · RD-95: fala na língua do usuário).
const EXCLUIR_ROTULO: Record<string, string> = {
  agency_jobs: 'este job',
  agency_clientes: 'este cliente',
  agency_timesheet: 'este lançamento de horas',
}
const actions: CSSProperties = { display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16 }
const btnPrimary: CSSProperties = {
  border: 'none', background: DOURADO, color: OFFWHITE, borderRadius: 10,
  padding: '10px 16px', cursor: 'pointer', fontWeight: 600, minHeight: 44,
}
const btnGhost: CSSProperties = {
  border: `1px solid ${BORDA}`, background: OFFWHITE, borderRadius: 10,
  padding: '10px 16px', cursor: 'pointer', minHeight: 44, color: ESPRESSO,
}
const btnSec: CSSProperties = {
  border: `1px solid ${BORDA}`, background: OFFWHITE, color: ESPRESSO,
  borderRadius: 8, padding: '6px 10px', fontSize: 'var(--ps-fs-xs, 12px)', cursor: 'pointer', minHeight: 32,
}
const btnDanger: CSSProperties = {
  border: `1px solid ${PERIGO_BORDA}`, background: OFFWHITE, color: RED,
  borderRadius: 8, padding: '6px 10px', fontSize: 'var(--ps-fs-xs, 12px)', cursor: 'pointer', minHeight: 32,
}
const toastStyle: CSSProperties = {
  position: 'fixed', bottom: 16, left: '50%', transform: 'translateX(-50%)',
  background: ESPRESSO, color: OFFWHITE, padding: '10px 16px', borderRadius: 10,
  fontSize: 'var(--ps-fs-sm, 14px)', zIndex: 60, maxWidth: '90vw',
}
const filtroBarra: CSSProperties = {
  display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
  gap: 10, alignItems: 'end', marginBottom: 12,
  background: OFFWHITE, border: `1px solid ${BORDA}`, borderRadius: 12, padding: 12,
}
const filtroLimpar: CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 5,
  border: `1px solid ${BORDA}`, background: OFFWHITE, color: TEXTM,
  borderRadius: 8, padding: '8px 10px', fontSize: 'var(--ps-fs-xs, 12px)', cursor: 'pointer', minHeight: 40,
}
const statusChip: CSSProperties = {
  fontSize: 'var(--ps-fs-xs, 12px)', padding: '2px 10px', borderRadius: 999, fontWeight: 600, textTransform: 'uppercase',
}
const statusOk: CSSProperties = { background: TINTA_VERDE, color: GREEN }
const statusPend: CSSProperties = { background: TINTA_AMARELA, color: YELLOW }
const statusOff: CSSProperties = { background: TINTA_NEUTRA, color: TEXTM }
const contratoChip: CSSProperties = {
  display: 'inline-block', fontSize: 'var(--ps-fs-xs, 12px)', padding: '2px 8px', borderRadius: 999,
  background: AVISO_BG, color: YELLOW, fontWeight: 600,
}
const hintBox: CSSProperties = {
  background: OFFWHITE, border: `1px solid ${BORDA}`, borderRadius: 10,
  padding: 10, fontSize: 'var(--ps-fs-xs, 12px)', color: ESPRESSO, marginTop: 10,
}
const etapaRow: CSSProperties = {
  display: 'flex', gap: 10, alignItems: 'flex-start',
  background: OFFWHITE, border: `1px solid ${BORDA}`, borderRadius: 10, padding: 10,
}
const ordBtn: CSSProperties = {
  border: `1px solid ${BORDA}`, background: OFFWHITE, color: ESPRESSO,
  borderRadius: 6, width: 26, height: 22, fontSize: 'var(--ps-fs-xs, 12px)', cursor: 'pointer', lineHeight: 1,
}
const etapasBtn: CSSProperties = {
  width: '100%', border: `1px solid ${BORDA}`, background: OFFWHITE, color: ESPRESSO,
  borderRadius: 6, padding: '6px 8px', fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 600, cursor: 'pointer', minHeight: 36,
}
// Ação principal do card (req 0377bab7): apontar hora em 1 toque, no tom destaque do token (sem cor cravada).
const apontarBtn: CSSProperties = {
  width: '100%', border: 'none', background: DOURADO, color: OFFWHITE, borderRadius: 8,
  padding: '8px 10px', fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 600, cursor: 'pointer', minHeight: 40,
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
}
// Gatilho "⋯" do resto das ações. display:inline-flex remove o marcador nativo do <summary> (sem CSS externo).
const maisSummary: CSSProperties = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4, width: '100%',
  border: `1px solid ${BORDA}`, background: OFFWHITE, color: TEXTM, borderRadius: 8,
  padding: '6px 8px', fontSize: 'var(--ps-fs-xs, 12px)', cursor: 'pointer', minHeight: 32, listStyle: 'none',
}
const copiarBtn: CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 10, width: '100%', marginBottom: 12, padding: '10px 12px', minHeight: 48,
  border: `1px dashed ${DOURADO}`, borderRadius: 12, background: OFFWHITE, color: ESPRESSO, cursor: 'pointer',
}
const maisDetalhesBtn: CSSProperties = {
  border: 'none', background: 'transparent', color: ESPRESSO, fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600,
  cursor: 'pointer', padding: '8px 0', margin: '4px 0', minHeight: 40, textAlign: 'left', width: '100%',
}

export default function ProducaoPage() {
  return (
    <Suspense fallback={<div style={{ padding: 40, textAlign: 'center', color: TEXTM, background: OFFWHITE, minHeight: '100vh' }}>Carregando…</div>}>
      <ProducaoPageInner />
    </Suspense>
  )
}
