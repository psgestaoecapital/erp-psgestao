'use client'
// COBRANÇA / FEE (P&M · Financeiro). Mensalidades recorrentes (agency_contratos ativos) a cobrar no mês.
// A tela LANÇA / AVANÇA (enviada→paga) / ESTORNA a cobrança por contrato e mostra o HISTÓRICO
// (agency_cobranca_lancamento, RD-98 p2). Estorno é soft e rastreável. O disparo real da cobrança na
// GE (erp_receber/Asaas) fica wired — post só após régua RD-53. Escopo por company_id (RD-45).
// RD-106: casco PaginaPremium + tokens --ps-* (0 hex solto, 0 font-size solto), estorno por modal (nada de window.prompt).
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import AjudaCampo from '@/components/ajuda/AjudaCampo'
import { erroAmigavel, codigoAmigavel } from '@/lib/erroAmigavel'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { EstadoVazio } from '@/components/comum/EstadosTela'
import { FormularioLateral } from '@/components/comum/FormularioLateral'

const ROTA = '/dashboard/pm/cobranca'

const TEXTO = 'var(--ps-texto)'
const TEXTM = 'var(--ps-texto-suave)'
const BORDA = 'var(--ps-borda)'
const SUPERF = 'var(--ps-superficie)'
const DESTAQUE = 'var(--ps-destaque)'
const VERDE = 'var(--ps-verde)'
const AMARELO = 'var(--ps-amarelo)'
const VERMELHO = 'var(--ps-vermelho)'

const brl = (v: number | null | undefined) => (v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const competenciaAtual = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01` }
const compLabel = (c: string) => { const [y, m] = c.split('-'); return new Date(Number(y), Number(m) - 1, 1).toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' }) }

type Contrato = { id: string; cliente_id: string | null; fee_mensal: number | null; dia_vencimento: number | null }
type Cli = { id: string; nome: string; nome_fantasia: string | null }
type Lanc = { id: string; contrato_id: string; cliente_id: string | null; competencia: string; valor: number; status: string; observacao: string | null; lancado_em: string | null; enviado_em: string | null; pago_em: string | null; estornado_em: string | null; motivo_estorno: string | null }
// Cobrança POR ETAPA (tela 16, req 9eaa98cd): a entrega/etapa do job gera o título a RECEBER na GE por evento.
// Backend aditivo (agency_cobranca_etapa + fn_agency_cobranca_etapa_gerar/listar/estornar). A P&M não grava
// financeiro direto: emite o evento e a GE cria o título (fronteira financeira CEO/Eng. Chefe).
// Queima do fee no período (PM-D, tela 124): leitura da fonte única fn_pm_fee_queima (mesmo motor do
// Portal do cliente). Por contrato recorrente: contratado × entregues no período, % e situação da cota.
// É o sinal do EXCEDENTE a cobrar além da mensalidade — a tela só mostra, não lança nada aqui.
type QueimaFee = { fee_id: string; contratado: number; criados: number; n_estouro: number; pct: number | null; situacao: string }
// Funil leve (tela 124 · fatia 3a): etapa configurável do funil de leads + tempo/semáforo de cada lead.
type FunilEtapa = { chave: string; rotulo: string; ordem: number; tipo_etapa: string; ativo: boolean }
type LeadTempo = { lead_id: string; etapa: string; semaforo: string }
// Horas apontadas no mês por contrato recorrente (fn_pm_fee_horas_periodo, PM-D tela 124 req 04dafa47).
// A fatura do fee passa a enxergar o ESFORÇO real do período (não só as entregas) — sinal do excedente de
// horas a cobrar. Leitura: só horas e nº de apontamentos, sem custo. Vazia enquanto a RPC não existir (deploy).
type HorasFee = { fee_id: string; horas: number; n_apontamentos: number }
type JobOpt = { id: string; numero: string | null; titulo: string | null }
type EtapaOpt = { id: string; job_id: string; nome: string | null }
type EtapaCob = { id: string; job_id: string; job_etapa_id: string; descricao: string | null; valor: number; vencimento: string; status: string; ge_estado: string; etapa_nome: string | null; job_numero: string | null; job_titulo: string | null; cliente_nome: string | null; motivo_estorno: string | null }
// Estado da emissão na GE (informativo, por tokens — nunca hex solto)
const GE_ESTADO: Record<string, { rot: string; fg: string }> = {
  emitido: { rot: 'Título na GE', fg: VERDE },
  sem_modulo_ge: { rot: 'GE não ativada', fg: AMARELO },
  pendente: { rot: '—', fg: TEXTM },
}
// Mensagens de POR QUE a emissão não salvou (regra do CEO 01/12 + RD-95 'f'): nunca erro cru do banco.
const MSG_ETAPA: Record<string, string> = {
  valor_invalido: 'O valor da etapa precisa ser maior que zero.',
  vencimento_obrigatorio: 'Informe o vencimento da cobrança.',
  etapa_invalida: 'Etapa não encontrada para esta empresa.',
  job_invalido: 'Job não encontrado para esta empresa.',
  cliente_sem_vinculo_ge: 'O cliente do job não está vinculado à Gestão Empresarial — vincule o cliente em P&M · Contratos para a GE emitir o título.',
}

// Selo de etapa por semáforo FIXO (fg = token; fundo = tinta suave rgba). Lançada = dourado (marca), demais = semáforo.
const ST: Record<string, { rot: string; fg: string; bg: string }> = {
  lancada: { rot: 'Lançada', fg: DESTAQUE, bg: 'color-mix(in srgb, var(--ps-destaque) 14%, transparent)' },
  enviada: { rot: 'Enviada', fg: AMARELO, bg: 'color-mix(in srgb, var(--ps-amarelo) 12%, transparent)' },
  paga: { rot: 'Paga', fg: VERDE, bg: 'color-mix(in srgb, var(--ps-verde) 12%, transparent)' },
  estornada: { rot: 'Estornada', fg: VERMELHO, bg: 'color-mix(in srgb, var(--ps-vermelho) 12%, transparent)' },
}

// Situação da cota do fee no período (fn_pm_fee_queima). Excedente = destaque da marca (é o que vira cobrança extra).
const SIT_QUEIMA: Record<string, { rot: string; fg: string; bg: string }> = {
  estouro: { rot: 'Excedente a cobrar', fg: DESTAQUE, bg: 'color-mix(in srgb, var(--ps-destaque) 14%, transparent)' },
  completo: { rot: 'Cota cheia', fg: AMARELO, bg: 'color-mix(in srgb, var(--ps-amarelo) 12%, transparent)' },
  em_curso: { rot: 'Em curso', fg: VERDE, bg: 'color-mix(in srgb, var(--ps-verde) 12%, transparent)' },
  sem_limite: { rot: 'Sem limite', fg: TEXTM, bg: 'color-mix(in srgb, var(--ps-texto-suave) 10%, transparent)' },
}

// Modelos prontos para começar rápido (tela 124 · req 2f0014b0). Catálogo de referência do sistema
// (fn_pm_modelo_pronto_listar): contrato, proposta, escopo e orçamento de PARTIDA. A tela mostra o que o
// modelo já traz e abre a tela onde o profissional monta a partir dele — nada é enviado ao cliente aqui.
type ModeloPronto = { id: string; tipo: string; nome: string; descricao: string | null; conteudo: Record<string, unknown>; tags: string[] }
const MODELO_TIPO: Record<string, { rot: string; destino: string; cta: string }> = {
  proposta:  { rot: 'Proposta',  destino: '/dashboard/pm/propostas', cta: 'Montar proposta' },
  orcamento: { rot: 'Orçamento', destino: '/dashboard/pm/propostas', cta: 'Montar orçamento' },
  escopo:    { rot: 'Escopo',    destino: '/dashboard/pm/propostas', cta: 'Montar escopo' },
  contrato:  { rot: 'Contrato',  destino: '/dashboard/pm/contratos', cta: 'Montar contrato' },
}
const MODELO_ORDEM = ['proposta', 'orcamento', 'escopo', 'contrato'] as const
// Lê os bullets de partida do modelo (itens de proposta/orçamento, seções de escopo, cláusulas de contrato)
// só para PRÉ-VISUALIZAR o que ele traz — tolerante a conteúdo ausente (sem quebrar a tela).
function modeloBullets(m: ModeloPronto): string[] {
  const c = m.conteudo ?? {}
  const itens = Array.isArray((c as { itens?: unknown }).itens) ? (c as { itens: Array<{ descricao?: string }> }).itens : null
  if (itens) return itens.map((i) => String(i?.descricao ?? '')).filter(Boolean)
  const secoes = Array.isArray((c as { secoes?: unknown }).secoes) ? (c as { secoes: Array<{ titulo?: string }> }).secoes : null
  if (secoes) return secoes.map((s) => String(s?.titulo ?? '')).filter(Boolean)
  const clausulas = Array.isArray((c as { clausulas?: unknown }).clausulas) ? (c as { clausulas: Array<{ titulo?: string }> }).clausulas : null
  if (clausulas) return clausulas.map((cl) => String(cl?.titulo ?? '')).filter(Boolean)
  return []
}

// Onboarding do cliente (tela 124 · req 51294e34). A entrada de cada cliente novo: o questionário inicial
// (marca, objetivos, público, concorrentes, tom de voz, acessos) + a reunião de kickoff. É a base do kit da
// marca e do contexto que a IA usa nos briefings e nas peças (Z4). PM-owned; backend em fn_pm_onboarding_*.
type OnbRespostas = { marca?: string; objetivos?: string; publico?: string; concorrentes?: string; tom?: string; acessos?: string }
type Onb = { id: string; cliente_id: string | null; titulo: string; respostas: OnbRespostas; status: string; reuniao_em: string | null; observacao: string | null; agenda_evento_id?: string | null; atualizado_em: string }
const ONB_ST: Record<string, { rot: string; fg: string; bg: string }> = {
  rascunho:   { rot: 'Rascunho',   fg: TEXTM,    bg: 'color-mix(in srgb, var(--ps-texto-suave) 10%, transparent)' },
  enviado:    { rot: 'Enviado',    fg: AMARELO,  bg: 'color-mix(in srgb, var(--ps-amarelo) 12%, transparent)' },
  respondido: { rot: 'Respondido', fg: DESTAQUE, bg: 'color-mix(in srgb, var(--ps-destaque) 14%, transparent)' },
  concluido:  { rot: 'Concluído',  fg: VERDE,    bg: 'color-mix(in srgb, var(--ps-verde) 12%, transparent)' },
}
const ONB_ST_ORDEM = ['rascunho', 'enviado', 'respondido', 'concluido'] as const
// Converte timestamptz do banco (ISO) ↔ valor de <input type="datetime-local"> (sem fuso, hora local).
const isoParaLocal = (iso: string | null): string => {
  if (!iso) return ''
  const d = new Date(iso); if (Number.isNaN(d.getTime())) return ''
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

export default function CobrancaPage() {
  const { selInfo, companyIds } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)
  const [contratos, setContratos] = useState<Contrato[]>([]); const [clientes, setClientes] = useState<Cli[]>([])
  const [lancs, setLancs] = useState<Lanc[]>([])
  const [loading, setLoading] = useState(true); const [busy, setBusy] = useState<string | null>(null); const [toast, setToast] = useState<string | null>(null)
  // MRR canônico (Z1 "um só MRR", CEO 28/11): a MESMA fonte única do BI e de Fees (fn_pm_mrr_canonico) —
  // contratos ativos+recorrentes, com o valor do contrato da GE quando houver (antes esta tela somava só fee_mensal).
  const [mrrCanonico, setMrrCanonico] = useState(0)
  // Queima do fee no período (fn_pm_fee_queima). Lista vazia quando a RPC ainda não existe (deploy pendente).
  const [queima, setQueima] = useState<QueimaFee[]>([])
  // Horas apontadas no mês por fee (fn_pm_fee_horas_periodo). Mapa fee_id → horas para a linha da queima.
  const [horasFee, setHorasFee] = useState<Record<string, HorasFee>>({})
  // Estorno por modal (RD-106: sem window.prompt). Guarda o lançamento alvo e o motivo digitado.
  const [estornoAlvo, setEstornoAlvo] = useState<Lanc | null>(null); const [motivoEstorno, setMotivoEstorno] = useState('')
  // Cobrança por etapa (tela 16): picker job → etapa, valor, vencimento, descrição; lista e estorno próprios.
  const [jobs, setJobs] = useState<JobOpt[]>([]); const [etapas, setEtapas] = useState<EtapaOpt[]>([]); const [etapaCobs, setEtapaCobs] = useState<EtapaCob[]>([])
  const [etapaJob, setEtapaJob] = useState(''); const [etapaSel, setEtapaSel] = useState('')
  const [etapaValor, setEtapaValor] = useState(''); const [etapaVenc, setEtapaVenc] = useState(''); const [etapaDesc, setEtapaDesc] = useState('')
  const [etapaErro, setEtapaErro] = useState<string | null>(null)
  const [estornoEtapa, setEstornoEtapa] = useState<EtapaCob | null>(null); const [motivoEtapa, setMotivoEtapa] = useState('')
  // Funil leve de clientes e leads (PM-D · tela 124 · fatia 3a) — SOMENTE LEITURA. Resumo do funil de leads
  // (fn_crm_leads_tempo + fn_funil_etapas_listar, o MESMO motor da tela de Leads) e dos clientes ativos
  // (agency_clientes). Nada se cria/edita/exclui aqui: o kanban e o cadastro ficam no funil completo (pm/leads).
  const [funilEtapas, setFunilEtapas] = useState<FunilEtapa[]>([])
  const [leadsTempo, setLeadsTempo] = useState<LeadTempo[]>([])
  const [clientesAtivos, setClientesAtivos] = useState(0)
  // Modelos prontos (req 2f0014b0): catálogo do sistema, mesmo para todas as empresas. Vazio enquanto a RPC
  // não existe (deploy da migration pendente) — sem erro na tela.
  const [modelos, setModelos] = useState<ModeloPronto[]>([])
  // Onboarding do cliente (req 51294e34): lista + formulário lateral (criar/editar) + exclusão rastreável.
  const [onbs, setOnbs] = useState<Onb[]>([])
  const [onbAberto, setOnbAberto] = useState(false)
  const [onbBusy, setOnbBusy] = useState(false)
  const [onbErro, setOnbErro] = useState<string | null>(null)
  const [onbExcluir, setOnbExcluir] = useState<Onb | null>(null)
  // Campos do formulário de onboarding (o questionário vira respostas jsonb na RPC).
  const [onbId, setOnbId] = useState<string | null>(null)
  const [onbTitulo, setOnbTitulo] = useState('')
  const [onbStatus, setOnbStatus] = useState('rascunho')
  const [onbReuniao, setOnbReuniao] = useState('')
  const [onbObs, setOnbObs] = useState('')
  const [onbMarca, setOnbMarca] = useState(''); const [onbObjetivos, setOnbObjetivos] = useState('')
  const [onbPublico, setOnbPublico] = useState(''); const [onbConcorrentes, setOnbConcorrentes] = useState('')
  const [onbTom, setOnbTom] = useState(''); const [onbAcessos, setOnbAcessos] = useState('')
  // Cliente do onboarding (opcional): busca-para-escolher. A empresa tem muitos clientes (milhares), então
  // NÃO se carrega a lista inteira (estouraria o limite de 1000 linhas e seria péssimo de usar): digita-se o
  // nome e a busca traz os primeiros resultados por empresa (RD-45).
  const [onbCliId, setOnbCliId] = useState<string | null>(null)
  const [onbCliNome, setOnbCliNome] = useState('')
  const [onbCliBusca, setOnbCliBusca] = useState('')
  const [onbCliOpts, setOnbCliOpts] = useState<Cli[]>([])
  const [onbCliBuscando, setOnbCliBuscando] = useState(false)

  const carregar = useCallback(async () => {
    if (!empresa) { setLoading(false); return }
    setLoading(true)
    // Contratos + lançamentos primeiro; só então os clientes REFERENCIADOS (por id). Buscar "todos os clientes da
    // empresa" estourava o limite padrão de 1000 linhas do PostgREST em empresas com muitos clientes (p.ex. 1370),
    // e os contratos/lançamentos cujo cliente ficava fora da página resolviam o nome como "—". Buscando só os ids
    // usados, o nome real sempre aparece (e o conjunto é pequeno). RD-45: RLS por empresa segue valendo.
    const [c, lc, mr, qf, hf, ob] = await Promise.all([
      supabase.from('agency_contratos').select('id, cliente_id, fee_mensal, dia_vencimento').eq('company_id', empresa).eq('tipo', 'recorrente').eq('status', 'ativo'),
      supabase.rpc('fn_agency_cobranca_listar', { p_company_id: empresa }),
      supabase.rpc('fn_pm_mrr_canonico', { p_company_ids: [empresa] }),
      supabase.rpc('fn_pm_fee_queima', { p_company_id: empresa }),
      supabase.rpc('fn_pm_fee_horas_periodo', { p_company_id: empresa }),
      supabase.rpc('fn_pm_onboarding_listar', { p_company_id: empresa }),
    ])
    const contratosData = (c.data ?? []) as Contrato[]
    // Onboardings da empresa (vazio sem erro enquanto a RPC não existe — deploy da migration pendente).
    const obr = (ob.data ?? {}) as { ok?: boolean; itens?: Onb[] }
    const onbsData = !ob.error && obr.ok ? (obr.itens ?? []) : []
    setOnbs(onbsData)
    // Fonte única quando a RPC existe; se ainda não (deploy da migration pendente), cai no somatório local de
    // fee_mensal dos recorrentes ativos — mesmo número desta tela hoje, sem regressão para R$ 0.
    const mrrRpc = !mr.error ? (mr.data as { mrr?: number } | null)?.mrr : undefined
    setMrrCanonico(mrrRpc != null ? Number(mrrRpc) : contratosData.reduce((s, x) => s + Number(x.fee_mensal ?? 0), 0))
    const r = (lc.data ?? {}) as { ok?: boolean; lancamentos?: Lanc[] }
    const lancsData = r.ok ? (r.lancamentos ?? []) : []
    const ids = Array.from(new Set([...contratosData.map((x) => x.cliente_id), ...lancsData.map((x) => x.cliente_id), ...onbsData.map((x) => x.cliente_id)].filter((v): v is string => !!v)))
    let clientesData: Cli[] = []
    if (ids.length) {
      const { data: cl } = await supabase.from('agency_clientes').select('id, nome, nome_fantasia').eq('company_id', empresa).in('id', ids)
      clientesData = (cl ?? []) as Cli[]
    }
    setContratos(contratosData); setClientes(clientesData); setLancs(lancsData)
    const qr = (qf.data ?? {}) as { ok?: boolean; fees?: QueimaFee[] }
    setQueima(!qf.error && qr.ok ? (qr.fees ?? []) : [])
    // Horas apontadas no mês por fee → mapa por fee_id (vazio se a RPC ainda não existe, sem erro na tela).
    const hr = (hf.data ?? {}) as { ok?: boolean; fees?: HorasFee[] }
    setHorasFee(!hf.error && hr.ok ? Object.fromEntries((hr.fees ?? []).map((h) => [h.fee_id, h])) : {})
    // Cobrança por etapa: jobs + etapas da empresa para o seletor, e a lista já emitida. A RPC listar só existe
    // após o deploy da migration (agency_cobranca_etapa); enquanto não entra, cai em lista vazia, sem erro na tela.
    const [jb, et, ec] = await Promise.all([
      supabase.from('agency_jobs').select('id, numero, titulo').eq('company_id', empresa).is('excluido_em', null).order('numero'),
      supabase.from('agency_job_etapa').select('id, job_id, nome').eq('company_id', empresa).order('ordem'),
      supabase.rpc('fn_agency_cobranca_etapa_listar', { p_company_id: empresa }),
    ])
    setJobs((jb.data ?? []) as JobOpt[]); setEtapas((et.data ?? []) as EtapaOpt[])
    const ecr = (ec.data ?? {}) as { ok?: boolean; itens?: EtapaCob[] }
    setEtapaCobs(!ec.error && ecr.ok ? (ecr.itens ?? []) : [])
    // Modelos prontos do sistema (catálogo de referência). RPC sem argumento obrigatório; lista vazia se ainda
    // não deployada, sem erro na tela.
    const mp = await supabase.rpc('fn_pm_modelo_pronto_listar', {})
    const mpr = (mp.data ?? {}) as { ok?: boolean; modelos?: ModeloPronto[] }
    setModelos(!mp.error && mpr.ok ? (mpr.modelos ?? []) : [])
    setLoading(false)
  }, [empresa])
  useEffect(() => { void carregar() }, [carregar])
  // Carrega o funil leve à parte (não atrapalha a cobrança): etapas, tempo dos leads e contagem de clientes
  // ativos. Tudo escopado por empresa; as RPCs já filtram por company_id do usuário (RD-45).
  const carregarFunil = useCallback(async () => {
    if (!empresa) { setFunilEtapas([]); setLeadsTempo([]); setClientesAtivos(0); return }
    const [ep, lt, cl] = await Promise.all([
      supabase.rpc('fn_funil_etapas_listar', { p_company_id: empresa, p_tipo_funil: 'leads' }),
      supabase.rpc('fn_crm_leads_tempo', { p_company_id: empresa }),
      supabase.from('agency_clientes').select('id', { count: 'exact', head: true }).eq('company_id', empresa).is('excluido_em', null).eq('status', 'ativo'),
    ])
    setFunilEtapas(((ep.data ?? []) as FunilEtapa[]).filter((e) => e.ativo !== false).slice().sort((a, b) => a.ordem - b.ordem))
    setLeadsTempo((lt.data ?? []) as LeadTempo[])
    setClientesAtivos(cl.count ?? 0)
  }, [empresa])
  useEffect(() => { void carregarFunil() }, [carregarFunil])
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3500); return () => clearTimeout(t) }, [toast])
  // Busca de cliente do onboarding (debounce 300 ms). Só dentro da empresa (RD-45), limite pequeno — nunca a
  // lista inteira. Enquanto o termo é curto (< 2), não busca e limpa as sugestões.
  useEffect(() => {
    const termo = onbCliBusca.trim()
    if (!empresa || !onbAberto || termo.length < 2) { setOnbCliOpts([]); setOnbCliBuscando(false); return }
    let cancelado = false
    setOnbCliBuscando(true)
    const t = setTimeout(async () => {
      const { data } = await supabase.from('agency_clientes')
        .select('id, nome, nome_fantasia').eq('company_id', empresa)
        .or(`nome.ilike.%${termo}%,nome_fantasia.ilike.%${termo}%`).order('nome').limit(20)
      if (cancelado) return
      setOnbCliOpts((data ?? []) as Cli[]); setOnbCliBuscando(false)
    }, 300)
    return () => { cancelado = true; clearTimeout(t) }
  }, [onbCliBusca, empresa, onbAberto])
  // Nome do cliente para exibição. Sem vínculo (cliente_id nulo) → rótulo claro, nunca "—" cru. Vínculo que não
  // resolve (cliente ausente/removido) → aviso, para o usuário saber que há um dado a corrigir.
  const nomeCli = (id: string | null): { texto: string; vinculado: boolean } => {
    if (!id) return { texto: 'Sem cliente vinculado', vinculado: false }
    const c = clientes.find((x) => x.id === id)
    return c ? { texto: c.nome_fantasia ?? c.nome, vinculado: true } : { texto: 'Cliente não encontrado', vinculado: false }
  }

  const comp = competenciaAtual()
  const vivaDoMes = useMemo(() => {
    const m = new Map<string, Lanc>()
    for (const l of lancs) if (l.competencia?.slice(0, 10) === comp && l.status !== 'estornada') m.set(l.contrato_id, l)
    return m
  }, [lancs, comp])

  const chamar = async (rpc: string, args: Record<string, unknown>, ok: string, key: string) => {
    setBusy(key)
    const { data, error } = await supabase.rpc(rpc, args)
    setBusy(null)
    const r = (data ?? {}) as { ok?: boolean; erro?: string }
    if (error || !r.ok) { setToast(r.erro ? codigoAmigavel(r.erro, 'Não foi possível concluir a ação.') : erroAmigavel(error, 'Não foi possível concluir a ação.')); return }
    setToast(ok); await carregar()
  }
  const lancar = (c: Contrato) => chamar('fn_agency_cobranca_lancar', { p_company_id: empresa, p_contrato_id: c.id, p_competencia: comp, p_valor: c.fee_mensal ?? 0 }, 'Cobrança lançada.', `lan-${c.id}`)
  const avancar = (l: Lanc, novo: string) => chamar('fn_agency_cobranca_status', { p_id: l.id, p_status: novo }, novo === 'enviada' ? 'Marcada como enviada.' : 'Marcada como paga.', `st-${l.id}`)
  const confirmarEstorno = async () => {
    if (!estornoAlvo) return
    const alvo = estornoAlvo; const motivo = motivoEstorno.trim()
    setEstornoAlvo(null); setMotivoEstorno('')
    await chamar('fn_agency_cobranca_estornar', { p_id: alvo.id, p_motivo: motivo || null }, 'Cobrança estornada.', `es-${alvo.id}`)
  }

  // Emitir a cobrança da etapa: valida na tela (diz POR QUE), chama a RPC e a GE cria o título a receber.
  const emitirEtapa = async () => {
    setEtapaErro(null)
    if (!etapaSel) { setEtapaErro('Selecione a etapa do job que quer cobrar.'); return }
    const v = Number((etapaValor || '').replace(/\./g, '').replace(',', '.'))
    if (!(v > 0)) { setEtapaErro('Informe um valor maior que zero.'); return }
    if (!etapaVenc) { setEtapaErro('Informe o vencimento da cobrança.'); return }
    setBusy('etapa-gerar')
    const { data, error } = await supabase.rpc('fn_agency_cobranca_etapa_gerar', { p_company_id: empresa, p_job_etapa_id: etapaSel, p_valor: v, p_vencimento: etapaVenc, p_descricao: etapaDesc.trim() || null })
    setBusy(null)
    const r = (data ?? {}) as { ok?: boolean; erro?: string; ge?: string }
    if (error || !r.ok) { setEtapaErro(r.erro ? (MSG_ETAPA[r.erro] ?? codigoAmigavel(r.erro, 'Não foi possível emitir a cobrança da etapa.')) : erroAmigavel(error, 'Não foi possível emitir a cobrança da etapa.')); return }
    setToast(r.ge === 'emitido' ? 'Cobrança emitida — título a receber criado na Gestão Empresarial.'
      : r.ge === 'sem_modulo_ge' ? 'Cobrança registrada na P&M. Ative a Gestão Empresarial para gerar o título.'
      : 'Cobrança da etapa emitida.')
    setEtapaSel(''); setEtapaValor(''); setEtapaVenc(''); setEtapaDesc('')
    await carregar()
  }
  const confirmarEstornoEtapa = async () => {
    if (!estornoEtapa) return
    const alvo = estornoEtapa; const motivo = motivoEtapa.trim()
    setEstornoEtapa(null); setMotivoEtapa('')
    await chamar('fn_agency_cobranca_etapa_estornar', { p_id: alvo.id, p_motivo: motivo || null }, 'Cobrança da etapa estornada.', `ese-${alvo.id}`)
  }
  // ----- Onboarding do cliente (req 51294e34) -----
  const limparFormOnb = () => {
    setOnbId(null); setOnbTitulo(''); setOnbStatus('rascunho'); setOnbReuniao(''); setOnbObs('')
    setOnbMarca(''); setOnbObjetivos(''); setOnbPublico(''); setOnbConcorrentes(''); setOnbTom(''); setOnbAcessos('')
    setOnbCliId(null); setOnbCliNome(''); setOnbCliBusca(''); setOnbCliOpts([]); setOnbErro(null)
  }
  const abrirNovoOnb = () => { limparFormOnb(); setOnbAberto(true) }
  const abrirEditarOnb = (o: Onb) => {
    limparFormOnb()
    setOnbId(o.id); setOnbTitulo(o.titulo); setOnbStatus(o.status || 'rascunho')
    setOnbReuniao(isoParaLocal(o.reuniao_em)); setOnbObs(o.observacao ?? '')
    const r = o.respostas ?? {}
    setOnbMarca(r.marca ?? ''); setOnbObjetivos(r.objetivos ?? ''); setOnbPublico(r.publico ?? '')
    setOnbConcorrentes(r.concorrentes ?? ''); setOnbTom(r.tom ?? ''); setOnbAcessos(r.acessos ?? '')
    if (o.cliente_id) { setOnbCliId(o.cliente_id); const nc = nomeCli(o.cliente_id); setOnbCliNome(nc.texto) }
    setOnbAberto(true)
  }
  const salvarOnb = async () => {
    setOnbErro(null)
    if (!onbTitulo.trim()) { setOnbErro('Informe um título para o onboarding (ex.: o nome do cliente).'); return }
    // Monta o questionário como jsonb, só com o que foi preenchido (nada de chaves vazias).
    const respostas: OnbRespostas = {}
    const add = (k: keyof OnbRespostas, v: string) => { if (v.trim()) respostas[k] = v.trim() }
    add('marca', onbMarca); add('objetivos', onbObjetivos); add('publico', onbPublico)
    add('concorrentes', onbConcorrentes); add('tom', onbTom); add('acessos', onbAcessos)
    setOnbBusy(true)
    const { data, error } = await supabase.rpc('fn_pm_onboarding_salvar', {
      p_company_id: empresa, p_titulo: onbTitulo.trim(), p_cliente_id: onbCliId,
      p_respostas: respostas, p_status: onbStatus,
      p_reuniao_em: onbReuniao ? new Date(onbReuniao).toISOString() : null,
      p_observacao: onbObs.trim() || null, p_id: onbId,
    })
    setOnbBusy(false)
    const r = (data ?? {}) as { ok?: boolean; erro?: string }
    if (error || !r.ok) { setOnbErro(r.erro ? codigoAmigavel(r.erro, 'Não foi possível salvar o onboarding.') : erroAmigavel(error, 'Não foi possível salvar o onboarding.')); return }
    setOnbAberto(false); limparFormOnb(); setToast(onbId ? 'Onboarding atualizado.' : 'Onboarding criado.'); await carregar()
  }
  const confirmarExcluirOnb = async () => {
    if (!onbExcluir) return
    const alvo = onbExcluir; setOnbExcluir(null)
    await chamar('fn_pm_onboarding_excluir', { p_company_id: empresa, p_id: alvo.id }, 'Onboarding excluído.', `onb-del-${alvo.id}`)
  }
  // Envia (ou reagenda) a reunião de kickoff para a agenda do P&M (origem_modulo=pm). Idempotente no backend:
  // clicar de novo reagenda o mesmo evento, nunca duplica (fn_pm_onboarding_agendar_kickoff, fatia 3 banco).
  const enviarKickoffAgenda = (o: Onb) =>
    chamar('fn_pm_onboarding_agendar_kickoff', { p_company_id: empresa, p_id: o.id },
      o.agenda_evento_id ? 'Reunião de kickoff reagendada na agenda.' : 'Reunião de kickoff enviada para a agenda.',
      `onb-ag-${o.id}`)

  const jobsComEtapa = useMemo(() => jobs.filter((j) => etapas.some((e) => e.job_id === j.id)), [jobs, etapas])
  const etapasDoJob = useMemo(() => etapas.filter((e) => e.job_id === etapaJob), [etapas, etapaJob])
  const jobLabel = (j: JobOpt) => `${j.numero ? `${j.numero} · ` : ''}${j.titulo ?? 'Job'}`

  const mrr = mrrCanonico // fonte única canônica (fn_pm_mrr_canonico), igual ao BI e a Fees
  const recebidoMes = useMemo(() => lancs.filter((l) => l.competencia?.slice(0, 10) === comp && l.status === 'paga').reduce((s, l) => s + Number(l.valor ?? 0), 0), [lancs, comp])
  const abertoMes = useMemo(() => lancs.filter((l) => l.competencia?.slice(0, 10) === comp && (l.status === 'lancada' || l.status === 'enviada')).reduce((s, l) => s + Number(l.valor ?? 0), 0), [lancs, comp])
  const mesL = useMemo(() => new Date().toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }), [])
  // Resumo do funil leve: contagem por etapa, leads em aberto (etapas "normal"), leads parados (semáforo
  // vermelho) e o maior valor por etapa para a barra proporcional. Clientes ativos vêm da contagem exata.
  const funilResumo = useMemo(() => {
    const porEtapa = funilEtapas.map((e) => ({ ...e, qtd: leadsTempo.filter((l) => l.etapa === e.chave).length }))
    const normais = porEtapa.filter((e) => e.tipo_etapa === 'normal')
    const aberto = normais.reduce((s, e) => s + e.qtd, 0)
    const parados = leadsTempo.filter((l) => l.semaforo === 'vermelho').length
    const maxQtd = Math.max(1, ...normais.map((e) => e.qtd))
    return { normais, aberto, parados, maxQtd }
  }, [funilEtapas, leadsTempo])

  if (!empresa) {
    return (
      <PaginaPremium titulo="Cobrança / Fee" ajudaChave="pm.cobranca.tela" subtitulo="P&M · Financeiro">
        <EstadoVazio titulo="Selecione uma empresa" descricao="Escolha uma empresa no topo para ver as mensalidades recorrentes a cobrar." />
      </PaginaPremium>
    )
  }

  return (
    <PaginaPremium
      titulo="Cobrança / Fee"
      ajudaChave="pm.cobranca.tela"
      subtitulo={`Mensalidades recorrentes a cobrar · ${mesL}`}
    >
      <div style={{ marginBottom: 'var(--ps-space-4, 16px)' }}>
        <FaixaKpi itens={[
          { rotulo: 'Contratos a cobrar', valor: String(contratos.length), ajudaChave: 'pm.cobranca.kpi_contratos' },
          { rotulo: 'Total do mês (MRR)', valor: brl(mrr), ajudaChave: 'pm.cobranca.kpi_mrr' },
          { rotulo: 'Recebido no mês', valor: brl(recebidoMes), ajudaChave: 'pm.cobranca.kpi_recebido' },
          { rotulo: 'Em aberto no mês', valor: brl(abertoMes), ajudaChave: 'pm.cobranca.kpi_aberto' },
        ]} carregando={loading} />
      </div>

      {loading ? <div style={{ padding: 'var(--ps-space-6, 32px)', textAlign: 'center', color: TEXTM, fontSize: 'var(--ps-fs-sm, 14px)' }}>Carregando…</div>
        : contratos.length === 0 ? <EstadoVazio titulo="Nenhuma mensalidade recorrente ativa" descricao="Os contratos recorrentes ativos da empresa aparecem aqui para você lançar a cobrança do mês." />
        : (
          <div style={{ display: 'grid', gap: 'var(--ps-space-2, 8px)' }}>
            {contratos.map((c) => {
              const l = vivaDoMes.get(c.id); const s = l ? ST[l.status] : null
              return (
                <div key={c.id} style={{ ...card, display: 'flex', gap: 'var(--ps-space-3, 12px)', alignItems: 'center', flexWrap: 'wrap' }}>
                  <div style={{ flex: 1, minWidth: 160 }}>
                    {(() => { const nc = nomeCli(c.cliente_id); return (
                      <div style={{ fontWeight: 700, fontSize: 'var(--ps-fs-base, 16px)', color: nc.vinculado ? TEXTO : TEXTM, fontStyle: nc.vinculado ? 'normal' : 'italic' }}
                        title={nc.vinculado ? undefined : 'Contrato sem cliente vinculado — corrija o vínculo do contrato em P&M · Contratos'}>{nc.texto}</div>
                    ) })()}
                    <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginTop: 3 }}>vencimento dia {c.dia_vencimento ?? '—'}</div>
                  </div>
                  <div style={{ minWidth: 110, textAlign: 'right' }}>
                    <div style={{ fontWeight: 700, fontSize: 'var(--ps-fs-base, 16px)' }}>{brl(Number((l?.valor ?? c.fee_mensal) ?? 0))}</div>
                    <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, textTransform: 'uppercase', letterSpacing: 0.4, marginTop: 1 }}>no mês</div>
                  </div>
                  <span style={{ display: 'inline-flex', alignItems: 'center', minWidth: 96 }}>
                    <span title="Etapa da cobrança deste contrato no mês" style={chipStyle(s)}>
                      {s ? s.rot : 'A lançar'}
                    </span>
                    <AjudaCampo chave="pm.cobranca.status" rota={ROTA} />
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    {!l && <>
                      <button onClick={() => void lancar(c)} disabled={busy === `lan-${c.id}`} style={btn(DESTAQUE)}>Lançar cobrança</button>
                      <AjudaCampo chave="pm.cobranca.acao_lancar" rota={ROTA} />
                    </>}
                    {l?.status === 'lancada' && <>
                      <button onClick={() => void avancar(l, 'enviada')} disabled={busy === `st-${l.id}`} style={btn(DESTAQUE)}>Marcar enviada</button>
                      <AjudaCampo chave="pm.cobranca.acao_avancar" rota={ROTA} />
                    </>}
                    {l?.status === 'enviada' && <>
                      <button onClick={() => void avancar(l, 'paga')} disabled={busy === `st-${l.id}`} style={btn('var(--ps-verde)', TEXTO)}>Marcar paga</button>
                      <AjudaCampo chave="pm.cobranca.acao_avancar" rota={ROTA} />
                    </>}
                    {l && l.status !== 'paga' && <>
                      <button onClick={() => { setEstornoAlvo(l); setMotivoEstorno('') }} disabled={busy === `es-${l.id}`} style={btnGhost(VERMELHO)}>Estornar</button>
                      <AjudaCampo chave="pm.cobranca.acao_estornar" rota={ROTA} />
                    </>}
                  </span>
                </div>
              )
            })}
          </div>
        )}

      <section style={{ marginTop: 'var(--ps-space-5, 24px)' }}>
        <h2 style={{ fontSize: 'var(--ps-fs-base, 16px)', fontWeight: 700, margin: '0 0 4px', display: 'flex', alignItems: 'center' }}>Queima do fee no período<AjudaCampo chave="pm.cobranca.queima_tela" rota={ROTA} /></h2>
        <p style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, margin: '0 0 10px' }}>
          Por contrato recorrente, o que já foi <b>entregue no período</b> contra o <b>contratado</b> e as <b>horas apontadas no mês</b>. Entregas acima da cota aparecem como <b>excedente a cobrar</b> além da mensalidade.
        </p>
        {queima.length === 0
          ? <EstadoVazio titulo="Sem fee recorrente com cota no período" descricao="Contratos recorrentes com itens de cota (ex.: nº de peças/mês) mostram aqui o quanto já foi entregue e se há excedente a cobrar." />
          : <div style={{ display: 'grid', gap: 'var(--ps-space-2, 8px)' }}>
              {queima.map((q) => {
                const ct = contratos.find((x) => x.id === q.fee_id)
                const nc = nomeCli(ct?.cliente_id ?? null)
                const sit = SIT_QUEIMA[q.situacao] ?? SIT_QUEIMA.em_curso
                return (
                  <div key={q.fee_id} style={{ ...card, display: 'flex', gap: 'var(--ps-space-3, 12px)', alignItems: 'center', flexWrap: 'wrap', fontSize: 'var(--ps-fs-sm, 14px)' }}>
                    <div style={{ flex: 1, minWidth: 150, fontWeight: 600, color: nc.vinculado ? TEXTO : TEXTM, fontStyle: nc.vinculado ? undefined : 'italic' }}
                      title={nc.vinculado ? undefined : 'Contrato sem cliente vinculado'}>{nc.texto}</div>
                    <div style={{ minWidth: 86, textAlign: 'right' }}>
                      <div style={{ fontWeight: 700 }}>{q.contratado}</div>
                      <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, textTransform: 'uppercase', letterSpacing: 0.4 }}>contratado<AjudaCampo chave="pm.cobranca.queima_contratado" rota={ROTA} /></span>
                    </div>
                    <div style={{ minWidth: 86, textAlign: 'right' }}>
                      <div style={{ fontWeight: 700, color: q.situacao === 'estouro' ? DESTAQUE : TEXTO }}>{q.criados}</div>
                      <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, textTransform: 'uppercase', letterSpacing: 0.4 }}>entregues<AjudaCampo chave="pm.cobranca.queima_entregues" rota={ROTA} /></span>
                    </div>
                    <div style={{ minWidth: 86, textAlign: 'right' }}>
                      <div style={{ fontWeight: 700 }}>{(horasFee[q.fee_id]?.horas ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} h</div>
                      <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, textTransform: 'uppercase', letterSpacing: 0.4 }}>horas no mês<AjudaCampo chave="pm.cobranca.queima_horas" rota={ROTA} /></span>
                    </div>
                    <div style={{ minWidth: 72, textAlign: 'right' }}>
                      <div style={{ fontWeight: 700 }}>{q.pct == null ? '—' : `${q.pct}%`}</div>
                      <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, textTransform: 'uppercase', letterSpacing: 0.4 }}>queima<AjudaCampo chave="pm.cobranca.queima_pct" rota={ROTA} /></span>
                    </div>
                    <span style={{ display: 'inline-flex', alignItems: 'center', minWidth: 150 }}>
                      <span style={chipStyle(sit)}>{sit.rot}{q.situacao === 'estouro' && q.n_estouro > 0 ? ` · ${q.n_estouro} item(ns) acima` : ''}</span>
                      <AjudaCampo chave="pm.cobranca.queima_situacao" rota={ROTA} />
                    </span>
                  </div>
                )
              })}
            </div>}
      </section>

      <section style={{ marginTop: 'var(--ps-space-5, 24px)' }}>
        <h2 style={{ fontSize: 'var(--ps-fs-base, 16px)', fontWeight: 700, margin: '0 0 4px', display: 'flex', alignItems: 'center' }}>Funil de clientes e leads<AjudaCampo chave="pm.cobranca.funil_tela" rota={ROTA} /></h2>
        <p style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, margin: '0 0 10px' }}>
          Visão rápida de quem ainda está no funil e de quantos já viraram cliente. Para mover cards, cadastrar ou perder um lead, abra o funil completo.
        </p>
        <div style={{ display: 'flex', gap: 'var(--ps-space-3, 12px)', flexWrap: 'wrap', marginBottom: 'var(--ps-space-3, 12px)' }}>
          <div style={{ ...card, minWidth: 150 }}>
            <div style={{ fontWeight: 700, fontSize: 'var(--ps-fs-lg, 20px)' }}>{funilResumo.aberto}</div>
            <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, textTransform: 'uppercase', letterSpacing: 0.4 }}>Leads em aberto<AjudaCampo chave="pm.cobranca.funil_leads_aberto" rota={ROTA} /></span>
          </div>
          <div style={{ ...card, minWidth: 150 }}>
            <div style={{ fontWeight: 700, fontSize: 'var(--ps-fs-lg, 20px)' }}>{clientesAtivos}</div>
            <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, textTransform: 'uppercase', letterSpacing: 0.4 }}>Clientes ativos<AjudaCampo chave="pm.cobranca.funil_clientes" rota={ROTA} /></span>
          </div>
          {funilResumo.parados > 0 && (
            <div style={{ ...card, minWidth: 150 }}>
              <div style={{ fontWeight: 700, fontSize: 'var(--ps-fs-lg, 20px)', color: VERMELHO }}>{funilResumo.parados}</div>
              <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, textTransform: 'uppercase', letterSpacing: 0.4 }}>Leads parados<AjudaCampo chave="pm.cobranca.funil_parados" rota={ROTA} /></span>
            </div>
          )}
        </div>
        {funilResumo.aberto === 0
          ? <EstadoVazio titulo="Nenhum lead em aberto" descricao="Quando houver leads no funil, o resumo por etapa aparece aqui. Cadastre e mova leads no funil completo." />
          : <>
              <div style={{ display: 'flex', alignItems: 'center', fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, textTransform: 'uppercase', letterSpacing: 0.4, margin: '0 0 6px' }}>Por etapa<AjudaCampo chave="pm.cobranca.funil_etapa" rota={ROTA} /></div>
              <div style={{ display: 'grid', gap: 'var(--ps-space-2, 8px)' }}>
                {funilResumo.normais.map((e) => (
                  <div key={e.chave} style={{ ...card, display: 'flex', gap: 'var(--ps-space-3, 12px)', alignItems: 'center', fontSize: 'var(--ps-fs-sm, 14px)' }}>
                    <div style={{ minWidth: 150, fontWeight: 600 }}>{e.rotulo}</div>
                    <div style={{ flex: 1, minWidth: 80 }}>
                      <div style={{ height: 8, borderRadius: 999, background: 'color-mix(in srgb, var(--ps-destaque) 16%, transparent)', overflow: 'hidden' }}>
                        <div style={{ height: '100%', width: `${Math.round((e.qtd / funilResumo.maxQtd) * 100)}%`, background: DESTAQUE, borderRadius: 999 }} />
                      </div>
                    </div>
                    <div style={{ minWidth: 40, textAlign: 'right', fontWeight: 700 }}>{e.qtd}</div>
                  </div>
                ))}
              </div>
            </>}
        <div style={{ marginTop: 'var(--ps-space-3, 12px)' }}>
          <a href="/dashboard/pm/leads" style={{ display: 'inline-flex', alignItems: 'center', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, color: DESTAQUE, textDecoration: 'none' }}>Abrir funil completo →</a>
        </div>
      </section>

      <section style={{ marginTop: 'var(--ps-space-5, 24px)' }}>
        <h2 style={{ fontSize: 'var(--ps-fs-base, 16px)', fontWeight: 700, margin: '0 0 8px', display: 'flex', alignItems: 'center' }}>Histórico de cobranças<AjudaCampo chave="pm.cobranca.historico" rota={ROTA} /></h2>
        {lancs.length === 0 ? <EstadoVazio titulo="Nenhuma cobrança lançada ainda" descricao="Ao lançar a primeira cobrança do mês, o histórico aparece aqui com status, competência e trilha de auditoria." />
          : <div style={{ display: 'grid', gap: 'var(--ps-space-2, 8px)' }}>
              {lancs.map((l) => { const s = ST[l.status]
                return (
                  <div key={l.id} style={{ ...card, display: 'flex', gap: 'var(--ps-space-3, 12px)', alignItems: 'center', flexWrap: 'wrap', fontSize: 'var(--ps-fs-sm, 14px)' }}>
                    {(() => { const nc = nomeCli(l.cliente_id); return (
                      <div style={{ flex: 1, minWidth: 150, fontWeight: 600, color: nc.vinculado ? TEXTO : TEXTM, fontStyle: nc.vinculado ? undefined : 'italic' }}
                        title={nc.vinculado ? undefined : 'Cobrança sem cliente vinculado'}>{nc.texto}</div>
                    ) })()}
                    <div style={{ minWidth: 90, color: TEXTM, textTransform: 'capitalize' }}>{compLabel(l.competencia?.slice(0, 10) ?? '')}</div>
                    <div style={{ minWidth: 100, textAlign: 'right', fontWeight: 700, color: l.status === 'estornada' ? TEXTM : TEXTO, textDecoration: l.status === 'estornada' ? 'line-through' : 'none' }}>{brl(Number(l.valor))}</div>
                    <div style={{ minWidth: 90 }}><span style={chipStyle(s)}>{s?.rot ?? l.status}</span></div>
                    {l.status === 'estornada' && l.motivo_estorno && <div style={{ color: VERMELHO, fontSize: 'var(--ps-fs-xs, 12px)', flexBasis: '100%' }}>Motivo do estorno: {l.motivo_estorno}</div>}
                  </div>
                )
              })}
            </div>}
      </section>

      <section style={{ marginTop: 'var(--ps-space-5, 24px)' }}>
        <h2 style={{ fontSize: 'var(--ps-fs-base, 16px)', fontWeight: 700, margin: '0 0 4px', display: 'flex', alignItems: 'center' }}>Cobrança por etapa<AjudaCampo chave="pm.cobranca.etapa_lista" rota={ROTA} /></h2>
        <p style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, margin: '0 0 10px' }}>
          Cobre a entrega/etapa de um job. A P&M emite o evento e a <b>Gestão Empresarial cria o título a receber</b> do cliente — a P&M não lança financeiro direto.
        </p>
        <div style={{ ...card, display: 'grid', gap: 'var(--ps-space-3, 12px)' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 'var(--ps-space-3, 12px)' }}>
            <label style={labelStyle}>
              <span style={labelTxt}>Job<AjudaCampo chave="pm.cobranca.etapa_job" rota={ROTA} /></span>
              <select value={etapaJob} onChange={(e) => { setEtapaJob(e.target.value); setEtapaSel('') }} style={campo}>
                <option value="">Selecione o job…</option>
                {jobsComEtapa.map((j) => <option key={j.id} value={j.id}>{jobLabel(j)}</option>)}
              </select>
            </label>
            <label style={labelStyle}>
              <span style={labelTxt}>Etapa / entrega<AjudaCampo chave="pm.cobranca.etapa_etapa" rota={ROTA} /></span>
              <select value={etapaSel} onChange={(e) => setEtapaSel(e.target.value)} disabled={!etapaJob} style={campo}>
                <option value="">{etapaJob ? 'Selecione a etapa…' : 'Escolha o job primeiro'}</option>
                {etapasDoJob.map((e) => <option key={e.id} value={e.id}>{e.nome ?? 'Etapa'}</option>)}
              </select>
            </label>
            <label style={labelStyle}>
              <span style={labelTxt}>Valor da etapa<AjudaCampo chave="pm.cobranca.etapa_valor" rota={ROTA} /></span>
              <input value={etapaValor} onChange={(e) => setEtapaValor(e.target.value)} inputMode="decimal" placeholder="Ex.: 3.000,00" style={campo} />
            </label>
            <label style={labelStyle}>
              <span style={labelTxt}>Vencimento<AjudaCampo chave="pm.cobranca.etapa_vencimento" rota={ROTA} /></span>
              <input type="date" value={etapaVenc} onChange={(e) => setEtapaVenc(e.target.value)} style={campo} />
            </label>
            <label style={{ ...labelStyle, gridColumn: '1 / -1' }}>
              <span style={labelTxt}>Descrição<AjudaCampo chave="pm.cobranca.etapa_descricao" rota={ROTA} /></span>
              <input value={etapaDesc} onChange={(e) => setEtapaDesc(e.target.value)} placeholder="Opcional — ex.: Entrega 1, identidade visual" style={campo} />
            </label>
          </div>
          {etapaErro && <div role="alert" style={{ color: VERMELHO, fontSize: 'var(--ps-fs-sm, 14px)' }}>{etapaErro}</div>}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end' }}>
            <button onClick={() => void emitirEtapa()} disabled={busy === 'etapa-gerar'} style={btn(DESTAQUE)}>{busy === 'etapa-gerar' ? 'Emitindo…' : 'Emitir cobrança da etapa'}</button>
            <AjudaCampo chave="pm.cobranca.etapa_acao_gerar" rota={ROTA} />
          </div>
        </div>

        <div style={{ marginTop: 'var(--ps-space-4, 16px)' }}>
          {etapaCobs.length === 0
            ? <EstadoVazio titulo="Nenhuma cobrança por etapa ainda" descricao="Ao emitir a cobrança de uma etapa, ela aparece aqui com o job, a etapa, o valor, o vencimento e se o título chegou à Gestão Empresarial." />
            : <div style={{ display: 'grid', gap: 'var(--ps-space-2, 8px)' }}>
                {etapaCobs.map((ec) => { const s = ST[ec.status]; const ge = GE_ESTADO[ec.ge_estado] ?? GE_ESTADO.pendente
                  return (
                    <div key={ec.id} style={{ ...card, display: 'flex', gap: 'var(--ps-space-3, 12px)', alignItems: 'center', flexWrap: 'wrap', fontSize: 'var(--ps-fs-sm, 14px)' }}>
                      <div style={{ flex: 1, minWidth: 180 }}>
                        <div style={{ fontWeight: 700, color: TEXTO }}>{ec.job_numero ? `${ec.job_numero} · ` : ''}{ec.etapa_nome ?? 'Etapa'}</div>
                        <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginTop: 2 }}>{ec.cliente_nome ?? 'Sem cliente vinculado'}{ec.descricao ? ` · ${ec.descricao}` : ''}</div>
                      </div>
                      <div style={{ minWidth: 90, textAlign: 'right', fontWeight: 700, color: ec.status === 'estornada' ? TEXTM : TEXTO, textDecoration: ec.status === 'estornada' ? 'line-through' : 'none' }}>{brl(Number(ec.valor))}</div>
                      <div style={{ minWidth: 90, color: TEXTM }}>vence {ec.vencimento ? new Date(ec.vencimento + 'T00:00:00').toLocaleDateString('pt-BR') : '—'}</div>
                      <span style={{ minWidth: 90 }}><span style={chipStyle(s ?? null)}>{s?.rot ?? ec.status}</span></span>
                      <span title="Situação do título na Gestão Empresarial" style={{ minWidth: 100, fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: ge.fg }}>{ge.rot}</span>
                      {ec.status !== 'estornada' && <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                        <button onClick={() => { setEstornoEtapa(ec); setMotivoEtapa('') }} disabled={busy === `ese-${ec.id}`} style={btnGhost(VERMELHO)}>Estornar</button>
                        <AjudaCampo chave="pm.cobranca.etapa_acao_estornar" rota={ROTA} />
                      </span>}
                      {ec.status === 'estornada' && ec.motivo_estorno && <div style={{ color: VERMELHO, fontSize: 'var(--ps-fs-xs, 12px)', flexBasis: '100%' }}>Motivo do estorno: {ec.motivo_estorno}</div>}
                    </div>
                  )
                })}
              </div>}
        </div>
      </section>

      <section style={{ marginTop: 'var(--ps-space-5, 24px)' }}>
        <h2 style={{ fontSize: 'var(--ps-fs-base, 16px)', fontWeight: 700, margin: '0 0 4px', display: 'flex', alignItems: 'center' }}>Modelos prontos<AjudaCampo chave="pm.cobranca.modelos_prontos" rota={ROTA} /></h2>
        <p style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, margin: '0 0 10px' }}>
          Pontos de partida profissionais para quem trabalha sozinho — escolha um modelo, veja o que ele já traz e <b>monte a partir dele</b>. Nada é enviado ou cobrado do cliente aqui.
        </p>
        {modelos.length === 0
          ? <EstadoVazio titulo="Modelos prontos chegando" descricao="Os modelos de partida de contrato, proposta, escopo e orçamento aparecem aqui para você começar rápido. Enquanto isso, monte direto em Propostas e Contratos." />
          : <div style={{ display: 'grid', gap: 'var(--ps-space-4, 16px)' }}>
              {MODELO_ORDEM.filter((t) => modelos.some((m) => m.tipo === t)).map((tipo) => {
                const meta = MODELO_TIPO[tipo]
                const doTipo = modelos.filter((m) => m.tipo === tipo)
                return (
                  <div key={tipo}>
                    <h3 style={{ fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 700, margin: '0 0 8px', color: TEXTO }}>{meta.rot}</h3>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 'var(--ps-space-3, 12px)' }}>
                      {doTipo.map((m) => { const bullets = modeloBullets(m)
                        return (
                          <div key={m.id} style={{ ...card, display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-2, 8px)' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--ps-space-2, 8px)' }}>
                              <span style={chipStyle({ fg: DESTAQUE, bg: 'color-mix(in srgb, var(--ps-destaque) 14%, transparent)' })}>{meta.rot}</span>
                              <span style={{ fontWeight: 700, color: TEXTO, fontSize: 'var(--ps-fs-sm, 14px)' }}>{m.nome}</span>
                            </div>
                            {m.descricao && <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>{m.descricao}</div>}
                            {bullets.length > 0 && <ul style={{ margin: 0, paddingLeft: 18, fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, display: 'grid', gap: 2 }}>
                              {bullets.slice(0, 5).map((b, i) => <li key={i}>{b}</li>)}
                              {bullets.length > 5 && <li style={{ listStyle: 'none', color: TEXTM }}>+{bullets.length - 5} item(ns)</li>}
                            </ul>}
                            <div style={{ marginTop: 'auto', display: 'flex', justifyContent: 'flex-end' }}>
                              <Link href={`${meta.destino}?modelo_pronto=${encodeURIComponent(m.id)}`} style={{ ...btn(DESTAQUE), textDecoration: 'none', display: 'inline-block' }}>{meta.cta}</Link>
                              <AjudaCampo chave="pm.cobranca.modelo_usar" rota={ROTA} />
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>}
      </section>

      <section style={{ marginTop: 'var(--ps-space-5, 24px)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--ps-space-3, 12px)', flexWrap: 'wrap', margin: '0 0 4px' }}>
          <h2 style={{ fontSize: 'var(--ps-fs-base, 16px)', fontWeight: 700, margin: 0, display: 'flex', alignItems: 'center' }}>Onboarding do cliente<AjudaCampo chave="pm.cobranca.onboarding" rota={ROTA} /></h2>
          <span style={{ display: 'inline-flex', alignItems: 'center' }}>
            <button onClick={abrirNovoOnb} style={btn(DESTAQUE)}>Novo onboarding</button>
            <AjudaCampo chave="pm.cobranca.onboarding_novo" rota={ROTA} />
          </span>
        </div>
        <p style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, margin: '0 0 10px' }}>
          A entrada de cada cliente novo: o <b>questionário inicial</b> (marca, objetivos, público, tom de voz, acessos) e a <b>reunião de kickoff</b>. É o contexto que alimenta o kit da marca e os briefings.
        </p>
        {onbs.length === 0
          ? <EstadoVazio titulo="Nenhum onboarding ainda" descricao="Fechou um cliente? Crie o onboarding para registrar o questionário de entrada e marcar a reunião de kickoff." acao={<button onClick={abrirNovoOnb} style={btn(DESTAQUE)}>Novo onboarding</button>} />
          : <div style={{ display: 'grid', gap: 'var(--ps-space-2, 8px)' }}>
              {onbs.map((o) => { const s = ONB_ST[o.status] ?? ONB_ST.rascunho; const nc = nomeCli(o.cliente_id)
                return (
                  <div key={o.id} style={{ ...card, display: 'flex', gap: 'var(--ps-space-3, 12px)', alignItems: 'center', flexWrap: 'wrap', fontSize: 'var(--ps-fs-sm, 14px)' }}>
                    <div style={{ flex: 1, minWidth: 180 }}>
                      <div style={{ fontWeight: 700, fontSize: 'var(--ps-fs-base, 16px)', color: TEXTO }}>{o.titulo}</div>
                      <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginTop: 2, fontStyle: o.cliente_id ? 'normal' : 'italic' }}>
                        {o.cliente_id ? nc.texto : 'Sem cliente vinculado'}
                      </div>
                    </div>
                    <div style={{ minWidth: 150, color: TEXTM }}>
                      {o.reuniao_em
                        ? <>Kickoff: {new Date(o.reuniao_em).toLocaleString('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</>
                        : <span style={{ fontStyle: 'italic' }}>Sem reunião marcada</span>}
                    </div>
                    <span style={{ minWidth: 96 }}><span style={chipStyle(s)}>{s.rot}</span></span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      {o.reuniao_em && (
                        <>
                          <button onClick={() => void enviarKickoffAgenda(o)} disabled={busy === `onb-ag-${o.id}`} style={o.agenda_evento_id ? btnGhost(DESTAQUE) : btn(DESTAQUE)}>
                            {busy === `onb-ag-${o.id}` ? 'Enviando…' : (o.agenda_evento_id ? 'Na agenda · reagendar' : 'Enviar para a agenda')}
                          </button>
                          <AjudaCampo chave="pm.cobranca.onboarding_agenda" rota={ROTA} />
                        </>
                      )}
                      <button onClick={() => abrirEditarOnb(o)} style={btnGhost(DESTAQUE)}>Editar</button>
                      <AjudaCampo chave="pm.cobranca.onboarding_editar" rota={ROTA} />
                      <button onClick={() => setOnbExcluir(o)} disabled={busy === `onb-del-${o.id}`} style={btnGhost(VERMELHO)}>Excluir</button>
                      <AjudaCampo chave="pm.cobranca.onboarding_excluir" rota={ROTA} />
                    </span>
                  </div>
                )
              })}
            </div>}
        <p style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginTop: 'var(--ps-space-2, 8px)' }}>
          Origem do dado: <code>pm_onboarding</code> por <code>fn_pm_onboarding_listar/salvar/excluir</code>. Escopo por empresa; exclusão rastreável (RD-98). A reunião de kickoff vai para a sua agenda (módulo P&M) pelo botão <b>Enviar para a agenda</b> — reaproveita a agenda e nunca duplica.
        </p>
      </section>

      <p style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginTop: 'var(--ps-space-4, 16px)', display: 'flex', alignItems: 'flex-start' }}>
        <span>Para corrigir o valor ou a competência de uma cobrança já lançada, <b>estorne</b> e <b>lance novamente</b> — o livro é imutável, e o histórico e a trilha de auditoria ficam preservados (não há &ldquo;Editar&rdquo; de propósito).</span>
        <AjudaCampo chave="pm.cobranca.correcao" rota={ROTA} />
      </p>
      <p style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginTop: 'var(--ps-space-2, 8px)', fontStyle: 'italic' }}>
        A emissão da cobrança na Gestão Empresarial (erp_receber / Asaas) é ligada após a régua de não-regressão financeira (RD-53).
      </p>
      <p style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginTop: 'var(--ps-space-2, 8px)' }}>
        Origem do dado: contratos recorrentes ativos (<code>agency_contratos</code>) e o histórico de lançamentos
        (<code>agency_cobranca_lancamento</code>), por <code>fn_agency_cobranca_listar/lancar/status/estornar</code>. Escopo por empresa.
      </p>

      {estornoAlvo && (
        <div role="dialog" aria-modal="true" aria-label="Estornar cobrança" style={overlay} onClick={() => setEstornoAlvo(null)}>
          <div style={modal} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ fontSize: 'var(--ps-fs-lg, 20px)', fontWeight: 700, margin: 0, color: TEXTO }}>Estornar cobrança</h3>
            <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM, margin: '8px 0 0' }}>
              O estorno é registrado e some do mês vigente, mas fica no histórico com o motivo. Esta ação não pode ser desfeita.
            </p>
            <label style={{ display: 'block', marginTop: 'var(--ps-space-4, 16px)' }}>
              <span style={{ display: 'flex', alignItems: 'center', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, color: TEXTO }}>Motivo do estorno<AjudaCampo chave="pm.cobranca.acao_estornar" rota={ROTA} /></span>
              <textarea value={motivoEstorno} onChange={(e) => setMotivoEstorno(e.target.value)} rows={3} autoFocus
                placeholder="Ex.: valor divergente, cobrança duplicada…"
                style={{ width: '100%', marginTop: 6, padding: '8px 10px', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo, 8px)', fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTO, background: SUPERF, resize: 'vertical' }} />
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--ps-space-2, 8px)', marginTop: 'var(--ps-space-4, 16px)' }}>
              <button onClick={() => setEstornoAlvo(null)} style={btnGhost(TEXTM)}>Cancelar</button>
              <button onClick={() => void confirmarEstorno()} style={btn(VERMELHO)}>Confirmar estorno</button>
            </div>
          </div>
        </div>
      )}
      {estornoEtapa && (
        <div role="dialog" aria-modal="true" aria-label="Estornar cobrança da etapa" style={overlay} onClick={() => setEstornoEtapa(null)}>
          <div style={modal} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ fontSize: 'var(--ps-fs-lg, 20px)', fontWeight: 700, margin: 0, color: TEXTO }}>Estornar cobrança da etapa</h3>
            <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM, margin: '8px 0 0' }}>
              O estorno fica registrado no histórico com o motivo (livro imutável, RD-98). Se o título já foi emitido na Gestão Empresarial, cancele-o também na própria GE.
            </p>
            <label style={{ display: 'block', marginTop: 'var(--ps-space-4, 16px)' }}>
              <span style={{ display: 'flex', alignItems: 'center', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, color: TEXTO }}>Motivo do estorno<AjudaCampo chave="pm.cobranca.etapa_acao_estornar" rota={ROTA} /></span>
              <textarea value={motivoEtapa} onChange={(e) => setMotivoEtapa(e.target.value)} rows={3} autoFocus
                placeholder="Ex.: valor divergente, etapa não entregue…"
                style={{ width: '100%', marginTop: 6, padding: '8px 10px', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo, 8px)', fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTO, background: SUPERF, resize: 'vertical' }} />
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--ps-space-2, 8px)', marginTop: 'var(--ps-space-4, 16px)' }}>
              <button onClick={() => setEstornoEtapa(null)} style={btnGhost(TEXTM)}>Cancelar</button>
              <button onClick={() => void confirmarEstornoEtapa()} style={btn(VERMELHO)}>Confirmar estorno</button>
            </div>
          </div>
        </div>
      )}
      <FormularioLateral
        aberto={onbAberto}
        aoFechar={() => { setOnbAberto(false); limparFormOnb() }}
        titulo={onbId ? 'Editar onboarding' : 'Novo onboarding'}
        subtitulo="Questionário de entrada + reunião de kickoff"
        ajudaChave="pm.cobranca.onboarding"
        rodape={<>
          <button onClick={() => { setOnbAberto(false); limparFormOnb() }} style={btnGhost(TEXTM)}>Cancelar</button>
          <span style={{ display: 'inline-flex', alignItems: 'center' }}>
            <button onClick={() => void salvarOnb()} disabled={onbBusy} style={btn(DESTAQUE)}>{onbBusy ? 'Salvando…' : 'Salvar onboarding'}</button>
            <AjudaCampo chave="pm.cobranca.onboarding_salvar" rota={ROTA} />
          </span>
        </>}
      >
        <label style={labelStyle}>
          <span style={labelTxt}>Título<AjudaCampo chave="pm.cobranca.onboarding_titulo" rota={ROTA} /></span>
          <input value={onbTitulo} onChange={(e) => setOnbTitulo(e.target.value)} placeholder='Ex.: "Onboarding — Loja X"' style={campo} />
          {onbErro && <span role="alert" style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: VERMELHO, marginTop: 4, display: 'block' }}>{onbErro}</span>}
        </label>

        <label style={labelStyle}>
          <span style={labelTxt}>Cliente (opcional)<AjudaCampo chave="pm.cobranca.onboarding_cliente" rota={ROTA} /></span>
          {onbCliId
            ? <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--ps-space-2, 8px)', flexWrap: 'wrap' }}>
                <span style={chipStyle({ fg: DESTAQUE, bg: 'color-mix(in srgb, var(--ps-destaque) 14%, transparent)' })}>{onbCliNome || 'Cliente selecionado'}</span>
                <button onClick={() => { setOnbCliId(null); setOnbCliNome(''); setOnbCliBusca(''); setOnbCliOpts([]) }} style={btnGhost(TEXTM)}>Trocar</button>
              </div>
            : <>
                <input value={onbCliBusca} onChange={(e) => setOnbCliBusca(e.target.value)} placeholder="Digite parte do nome do cliente para buscar…" style={campo} />
                {onbCliBuscando && <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginTop: 4 }}>Buscando…</div>}
                {!onbCliBuscando && onbCliBusca.trim().length >= 2 && onbCliOpts.length === 0 && <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginTop: 4 }}>Nenhum cliente encontrado com esse nome.</div>}
                {onbCliOpts.length > 0 && <div style={{ display: 'grid', gap: 4, marginTop: 6, maxHeight: 200, overflowY: 'auto', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo, 8px)', padding: 6 }}>
                  {onbCliOpts.map((cl) => (
                    <button key={cl.id} onClick={() => { setOnbCliId(cl.id); setOnbCliNome(cl.nome_fantasia ?? cl.nome); setOnbCliOpts([]) }}
                      style={{ textAlign: 'left', background: 'transparent', border: 'none', cursor: 'pointer', padding: '6px 8px', borderRadius: 'var(--ps-raio-campo, 8px)', color: TEXTO, fontSize: 'var(--ps-fs-sm, 14px)' }}>
                      {cl.nome_fantasia ?? cl.nome}{cl.nome_fantasia && cl.nome !== cl.nome_fantasia ? <span style={{ color: TEXTM }}> · {cl.nome}</span> : null}
                    </button>
                  ))}
                </div>}
              </>}
        </label>

        <label style={labelStyle}>
          <span style={labelTxt}>Marca / empresa do cliente<AjudaCampo chave="pm.cobranca.onboarding_marca" rota={ROTA} /></span>
          <textarea value={onbMarca} onChange={(e) => setOnbMarca(e.target.value)} rows={2} placeholder="O que a marca faz e o que a diferencia." style={{ ...campo, resize: 'vertical' }} />
        </label>
        <label style={labelStyle}>
          <span style={labelTxt}>Objetivos<AjudaCampo chave="pm.cobranca.onboarding_objetivos" rota={ROTA} /></span>
          <textarea value={onbObjetivos} onChange={(e) => setOnbObjetivos(e.target.value)} rows={2} placeholder="O que o cliente quer alcançar no período." style={{ ...campo, resize: 'vertical' }} />
        </label>
        <label style={labelStyle}>
          <span style={labelTxt}>Público-alvo<AjudaCampo chave="pm.cobranca.onboarding_publico" rota={ROTA} /></span>
          <textarea value={onbPublico} onChange={(e) => setOnbPublico(e.target.value)} rows={2} placeholder="Idade, região, interesses, perfil de quem compra." style={{ ...campo, resize: 'vertical' }} />
        </label>
        <label style={labelStyle}>
          <span style={labelTxt}>Concorrentes e referências<AjudaCampo chave="pm.cobranca.onboarding_concorrentes" rota={ROTA} /></span>
          <textarea value={onbConcorrentes} onChange={(e) => setOnbConcorrentes(e.target.value)} rows={2} placeholder="Concorrentes e marcas que o cliente admira." style={{ ...campo, resize: 'vertical' }} />
        </label>
        <label style={labelStyle}>
          <span style={labelTxt}>Tom de voz<AjudaCampo chave="pm.cobranca.onboarding_tom" rota={ROTA} /></span>
          <textarea value={onbTom} onChange={(e) => setOnbTom(e.target.value)} rows={2} placeholder="Como a marca fala e o que evitar." style={{ ...campo, resize: 'vertical' }} />
        </label>
        <label style={labelStyle}>
          <span style={labelTxt}>Acessos e materiais<AjudaCampo chave="pm.cobranca.onboarding_acessos" rota={ROTA} /></span>
          <textarea value={onbAcessos} onChange={(e) => setOnbAcessos(e.target.value)} rows={2} placeholder="Logo, manual da marca, fotos, acessos a redes e drives." style={{ ...campo, resize: 'vertical' }} />
        </label>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 'var(--ps-space-3, 12px)' }}>
          <label style={labelStyle}>
            <span style={labelTxt}>Reunião de kickoff<AjudaCampo chave="pm.cobranca.onboarding_reuniao" rota={ROTA} /></span>
            <input type="datetime-local" value={onbReuniao} onChange={(e) => setOnbReuniao(e.target.value)} style={campo} />
          </label>
          <label style={labelStyle}>
            <span style={labelTxt}>Situação<AjudaCampo chave="pm.cobranca.onboarding_status" rota={ROTA} /></span>
            <select value={onbStatus} onChange={(e) => setOnbStatus(e.target.value)} style={campo}>
              {ONB_ST_ORDEM.map((s) => <option key={s} value={s}>{ONB_ST[s].rot}</option>)}
            </select>
          </label>
        </div>
        <label style={labelStyle}>
          <span style={labelTxt}>Observação<AjudaCampo chave="pm.cobranca.onboarding_observacao" rota={ROTA} /></span>
          <textarea value={onbObs} onChange={(e) => setOnbObs(e.target.value)} rows={2} placeholder="Qualquer combinado que ajude a começar bem (opcional)." style={{ ...campo, resize: 'vertical' }} />
        </label>
      </FormularioLateral>

      {onbExcluir && (
        <div role="dialog" aria-modal="true" aria-label="Excluir onboarding" style={overlay} onClick={() => setOnbExcluir(null)}>
          <div style={modal} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ fontSize: 'var(--ps-fs-lg, 20px)', fontWeight: 700, margin: 0, color: TEXTO }}>Excluir onboarding</h3>
            <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM, margin: '8px 0 0' }}>
              Remover <b>{onbExcluir.titulo}</b> da lista? A exclusão é rastreável (RD-98) e some da tela, mas fica registrada.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--ps-space-2, 8px)', marginTop: 'var(--ps-space-4, 16px)' }}>
              <button onClick={() => setOnbExcluir(null)} style={btnGhost(TEXTM)}>Cancelar</button>
              <button onClick={() => void confirmarExcluirOnb()} style={btn(VERMELHO)}>Excluir</button>
            </div>
          </div>
        </div>
      )}
      {toast && <div style={toastStyle}>{toast}</div>}
    </PaginaPremium>
  )
}

const labelStyle: CSSProperties = { display: 'block' }
const labelTxt: CSSProperties = { display: 'flex', alignItems: 'center', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, color: TEXTO, marginBottom: 6 }
const campo: CSSProperties = { width: '100%', padding: '8px 10px', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo, 8px)', fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTO, background: SUPERF }

const card: CSSProperties = { background: SUPERF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao, 12px)', padding: '14px 16px' }
// Selo de status em pílula — fg = token de semáforo/marca, fundo = tinta suave rgba (nunca hex solto).
const chipStyle = (s: { fg: string; bg: string } | null): CSSProperties => ({ display: 'inline-block', fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: s ? s.fg : TEXTM, background: s ? s.bg : 'color-mix(in srgb, var(--ps-texto-suave) 10%, transparent)', borderRadius: 999, padding: '4px 10px', whiteSpace: 'nowrap' })
function btn(cor: string, texto = 'var(--ps-contraste, var(--ps-fundo))'): CSSProperties { return { background: cor, color: texto, border: 'none', borderRadius: 'var(--ps-raio-botao, 8px)', padding: '7px 12px', fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, cursor: 'pointer' } }
function btnGhost(cor: string): CSSProperties { return { background: SUPERF, color: cor, border: `1px solid ${cor}`, borderRadius: 'var(--ps-raio-botao, 8px)', padding: '7px 12px', fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, cursor: 'pointer' } }
const overlay: CSSProperties = { position: 'fixed', inset: 0, background: 'color-mix(in srgb, var(--ps-texto) 45%, transparent)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 'var(--ps-space-4, 16px)', zIndex: 70 }
const modal: CSSProperties = { background: SUPERF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao, 12px)', padding: 'var(--ps-space-5, 24px)', width: '100%', maxWidth: 'var(--ps-formulario-max, 720px)', boxShadow: 'var(--ps-sombra)' }
const toastStyle: CSSProperties = { position: 'fixed', bottom: 20, left: '50%', transform: 'translateX(-50%)', background: 'var(--ps-estrutura)', color: 'var(--ps-contraste, var(--ps-fundo))', padding: '10px 18px', borderRadius: 999, fontSize: 'var(--ps-fs-sm, 14px)', zIndex: 80 }
