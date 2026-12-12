'use client'
// LEADS · CRM de entrada da agência (P&M). Funil sobre agency_leads, escopado por company_id (RD-45).
// Etapas do kanban vêm de funil_etapa (fn_funil_etapas_listar) — configuráveis (add/editar/reordenar/excluir).
// Cadastro rápido com autocomplete de clientes GE (fn_cliente_buscar) -> grava erp_cliente_id (não cliente_id,
// que tem FK p/ agency_clientes). Kanban (componente genérico QuadroFunil, o mesmo do PS CRM) arrasta card -> etapa=chave. Ações Ganhar/Perder/Converter/Agendar.
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { nomeUsuario } from '@/lib/usuarioLabel'
import SolicitarContratoModal from '@/components/ge/SolicitarContratoModal'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import Modal from '@/components/ui/Modal'
import QuadroFunil from '@/components/crm/QuadroFunil'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { CampoMoeda } from '@/components/comum/CampoMoeda'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { ListChecks, Settings, Check, Clock, Timer, Receipt, Trash2, FileText, Pencil, X, ArrowRight, Calendar, CalendarDays, Play, MessageCircle, MapPin, Link2 } from 'lucide-react'
import { moedaParaNumero, numeroParaMoeda } from '@/lib/moeda-mascara'
import { cnpjValido, soDigitosCnpj } from '@/lib/documentos/cnpj'
import { consultarCNPJ } from '@/lib/cadastros/buscarCNPJ'
import PessoaForm from '@/components/cadastros/PessoaForm'
import { TarefasLeadModal, MinhasTarefasModal, IconeTarefa, SELECT_TAREFA, tipoTarefa, quando, atrasada, whatsappHref, type Tarefa } from '@/components/pm/TarefasLead'
import FormularioPublicoLeadModal from '@/components/pm/FormularioPublicoLeadModal'

// RD-106 (CEO 28/11): paleta do chrome vinda do Padrão de Tela PS no banco (tokens --ps-*, publicados pelo
// ThemeApplier a partir de fn_ui_padrao_vigente). Fundo branco é o padrão; semáforo (verde/vermelho) é FIXO.
const ESPRESSO = 'var(--ps-estrutura)'
const OFFWHITE = 'var(--ps-fundo)'
const DOURADO = 'var(--ps-destaque)'
const BORDA = 'var(--ps-borda)'
const TEXTM = 'var(--ps-texto-suave)'
const GREEN = 'var(--ps-verde)'
const GREEN_TINT = 'color-mix(in srgb, var(--ps-verde) 18%, var(--ps-superficie))'
const RED = 'var(--ps-vermelho)'
const RED_TINT = 'color-mix(in srgb, var(--ps-vermelho) 12%, var(--ps-superficie))'
const DOURADO_TINT = 'color-mix(in srgb, var(--ps-destaque) 8%, transparent)'
const SUP = 'var(--ps-superficie)'
const CREMA = 'color-mix(in srgb, var(--ps-destaque) 6%, var(--ps-superficie))' // tinta dourada clara (hover/selecionado)
const CREMA_MUTE = 'color-mix(in srgb, var(--ps-texto-suave) 8%, var(--ps-superficie))' // linha inativa
const OVERLAY = 'color-mix(in srgb, var(--ps-estrutura) 45%, transparent)'
// Ações secundárias (entrar na reunião / ver na agenda / editar) usam o token de destaque da marca
// (--ps-destaque, DOURADO). A marca PS não tem token azul; RD-106 exige cor só por token.
const TIPO_FUNIL = 'leads'

const brl = (v: number | null | undefined) => (v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

// #19b · origens do lead agora são configuráveis por empresa (tabela agency_lead_origem),
// carregadas via fn_agency_origens_listar. Nada hardcoded (RD-52 — fonte única).
type Origem = { id: string; chave: string; nome: string; ordem: number; ativo: boolean }

const TIPOS_ETAPA: { v: string; l: string }[] = [
  { v: 'normal', l: 'Normal' },
  { v: 'ganho', l: 'Ganho (fecha)' },
  { v: 'perda', l: 'Perda (fecha)' },
]

type Etapa = { id: string; chave: string; rotulo: string; ordem: number; cor: string | null; tipo_etapa: string; ativo: boolean }
type Lead = {
  id: string; company_id: string; nome: string; empresa: string | null
  origem: string; canal_contato: string | null; etapa: string
  reuniao_agendada_em: string | null; valor_estimado: number | null
  responsavel_id: string | null; cliente_id: string | null; erp_cliente_id: string | null
  contato_email: string | null; contato_telefone: string | null
  motivo_perda: string | null; observacoes: string | null; criado_em: string
  etapa_desde: string | null; criado_por: string | null; deleted_at: string | null
}
// "há quanto tempo" curto: 45min · 6h · 3d 4h. Base para idade do lead e tempo na etapa.
function tempoCurto(iso: string | null): string {
  if (!iso) return '—'
  const ms = Date.now() - new Date(iso).getTime()
  if (ms < 60000) return 'agora'
  const min = Math.floor(ms / 60000)
  if (min < 60) return `${min}min`
  const h = Math.floor(min / 60)
  if (h < 24) return `${h}h`
  const d = Math.floor(h / 24), hr = h % 24
  return hr > 0 ? `${d}d ${hr}h` : `${d}d`
}
function diasDesde(iso: string | null): number { return iso ? (Date.now() - new Date(iso).getTime()) / 86400000 : 0 }
// Data relevante do lead p/ o filtro de período: entrada/movimento (etapa_desde) ou, se vazia, criação.
function dataLead(l: { etapa_desde: string | null; criado_em: string }): string { return (l.etapa_desde ?? l.criado_em ?? '').slice(0, 10) }

// req 4313d344 (tela 126) · LEAD SCORING determinístico — SEM IA paga. Pontua de 0 a 100 a chance de o lead
// avançar, só com o dado do próprio funil: ETAPA (quanto mais fundo, mais pontos), INTERAÇÃO (reunião agendada,
// contato e valor informados), ORIGEM (intenção) e TEMPO PARADO na etapa (quanto mais parado, mais esfria).
// A regra inteira fica aqui e é explicada no "?" (pm.leads.score). Pesos de origem com fallback neutro para
// origens configuradas por empresa (agency_lead_origem) que não estejam na lista built-in.
const ORIGEM_PESO: Record<string, number> = {
  indicacao: 12, 'indicação': 12, recomendacao: 12, 'recomendação': 12, cliente: 12,
  evento: 8, inbound: 8, parceiro: 8,
  site: 6, formulario: 6, 'formulário': 6, landing: 6,
  redes_sociais: 4, trafego_pago: 4, 'tráfego_pago': 4, anuncio: 4, 'anúncio': 4,
  prospeccao: 2, 'prospecção': 2, outbound: 2, lista: 2, lista_fria: 0,
}
type LeadScore = { pontos: number; nivel: 'quente' | 'morno' | 'frio'; fatores: string[] }
function scoreLead(
  l: { origem: string; etapa: string; etapa_desde: string | null; criado_em: string; reuniao_agendada_em: string | null; valor_estimado: number | null; contato_email: string | null; contato_telefone: string | null },
  idxEtapa: number, nAbertas: number,
): LeadScore {
  const fatores: string[] = []
  const etapaPts = nAbertas > 0 && idxEtapa >= 0 ? Math.round(((idxEtapa + 1) / nAbertas) * 38) : 0 // 0..38
  if (etapaPts > 0) fatores.push(`etapa do funil +${etapaPts}`)
  const reuniaoPts = l.reuniao_agendada_em ? 22 : 0
  if (reuniaoPts) fatores.push('reunião agendada +22')
  const valorPts = l.valor_estimado && Number(l.valor_estimado) > 0 ? 10 : 0
  if (valorPts) fatores.push('valor estimado +10')
  const contatoPts = (l.contato_email || l.contato_telefone) ? 8 : 0
  if (contatoPts) fatores.push('contato informado +8')
  const origemPts = ORIGEM_PESO[l.origem] ?? 3 // neutro p/ origem custom
  if (origemPts) fatores.push(`origem +${origemPts}`)
  const diasParado = Math.floor(diasDesde(l.etapa_desde ?? l.criado_em))
  const paradoPts = -Math.min(25, Math.max(0, diasParado)) // −1/dia na etapa, até −25
  if (paradoPts < 0) fatores.push(`parado há ${diasParado} dias ${paradoPts}`)
  const pontos = Math.max(0, Math.min(100, etapaPts + reuniaoPts + valorPts + contatoPts + origemPts + paradoPts))
  const nivel: LeadScore['nivel'] = pontos >= 70 ? 'quente' : pontos >= 40 ? 'morno' : 'frio'
  return { pontos, nivel, fatores }
}
type FormLead = {
  empresa: string; nome: string; contato_email: string; contato_telefone: string
  canal_contato: string; origem: string; valor_estimado: string; erp_cliente_id: string | null
  observacoes: string
}
// erp_cliente_id: vínculo ao cadastro GE (erp_clientes) — NÃO agency_clientes. Corrige a FK do #1007.
const FORM0: FormLead = { empresa: '', nome: '', contato_email: '', contato_telefone: '', canal_contato: '', origem: 'trafego_pago', valor_estimado: '', erp_cliente_id: null, observacoes: '' }

// PM-2 · proposta ligada ao lead. propMap (chip) usa só critérios FORTES (lead_id/erp_cliente_id);
// o clique chama o resolvedor de cascata no servidor (fn_pm_proposta_do_lead), que é a autoridade.
type PropRef = { id: string; titulo: string; status: string; valor_total: number | null; lead_id: string | null; erp_cliente_id: string | null }
// #57/#59 · no lead o contrato é só comunicação: mostra a situação que está no contrato da Gestão Empresarial.
const SITUACAO_CONTRATO: Record<string, string> = { solicitado: 'solicitado', em_elaboracao: 'em elaboração', aguardando_info: 'aguardando informação', em_revisao: 'em revisão', aguardando_aprovacao: 'aguardando aprovação', ativo: 'ativo' }
function situacaoContrato(st: string | null | undefined) { return SITUACAO_CONTRATO[st ?? ''] ?? (st ?? '—') }
// #59 PDOIS · contrato de fee por cliente (erp_contratos.cliente_id = lead.erp_cliente_id) -> "Ver contrato".
type ContratoRef = { id: string; numero: string | null; status: string | null }
type PropCascata = { id: string; titulo: string; status: string; valor_total: number | null; criterio: string }

export default function LeadsPage() {
  const router = useRouter()
  const { selInfo, companyIds } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)

  const [leads, setLeads] = useState<Lead[]>([])
  const [etapas, setEtapas] = useState<Etapa[]>([])
  const [loading, setLoading] = useState(true)
  const [respMap, setRespMap] = useState<Record<string, string>>({})
  const [uid, setUid] = useState<string | null>(null)
  // filtros (Canal removido — Demanda 3 Luzardo: só "Origem do Lead")
  const [fOrigem, setFOrigem] = useState('todas')
  const [fResp, setFResp] = useState('todos')
  const [busca, setBusca] = useState('')
  // Filtro de período (Luzardo #3) — Mês/Trimestre/Ano/Personalizado. Data do lead = etapa_desde (movimento) ?? criado_em.
  const [fPeriodo, setFPeriodo] = useState<'todos' | 'mes' | 'trimestre' | 'ano' | 'custom'>('todos')
  const [pIni, setPIni] = useState('')
  const [pFim, setPFim] = useState('')
  // modal + cadastro rápido
  const [novo, setNovo] = useState(false)
  const [form, setForm] = useState<FormLead>(FORM0)
  const [editando, setEditando] = useState<Lead | null>(null)   // Demanda 2: modal de edição
  const [menuLead, setMenuLead] = useState<string | null>(null) // Demanda 1: "⋯" do card (ganhar/perder/converter)
  // #59 PDOIS parte 2: solicitar elaboração de contrato a partir do lead (modo manual, cliente pré-preenchido)
  const [solicitarCli, setSolicitarCli] = useState<{ cliId: string | null } | null>(null)
  const [reuniaoLead, setReuniaoLead] = useState<Lead | null>(null) // modal de agendamento de reunião
  const [cadCliente, setCadCliente] = useState(false) // CEO 18/11: "cadastrar cliente" abre o cadastro COMPLETO do GE (PessoaForm)
  const [detalheLead, setDetalheLead] = useState<Lead | null>(null) // detalhe da reunião (clique no (calendário))
  const [reunioesMap, setReunioesMap] = useState<Record<string, { data: string; hora: string | null; link: string | null; local: string | null }>>({})
  // #97/#98 Pdois · tarefas do lead (no lugar do registro de reunião) + "Minhas tarefas"
  const [tarefas, setTarefas] = useState<Tarefa[]>([])
  const [tarefasLead, setTarefasLead] = useState<Lead | null>(null)
  const [minhasOpen, setMinhasOpen] = useState(false)
  const [cliTermo, setCliTermo] = useState('')
  const [cliSug, setCliSug] = useState<{ id: string; nome: string; doc: string | null }[]>([])
  const [cliBuscando, setCliBuscando] = useState(false)
  const cliTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // RD-106: exclusão por MODAL com motivo (nada de window.prompt).
  const [excluirAlvo, setExcluirAlvo] = useState<Lead | null>(null)
  const [motivoExcl, setMotivoExcl] = useState('')
  const [ganharAlvo, setGanharAlvo] = useState<Lead | null>(null) // RD-106: confirmação no modal do kit (sem confirm() nativo)
  const [perderAlvo, setPerderAlvo] = useState<Lead | null>(null) // RD-106: motivo da perda no modal do kit (sem prompt() nativo)
  const [motivoPerda, setMotivoPerda] = useState('')
  const [cfgOpen, setCfgOpen] = useState(false)
  const [origemCfgOpen, setOrigemCfgOpen] = useState(false)
  const [formPublicoOpen, setFormPublicoOpen] = useState(false)
  const [origens, setOrigens] = useState<Origem[]>([])
  // PM-1 · semáforo unificado (fn_crm_leads_tempo): lead_id -> 'verde'|'amarelo'|'vermelho'
  const [semaforoMap, setSemaforoMap] = useState<Record<string, string>>({})
  // PM-2 · propostas fortes por lead (chip) + seletor quando há várias / match fraco por título
  const [propMap, setPropMap] = useState<Record<string, PropRef[]>>({})
  const [contratoMap, setContratoMap] = useState<Record<string, ContratoRef>>({}) // #59 · por erp_cliente_id
  const [seletor, setSeletor] = useState<{ lead: Lead; propostas: PropCascata[]; fraco: boolean } | null>(null)

  const carregarEtapas = useCallback(async () => {
    if (!empresa) { setEtapas([]); return }
    const { data } = await supabase.rpc('fn_funil_etapas_listar', { p_company_id: empresa, p_tipo_funil: TIPO_FUNIL })
    setEtapas(((data ?? []) as Etapa[]).slice().sort((a, b) => a.ordem - b.ordem))
  }, [empresa])

  const carregarOrigens = useCallback(async () => {
    if (!empresa) { setOrigens([]); return }
    const { data } = await supabase.rpc('fn_agency_origens_listar', { p_company_id: empresa })
    setOrigens(((data ?? []) as Origem[]).slice().sort((a, b) => a.ordem - b.ordem))
  }, [empresa])
  const origemLabel = useCallback((v: string) => origens.find((o) => o.chave === v)?.nome ?? v, [origens])

  const carregar = useCallback(async () => {
    if (!empresa) { setLeads([]); setLoading(false); return }
    setLoading(true)
    const { data } = await supabase.from('agency_leads').select('*').eq('company_id', empresa).is('deleted_at', null).order('criado_em', { ascending: false })
    const rows = (data ?? []) as Lead[]
    setLeads(rows)
    // PM-2 · propostas da empresa -> mapa por lead (critérios fortes: lead_id ou erp_cliente_id) p/ o chip
    const { data: props } = await supabase.from('agency_propostas')
      .select('id, titulo, status, valor_total, lead_id, erp_cliente_id')
      .eq('company_id', empresa).is('deleted_at', null)
    const pr = (props ?? []) as PropRef[]
    const pm: Record<string, PropRef[]> = {}
    for (const l of rows) {
      const fortes = pr.filter((p) => p.lead_id === l.id || (!!l.erp_cliente_id && p.erp_cliente_id === l.erp_cliente_id))
      if (fortes.length) pm[l.id] = fortes
    }
    setPropMap(pm)
    // #59 PDOIS · contrato de fee por cliente (erp_contratos.cliente_id = lead.erp_cliente_id). Se existe
    // solicitação/ativo, o botão do card vira "Ver contrato" (abre a aba fee no contrato). Mapa por cliente.
    const cliIds = Array.from(new Set(rows.map((l) => l.erp_cliente_id).filter(Boolean))) as string[]
    const cm: Record<string, ContratoRef> = {}
    if (cliIds.length) {
      const { data: cts } = await supabase.from('erp_contratos')
        .select('id, numero, status, cliente_id, created_at')
        .eq('company_id', empresa).in('cliente_id', cliIds)
        .in('status', ['solicitado', 'em_elaboracao', 'aguardando_info', 'em_revisao', 'aguardando_aprovacao', 'ativo'])
        .order('created_at', { ascending: false })
      for (const c of (cts ?? []) as { id: string; numero: string | null; status: string | null; cliente_id: string }[]) {
        if (c.cliente_id && !cm[c.cliente_id]) cm[c.cliente_id] = { id: c.id, numero: c.numero, status: c.status } // 1º = mais recente
      }
    }
    setContratoMap(cm)
    // PM-1 · semáforo do MOTOR ÚNICO (RD-52) — régua da crm_alerta_config (PDois 7/10), fallback 3/7.
    const { data: sems } = await supabase.rpc('fn_crm_leads_tempo', { p_company_id: empresa })
    const sm: Record<string, string> = {}
    for (const s of (sems ?? []) as { lead_id: string; semaforo: string }[]) sm[s.lead_id] = s.semaforo
    setSemaforoMap(sm)
    // PM-QW #14 · nomes via RPC do tenant (RD-26): from('users') direto vem VAZIO p/ não-admin (RLS)
    // -> o nome do responsável nunca aparecia. fn_usuarios_da_empresa é SECURITY DEFINER e resolve.
    const { data: us } = await supabase.rpc('fn_usuarios_da_empresa', { p_company_id: empresa })
    const m: Record<string, string> = {}
    // #56: nome de exibição = full_name; fallback = e-mail INTEIRO (nunca a parte antes do "@").
    for (const u of (us ?? []) as { id: string; full_name: string | null; email: string | null }[]) {
      m[u.id] = nomeUsuario(u)
    }
    setRespMap(m)
    // reuniões vinculadas (erp_agendamento comercial · dados.lead_id) -> mapa por lead (a mais recente)
    const { data: ags } = await supabase.from('erp_agendamento')
      .select('data, hora_inicio, link_reuniao, local, dados')
      .eq('company_id', empresa).eq('origem_modulo', 'comercial')
      .order('data', { ascending: false })
    const rm: Record<string, { data: string; hora: string | null; link: string | null; local: string | null }> = {}
    for (const a of (ags ?? []) as { data: string; hora_inicio: string | null; link_reuniao: string | null; local: string | null; dados: { lead_id?: string } | null }[]) {
      const lid = a.dados?.lead_id
      if (lid && !rm[lid]) rm[lid] = { data: a.data, hora: a.hora_inicio, link: a.link_reuniao, local: a.local }
    }
    setReunioesMap(rm)
    // #97/#98 · tarefas da empresa (RLS por empresa) -> por lead e "Minhas tarefas".
    // A fazer vem INTEIRO; o histórico (feita/cancelada) só as 500 mais recentes. Numa consulta só, o teto de 1000
    // linhas da API cortava as tarefas a fazer de datas futuras quando o histórico crescia ("Minhas tarefas" sumia
    // com a tarefa nova — causa da @pos-migration vermelha, run 306).
    const [{ data: aFazer }, { data: historico }] = await Promise.all([
      supabase.from('agency_lead_tarefa').select(SELECT_TAREFA)
        .eq('company_id', empresa).eq('situacao', 'a_fazer').order('data').order('hora', { nullsFirst: true }),
      supabase.from('agency_lead_tarefa').select(SELECT_TAREFA)
        .eq('company_id', empresa).neq('situacao', 'a_fazer').order('data', { ascending: false }).limit(500),
    ])
    setTarefas([...(aFazer ?? []), ...(historico ?? [])] as Tarefa[])
    setLoading(false)
  }, [empresa])

  useEffect(() => { void carregar() }, [carregar])
  useEffect(() => { void carregarEtapas() }, [carregarEtapas])
  useEffect(() => { void carregarOrigens() }, [carregarOrigens])
  useEffect(() => { void supabase.auth.getUser().then(({ data }) => setUid(data.user?.id ?? null)) }, [])
  // aviso do sino (#98) abre direto "Minhas tarefas": /dashboard/pm/leads?tarefas=minhas
  useEffect(() => {
    try { if (new URLSearchParams(window.location.search).get('tarefas') === 'minhas') setMinhasOpen(true) } catch { /* sem window */ }
  }, [])
  const tarefasPorLead = useMemo(() => {
    const m: Record<string, Tarefa[]> = {}
    for (const t of tarefas) if (t.lead_id) (m[t.lead_id] ??= []).push(t)
    return m
  }, [tarefas])
  const minhas = useMemo(() => tarefas.filter((t) => t.situacao === 'a_fazer' && !!uid && t.responsavel_id === uid), [tarefas, uid])
  const leadsPorId = useMemo(() => Object.fromEntries(leads.map((l) => [l.id, l])), [leads])
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3000); return () => clearTimeout(t) }, [toast])

  const etapaCfg = useCallback((chave: string) => etapas.find((e) => e.chave === chave) ?? { id: chave, chave, rotulo: chave, ordem: 999, cor: OFFWHITE, tipo_etapa: 'normal', ativo: true }, [etapas])
  const fechadas = useMemo(() => new Set(etapas.filter((e) => e.tipo_etapa !== 'normal').map((e) => e.chave)), [etapas])
  // req 4313d344 · lead scoring: ordem das etapas ABERTAS do funil (chave -> posição), base do peso de etapa.
  const etapasAbertasOrdem = useMemo(() => {
    const abertas = etapas.filter((e) => e.tipo_etapa === 'normal' && e.ativo).sort((a, b) => a.ordem - b.ordem)
    const idx: Record<string, number> = {}
    abertas.forEach((e, i) => { idx[e.chave] = i })
    return { idx, total: abertas.length }
  }, [etapas])
  const ganhoChaves = useMemo(() => new Set(etapas.filter((e) => e.tipo_etapa === 'ganho').map((e) => e.chave)), [etapas])
  const perdaChave = useMemo(() => etapas.find((e) => e.tipo_etapa === 'perda')?.chave ?? 'perdido', [etapas])

  // Intervalo do período selecionado (ISO yyyy-mm-dd) — null = todos.
  const periodoRange = useMemo<{ ini: string; fim: string } | null>(() => {
    if (fPeriodo === 'custom') return (pIni && pFim) ? { ini: pIni, fim: pFim } : null
    if (fPeriodo === 'todos') return null
    const now = new Date()
    const y = now.getFullYear(), m = now.getMonth()
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    if (fPeriodo === 'mes') return { ini: iso(new Date(y, m, 1)), fim: iso(new Date(y, m + 1, 0)) }
    if (fPeriodo === 'trimestre') { const q = Math.floor(m / 3); return { ini: iso(new Date(y, q * 3, 1)), fim: iso(new Date(y, q * 3 + 3, 0)) } }
    return { ini: iso(new Date(y, 0, 1)), fim: iso(new Date(y, 11, 31)) } // ano
  }, [fPeriodo, pIni, pFim])
  const filtrados = useMemo(() => {
    const q = busca.trim().toLowerCase()
    return leads.filter((l) =>
      (fOrigem === 'todas' || l.origem === fOrigem) &&
      (fResp === 'todos' || l.responsavel_id === fResp) &&
      (!periodoRange || (dataLead(l) >= periodoRange.ini && dataLead(l) <= periodoRange.fim)) &&
      (!q || [l.nome, l.empresa, l.contato_email, l.contato_telefone].some((x) => (x ?? '').toLowerCase().includes(q))))
  }, [leads, fOrigem, fResp, busca, periodoRange])
  // KPIs recalculados sobre os leads FILTRADOS (responsável + período + origem/busca) — Luzardo #2/#3 (RD-51).
  const kpis = useMemo(() => {
    const total = filtrados.length
    const ganhos = filtrados.filter((l) => ganhoChaves.has(l.etapa)).length
    return {
      total,
      emAberto: filtrados.filter((l) => !fechadas.has(l.etapa)).length,
      ganhos,
      // Conversão = ganhos / total do filtro atual (inteiro %). Sem leads, 0% (nunca divide por zero).
      conversao: total > 0 ? Math.round((ganhos / total) * 100) : 0,
      // Parados +7 dias = leads ABERTOS sem movimento (etapa_desde, ou criação) há mais de 7 dias.
      parados7: filtrados.filter((l) => !fechadas.has(l.etapa) && diasDesde(l.etapa_desde ?? l.criado_em) > 7).length,
      // Valor do lead = estimado; sem estimado, cai no maior valor de proposta viva (não recusada) ligada a ele.
      pipeline: filtrados.filter((l) => !fechadas.has(l.etapa)).reduce((s, l) => {
        const est = Number(l.valor_estimado ?? 0)
        if (est > 0) return s + est
        const props = (propMap[l.id] ?? []).filter((p) => p.status !== 'recusada' && p.status !== 'rejeitada' && p.status !== 'cancelada')
        return s + props.reduce((m, p) => Math.max(m, Number(p.valor_total ?? 0)), 0)
      }, 0),
    }
  }, [filtrados, fechadas, ganhoChaves, propMap])

  // ── autocomplete de cliente (GE) ────────────────────────────────────────────
  const buscarClientes = useCallback(async (t: string) => {
    if (!empresa) return
    const q = t.trim()
    if (q.length < 2) { setCliSug([]); return }
    setCliBuscando(true)
    try {
      const { data } = await supabase.rpc('fn_cliente_buscar', { p_company_id: empresa, p_termo: q, p_limit: 8 })
      const res = ((data as { resultados?: { cliente_id: string; nome: string; cnpj_cpf: string | null }[] } | null)?.resultados) ?? []
      setCliSug(res.map((r) => ({ id: r.cliente_id, nome: r.nome, doc: r.cnpj_cpf })))
    } finally { setCliBuscando(false) }
  }, [empresa])
  const onCliTermo = (v: string) => {
    setCliTermo(v); setForm((f) => ({ ...f, empresa: v, erp_cliente_id: null }))
    if (cliTimer.current) clearTimeout(cliTimer.current)
    cliTimer.current = setTimeout(() => void buscarClientes(v), 250)
  }
  async function escolherCliente(c: { id: string; nome: string }) {
    setCliSug([]); setCliTermo(c.nome)
    const { data } = await supabase.from('erp_clientes').select('email, telefone, celular, whatsapp').eq('id', c.id).maybeSingle()
    const d = (data ?? {}) as { email?: string | null; telefone?: string | null; celular?: string | null; whatsapp?: string | null }
    setForm((f) => ({ ...f, empresa: c.nome, erp_cliente_id: c.id, contato_email: d.email ?? f.contato_email, contato_telefone: d.telefone || d.celular || d.whatsapp || f.contato_telefone }))
    setToast('Cliente vinculado — dados preenchidos.')
  }
  // Criação inline de cliente GE espelhando o cadastro: se o que foi digitado é um CNPJ válido, consulta a
  // BrasilAPI (rota interna, custo zero — NÃO é IA) e cria com razão social + CNPJ reais. NUNCA grava o CNPJ
  // como nome nem deixa o CNPJ nulo quando um CNPJ foi digitado. Se o CNPJ já existe, a fn_cliente_criar_inline
  // deduplica pela guarda e vincula. Retorna o erp_cliente_id ou null (e já mostra o toast de erro).
  async function criarClienteGE(nomeRaw: string, emailFb: string | null, telFb: string | null): Promise<string | null> {
    const nome = (nomeRaw || '').trim()
    const dig = soDigitosCnpj(nome)
    let pNome = nome
    let pCpfCnpj: string | null = null
    const extra: Record<string, string | null> = { email: emailFb || null, telefone: telFb || null }
    if (cnpjValido(dig)) {
      const r = await consultarCNPJ(dig)
      if (r.status === 'ok') {
        pNome = (r.dados.razao_social || r.dados.nome_fantasia || '').trim() || nome
        pCpfCnpj = dig
        extra.email = emailFb || r.dados.email
        extra.telefone = telFb || r.dados.telefone
        // endereço do cadastro (BrasilAPI) -> cliente completo
        extra.logradouro = r.dados.logradouro; extra.numero = r.dados.numero; extra.bairro = r.dados.bairro
        extra.cidade = r.dados.cidade; extra.uf = r.dados.uf; extra.cep = r.dados.cep
      } else {
        setToast('Não consegui buscar esse CNPJ agora. Confira o número ou tente de novo em instantes — para não cadastrar o cliente sem nome.')
        return null
      }
    }
    const { data, error } = await supabase.rpc('fn_cliente_criar_inline', { p_company_id: empresa, p_nome: pNome, p_cpf_cnpj: pCpfCnpj, p_extra: extra })
    if (error) { setToast(erroAmigavel(error, 'Não foi possível concluir a ação. Tente de novo.')); return null }
    return data as string | null
  }

  async function criar() {
    if (!empresa) return
    if (!form.empresa.trim() && !form.nome.trim()) { setToast('Informe a empresa ou o contato.'); return }
    setBusy(true)
    const { error } = await supabase.rpc('fn_agency_lead_criar', {
      p_campos: {
        company_id: empresa, empresa: form.empresa.trim() || null, nome: form.nome.trim() || null,
        contato_email: form.contato_email.trim() || null, contato_telefone: form.contato_telefone.trim() || null,
        canal_contato: form.canal_contato.trim() || null, origem: form.origem,
        valor_estimado: moedaParaNumero(form.valor_estimado), // #6874: campo mascarado (R$) -> número
        erp_cliente_id: form.erp_cliente_id, cliente_id: null, responsavel_id: uid,
        observacoes: form.observacoes.trim() || null,
      },
    })
    setBusy(false)
    if (error) { setToast(erroAmigavel(error, 'Não foi possível concluir a ação. Tente de novo.')); return }
    setNovo(false); setForm(FORM0); setCliTermo(''); setCliSug([])
    setToast('Lead CRIADO.'); void carregar()
  }

  async function moverEtapa(l: Lead, etapa: string) {
    if (l.etapa === etapa) return
    await supabase.from('agency_leads').update({ etapa, atualizado_em: new Date().toISOString() }).eq('id', l.id)
    setLeads((arr) => arr.map((x) => (x.id === l.id ? { ...x, etapa } : x)))   // otimista
    setToast(`Movido para ${etapaCfg(etapa).rotulo}.`)
  }
  function ganhar(l: Lead) { setGanharAlvo(l) } // abre o modal de confirmação (kit)
  async function confirmarGanhar() {
    const l = ganharAlvo
    if (!l) return
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_agency_lead_ganhar', { p_lead_id: l.id })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setToast(erroAmigavel(error, 'Não foi possível concluir a ação. Tente de novo.')); return }
    setGanharAlvo(null)
    setToast('GANHOU · proposta pronta.'); void carregar()
    setTimeout(() => router.push('/dashboard/pm/propostas'), 700)
  }
  function perder(l: Lead) { setMotivoPerda(''); setPerderAlvo(l) } // abre o modal com o motivo (kit)
  async function confirmarPerder() {
    const l = perderAlvo
    if (!l) return
    if (!motivoPerda.trim()) { setToast('Informe o motivo da perda.'); return }
    setBusy(true)
    const { error } = await supabase.from('agency_leads').update({ etapa: perdaChave, motivo_perda: motivoPerda.trim(), atualizado_em: new Date().toISOString() }).eq('id', l.id)
    setBusy(false)
    if (error) { setToast(erroAmigavel(error, 'Não foi possível marcar como perdido. Tente de novo.')); return }
    setPerderAlvo(null); setMotivoPerda('')
    setToast('Marcado como PERDIDO.'); void carregar()
  }
  // Converter: liga/cria um cadastro GE (erp_clientes) -> erp_cliente_id (não cliente_id/FK agency) e vai às Propostas.
  async function converter(l: Lead) {
    if (!empresa) return
    setBusy(true)
    try {
      let cid = l.erp_cliente_id
      if (!cid) {
        const nome = (l.empresa || l.nome || '').trim()
        if (!nome) { setToast('Lead sem empresa/contato para criar cliente.'); return }
        const novoCid = await criarClienteGE(nome, l.contato_email || null, l.contato_telefone || null)
        if (!novoCid) return
        cid = novoCid
        if (cid) await supabase.from('agency_leads').update({ erp_cliente_id: cid, atualizado_em: new Date().toISOString() }).eq('id', l.id)
      }
      setToast('Cliente ligado ao lead · Propostas.'); void carregar()
      setTimeout(() => router.push('/dashboard/pm/propostas'), 700)
    } finally { setBusy(false) }
  }

  // PM-2 · Proposta: resolve o destino no SERVIDOR por cascata (lead_id -> erp_cliente_id -> título).
  //  1 forte -> abre direto · várias -> seletor · só título -> lista com aviso · nenhuma -> cria pré-preenchida.
  function abrirProposta(id: string) { router.push(`/dashboard/pm/propostas?proposta=${id}&from=leads`) }
  // #59 PDOIS · abre a aba "Solicitações & Fee" já no contrato (ContratosFeePanel aceita ?c=<id>).
  function verContrato(id: string) { router.push(`/dashboard/contratos?tab=fee&c=${id}`) }
  async function criarPropostaDoLead(l: Lead) {
    // cria vinculada + pré-preenchida (grava lead_id sempre; total vem dos itens — trava do PR-B)
    const { data: c, error } = await supabase.rpc('fn_agency_lead_proposta_criar', { p_lead_id: l.id })
    const cr = c as { ok?: boolean; id?: string; erro?: string } | null
    if (error || !cr?.ok || !cr.id) { setToast(erroAmigavel(error, 'Não foi possível criar a proposta a partir do lead. Tente de novo.')); return }
    // criar proposta = avançar: move o lead pra etapa "proposta" se existir no funil
    const propChave = etapas.find((e) => e.chave === 'proposta')?.chave
    if (propChave && l.etapa !== propChave) {
      await supabase.from('agency_leads').update({ etapa: propChave, atualizado_em: new Date().toISOString() }).eq('id', l.id)
    }
    abrirProposta(cr.id)
  }
  async function proposta(l: Lead) {
    setBusy(true)
    try {
      const { data } = await supabase.rpc('fn_pm_proposta_do_lead', { p_lead_id: l.id })
      const r = data as { ok?: boolean; propostas?: PropCascata[] } | null
      const lista = (r?.ok && r.propostas) ? r.propostas : []
      const fortes = lista.filter((p) => p.criterio === '1_lead' || p.criterio === '2_cliente')
      const fracas = lista.filter((p) => p.criterio === '3_titulo')
      if (fortes.length === 1) { abrirProposta(fortes[0].id); return }             // 1 forte -> abre direto
      if (fortes.length > 1) { setSeletor({ lead: l, propostas: fortes, fraco: false }); return }  // várias -> seletor
      if (fracas.length > 0) { setSeletor({ lead: l, propostas: fracas, fraco: true }); return }    // só título -> aviso
      await criarPropostaDoLead(l)                                                  // nenhuma -> cria pré-preenchida
    } finally { setBusy(false) }
  }

  // Excluir lead = soft-delete (RD-54/55: não some do banco). Gate no servidor
  // (responsável/criador/admin) — mensagem clara se não puder.
  // RD-106: abre o MODAL de confirmação (sem window.prompt); a exclusão real é confirmarExcluir().
  function excluirLead(l: Lead) {
    setMotivoExcl('')
    setExcluirAlvo(l)
  }
  async function confirmarExcluir() {
    const l = excluirAlvo
    if (!l) return
    setBusy(true)
    try {
      // RD-98 p4: a exclusão fica rastreável (quem/quando/motivo + audit_log). O motivo é opcional, mas registrado.
      const { data, error } = await supabase.rpc('fn_crm_lead_excluir', { p_lead_id: l.id, p_motivo: motivoExcl.trim() || null })
      const r = data as { ok?: boolean; erro?: string; orientacao?: string } | null
      if (error || !r?.ok) {
        setToast(r?.orientacao ?? (r?.erro === 'sem_permissao'
          ? 'Só o responsável, quem criou ou um admin podem excluir este lead.'
          : erroAmigavel(error, 'Não foi possível excluir o lead. Tente de novo.')))
        return
      }
      setExcluirAlvo(null)
      setToast('Lead excluído.')
      await carregar()
    } finally { setBusy(false) }
  }

  if (!empresa) return <div style={{ padding: 32, color: TEXTM, background: OFFWHITE, minHeight: '100vh' }}>Selecione uma empresa no topo.</div>

  return (
    <div style={{ background: OFFWHITE, minHeight: '100vh', padding: '24px 18px', color: ESPRESSO }}>
      <div style={{ maxWidth: 'var(--ps-pagina-max, 1440px)', margin: '0 auto' }}>
        <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
          <div>
            <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', textTransform: 'uppercase', letterSpacing: 1, color: DOURADO, fontWeight: 700 }}>P&amp;M · Comercial</div>
            <h1 style={{ fontSize: 'var(--ps-fs-xl, 28px)', fontWeight: 700, margin: '2px 0 0' }}>Leads · CRM de entrada</h1>
            <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM, margin: '4px 0 0' }}>Funil da agência: da prospecção ao ganho. Arraste o card entre as etapas.</p>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={() => setMinhasOpen(true)} style={{ ...btnGhost, borderColor: minhas.some(atrasada) ? RED : BORDA }} data-testid="minhas-tarefas-abrir" title="Tarefas a fazer que estão com você">
              <ListChecks size={15} aria-hidden /> Minhas tarefas{minhas.length ? ` (${minhas.length})` : ''}
            </button>
            <button onClick={() => setCfgOpen(true)} style={btnGhost} data-testid="funil-config" title="Configurar etapas do funil"><Settings size={15} aria-hidden /> Configurar funil</button>
            <button onClick={() => setOrigemCfgOpen(true)} style={btnGhost} data-testid="origem-config" title="Configurar origens do lead"><Settings size={15} aria-hidden /> Origens</button>
            <button onClick={() => setFormPublicoOpen(true)} style={btnGhost} data-testid="form-publico-abrir" title="Link público para captar leads sem login"><Link2 size={15} aria-hidden /> Formulário público</button>
            <button onClick={() => { setForm(FORM0); setCliTermo(''); setCliSug([]); setNovo(true) }} style={btnPri} data-testid="lead-novo">+ Novo lead</button>
          </div>
        </header>

        <FaixaKpi
          carregando={loading}
          itens={[
            { rotulo: 'Leads no funil', valor: String(kpis.emAberto), ajudaChave: 'pm.leads.kpi_em_aberto' },
            { rotulo: 'Valor em pipeline', valor: brl(kpis.pipeline), ajudaChave: 'pm.leads.kpi_pipeline' },
            { rotulo: 'Conversão', valor: `${kpis.conversao}%`, ajudaChave: 'pm.leads.kpi_conversao' },
            { rotulo: 'Parados +7 dias', valor: String(kpis.parados7), quedaEhBoa: true, ajudaChave: 'pm.leads.kpi_parados7' },
          ]}
        />

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12, flexWrap: 'wrap' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
            <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar contato/empresa/email…" style={{ ...inp, minWidth: 220 }} />
            <AjudaCampo chave="pm.leads.filtro_busca" />
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
            <select value={fOrigem} onChange={(e) => setFOrigem(e.target.value)} style={inp} aria-label="Origem">
              <option value="todas">Origem: todas</option>
              {origens.map((o) => <option key={o.chave} value={o.chave}>{o.nome}</option>)}
            </select>
            <AjudaCampo chave="pm.leads.filtro_origem" />
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
            <select value={fResp} onChange={(e) => setFResp(e.target.value)} style={inp} aria-label="Responsável">
              <option value="todos">Responsável: todos</option>
              {uid && <option value={uid}>Meus leads</option>}
              {Object.entries(respMap).sort((a, b) => a[1].localeCompare(b[1])).map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}
            </select>
            <AjudaCampo chave="pm.leads.filtro_responsavel" />
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
            <select value={fPeriodo} onChange={(e) => setFPeriodo(e.target.value as typeof fPeriodo)} style={inp} aria-label="Período">
              <option value="todos">Período: todos</option>
              <option value="mes">Mês atual</option>
              <option value="trimestre">Trimestre atual</option>
              <option value="ano">Ano atual</option>
              <option value="custom">Personalizado…</option>
            </select>
            <AjudaCampo chave="pm.leads.filtro_periodo" />
          </span>
          {fPeriodo === 'custom' && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
              <input type="date" value={pIni} onChange={(e) => setPIni(e.target.value)} style={inp} aria-label="Início do período" />
              <input type="date" value={pFim} onChange={(e) => setPFim(e.target.value)} style={inp} aria-label="Fim do período" />
              <AjudaCampo chave="pm.leads.filtro_periodo_custom" />
            </span>
          )}
        </div>

        {loading ? <div style={{ padding: 40, textAlign: 'center', color: TEXTM }}>Carregando…</div>
          : etapas.length === 0 ? (
            <div style={{ padding: 40, textAlign: 'center', color: TEXTM, background: 'var(--ps-superficie)', border: `1px dashed ${BORDA}`, borderRadius: 12 }}>
              Nenhuma etapa configurada. <button onClick={() => setCfgOpen(true)} style={{ ...btnSec, display: 'inline-block', marginLeft: 6 }}>Configurar funil</button>
            </div>
          ) : (
          <>
          {/* RD-95: o quadro é dinâmico (colunas = etapas do funil) e os cards repetem as mesmas ações — o "?"
              fica no cabeçalho do quadro (explica colunas e ações uma vez), em vez de poluir cada card (RD-99). */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', padding: '0 2px 8px', fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>Colunas = etapas do funil<AjudaCampo chave="pm.leads.kanban_colunas" /></span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>Ações do card<AjudaCampo chave="pm.leads.kanban_acoes" /></span>
          </div>
          <QuadroFunil
            colunas={etapas.map((e) => ({ chave: e.chave, rotulo: e.rotulo, cor: e.cor, tipo: e.tipo_etapa }))}
            itens={filtrados}
            idDe={(l) => l.id}
            colunaDe={(l) => l.etapa}
            valorDe={(l) => Number(l.valor_estimado ?? 0)}
            onMover={(l, chave) => void moverEtapa(l, chave)}
            testIdCartao="lead-card"
            estiloCartao={(l) => {
              // PM-1 · semáforo do motor único (crm_alerta_config; PDois 7/10, fallback 3/7). Sem régua no front.
              const sem = fechadas.has(l.etapa) ? 'verde' : (semaforoMap[l.id] ?? 'verde')
              return { border: sem === 'vermelho' ? `1.5px solid ${RED}` : sem === 'amarelo' ? `1.5px solid ${DOURADO}` : `1px solid ${BORDA}` }
            }}
            renderCartao={(l) => {
              const fim = fechadas.has(l.etapa)
              const ct = l.erp_cliente_id ? contratoMap[l.erp_cliente_id] : undefined // #59 · contrato do cliente, se houver
              // PM-1 · semáforo do motor único (crm_alerta_config; PDois 7/10, fallback 3/7). Sem régua no front.
              const dEtapa = Math.floor(diasDesde(l.etapa_desde))
              const sem = fim ? 'verde' : (semaforoMap[l.id] ?? 'verde')
              const corEtapa = sem === 'vermelho' ? RED : sem === 'amarelo' ? DOURADO : TEXTM
              // req 4313d344 · lead scoring determinístico (só no lead ABERTO; lead ganho/perdido não pontua).
              const score = fim ? null : scoreLead(l, etapasAbertasOrdem.idx[l.etapa] ?? -1, etapasAbertasOrdem.total)
              const scoreCor = score?.nivel === 'quente' ? GREEN : score?.nivel === 'morno' ? DOURADO : TEXTM
              const scoreBg = score?.nivel === 'quente' ? GREEN_TINT
                : score?.nivel === 'morno' ? 'color-mix(in srgb, var(--ps-destaque) 16%, var(--ps-superficie))'
                : 'color-mix(in srgb, var(--ps-texto-suave) 12%, var(--ps-superficie))'
              return (
                <>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <strong style={{ fontSize: 'var(--ps-fs-sm, 14px)' }}>{l.empresa || l.nome}</strong>
                            {(l.erp_cliente_id || l.cliente_id) && <span title="Cliente cadastrado na GE" style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: GREEN, background: GREEN_TINT, borderRadius: 999, padding: '1px 6px' }}><Check size={11} aria-hidden /> cliente</span>}
                            {score && (
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                                <span data-testid="lead-score" title={`Chance de avançar: ${score.pontos}/100 (${score.nivel}). ${score.fatores.join(' · ')}`}
                                  style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: scoreCor, background: scoreBg, borderRadius: 999, padding: '1px 7px' }}>
                                  {score.pontos} · {score.nivel}
                                </span>
                                <AjudaCampo chave="pm.leads.score" />
                              </span>
                            )}
                          </div>
                          {l.empresa && l.nome && l.nome !== l.empresa && <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>{l.nome}</div>}
                          <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginTop: 3 }}>
                            {origemLabel(l.origem)}{l.canal_contato ? ` · ${l.canal_contato}` : ''}{l.valor_estimado ? ` · ${brl(Number(l.valor_estimado))}` : ''}
                          </div>
                          {(l.contato_email || l.contato_telefone) && <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginTop: 2 }}>{[l.contato_telefone, l.contato_email].filter(Boolean).join(' · ')}</div>}
                          {l.responsavel_id && respMap[l.responsavel_id] && <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginTop: 2 }}>resp: {respMap[l.responsavel_id]}</div>}
                          {l.criado_por && l.criado_por !== l.responsavel_id && respMap[l.criado_por] && <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>criado por: {respMap[l.criado_por]}</div>}
                          <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginTop: 3, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }} title={new Date(l.criado_em).toLocaleString('pt-BR')}><Clock size={11} aria-hidden /> criado há {tempoCurto(l.criado_em)}</span>
                            {!fim && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: corEtapa, fontWeight: sem === 'verde' ? 400 : 700 }} title={sem === 'vermelho' ? 'Lead parado além do limite (config. em Configurações · Alertas)' : sem === 'amarelo' ? 'Atenção: tempo elevado nesta etapa' : undefined}><Timer size={11} aria-hidden /> {dEtapa} {dEtapa === 1 ? 'dia' : 'dias'} nesta etapa</span>}
                          </div>
                          {l.reuniao_agendada_em && (
                            <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: DOURADO, marginTop: 2, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <button onClick={(e) => { e.stopPropagation(); setDetalheLead(l) }} title="Ver detalhes da reunião"
                                style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: 'none', border: 'none', color: DOURADO, fontWeight: 700, cursor: 'pointer', padding: 0, fontSize: 'var(--ps-fs-xs, 12px)' }}>
                                <Calendar size={12} aria-hidden /> {new Date(l.reuniao_agendada_em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                              </button>
                              {reunioesMap[l.id]?.link && (
                                <a href={reunioesMap[l.id]!.link!} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}
                                  style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: 'var(--ps-contraste)', background: DOURADO, borderRadius: 6, padding: '1px 7px', textDecoration: 'none' }}><Play size={10} aria-hidden /> entrar</a>
                              )}
                              {reunioesMap[l.id]?.local && <span style={{ color: TEXTM }}>· {reunioesMap[l.id]!.local}</span>}
                            </div>
                          )}
                          {(() => {
                            // #97/#98 · próxima tarefa a fazer do lead (atrasada em vermelho) + WhatsApp
                            const prox = (tarefasPorLead[l.id] ?? []).find((t) => t.situacao === 'a_fazer')
                            const wa = whatsappHref(l.contato_telefone)
                            if (!prox && !wa) return null
                            return (
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 3, flexWrap: 'wrap' }}>
                                {prox && (
                                  <button onClick={(e) => { e.stopPropagation(); setTarefasLead(l) }} data-testid="lead-tarefa-proxima"
                                    style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: atrasada(prox) ? RED : DOURADO, display: 'inline-flex', alignItems: 'center', gap: 4, flexWrap: 'wrap', textAlign: 'left' }}>
                                    <IconeTarefa tipo={prox.tipo} size={12} />
                                    <span>{tipoTarefa(prox.tipo).l} · {quando(prox)}{atrasada(prox) ? ' · atrasada' : ''}{prox.responsavel_id && respMap[prox.responsavel_id] ? ` · ${respMap[prox.responsavel_id]}` : ''}</span>
                                  </button>
                                )}
                                {wa && <a href={wa} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} data-testid="lead-whatsapp"
                                  style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: 'var(--ps-contraste)', background: GREEN, borderRadius: 6, padding: '1px 7px', textDecoration: 'none' }}><MessageCircle size={11} aria-hidden /> WhatsApp</a>}
                              </div>
                            )
                          })()}
                          {fim && l.motivo_perda && <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: RED, marginTop: 2 }}>motivo: {l.motivo_perda}</div>}
                          {/* PM-2 · chip da proposta ligada (abre direto). Vê antes de clicar. */}
                          {(propMap[l.id]?.length ?? 0) > 0 && (() => {
                            const p0 = propMap[l.id]![0]; const n = propMap[l.id]!.length
                            const aprovada = propMap[l.id]!.some((p) => p.status === 'aprovada')
                            return (
                              <button onClick={(e) => { e.stopPropagation(); void proposta(l) }} disabled={busy} title="Abrir proposta vinculada"
                                style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, width: '100%', textAlign: 'left', border: `1px solid ${aprovada ? GREEN : BORDA}`, borderRadius: 8, padding: '5px 8px', background: aprovada ? GREEN_TINT : CREMA, cursor: 'pointer', color: ESPRESSO, fontSize: 'var(--ps-fs-xs, 12px)' }}>
                                <FileText size={13} aria-hidden style={{ flexShrink: 0 }} />
                                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p0.titulo} <span style={{ color: TEXTM }}>· {p0.status}</span></span>
                                <span style={{ color: aprovada ? GREEN : DOURADO, fontWeight: 700, marginLeft: 'auto', whiteSpace: 'nowrap' }}>{n > 1 ? `+${n - 1}` : brl(Number(p0.valor_total ?? 0))}</span>
                              </button>
                            )
                          })()}
                          {fim && (
                            // #59 PDOIS · no fechamento (Ganho/Perda) o contrato é a AÇÃO PRINCIPAL, ao lado de Excluir.
                            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 6, alignItems: 'center' }}>
                              {ct
                                ? <button onClick={() => verContrato(ct.id)} title="Abrir a solicitação/contrato na aba Fee" style={chip(GREEN)}><Receipt size={13} aria-hidden /> Ver contrato{ct.numero ? ` nº ${ct.numero}` : ''} · {situacaoContrato(ct.status)}</button>
                                : <button disabled={busy} onClick={() => setSolicitarCli({ cliId: l.erp_cliente_id })} style={chip(DOURADO)}><Receipt size={13} aria-hidden /> Solicitar contrato</button>}
                              <button disabled={busy} onClick={() => void excluirLead(l)} style={chip(RED)}><Trash2 size={13} aria-hidden /> Excluir</button>
                            </div>
                          )}
                          {!fim && (
                            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 7, alignItems: 'center' }}>
                              {/* Demanda 1: ações do estágio no rodapé = Reunião + Proposta. Demanda 2: Editar. */}
                              {/* #97/#98 · Tarefas no lugar de "Reunião" (reunião virou um tipo de tarefa) */}
                              <button onClick={() => setTarefasLead(l)} style={chip(DOURADO)} data-testid="lead-tarefas">
                                <ListChecks size={13} aria-hidden /> Tarefas{(tarefasPorLead[l.id] ?? []).filter((t) => t.situacao === 'a_fazer').length ? ` (${(tarefasPorLead[l.id] ?? []).filter((t) => t.situacao === 'a_fazer').length})` : ''}
                              </button>
                              <button disabled={busy} onClick={() => void proposta(l)} style={chip(ESPRESSO)}><FileText size={13} aria-hidden /> Proposta</button>
                              {/* #59 PDOIS · botão de contrato VISÍVEL no rodapé (não mais escondido no ⋯). */}
                              {ct
                                ? <button onClick={() => verContrato(ct.id)} title="Abrir a solicitação/contrato na aba Fee" style={chip(GREEN)}><Receipt size={13} aria-hidden /> Ver contrato · {situacaoContrato(ct.status)}</button>
                                : <button disabled={busy} onClick={() => setSolicitarCli({ cliId: l.erp_cliente_id })} style={chip(DOURADO)}><Receipt size={13} aria-hidden /> Solicitar contrato</button>}
                              <button onClick={() => setEditando(l)} style={chip(DOURADO)}><Pencil size={13} aria-hidden /> Editar</button>
                              <button onClick={() => setMenuLead(menuLead === l.id ? null : l.id)} title="Mais ações" style={{ ...chip(TEXTM), fontWeight: 700 }}>⋯</button>
                              {menuLead === l.id && (
                                <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', width: '100%', marginTop: 2 }}>
                                  <button disabled={busy} onClick={() => { setMenuLead(null); ganhar(l) }} style={chip(GREEN)}><Check size={13} aria-hidden /> Ganhar</button>
                                  <button onClick={() => { setMenuLead(null); perder(l) }} style={chip(RED)}><X size={13} aria-hidden /> Perder</button>
                                  <button disabled={busy} onClick={() => { setMenuLead(null); void converter(l) }} style={chip(ESPRESSO)}><ArrowRight size={13} aria-hidden /> Converter</button>
                                  <button disabled={busy} onClick={() => { setMenuLead(null); void excluirLead(l) }} style={chip(RED)}><Trash2 size={13} aria-hidden /> Excluir</button>
                                </div>
                              )}
                            </div>
                          )}
                </>
              )
            }}
          />
          </>
        )}
      </div>

      {novo && (
        <div style={overlay} onClick={() => setNovo(false)}>
          <div style={modal} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ fontSize: 'var(--ps-fs-lg, 20px)', fontWeight: 700, margin: '0 0 4px' }}>Novo lead</h2>
            <p style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, margin: '0 0 10px' }}>Busque um cliente cadastrado (preenche sozinho) ou digite um novo.</p>

            <label style={lbl}>Empresa / cliente<AjudaCampo chave="pm.leads.novo_empresa" />
              <div style={{ position: 'relative' }}>
                <input style={{ ...inp, width: '100%' }} value={cliTermo || form.empresa} onChange={(e) => onCliTermo(e.target.value)} placeholder="Buscar cliente da GE ou digitar novo" data-testid="lead-cliente-busca" />
                {(cliSug.length > 0 || cliBuscando || (cliTermo.trim().length >= 2 && !form.erp_cliente_id)) && (
                  <div style={{ position: 'absolute', zIndex: 5, top: '100%', left: 0, right: 0, marginTop: 2, background: 'var(--ps-superficie)', border: `1px solid ${BORDA}`, borderRadius: 8, boxShadow: 'var(--ps-sombra)', maxHeight: 200, overflowY: 'auto' }}>
                    {cliBuscando && <div style={{ padding: '8px 10px', fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>Buscando…</div>}
                    {cliSug.map((c) => (
                      <button key={c.id} type="button" onMouseDown={(e) => { e.preventDefault(); void escolherCliente(c) }}
                        style={{ display: 'block', width: '100%', textAlign: 'left', border: 'none', background: 'none', padding: '8px 10px', fontSize: 'var(--ps-fs-sm, 14px)', cursor: 'pointer', color: ESPRESSO }}>
                        {c.nome}{c.doc ? <span style={{ color: TEXTM, fontSize: 'var(--ps-fs-xs, 12px)', marginLeft: 6 }}>· {c.doc}</span> : null}
                      </button>
                    ))}
                    <button type="button" disabled={busy} data-testid="lead-cadastrar-cliente" onMouseDown={(e) => { e.preventDefault(); setCadCliente(true) }}
                      style={{ display: 'block', width: '100%', textAlign: 'left', border: 'none', borderTop: `1px solid ${BORDA}`, background: DOURADO_TINT, padding: '8px 10px', fontSize: 'var(--ps-fs-xs, 12px)', cursor: 'pointer', color: DOURADO, fontWeight: 700 }}>
                      + Cadastrar cliente &quot;{(cliTermo || form.empresa).trim()}&quot; na GE (cadastro completo)
                    </button>
                  </div>
                )}
              </div>
            </label>
            {form.erp_cliente_id && <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-xs, 12px)', color: GREEN, marginTop: 4 }}><Check size={12} aria-hidden /> vinculado a um cliente cadastrado</div>}

            <label style={lbl}>Contato (nome)<AjudaCampo chave="pm.leads.novo_contato_nome" /><input style={inp} value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} placeholder="Pessoa de contato" /></label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <label style={lbl}>Email<AjudaCampo chave="pm.leads.novo_contato_email" /><input style={inp} value={form.contato_email} onChange={(e) => setForm({ ...form, contato_email: e.target.value })} /></label>
              <label style={lbl}>Telefone<AjudaCampo chave="pm.leads.novo_contato_telefone" /><input style={inp} value={form.contato_telefone} onChange={(e) => setForm({ ...form, contato_telefone: e.target.value })} /></label>
            </div>
            {/* QW6 (#19a): "Canal" removido — o banco tem só `origem`. Um campo só, sem duplicar conceito. */}
            <label style={lbl}>Origem do Lead<AjudaCampo chave="pm.leads.novo_origem" />
              <select style={inp} value={form.origem} onChange={(e) => setForm({ ...form, origem: e.target.value })}>
                {!origens.some((o) => o.chave === form.origem) && form.origem && (
                  <option value={form.origem}>{origemLabel(form.origem)}</option>
                )}
                {origens.map((o) => <option key={o.chave} value={o.chave}>{o.nome}</option>)}
              </select>
              <button type="button" onClick={() => { setNovo(false); setOrigemCfgOpen(true) }}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: 'none', border: 'none', color: DOURADO, fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, cursor: 'pointer', padding: '4px 0 0', textAlign: 'left' }}>
                <Settings size={13} aria-hidden /> Gerenciar origens
              </button>
            </label>
            <label style={lbl}>Valor Total Estimado do Contrato (R$)<AjudaCampo chave="pm.leads.novo_valor_estimado" /><CampoMoeda style={inp} value={form.valor_estimado} onChange={(v) => setForm({ ...form, valor_estimado: v })} placeholder="R$ 0,00" /></label>
            {/* #912 Pdois: observação já na criação (antes só dava para pôr editando o lead depois) */}
            <label style={lbl}>Observações<AjudaCampo chave="pm.leads.novo_observacoes" /><textarea style={{ ...inp, minHeight: 64, resize: 'vertical', fontFamily: 'inherit' }} rows={3} value={form.observacoes} onChange={(e) => setForm({ ...form, observacoes: e.target.value })} data-testid="lead-observacoes" /></label>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <button onClick={() => setNovo(false)} style={btnGhost}>Cancelar</button>
              <button disabled={busy} onClick={criar} style={btnPri} data-testid="lead-salvar">{busy ? 'Salvando…' : 'CRIAR'}</button>
            </div>
          </div>
        </div>
      )}

      {cfgOpen && (
        <ConfigFunil empresa={empresa} etapas={etapas} leads={leads}
          onClose={() => setCfgOpen(false)}
          onChange={async () => { await carregarEtapas() }}
          setToast={setToast} />
      )}

      {origemCfgOpen && empresa && (
        <ConfigOrigens empresa={empresa} origens={origens} leads={leads}
          onClose={() => setOrigemCfgOpen(false)}
          onChange={async () => { await carregarOrigens() }}
          setToast={setToast} />
      )}

      {editando && empresa && (
        <EditarLeadModal lead={editando} empresa={empresa} origens={origens}
          onClose={() => setEditando(null)} onSaved={() => { setEditando(null); void carregar() }} />
      )}

      {detalheLead && (
        <ReuniaoDetalheModal lead={detalheLead} info={reunioesMap[detalheLead.id] ?? null}
          onClose={() => setDetalheLead(null)}
          onVerAgenda={(d) => { setDetalheLead(null); router.push(`/dashboard/pm/agenda?data=${d}`) }}
          onReagendar={() => { const l = detalheLead; setDetalheLead(null); setReuniaoLead(l) }} />
      )}

      {tarefasLead && empresa && (
        <TarefasLeadModal empresa={empresa} lead={tarefasLead} tarefas={tarefasPorLead[tarefasLead.id] ?? []} respMap={respMap} uid={uid}
          onClose={() => setTarefasLead(null)} onSaved={() => { void carregar() }} setToast={setToast} />
      )}
      {minhasOpen && (
        <MinhasTarefasModal tarefas={minhas} leads={leadsPorId}
          onAbrirLead={(l) => { setMinhasOpen(false); const full = leadsPorId[l.id]; if (full) setTarefasLead(full) }}
          onClose={() => setMinhasOpen(false)} />
      )}
      {reuniaoLead && empresa && (
        <ReuniaoModal lead={reuniaoLead} empresa={empresa} uid={uid}
          reuniaoChave={etapas.find((e) => e.chave === 'reuniao_agendada')?.chave ?? null}
          onClose={() => setReuniaoLead(null)} onSaved={() => { setReuniaoLead(null); void carregar() }} setToast={setToast} />
      )}

      {/* PM-2 · seletor: cliente com várias propostas, ou match fraco por título (nunca abre direto) */}
      {seletor && (
        <div style={overlay} onClick={() => setSeletor(null)}>
          <div style={modal} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ fontSize: 'var(--ps-fs-lg, 20px)', fontWeight: 700, margin: '0 0 4px' }}>
              {seletor.fraco ? 'Propostas com nome parecido' : `Este cliente tem ${seletor.propostas.length} propostas`}
            </h2>
            <p style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, margin: '0 0 12px' }}>
              {seletor.fraco ? 'Encontramos propostas com nome parecido — confira qual é antes de abrir.' : 'Escolha qual abrir ou crie uma nova.'}
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 14 }}>
              {seletor.propostas.map((p) => (
                <button key={p.id} onClick={() => { const id = p.id; setSeletor(null); abrirProposta(id) }}
                  style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, textAlign: 'left', border: `1px solid ${BORDA}`, borderRadius: 10, padding: '10px 12px', background: 'var(--ps-superficie)', cursor: 'pointer' }}>
                  <span style={{ overflow: 'hidden' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 700, color: ESPRESSO }}><FileText size={13} aria-hidden /> {p.titulo}</span>
                    <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginLeft: 8 }}>{p.status}</span>
                  </span>
                  <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: DOURADO, whiteSpace: 'nowrap' }}>{brl(Number(p.valor_total ?? 0))}</span>
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <button onClick={() => setSeletor(null)} style={btnGhost}>Cancelar</button>
              <button disabled={busy} onClick={async () => { const l = seletor.lead; setSeletor(null); setBusy(true); try { await criarPropostaDoLead(l) } finally { setBusy(false) } }} style={btnPri}>+ Nova proposta</button>
            </div>
          </div>
        </div>
      )}

      {solicitarCli && empresa && (
        <SolicitarContratoModal companyId={empresa} clienteId={solicitarCli.cliId}
          onClose={() => setSolicitarCli(null)}
          onSolicitado={(r) => { setSolicitarCli(null); setToast(`Contrato solicitado${r.numero ? ` (nº ${r.numero})` : ''}. Veja em Contratos · Solicitações & Fee.`); void carregar() /* #59 · recarrega p/ o botão virar "Ver contrato" */ }} />
      )}

      {cadCliente && empresa && (
        <PessoaForm
          companyId={empresa}
          tipo="cliente"
          pessoa={null}
          initialNome={(cliTermo || form.empresa).trim() || undefined}
          onClose={() => setCadCliente(false)}
          onSaved={(id) => {
            setCadCliente(false)
            if (id) {
              const nm = (cliTermo || form.empresa).trim()
              setForm((f) => ({ ...f, erp_cliente_id: id, empresa: nm || f.empresa }))
              setCliSug([])
              setToast('Cliente cadastrado na GE (cadastro completo) e vinculado ao lead.')
            }
          }}
        />
      )}

      <Modal
        open={!!excluirAlvo}
        onClose={() => setExcluirAlvo(null)}
        title={`Excluir o lead "${excluirAlvo?.empresa || excluirAlvo?.nome || ''}"?`}
        subtitle="Ele sai do Kanban (pode ser recuperado depois)."
        footer={<>
          <button disabled={busy} onClick={() => setExcluirAlvo(null)} style={btnGhost}>Cancelar</button>
          <button disabled={busy} onClick={() => void confirmarExcluir()} style={{ ...btnPri, background: RED }} data-testid="lead-excluir-confirmar">Excluir lead</button>
        </>}
      >
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 600 }}>
            Motivo da exclusão (opcional)<AjudaCampo chave="pm.leads.excluir" />
          </span>
          <textarea
            value={motivoExcl}
            onChange={(e) => setMotivoExcl(e.target.value)}
            rows={3}
            autoFocus
            placeholder="Ex.: duplicado, desistiu, virou cliente por outro canal…"
            style={{ ...inp, resize: 'vertical', minHeight: 72 }}
            data-testid="lead-excluir-motivo"
          />
          <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>Fica registrado na auditoria (quem, quando e por quê).</span>
        </label>
      </Modal>

      <Modal
        open={!!ganharAlvo}
        onClose={() => setGanharAlvo(null)}
        title={`Marcar "${ganharAlvo?.empresa || ganharAlvo?.nome || ''}" como GANHO?`}
        subtitle="Cria o cliente na agência e usa a proposta já feita no lead (ou gera uma, se não houver)."
        footer={<>
          <button disabled={busy} onClick={() => setGanharAlvo(null)} style={btnGhost}>Cancelar</button>
          <button disabled={busy} onClick={() => void confirmarGanhar()} style={{ ...btnPri, background: GREEN }} data-testid="lead-ganhar-confirmar">Marcar como ganho</button>
        </>}
      >
        <p style={{ margin: 0, fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM }}>
          Ao confirmar, o lead entra como cliente da agência e você segue para as Propostas.
        </p>
      </Modal>

      <Modal
        open={!!perderAlvo}
        onClose={() => { setPerderAlvo(null); setMotivoPerda('') }}
        title={`Marcar "${perderAlvo?.empresa || perderAlvo?.nome || ''}" como PERDIDO?`}
        subtitle="O lead sai do funil ativo e o motivo fica registrado."
        footer={<>
          <button disabled={busy} onClick={() => { setPerderAlvo(null); setMotivoPerda('') }} style={btnGhost}>Cancelar</button>
          <button disabled={busy || !motivoPerda.trim()} onClick={() => void confirmarPerder()} style={{ ...btnPri, background: RED }} data-testid="lead-perder-confirmar">Marcar como perdido</button>
        </>}
      >
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 600 }}>
            Motivo da perda (obrigatório)<AjudaCampo chave="pm.leads.motivo_perda" />
          </span>
          <textarea
            value={motivoPerda}
            onChange={(e) => setMotivoPerda(e.target.value)}
            rows={3}
            autoFocus
            placeholder="Ex.: preço acima do orçamento, escolheu outra agência, projeto adiado…"
            style={{ ...inp, resize: 'vertical', minHeight: 72 }}
            data-testid="lead-perder-motivo"
          />
        </label>
      </Modal>
      <FormularioPublicoLeadModal open={formPublicoOpen} onClose={() => setFormPublicoOpen(false)} companyId={empresa} />

      {toast && <div style={toastStyle}>{toast}</div>}
    </div>
  )
}

// ── Configurar funil: add / editar / reordenar (arrastar) / excluir ─────────────
function ConfigFunil({ empresa, etapas, leads, onClose, onChange, setToast }: {
  empresa: string; etapas: Etapa[]; leads: Lead[]
  onClose: () => void; onChange: () => Promise<void>; setToast: (s: string) => void
}) {
  const [rows, setRows] = useState<Etapa[]>(etapas)
  const [novoRot, setNovoRot] = useState('')
  const [novoCor, setNovoCor] = useState('#F0E9DE')
  const [novoTipo, setNovoTipo] = useState('normal')
  const [busy, setBusy] = useState(false)
  const [drag, setDrag] = useState<string | null>(null)
  const [excluirAlvo, setExcluirAlvo] = useState<Etapa | null>(null)
  useEffect(() => { setRows(etapas) }, [etapas])

  const contagem = useCallback((chave: string) => leads.filter((l) => l.etapa === chave).length, [leads])

  async function salvar(e: Etapa) {
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_funil_etapa_salvar', {
      p_campos: { id: e.id, rotulo: e.rotulo, ordem: e.ordem, cor: e.cor, tipo_etapa: e.tipo_etapa },
    })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setToast(erroAmigavel(error, 'Não foi possível concluir a ação. Tente de novo.')); return }
    setToast('Etapa SALVA.'); await onChange()
  }
  async function adicionar() {
    if (!novoRot.trim()) { setToast('Informe o rótulo da etapa.'); return }
    setBusy(true)
    const maxOrdem = rows.reduce((m, r) => Math.max(m, r.ordem), 0)
    const { data, error } = await supabase.rpc('fn_funil_etapa_salvar', {
      p_campos: { company_id: empresa, tipo_funil: TIPO_FUNIL, rotulo: novoRot.trim(), cor: novoCor, tipo_etapa: novoTipo, ordem: maxOrdem + 10 },
    })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setToast(erroAmigavel(error, 'Não foi possível concluir a ação. Tente de novo.')); return }
    setNovoRot(''); setNovoCor('#F0E9DE'); setNovoTipo('normal')
    setToast('Etapa ADICIONADA.'); await onChange()
  }
  // RD-106: abre o modal de confirmação (sem window.confirm); a exclusão real é confirmarExcluir().
  function excluir(e: Etapa) {
    const n = contagem(e.chave)
    if (n > 0) { setToast(`Mova os ${n} lead(s) antes de excluir "${e.rotulo}".`); return }
    if (!busy) setExcluirAlvo(e)
  }
  async function confirmarExcluir() {
    const e = excluirAlvo
    if (!e || busy) return
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_funil_etapa_excluir', { p_id: e.id })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string; qtd?: number } | null
    if (error || !j?.ok) {
      if (j?.erro === 'etapa_com_registros') setToast(`Mova os ${j.qtd} lead(s) antes de excluir "${e.rotulo}".`)
      else setToast(erroAmigavel(error, 'Não foi possível concluir a ação. Tente de novo.'))
      return
    }
    setExcluirAlvo(null)
    setToast('Etapa EXCLUÍDA.'); await onChange()
  }
  // reordenar por arrasto -> reescreve ordem (índice*10) e persiste as que mudaram
  async function soltarSobre(alvo: Etapa) {
    if (!drag || drag === alvo.id) { setDrag(null); return }
    const arr = rows.slice()
    const from = arr.findIndex((r) => r.id === drag)
    const to = arr.findIndex((r) => r.id === alvo.id)
    if (from < 0 || to < 0) { setDrag(null); return }
    const [moved] = arr.splice(from, 1)
    arr.splice(to, 0, moved)
    const renum = arr.map((r, i) => ({ ...r, ordem: (i + 1) * 10 }))
    setRows(renum); setDrag(null); setBusy(true)
    try {
      for (const r of renum) {
        const orig = rows.find((x) => x.id === r.id)
        if (orig && orig.ordem !== r.ordem) {
          await supabase.rpc('fn_funil_etapa_salvar', { p_campos: { id: r.id, rotulo: r.rotulo, ordem: r.ordem, cor: r.cor, tipo_etapa: r.tipo_etapa } })
        }
      }
      setToast('Ordem ATUALIZADA.'); await onChange()
    } finally { setBusy(false) }
  }

  function patch(id: string, p: Partial<Etapa>) { setRows((arr) => arr.map((r) => (r.id === id ? { ...r, ...p } : r))) }

  return (
    <div style={overlay} onClick={onClose}>
      {/* RD-95: um "?" no título cobre os campos do editor (cor, rótulo, tipo da etapa); data-ajuda marca o grupo para a régua. */}
      <div data-ajuda="pm.leads.config_etapas" style={{ ...modal, maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
          <h2 style={{ fontSize: 'var(--ps-fs-lg, 20px)', fontWeight: 700, margin: 0, display: 'inline-flex', alignItems: 'center', gap: 4 }}>Configurar funil<AjudaCampo chave="pm.leads.config_etapas" /></h2>
          <button onClick={onClose} style={btnSec}>Fechar</button>
        </div>
        <p style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, margin: '0 0 12px' }}>Arraste para reordenar. Etapas “Ganho”/“Perda” fecham o lead. Não dá para excluir etapa com leads.</p>

        <div style={{ display: 'grid', gap: 6, marginBottom: 14 }}>
          {rows.map((e) => {
            const n = contagem(e.chave)
            return (
              <div key={e.id} draggable onDragStart={() => setDrag(e.id)} onDragEnd={() => setDrag(null)}
                onDragOver={(ev) => ev.preventDefault()} onDrop={() => void soltarSobre(e)}
                style={{ display: 'grid', gridTemplateColumns: '18px 30px 1fr 120px auto auto', gap: 6, alignItems: 'center', border: `1px solid ${BORDA}`, borderRadius: 8, padding: '6px 8px', background: drag === e.id ? CREMA : SUP }}>
                <span title="Arraste para reordenar" style={{ cursor: 'grab', color: TEXTM, fontSize: 'var(--ps-fs-sm, 14px)' }}>⋮⋮</span>
                <input type="color" value={e.cor ?? '#F0E9DE'} onChange={(ev) => patch(e.id, { cor: ev.target.value })} onBlur={() => void salvar(e)} style={{ width: 30, height: 30, border: `1px solid ${BORDA}`, borderRadius: 6, background: 'var(--ps-superficie)', padding: 0, cursor: 'pointer' }} title="Cor" />
                <input value={e.rotulo} onChange={(ev) => patch(e.id, { rotulo: ev.target.value })} onBlur={() => void salvar(e)} style={{ ...inp, minHeight: 34 }} />
                <select value={e.tipo_etapa} onChange={(ev) => { patch(e.id, { tipo_etapa: ev.target.value }); }} onBlur={() => void salvar(e)} style={{ ...inp, minHeight: 34 }}>
                  {TIPOS_ETAPA.map((t) => <option key={t.v} value={t.v}>{t.l}</option>)}
                </select>
                <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, textAlign: 'right', minWidth: 44 }}>{n} lead{n === 1 ? '' : 's'}</span>
                <button disabled={busy} onClick={() => void excluir(e)} title={n > 0 ? `Mova os ${n} leads antes` : 'Excluir'} aria-label="Excluir" style={{ ...btnSec, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderColor: RED, color: RED, minHeight: 34, opacity: n > 0 ? 0.5 : 1 }}><X size={15} aria-hidden /></button>
              </div>
            )
          })}
          {rows.length === 0 && <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, padding: 8 }}>Sem etapas — adicione a primeira abaixo.</div>}
        </div>

        <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: DOURADO, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 }}>Adicionar etapa</div>
        <div style={{ display: 'grid', gridTemplateColumns: '30px 1fr 120px auto', gap: 6, alignItems: 'center' }}>
          <input type="color" value={novoCor} onChange={(e) => setNovoCor(e.target.value)} style={{ width: 30, height: 34, border: `1px solid ${BORDA}`, borderRadius: 6, background: 'var(--ps-superficie)', padding: 0, cursor: 'pointer' }} title="Cor" />
          <input value={novoRot} onChange={(e) => setNovoRot(e.target.value)} placeholder="Rótulo da etapa (ex.: Qualificação)" style={{ ...inp, minHeight: 34 }} />
          <select value={novoTipo} onChange={(e) => setNovoTipo(e.target.value)} style={{ ...inp, minHeight: 34 }}>
            {TIPOS_ETAPA.map((t) => <option key={t.v} value={t.v}>{t.l}</option>)}
          </select>
          <button disabled={busy} onClick={() => void adicionar()} style={{ ...btnPri, minHeight: 34, padding: '6px 12px' }}>+ Add</button>
        </div>
      </div>

      <Modal
        open={!!excluirAlvo}
        onClose={() => setExcluirAlvo(null)}
        title={`Excluir a etapa "${excluirAlvo?.rotulo ?? ''}"?`}
        subtitle="A etapa sai do funil. Só é possível quando nenhum lead está nela."
        footer={<>
          <button disabled={busy} onClick={() => setExcluirAlvo(null)} style={btnGhost}>Cancelar</button>
          <button disabled={busy} onClick={() => void confirmarExcluir()} style={{ ...btnPri, background: RED }} data-testid="etapa-excluir-confirmar">Excluir etapa</button>
        </>}
      >
        <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM, margin: 0, lineHeight: 1.5 }}>
          Tem certeza que quer excluir esta etapa do funil? Ela deixa de aparecer no Kanban.
        </p>
      </Modal>
    </div>
  )
}

// ── #19b · Configurar origens do lead: add / renomear / ativar / excluir (guarda leads) ──────────
function ConfigOrigens({ empresa, origens, leads, onClose, onChange, setToast }: {
  empresa: string; origens: Origem[]; leads: Lead[]
  onClose: () => void; onChange: () => Promise<void>; setToast: (s: string) => void
}) {
  // Carrega TODAS (inclusive inativas) direto da tabela — o RPC de listagem só traz ativas.
  const [rows, setRows] = useState<Origem[]>(origens)
  const [novo, setNovo] = useState('')
  const [busy, setBusy] = useState(false)
  const [excluirAlvo, setExcluirAlvo] = useState<Origem | null>(null)

  const recarregar = useCallback(async () => {
    const { data } = await supabase.from('agency_lead_origem').select('id, chave, nome, ordem, ativo')
      .eq('company_id', empresa).order('ordem')
    setRows(((data ?? []) as Origem[]))
  }, [empresa])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void recarregar() }, [recarregar])

  const contagem = useCallback((chave: string) => leads.filter((l) => l.origem === chave).length, [leads])
  function patch(id: string, p: Partial<Origem>) { setRows((arr) => arr.map((r) => (r.id === id ? { ...r, ...p } : r))) }

  async function salvar(o: Origem) {
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_agency_origem_salvar', {
      p_campos: { id: o.id, nome: o.nome, ordem: o.ordem, ativo: o.ativo },
    })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setToast(erroAmigavel(error, 'Não foi possível concluir a ação. Tente de novo.')); return }
    await recarregar(); await onChange()
  }
  async function adicionar() {
    if (!novo.trim()) { setToast('Informe o nome da origem.'); return }
    setBusy(true)
    const maxOrdem = rows.reduce((m, r) => Math.max(m, r.ordem), 0)
    const { data, error } = await supabase.rpc('fn_agency_origem_salvar', {
      p_campos: { company_id: empresa, nome: novo.trim(), ordem: maxOrdem + 10 },
    })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setToast(erroAmigavel(error, 'Não foi possível concluir a ação. Tente de novo.')); return }
    setNovo(''); setToast('Origem ADICIONADA.'); await recarregar(); await onChange()
  }
  // RD-106: abre o modal de confirmação (sem window.confirm); a exclusão real é confirmarExcluir().
  function excluir(o: Origem) {
    const n = contagem(o.chave)
    if (n > 0) { setToast(`${n} lead(s) usam "${o.nome}". Desative em vez de excluir.`); return }
    if (!busy) setExcluirAlvo(o)
  }
  async function confirmarExcluir() {
    const o = excluirAlvo
    if (!o || busy) return
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_agency_origem_excluir', { p_id: o.id })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string; qtd?: number } | null
    if (error || !j?.ok) {
      if (j?.erro === 'origem_com_leads') setToast(`${j.qtd} lead(s) usam "${o.nome}". Desative em vez de excluir.`)
      else setToast(erroAmigavel(error, 'Não foi possível concluir a ação. Tente de novo.'))
      return
    }
    setExcluirAlvo(null)
    setToast('Origem EXCLUÍDA.'); await recarregar(); await onChange()
  }

  return (
    <div style={overlay} onClick={onClose}>
      {/* RD-95: um "?" no título cobre os campos do editor (nome da origem); data-ajuda marca o grupo para a régua. */}
      <div data-ajuda="pm.leads.config_origens" style={{ ...modal, maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
          <h2 style={{ fontSize: 'var(--ps-fs-lg, 20px)', fontWeight: 700, margin: 0, display: 'inline-flex', alignItems: 'center', gap: 4 }}>Origens do lead<AjudaCampo chave="pm.leads.config_origens" /></h2>
          <button onClick={onClose} style={btnSec}>Fechar</button>
        </div>
        <p style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, margin: '0 0 12px' }}>De onde os leads chegam. Desative uma origem para escondê-la sem apagar histórico. Origem em uso não pode ser excluída.</p>

        <div style={{ display: 'grid', gap: 6, marginBottom: 14 }}>
          {rows.map((o) => {
            const n = contagem(o.chave)
            return (
              <div key={o.id} style={{ display: 'grid', gridTemplateColumns: '1fr auto auto auto', gap: 8, alignItems: 'center', border: `1px solid ${BORDA}`, borderRadius: 8, padding: '6px 8px', background: o.ativo ? SUP : CREMA_MUTE }}>
                <input value={o.nome} onChange={(ev) => patch(o.id, { nome: ev.target.value })} onBlur={() => void salvar(o)} style={{ ...inp, minHeight: 34 }} />
                <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, textAlign: 'right', minWidth: 44 }}>{n} lead{n === 1 ? '' : 's'}</span>
                <button disabled={busy} onClick={() => void salvar({ ...o, ativo: !o.ativo })} title={o.ativo ? 'Desativar' : 'Ativar'} style={{ ...btnSec, minHeight: 34, color: o.ativo ? GREEN : TEXTM }}>{o.ativo ? 'Ativa' : 'Inativa'}</button>
                <button disabled={busy} onClick={() => void excluir(o)} title={n > 0 ? `${n} leads usam` : 'Excluir'} aria-label="Excluir" style={{ ...btnSec, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderColor: RED, color: RED, minHeight: 34, opacity: n > 0 ? 0.5 : 1 }}><X size={15} aria-hidden /></button>
              </div>
            )
          })}
          {rows.length === 0 && <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, padding: 8 }}>Sem origens — adicione a primeira abaixo.</div>}
        </div>

        <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: DOURADO, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 }}>Adicionar origem</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 6, alignItems: 'center' }}>
          <input value={novo} onChange={(e) => setNovo(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void adicionar() }} placeholder="Nome da origem (ex.: Feira, LinkedIn)" style={{ ...inp, minHeight: 34 }} />
          <button disabled={busy} onClick={() => void adicionar()} style={{ ...btnPri, minHeight: 34, padding: '6px 12px' }}>+ Add</button>
        </div>
      </div>

      <Modal
        open={!!excluirAlvo}
        onClose={() => setExcluirAlvo(null)}
        title={`Excluir a origem "${excluirAlvo?.nome ?? ''}"?`}
        subtitle="Só é possível quando nenhum lead usa esta origem."
        footer={<>
          <button disabled={busy} onClick={() => setExcluirAlvo(null)} style={btnGhost}>Cancelar</button>
          <button disabled={busy} onClick={() => void confirmarExcluir()} style={{ ...btnPri, background: RED }} data-testid="origem-excluir-confirmar">Excluir origem</button>
        </>}
      >
        <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM, margin: 0, lineHeight: 1.5 }}>
          Para manter o histórico, você pode <b>desativar</b> a origem em vez de excluí-la.
        </p>
      </Modal>
    </div>
  )
}

// ── Detalhe da reunião (clique no (calendário) do card): hora/local + > Entrar + Ver na Agenda + Reagendar ──
function ReuniaoDetalheModal({ lead, info, onClose, onVerAgenda, onReagendar }: {
  lead: Lead; info: { data: string; hora: string | null; link: string | null; local: string | null } | null
  onClose: () => void; onVerAgenda: (data: string) => void; onReagendar: () => void
}) {
  const quando = lead.reuniao_agendada_em ? new Date(lead.reuniao_agendada_em).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'
  const dataAgenda = info?.data ?? (lead.reuniao_agendada_em ? lead.reuniao_agendada_em.slice(0, 10) : '')
  return (
    <div style={overlay} onClick={onClose}>
      <div style={{ ...modal, maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
          <h2 style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 'var(--ps-fs-lg, 20px)', fontWeight: 700, margin: 0 }}><Calendar size={18} aria-hidden /> Reunião</h2>
          <button onClick={onClose} style={btnSec}>Fechar</button>
        </div>
        <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 700, color: ESPRESSO }}>{lead.empresa || lead.nome}</div>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginTop: 4 }}><Clock size={13} aria-hidden /> {quando}</div>
        {info?.local && <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginTop: 2 }}><MapPin size={13} aria-hidden /> {info.local}</div>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
          {info?.link && (
            <a href={info.link} target="_blank" rel="noopener noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, background: GREEN, color: 'var(--ps-contraste)', borderRadius: 8, padding: '8px 14px', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 700, textDecoration: 'none' }}><Play size={13} aria-hidden /> Entrar na reunião</a>
          )}
          {dataAgenda && <button onClick={() => onVerAgenda(dataAgenda)} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, background: DOURADO, color: 'var(--ps-contraste)', border: 'none', borderRadius: 8, padding: '8px 14px', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 700, cursor: 'pointer' }}><CalendarDays size={14} aria-hidden /> Ver na Agenda</button>}
          <button onClick={onReagendar} style={btnGhost}>Reagendar</button>
        </div>
        {!info?.link && <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginTop: 10 }}>Sem link de reunião. Use &quot;Reagendar&quot; para adicionar o link do Meet/Zoom.</div>}
      </div>
    </div>
  )
}

// ── Reunião do lead · modal completo (substitui o prompt): data/hora + local + link + obs ─────────
function ReuniaoModal({ lead, empresa, uid, reuniaoChave, onClose, onSaved, setToast }: {
  lead: Lead; empresa: string; uid: string | null; reuniaoChave: string | null
  onClose: () => void; onSaved: () => void; setToast: (s: string) => void
}) {
  const nomeLead = lead.empresa || lead.nome || 'lead'
  const hoje = new Date()
  const dataDefault = lead.reuniao_agendada_em ? lead.reuniao_agendada_em.slice(0, 10)
    : `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-${String(hoje.getDate()).padStart(2, '0')}`
  const horaDefault = lead.reuniao_agendada_em ? new Date(lead.reuniao_agendada_em).toTimeString().slice(0, 5) : '09:00'
  const [titulo, setTitulo] = useState(`Reunião · ${nomeLead}`)
  const [data, setData] = useState(dataDefault)
  const [hIni, setHIni] = useState(horaDefault)
  const [hFim, setHFim] = useState(() => { const [h, m] = horaDefault.split(':').map((n) => parseInt(n, 10) || 0); return `${String((h + 1) % 24).padStart(2, '0')}:${String(m).padStart(2, '0')}` })
  const [local, setLocal] = useState('')
  const [link, setLink] = useState('')
  const [obs, setObs] = useState('')
  const [busy, setBusy] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const linkOk = !link.trim() || /^https?:\/\/.+/i.test(link.trim())

  async function salvar() {
    if (!data || !hIni) { setErro('Informe data e hora.'); return }
    if (!linkOk) { setErro('O link da reunião deve começar com http:// ou https://'); return }
    setBusy(true); setErro(null)
    const iso = new Date(`${data}T${hIni}`).toISOString()
    // marca a reunião no lead (+ etapa reuniao se existir no funil)
    await supabase.from('agency_leads').update({
      reuniao_agendada_em: iso, etapa: reuniaoChave ? reuniaoChave : lead.etapa, atualizado_em: new Date().toISOString(),
    }).eq('id', lead.id)
    // cria o evento na Agenda (comercial) com local + link (via dados -> colunas)
    const { error } = await supabase.rpc('fn_agendamento_criar', {
      p_company_id: empresa, p_origem: 'comercial', p_titulo: titulo.trim() || `Reunião · ${nomeLead}`,
      p_cliente_id: lead.erp_cliente_id ?? null, p_cliente_nome: lead.empresa || lead.nome || null,
      p_responsavel_id: lead.responsavel_id ?? uid, p_responsavel_nome: null,
      p_data: data, p_hora_inicio: hIni, p_hora_fim: hFim || null,
      p_dados: { lead_id: lead.id, local: local.trim() || null, link_reuniao: link.trim() || null },
      p_observacao: obs.trim() || null,
    })
    setBusy(false)
    if (error) { setErro(erroAmigavel(error, 'Não foi possível salvar. Tente de novo.')); return }
    setToast('Reunião AGENDADA.'); onSaved()
  }

  return (
    <div style={overlay} onClick={onClose}>
      <div style={modal} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
          <h2 style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 'var(--ps-fs-lg, 20px)', fontWeight: 700, margin: 0 }}><Calendar size={18} aria-hidden /> Agendar reunião</h2>
          <button onClick={onClose} style={btnSec}>Fechar</button>
        </div>
        <label style={lbl}>Título<AjudaCampo chave="pm.agenda.evento_titulo" /><input style={inp} value={titulo} onChange={(e) => setTitulo(e.target.value)} /></label>
        <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr 1fr', gap: 10 }}>
          <label style={lbl}>Data<AjudaCampo chave="pm.agenda.evento_data" /><input type="date" style={inp} value={data} onChange={(e) => setData(e.target.value)} /></label>
          <label style={lbl}>Início<AjudaCampo chave="pm.agenda.evento_inicio" /><input type="time" style={inp} value={hIni} onChange={(e) => setHIni(e.target.value)} /></label>
          <label style={lbl}>Fim<AjudaCampo chave="pm.agenda.evento_fim" /><input type="time" style={inp} value={hFim} onChange={(e) => setHFim(e.target.value)} /></label>
        </div>
        <label style={lbl}>Local (endereço, sala ou &quot;Online&quot;)<AjudaCampo chave="pm.agenda.evento_local" /><input style={inp} value={local} onChange={(e) => setLocal(e.target.value)} placeholder="Online / Sala 2 / Rua X" /></label>
        <label style={lbl}>Link da reunião (Meet/Zoom/Teams — opcional)<AjudaCampo chave="pm.agenda.evento_link" />
          <input style={{ ...inp, borderColor: linkOk ? BORDA : RED }} value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://meet.google.com/..." />
        </label>
        <label style={lbl}>Observação<AjudaCampo chave="pm.agenda.evento_obs" /><input style={inp} value={obs} onChange={(e) => setObs(e.target.value)} /></label>
        {erro && <div style={{ background: RED_TINT, color: RED, padding: '7px 10px', borderRadius: 6, fontSize: 'var(--ps-fs-xs, 12px)', marginTop: 8 }}>{erro}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
          <button onClick={onClose} style={btnGhost}>Cancelar</button>
          <button disabled={busy} onClick={() => void salvar()} style={btnPri}>{busy ? 'Salvando…' : 'Agendar'}</button>
        </div>
      </div>
    </div>
  )
}

// ── Demanda 2 · Editar lead (update direto em agency_leads via RLS — RD-26, sem RPC nova) ─────────
function EditarLeadModal({ lead, empresa, origens, onClose, onSaved }: {
  lead: Lead; empresa: string; origens: Origem[]; onClose: () => void; onSaved: () => void
}) {
  const [f, setF] = useState({
    empresa: lead.empresa ?? '', nome: lead.nome ?? '',
    contato_email: lead.contato_email ?? '', contato_telefone: lead.contato_telefone ?? '',
    origem: lead.origem ?? '', valor_estimado: numeroParaMoeda(lead.valor_estimado), // #6874: máscara R$
    observacoes: lead.observacoes ?? '',
  })
  const [busy, setBusy] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  async function salvar() {
    setBusy(true); setErro(null)
    const { error } = await supabase.from('agency_leads').update({
      empresa: f.empresa.trim() || null, nome: f.nome.trim() || null,
      contato_email: f.contato_email.trim() || null, contato_telefone: f.contato_telefone.trim() || null,
      origem: f.origem || lead.origem, valor_estimado: moedaParaNumero(f.valor_estimado), // #6874: máscara R$ -> número
      observacoes: f.observacoes.trim() || null, atualizado_em: new Date().toISOString(),
    }).eq('id', lead.id).eq('company_id', empresa)
    setBusy(false)
    if (error) { setErro(erroAmigavel(error, 'Não foi possível salvar. Tente de novo.')); return }
    onSaved()
  }
  return (
    <div style={overlay} onClick={onClose}>
      <div style={modal} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
          <h2 style={{ fontSize: 'var(--ps-fs-lg, 20px)', fontWeight: 700, margin: 0 }}>Editar lead</h2>
          <button onClick={onClose} style={btnSec}>Fechar</button>
        </div>
        <label style={lbl}>Empresa<AjudaCampo chave="pm.leads.novo_empresa" /><input style={inp} value={f.empresa} onChange={(e) => setF({ ...f, empresa: e.target.value })} /></label>
        <label style={lbl}>Contato (nome)<AjudaCampo chave="pm.leads.novo_contato_nome" /><input style={inp} value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} /></label>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <label style={lbl}>Email<AjudaCampo chave="pm.leads.novo_contato_email" /><input style={inp} value={f.contato_email} onChange={(e) => setF({ ...f, contato_email: e.target.value })} /></label>
          <label style={lbl}>Telefone<AjudaCampo chave="pm.leads.novo_contato_telefone" /><input style={inp} value={f.contato_telefone} onChange={(e) => setF({ ...f, contato_telefone: e.target.value })} /></label>
        </div>
        <label style={lbl}>Origem do Lead<AjudaCampo chave="pm.leads.novo_origem" />
          <select style={inp} value={f.origem} onChange={(e) => setF({ ...f, origem: e.target.value })}>
            {!origens.some((o) => o.chave === f.origem) && f.origem && <option value={f.origem}>{f.origem}</option>}
            {origens.map((o) => <option key={o.chave} value={o.chave}>{o.nome}</option>)}
          </select>
        </label>
        <label style={lbl}>Valor Total Estimado do Contrato (R$)<AjudaCampo chave="pm.leads.novo_valor_estimado" /><CampoMoeda style={inp} value={f.valor_estimado} onChange={(v) => setF({ ...f, valor_estimado: v })} placeholder="R$ 0,00" /></label>
        <label style={lbl}>Observações<AjudaCampo chave="pm.leads.novo_observacoes" /><input style={inp} value={f.observacoes} onChange={(e) => setF({ ...f, observacoes: e.target.value })} /></label>
        {erro && <div style={{ background: RED_TINT, color: RED, padding: '7px 10px', borderRadius: 6, fontSize: 'var(--ps-fs-xs, 12px)', marginTop: 8 }}>{erro}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
          <button onClick={onClose} style={btnGhost}>Cancelar</button>
          <button disabled={busy} onClick={() => void salvar()} style={btnPri}>{busy ? 'Salvando…' : 'Salvar'}</button>
        </div>
      </div>
    </div>
  )
}

const inp: CSSProperties = { border: `1px solid ${BORDA}`, borderRadius: 8, padding: '8px 10px', fontSize: 'var(--ps-fs-sm, 14px)', minHeight: 40, background: 'var(--ps-superficie)', color: ESPRESSO, boxSizing: 'border-box' }
const lbl: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginTop: 8 }
const btnPri: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, border: 'none', background: DOURADO, color: 'var(--ps-contraste)', borderRadius: 10, padding: '10px 16px', cursor: 'pointer', fontWeight: 700, minHeight: 42 }
const btnGhost: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, border: `1px solid ${BORDA}`, background: 'var(--ps-superficie)', borderRadius: 10, padding: '10px 16px', cursor: 'pointer', minHeight: 42 }
const btnSec: CSSProperties = { border: `1px solid ${BORDA}`, color: ESPRESSO, background: 'var(--ps-superficie)', borderRadius: 8, padding: '6px 10px', fontSize: 'var(--ps-fs-xs, 12px)', cursor: 'pointer', minHeight: 36 }
const chip = (cor: string): CSSProperties => ({ display: 'inline-flex', alignItems: 'center', gap: 4, border: `1px solid ${cor}`, color: cor, background: 'var(--ps-superficie)', borderRadius: 7, padding: '4px 7px', fontSize: 'var(--ps-fs-xs, 12px)', cursor: 'pointer', fontWeight: 600 })
const overlay: CSSProperties = { position: 'fixed', inset: 0, background: OVERLAY, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: 16, zIndex: 50, overflow: 'auto' }
const modal: CSSProperties = { background: 'var(--ps-superficie)', borderRadius: 16, padding: 20, width: '100%', maxWidth: 480, marginTop: 40 }
const toastStyle: CSSProperties = { position: 'fixed', bottom: 20, left: '50%', transform: 'translateX(-50%)', background: ESPRESSO, color: 'var(--ps-contraste)', padding: '10px 18px', borderRadius: 999, fontSize: 'var(--ps-fs-sm, 14px)', zIndex: 60 }
