'use client'
// P&M · BOT NO SLACK (CEO 31/10) — Fatia 1: conectar canal + escolher eventos.
// V1 = NOTIFICAÇÕES. A agência conecta um canal do Slack (por um Incoming Webhook) e escolhe quais avisos receber.
// SEGURANÇA: o webhook é um SEGREDO — guardado no cofre (vault) pela RPC fn_pm_bot_conectar, nunca em tabela/log.
// Aqui a tela só lê o estado (fn_pm_bot_config_obter), conecta (fn_pm_bot_conectar), salva eventos
// (fn_pm_bot_eventos_salvar) e desconecta (fn_pm_bot_desconectar). Envio e histórico chegam na Fatia 2 (motor de envio).
// RD-106: casco PaginaPremium + tokens --ps-* (0 hex solto, 0 font-size solto); ícones lucide (0 emoji); desconexão por
// modal (nada de window.confirm). SÓ apresentação — as RPCs do cofre/eventos ficam intactas. Mobile-first (390px).
import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel, codigoAmigavel } from '@/lib/erroAmigavel'
import { useCompanyIds } from '@/lib/useCompanyIds'
import AjudaCampo from '@/components/ajuda/AjudaCampo'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { EstadoVazio } from '@/components/comum/EstadosTela'
import Link from 'next/link'
import { MessageSquare, Lock, Sparkles, ArrowRight, UserCheck, CalendarRange, PhoneCall, FileText, ListChecks, Activity, Clock, Receipt, Gauge, CheckCircle2 } from 'lucide-react'

const ROTA = '/dashboard/pm/bot'
const TEXTO = 'var(--ps-texto)'
const TEXTM = 'var(--ps-texto-suave)'
const BORDA = 'var(--ps-borda)'
const SUPERF = 'var(--ps-superficie)'
const FUNDO = 'var(--ps-fundo)'
const DESTAQUE = 'var(--ps-destaque)'
const ESTRUT = 'var(--ps-estrutura)'
const ICONE = 'var(--ps-icone)'
const VERDE = 'var(--ps-verde)'
const VERMELHO = 'var(--ps-vermelho)'
const AMARELO = 'var(--ps-amarelo)'

type EvKey = 'novo_job' | 'aprovacao_pendente' | 'prazo_24h' | 'job_atrasado' | 'estouro_horas'
type Eventos = Record<EvKey, boolean>
type Config = { conectado: boolean; canal_nome: string | null; eventos: Eventos; conectado_em: string | null }
type EnvioStatus = 'enfileirado' | 'enviado' | 'falhou'
type Envio = { id: string; evento: string; titulo: string | null; texto: string | null; status: EnvioStatus; http_status: number | null; erro: string | null; criado_em: string; enviado_em: string | null }

// Agentes que pedem sua aprovação (tela 125 · req 3f32b65e) — cada agente adianta o trabalho sozinho e
// leva você ao lugar de revisar/aprovar. A cobrança de aprovação parada é viva (fn_pm_cliente_parado, já
// na main); os demais levam à tela real onde você conclui. Leitura pura; nenhum botão morto (RD-98).
type CobrancaParada = { total_clientes: number; total_jobs: number; dias_min: number }
// Rascunho do mês seguinte (fn_pm_planejamento_mes_seguinte, na main desde #7472): clientes com fee recorrente
// ativo e os job(s) sugeridos repetindo a carga do mês atual. Leitura pura; o agente adianta e leva ao Planejamento.
type PlanoMes = { clientes: number; jobs_sugeridos: number; mes_seguinte: { de: string; ate: string } }
// Relatório mensal ao cliente (fn_pm_portal_relatorio_mensal, já na main): contratado × entregue do mês corrente,
// por contrato. O agente resume o progresso para você revisar e gerar o relatório. Leitura pura.
type RelatorioMes = { clientes: number; entregue: number; contratado: number; pct: number }
// Resumo da operação que alimenta o Assistente (tela 125 · req 660e89e8): leitura de fn_pm_assistente_contexto
// (já na main). SECURITY DEFINER com guarda por empresa; a margem só vem para quem pode ver custo
// (fn_pm_pode_ver_margem). Leitura pura; estado honesto no erro.
type AssistenteCtx = {
  ok?: boolean
  jobs?: { total?: number; abertos?: number; atrasados?: number }
  horas?: { estimadas?: number; realizadas?: number; timesheet?: number }
  financeiro?: { visivel?: boolean; receita_prevista?: number; custo_apurado?: number; margem_valor?: number; margem_pct?: number | null }
}
const nFmt = (n: number | null | undefined) => (n ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 0 })
const brl = (n: number | null | undefined) => (n ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })
const hFmt = (n: number | null | undefined) => `${(n ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} h`
type AgenteKey = 'plano' | 'cobranca' | 'relatorio' | 'apontamento'
const MESES_ABREV = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
// Rótulo de mês sem construir Date (evita o deslize de fuso de "2027-01-01" para dez/2026).
const mesRotulo = (iso: string | null | undefined) => {
  if (!iso) return 'o próximo mês'
  const [y, m] = iso.split('-')
  const i = Number(m) - 1
  return (MESES_ABREV[i] ?? m) + '/' + y
}
const AGENTES_DEF: { key: AgenteKey; chave: string; icon: typeof CalendarRange; titulo: string; href: string; cta: string }[] = [
  { key: 'plano', chave: 'pm.bot.agente_plano_mes', icon: CalendarRange, titulo: 'Rascunho do planejamento do mês seguinte', href: '/dashboard/pm/planejamento', cta: 'Abrir o planejamento' },
  { key: 'cobranca', chave: 'pm.bot.agente_cobranca', icon: PhoneCall, titulo: 'Cobrança de aprovação parada', href: '/dashboard/pm/aprovacao', cta: 'Ver aprovações paradas' },
  { key: 'relatorio', chave: 'pm.bot.agente_relatorio', icon: FileText, titulo: 'Relatório mensal ao cliente', href: '/dashboard/pm/relatorio-documentos', cta: 'Abrir os relatórios' },
  { key: 'apontamento', chave: 'pm.bot.agente_apontamento', icon: ListChecks, titulo: 'Sugestão do apontamento do dia', href: '/dashboard/pm/meu-dia', cta: 'Revisar meu dia' },
]
function resumoAgente(key: AgenteKey, cobranca: CobrancaParada | null, erro: boolean, plano: PlanoMes | null, planoErro: boolean, relatorio: RelatorioMes | null, relatorioErro: boolean): { texto: string; aceso: boolean } {
  switch (key) {
    case 'cobranca':
      if (erro) return { texto: 'Não foi possível verificar a cobrança agora. Toque em Atualizar para tentar de novo.', aceso: false }
      if (!cobranca || cobranca.total_jobs === 0) return { texto: `Nenhuma entrega parada esperando aprovação do cliente há ${cobranca?.dias_min ?? 3} dias ou mais.`, aceso: false }
      return { texto: `${cobranca.total_clientes} cliente(s) · ${cobranca.total_jobs} job(s) parado(s) há ${cobranca.dias_min} dia(s) ou mais — avalie cobrar ou acionar o cliente.`, aceso: true }
    case 'plano':
      if (planoErro) return { texto: 'Não foi possível montar o rascunho do próximo mês agora. Toque em Atualizar para tentar de novo.', aceso: false }
      if (!plano || plano.clientes === 0) return { texto: 'Nenhum cliente com fee recorrente ativo para planejar o próximo mês. Cadastre o fee do cliente e o agente propõe o mês.', aceso: false }
      return { texto: `${plano.clientes} cliente(s) com fee · ${plano.jobs_sugeridos} job(s) sugerido(s) para ${mesRotulo(plano.mes_seguinte.de)}, repetindo a carga do mês atual. Revise e gere o mês no Planejamento.`, aceso: true }
    case 'relatorio':
      if (relatorioErro) return { texto: 'Não foi possível montar o resumo do relatório agora. Toque em Atualizar para tentar de novo.', aceso: false }
      if (!relatorio || relatorio.clientes === 0) return { texto: 'Nenhum contrato ativo para o relatório deste mês. Cadastre o contrato do cliente e o agente resume o mês.', aceso: false }
      return { texto: `${relatorio.clientes} cliente(s) com contrato · ${relatorio.entregue}/${relatorio.contratado} entregas (${relatorio.pct}% do contratado) neste mês. Revise e gere o relatório.`, aceso: true }
    case 'apontamento':
      return { texto: 'O agente sugere as horas do seu dia pelas ações que você fez no sistema; revise e confirme em Meu dia.', aceso: true }
  }
}

// Sinais dos agentes operacionais (tela 125 · req 89bbb968) — leitura de fn_pm_agente_sinais (PR de banco #7455).
type SinalItem = { total: number; amostra: unknown[] }
type SinaisAgentes = {
  ok?: boolean
  timesheet_incompleto: SinalItem
  fatura_sem_dado: SinalItem
  orcamento_em_risco: SinalItem & { estourado: number }
}

type SinalDef = { key: 'timesheet' | 'fatura' | 'orcamento'; chave: string; icon: typeof Clock; titulo: string; href: string; cta: string }
const SINAIS_DEF: SinalDef[] = [
  { key: 'timesheet', chave: 'pm.bot.sinal_timesheet', icon: Clock, titulo: 'Timesheet incompleto', href: '/dashboard/pm/apontamento-horas', cta: 'Completar apontamentos' },
  { key: 'fatura', chave: 'pm.bot.sinal_fatura', icon: Receipt, titulo: 'Fatura sem dado', href: '/dashboard/pm/fees', cta: 'Completar cobranças' },
  { key: 'orcamento', chave: 'pm.bot.sinal_orcamento', icon: Gauge, titulo: 'Orçamento em risco', href: '/dashboard/pm/painel-jobs', cta: 'Ver jobs em risco' },
]
const plural = (n: number) => (n > 1 ? 's' : '')
function resumoSinal(key: SinalDef['key'], s: SinaisAgentes): { total: number; detalhe: string; urgente: boolean } {
  if (key === 'timesheet') {
    const t = s.timesheet_incompleto?.total ?? 0
    return { total: t, detalhe: t ? `${t} apontamento${plural(t)} sem horas ou sem job` : 'Nenhum apontamento pendente', urgente: false }
  }
  if (key === 'fatura') {
    const t = s.fatura_sem_dado?.total ?? 0
    return { total: t, detalhe: t ? `${t} cobrança${plural(t)} sem cliente ou sem valor` : 'Nenhuma cobrança com dado faltando', urgente: false }
  }
  const t = s.orcamento_em_risco?.total ?? 0
  const e = s.orcamento_em_risco?.estourado ?? 0
  return { total: t, detalhe: t ? `${t} job${plural(t)} em risco${e ? ` · ${e} já estourou o previsto` : ''}` : 'Nenhum job perto do limite de horas', urgente: e > 0 }
}

// Selo de status do envio: fg = token de semáforo, fundo = tinta suave rgba (nunca hex solto).
const STATUS_UI: Record<EnvioStatus, { rotulo: string; bg: string; fg: string }> = {
  enviado: { rotulo: 'Enviada', bg: 'color-mix(in srgb, var(--ps-verde) 12%, transparent)', fg: VERDE },
  falhou: { rotulo: 'Falhou', bg: 'color-mix(in srgb, var(--ps-vermelho) 12%, transparent)', fg: VERMELHO },
  enfileirado: { rotulo: 'Na fila', bg: 'color-mix(in srgb, var(--ps-destaque) 14%, transparent)', fg: DESTAQUE },
}

const EVENTOS_DEF: { key: EvKey; chave: string; titulo: string; descricao: string }[] = [
  { key: 'novo_job', chave: 'pm.bot.ev_novo_job', titulo: 'Novo job', descricao: 'Quando entra um trabalho novo na agência.' },
  { key: 'aprovacao_pendente', chave: 'pm.bot.ev_aprovacao_pendente', titulo: 'Aprovação pendente do cliente', descricao: 'Quando uma entrega está esperando o cliente aprovar.' },
  { key: 'prazo_24h', chave: 'pm.bot.ev_prazo_24h', titulo: 'Prazo vencendo em 24h', descricao: 'Um dia antes de um job vencer.' },
  { key: 'job_atrasado', chave: 'pm.bot.ev_job_atrasado', titulo: 'Job atrasado', descricao: 'Quando um job passa do prazo sem concluir.' },
  { key: 'estouro_horas', chave: 'pm.bot.ev_estouro_horas', titulo: 'Estouro de horas do contrato', descricao: 'Quando as horas apontadas passam (ou chegam perto) das contratadas.' },
]
const EVENTOS_VAZIO: Eventos = { novo_job: true, aprovacao_pendente: true, prazo_24h: true, job_atrasado: true, estouro_horas: true }

const sFmt = (s: string | null) => {
  if (!s) return '—'
  const d = new Date(s)
  return isNaN(d.getTime()) ? '—' : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' })
}
const dhFmt = (s: string | null) => {
  if (!s) return '—'
  const d = new Date(s)
  return isNaN(d.getTime()) ? '—' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

export default function BotSlackPage() {
  const { companyIds, selInfo, loading: loadingEmpresa } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)

  const [cfg, setCfg] = useState<Config | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [confirmDesc, setConfirmDesc] = useState(false) // desconexão por modal (RD-106: sem window.confirm)

  // formulário de conexão
  const [webhook, setWebhook] = useState('')
  const [canal, setCanal] = useState('')
  const [evForm, setEvForm] = useState<Eventos>(EVENTOS_VAZIO)

  // histórico de envios (fatia 2)
  const [historico, setHistorico] = useState<Envio[]>([])
  const [testando, setTestando] = useState(false)
  // Empresa de demonstração (companies.is_demo): na DEMO a entrega ao Slack é ENCENADA com sucesso
  // (fn_pm_bot_disparar, branch is_demo), então o histórico mostra "Enviada". Em empresa real, a entrega
  // está NO AR: fn_pm_bot_disparar chama net.http_post -> edge pm-bot-enviar (ACTIVE) -> webhook do canal,
  // e o cron pm-bot-envio-reaper reprocessa envios que falharam.
  const [demo, setDemo] = useState(false)

  // Cobrança de aprovação parada (tela 125 · req 3f32b65e): leitura de fn_pm_cliente_parado (já na main).
  // Carrega à parte para que um erro aqui não derrube a configuração do bot — estado honesto na tela.
  const [cobranca, setCobranca] = useState<CobrancaParada | null>(null)
  const [cobrancaErro, setCobrancaErro] = useState(false)

  const carregarCobranca = useCallback(async () => {
    if (!empresa) { setCobranca(null); return }
    setCobrancaErro(false)
    const r = await supabase.rpc('fn_pm_cliente_parado', { p_company_id: empresa, p_dias_min: 3 })
    if (r.error || !r.data) { setCobrancaErro(true); setCobranca(null); return }
    const d = r.data as { total_clientes?: number; total_jobs?: number; dias_min?: number }
    setCobranca({ total_clientes: d.total_clientes ?? 0, total_jobs: d.total_jobs ?? 0, dias_min: d.dias_min ?? 3 })
  }, [empresa])

  // Rascunho do mês seguinte (tela 125 · req b287bdb1/3f32b65e): leitura de fn_pm_planejamento_mes_seguinte.
  // Carrega à parte para que um erro aqui não derrube a configuração do bot — estado honesto na tela.
  const [plano, setPlano] = useState<PlanoMes | null>(null)
  const [planoErro, setPlanoErro] = useState(false)

  const carregarPlano = useCallback(async () => {
    if (!empresa) { setPlano(null); return }
    setPlanoErro(false)
    const r = await supabase.rpc('fn_pm_planejamento_mes_seguinte', { p_company_id: empresa })
    const d = r.data as { ok?: boolean; totais?: { clientes?: number; jobs_sugeridos?: number }; mes_seguinte?: { de?: string; ate?: string } } | null
    if (r.error || !d?.ok) { setPlanoErro(true); setPlano(null); return }
    setPlano({
      clientes: d.totais?.clientes ?? 0,
      jobs_sugeridos: d.totais?.jobs_sugeridos ?? 0,
      mes_seguinte: { de: d.mes_seguinte?.de ?? '', ate: d.mes_seguinte?.ate ?? '' },
    })
  }, [empresa])

  // Resumo do relatório mensal (tela 125 · req 3f32b65e): leitura de fn_pm_portal_relatorio_mensal do mês corrente.
  // Carrega à parte para que um erro aqui não derrube a configuração do bot — estado honesto na tela.
  const [relatorio, setRelatorio] = useState<RelatorioMes | null>(null)
  const [relatorioErro, setRelatorioErro] = useState(false)

  const carregarRelatorio = useCallback(async () => {
    if (!empresa) { setRelatorio(null); return }
    setRelatorioErro(false)
    const mes = new Date()
    const mesIso = `${mes.getFullYear()}-${String(mes.getMonth() + 1).padStart(2, '0')}-01`
    const r = await supabase.rpc('fn_pm_portal_relatorio_mensal', { p_company_id: empresa, p_mes: mesIso })
    const d = r.data as { ok?: boolean; linhas?: { cliente_id?: string }[]; totais?: { pct?: number; entregue?: number; contratado?: number } } | null
    if (r.error || !d?.ok) { setRelatorioErro(true); setRelatorio(null); return }
    const linhas = Array.isArray(d.linhas) ? d.linhas : []
    const clientes = new Set(linhas.map((l) => l.cliente_id).filter(Boolean)).size
    setRelatorio({
      clientes,
      entregue: d.totais?.entregue ?? 0,
      contratado: d.totais?.contratado ?? 0,
      pct: d.totais?.pct ?? 0,
    })
  }, [empresa])

  // Sinais dos agentes (tela 125 · req 89bbb968): leitura de fn_pm_agente_sinais. Carrega à parte para que
  // um erro aqui (ex.: função ainda não publicada) não derrube a configuração do bot — estado honesto na tela.
  const [sinais, setSinais] = useState<SinaisAgentes | null>(null)
  const [sinaisLoading, setSinaisLoading] = useState(true)
  const [sinaisErro, setSinaisErro] = useState(false)

  const carregarSinais = useCallback(async () => {
    if (!empresa) { setSinais(null); setSinaisLoading(false); return }
    setSinaisLoading(true); setSinaisErro(false)
    const r = await supabase.rpc('fn_pm_agente_sinais', { p_company_id: empresa })
    if (r.error || !(r.data as { ok?: boolean } | null)?.ok) { setSinaisErro(true); setSinais(null); setSinaisLoading(false); return }
    setSinais(r.data as SinaisAgentes)
    setSinaisLoading(false)
  }, [empresa])

  // Resumo da operação que alimenta o Assistente (tela 125 · req 660e89e8): leitura de fn_pm_assistente_contexto.
  // Carrega à parte para que um erro aqui não derrube o resto da tela — estado honesto.
  const [ctx, setCtx] = useState<AssistenteCtx | null>(null)
  const [ctxLoading, setCtxLoading] = useState(true)
  const [ctxErro, setCtxErro] = useState(false)

  const carregarContexto = useCallback(async () => {
    if (!empresa) { setCtx(null); setCtxLoading(false); return }
    setCtxLoading(true); setCtxErro(false)
    const r = await supabase.rpc('fn_pm_assistente_contexto', { p_company_id: empresa })
    if (r.error || !(r.data as AssistenteCtx | null)?.ok) { setCtxErro(true); setCtx(null); setCtxLoading(false); return }
    setCtx(r.data as AssistenteCtx)
    setCtxLoading(false)
  }, [empresa])

  const carregarHistorico = useCallback(async () => {
    if (!empresa) { setHistorico([]); return }
    const r = await supabase.rpc('fn_pm_bot_envio_listar', { p_company_id: empresa, p_limite: 20 })
    if (r.error) return
    setHistorico((Array.isArray(r.data) ? r.data : []) as Envio[])
  }, [empresa])

  const carregar = useCallback(async () => {
    if (!empresa) { setLoading(false); return }
    setLoading(true)
    const r = await supabase.rpc('fn_pm_bot_config_obter', { p_company_id: empresa })
    if (r.error) { setErro('Não foi possível carregar a configuração do bot.'); setLoading(false); return }
    const c = (r.data ?? null) as Config | null
    setCfg(c)
    if (c) setEvForm({ ...EVENTOS_VAZIO, ...(c.eventos || {}) })
    setLoading(false)
    void carregarHistorico()
    const d = await supabase.from('companies').select('is_demo').eq('id', empresa).maybeSingle()
    setDemo(!!(d.data as { is_demo?: boolean } | null)?.is_demo)
  }, [empresa, carregarHistorico])

  useEffect(() => { void carregar() }, [carregar])
  useEffect(() => { void carregarCobranca() }, [carregarCobranca])
  useEffect(() => { void carregarPlano() }, [carregarPlano])
  useEffect(() => { void carregarRelatorio() }, [carregarRelatorio])
  useEffect(() => { void carregarSinais() }, [carregarSinais])
  useEffect(() => { void carregarContexto() }, [carregarContexto])
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3500); return () => clearTimeout(t) }, [toast])

  const conectar = async () => {
    if (!empresa) return
    setErro(null)
    if (!/^https:\/\/hooks\.slack\.com\//i.test(webhook.trim())) {
      setErro('Cole o endereço do webhook do canal (começa com https://hooks.slack.com/...).'); return
    }
    setBusy(true)
    const r = await supabase.rpc('fn_pm_bot_conectar', {
      p_company_id: empresa, p_webhook: webhook.trim(), p_canal_nome: canal.trim() || null, p_eventos: evForm,
    })
    setBusy(false)
    if (r.error || !(r.data as { ok?: boolean })?.ok) {
      setErro(r.error
        ? erroAmigavel(r.error, 'Não foi possível conectar o canal. Confira o webhook e tente de novo.')
        : codigoAmigavel((r.data as { erro?: string })?.erro, 'Não foi possível conectar o canal. Confira o webhook e tente de novo.')); return
    }
    setWebhook(''); setToast(demo
      ? 'Canal conectado. Os avisos marcados são detectados e, nesta demonstração, a entrega ao Slack é simulada — veja no histórico abaixo cada aviso como "Enviada".'
      : 'Canal conectado. Os avisos marcados são detectados e enviados automaticamente ao seu canal no Slack; acompanhe cada envio no histórico abaixo.')
    await carregar()
  }

  const salvarEventos = async (next: Eventos) => {
    if (!empresa) return
    setBusy(true)
    const r = await supabase.rpc('fn_pm_bot_eventos_salvar', { p_company_id: empresa, p_eventos: next })
    setBusy(false)
    if (r.error || !(r.data as { ok?: boolean })?.ok) {
      setToast(r.error
        ? erroAmigavel(r.error, 'Não foi possível salvar os avisos.')
        : codigoAmigavel((r.data as { erro?: string })?.erro, 'Não foi possível salvar os avisos.')); await carregar(); return
    }
    setToast('Avisos atualizados.')
  }

  const toggleConectado = (key: EvKey) => {
    if (!cfg) return
    const next = { ...cfg.eventos, [key]: !cfg.eventos[key] }
    setCfg({ ...cfg, eventos: next })
    void salvarEventos(next)
  }

  const testar = async () => {
    if (!empresa) return
    setTestando(true); setErro(null)
    const r = await supabase.rpc('fn_pm_bot_testar', { p_company_id: empresa })
    if (r.error || !(r.data as { ok?: boolean })?.ok) {
      setToast(r.error
        ? erroAmigavel(r.error, 'Não foi possível enviar o teste.')
        : codigoAmigavel((r.data as { erro?: string })?.erro, 'Não foi possível enviar o teste.')); setTestando(false); return
    }
    setToast('Teste enviado. Acompanhe o status (Na fila → Enviada) no histórico abaixo.')
    // o resultado chega em segundos (motor assíncrono): recarrega agora e de novo em 2,5 s
    await carregarHistorico()
    setTimeout(() => { void carregarHistorico() }, 2500)
    setTestando(false)
  }

  const desconectar = async () => {
    if (!empresa) return
    setConfirmDesc(false)
    setBusy(true)
    const r = await supabase.rpc('fn_pm_bot_desconectar', { p_company_id: empresa })
    setBusy(false)
    if (r.error) { setToast(erroAmigavel(r.error, 'Não foi possível desconectar.')); return }
    setToast('Canal desconectado.'); await carregar()
  }

  if (loadingEmpresa || loading) {
    return <PaginaPremium titulo="Bot no Slack" ajudaChave="pm.bot.tela"><p style={{ color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>Carregando…</p></PaginaPremium>
  }
  if (!empresa) {
    return (
      <PaginaPremium titulo="Bot no Slack" ajudaChave="pm.bot.tela">
        <EstadoVazio titulo="Selecione uma empresa" descricao="Escolha uma empresa no topo para configurar o bot do Slack dela." />
      </PaginaPremium>
    )
  }

  const conectado = !!cfg?.conectado

  return (
    <PaginaPremium
      titulo="Bot no Slack"
      ajudaChave="pm.bot.tela"
      subtitulo="Receba os avisos da agência (novo job, aprovação, prazo) direto num canal do Slack — sem abrir o sistema. Grátis, pelo Slack."
      estreito
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 'var(--ps-space-2)' }}>
        <MessageSquare size={22} strokeWidth={1.75} aria-hidden style={{ color: ICONE }} />
        <span style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM }}>Notificações da agência no seu canal do Slack.</span>
      </div>

      {/* Assistente em linguagem natural (tela 125 · req 660e89e8): o Consultor IA consulta os dados da PRÓPRIA
          empresa e responde com números e links. Aqui mostramos o MESMO recorte que ele enxerga
          (fn_pm_assistente_contexto, já na main) para você conferir de onde vêm os números antes de perguntar.
          Leitura pura; a margem só aparece para quem pode ver custo; estado honesto no erro. */}
      <div style={card}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
          <span aria-hidden style={{ display: 'inline-flex', width: 40, height: 40, flexShrink: 0, alignItems: 'center', justifyContent: 'center', borderRadius: 'var(--ps-raio-campo)', background: 'color-mix(in srgb, var(--ps-destaque) 14%, transparent)', color: DESTAQUE }}>
            <Sparkles size={20} strokeWidth={1.75} />
          </span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontWeight: 800, fontSize: 'var(--ps-fs-sm)', color: TEXTO }}>Assistente em linguagem natural</div>
            <p style={{ color: TEXTM, fontSize: 'var(--ps-fs-xs)', margin: '4px 0 0', lineHeight: 1.5 }}>
              Pergunte sobre os jobs, a margem e as horas da sua agência: o Consultor IA consulta os dados desta
              empresa e responde com números e links para onde conferir.
            </p>
            <div style={{ marginTop: 'var(--ps-space-3)' }}>
              <Link href="/dashboard/consultor-ia" data-testid="bot-abrir-consultor-ia"
                style={{ ...btnGhost, display: 'inline-flex', alignItems: 'center', gap: 6, textDecoration: 'none' }}>
                Abrir o Consultor IA <ArrowRight size={14} strokeWidth={2} aria-hidden />
              </Link>
            </div>
          </div>
        </div>

        {/* A sua operação agora: o mesmo recorte que o Assistente usa, de fn_pm_assistente_contexto (req 660e89e8) */}
        <div style={{ marginTop: 'var(--ps-space-4)', borderTop: `1px solid ${BORDA}`, paddingTop: 'var(--ps-space-3)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <div style={{ ...label, marginBottom: 0 }}>A sua operação agora <AjudaCampo chave="pm.bot.assistente_contexto" rota={ROTA} /></div>
            <button style={{ ...btnGhost, marginLeft: 'auto', padding: '6px 12px' }} onClick={() => void carregarContexto()} disabled={ctxLoading} data-testid="bot-ctx-atualizar">Atualizar</button>
          </div>
          <p style={{ color: TEXTM, fontSize: 'var(--ps-fs-xs)', margin: '4px 0 0', lineHeight: 1.5 }}>
            O recorte que o assistente enxerga para responder — confira de onde vêm os números.
          </p>
          {ctxLoading ? (
            <p style={{ color: TEXTM, fontSize: 'var(--ps-fs-sm)', margin: '12px 0 0' }}>Carregando o resumo da operação…</p>
          ) : ctxErro || !ctx ? (
            <p style={{ color: TEXTM, fontSize: 'var(--ps-fs-sm)', margin: '12px 0 0' }}>
              Não foi possível carregar o resumo agora. Toque em <strong>Atualizar</strong> para tentar de novo.
            </p>
          ) : (
            <div style={{ marginTop: 'var(--ps-space-3)', display: 'grid', gap: 12 }} data-testid="bot-ctx-resumo">
              <div style={ctxLinha}>
                <span aria-hidden style={ctxIcone}><ListChecks size={18} strokeWidth={1.75} /></span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={ctxTitulo}>Jobs <AjudaCampo chave="pm.bot.assistente_jobs" rota={ROTA} /></span>
                  <span style={ctxDetalhe}>{nFmt(ctx.jobs?.abertos)} em aberto · {nFmt(ctx.jobs?.atrasados)} atrasado(s)</span>
                </span>
                <span style={ctxNumero}>{nFmt(ctx.jobs?.total)}</span>
              </div>
              <div style={ctxLinha}>
                <span aria-hidden style={ctxIcone}><Clock size={18} strokeWidth={1.75} /></span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={ctxTitulo}>Horas <AjudaCampo chave="pm.bot.assistente_horas" rota={ROTA} /></span>
                  <span style={ctxDetalhe}>estimadas {hFmt(ctx.horas?.estimadas)} · apontadas {hFmt(ctx.horas?.timesheet)} · realizadas {hFmt(ctx.horas?.realizadas)}</span>
                </span>
              </div>
              {ctx.financeiro?.visivel ? (
                <div style={ctxLinha}>
                  <span aria-hidden style={ctxIcone}><Gauge size={18} strokeWidth={1.75} /></span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={ctxTitulo}>Margem <AjudaCampo chave="pm.bot.assistente_margem" rota={ROTA} /></span>
                    <span style={ctxDetalhe}>receita {brl(ctx.financeiro?.receita_prevista)} · custo {brl(ctx.financeiro?.custo_apurado)}</span>
                  </span>
                  <span style={ctxNumero}>{ctx.financeiro?.margem_pct == null ? '—' : `${ctx.financeiro.margem_pct.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`}</span>
                </div>
              ) : (
                <div style={ctxLinha}>
                  <span aria-hidden style={ctxIcone}><Lock size={18} strokeWidth={1.75} /></span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={ctxTitulo}>Margem <AjudaCampo chave="pm.bot.assistente_margem" rota={ROTA} /></span>
                    <span style={ctxDetalhe}>Disponível só para quem tem permissão de ver custo e margem.</span>
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Sinais dos agentes operacionais (tela 125 · req 89bbb968): regra sobre o dado da PRÓPRIA empresa aponta
          timesheet incompleto, fatura sem dado e orçamento em risco, e leva ao lugar de corrigir. Lê fn_pm_agente_sinais
          (PR de banco #7455); até ela entrar na main, mostra estado honesto. Front-only, leitura pura. */}
      <div style={card}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Activity size={18} strokeWidth={1.75} aria-hidden style={{ color: ICONE }} />
          <div style={{ ...label, marginBottom: 0 }}>Sinais dos agentes <AjudaCampo chave="pm.bot.sinais_painel" rota={ROTA} /></div>
          <button style={{ ...btnGhost, marginLeft: 'auto', padding: '6px 12px' }} onClick={() => void carregarSinais()} disabled={sinaisLoading}>Atualizar</button>
        </div>
        <p style={{ color: TEXTM, fontSize: 'var(--ps-fs-xs)', margin: '4px 0 0', lineHeight: 1.5 }}>
          Os agentes varrem os dados da sua agência e apontam o que precisa de atenção agora — sem você procurar.
        </p>
        {sinaisLoading ? (
          <p style={{ color: TEXTM, fontSize: 'var(--ps-fs-sm)', margin: '12px 0 0' }}>Verificando os sinais…</p>
        ) : sinaisErro || !sinais ? (
          <p style={{ color: TEXTM, fontSize: 'var(--ps-fs-sm)', margin: '12px 0 0' }}>
            Não foi possível carregar os sinais agora. Toque em <strong>Atualizar</strong> para tentar de novo.
          </p>
        ) : (
          <div style={{ marginTop: 'var(--ps-space-3)' }}>
            {SINAIS_DEF.map((d) => {
              const r = resumoSinal(d.key, sinais)
              const cor = r.total === 0 ? VERDE : r.urgente ? VERMELHO : AMARELO
              const Icone = d.icon
              return (
                <div key={d.key} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '12px 0', borderTop: `1px solid ${BORDA}` }}>
                  <span aria-hidden style={{ display: 'inline-flex', width: 34, height: 34, flexShrink: 0, alignItems: 'center', justifyContent: 'center', borderRadius: 'var(--ps-raio-campo)', background: `color-mix(in srgb, ${cor} 14%, transparent)`, color: cor }}>
                    {r.total === 0 ? <CheckCircle2 size={18} strokeWidth={1.75} /> : <Icone size={18} strokeWidth={1.75} />}
                  </span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 'var(--ps-fs-sm)', color: TEXTO }}>
                      {d.titulo} <AjudaCampo chave={d.chave} rota={ROTA} />
                    </span>
                    <span style={{ color: TEXTM, fontSize: 'var(--ps-fs-xs)', display: 'block' }}>{r.detalhe}</span>
                    {r.total > 0 && (
                      <Link href={d.href} style={{ ...btnGhost, display: 'inline-flex', alignItems: 'center', gap: 6, textDecoration: 'none', marginTop: 8, padding: '6px 12px' }}>
                        {d.cta} <ArrowRight size={13} strokeWidth={2} aria-hidden />
                      </Link>
                    )}
                  </span>
                  <span style={{ fontWeight: 800, fontSize: 'var(--ps-fs-lg)', color: cor, flexShrink: 0 }}>{r.total}</span>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Situação */}
      <div style={card}>
        <div style={label}>Situação do bot <AjudaCampo chave="pm.bot.status" rota={ROTA} /></div>
        {conectado ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--ps-space-3)' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: 'color-mix(in srgb, var(--ps-verde) 12%, transparent)', color: VERDE, padding: '4px 12px', borderRadius: 999, fontWeight: 700, fontSize: 'var(--ps-fs-xs)' }}>
              <span aria-hidden style={{ width: 8, height: 8, borderRadius: '50%', background: VERDE, display: 'inline-block' }} />Conectado
            </span>
            <span style={{ color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>
              Canal <strong style={{ color: TEXTO }}>{cfg?.canal_nome || '(sem apelido)'}</strong> · desde {sFmt(cfg?.conectado_em ?? null)}
            </span>
            <button style={{ ...btnGhost, marginLeft: 'auto' }} onClick={() => setConfirmDesc(true)} disabled={busy}>Desconectar</button>
            <AjudaCampo chave="pm.bot.desconectar" rota={ROTA} />
          </div>
        ) : (
          <p style={{ color: TEXTM, margin: 0, fontSize: 'var(--ps-fs-sm)' }}>Nenhum canal conectado ainda. Conecte um canal do Slack abaixo para começar a receber os avisos.</p>
        )}
      </div>

      {/* Conectar (só quando desconectado) */}
      {!conectado && (
        <div style={card}>
          <div style={{ fontWeight: 800, fontSize: 'var(--ps-fs-base)', marginBottom: 4, color: TEXTO }}>Conectar canal do Slack</div>
          <p style={{ color: TEXTM, fontSize: 'var(--ps-fs-xs)', marginTop: 0, lineHeight: 1.5 }}>
            No Slack, abra <strong>Apps → Incoming Webhooks</strong>, escolha o canal e copie o endereço gerado (começa com <code>https://hooks.slack.com/…</code>).
          </p>

          {/* RD-95: o campo fica DENTRO de uma <label> para a régua associar o "?" ao controle. */}
          <div style={{ marginTop: 'var(--ps-space-3)' }}>
            <label>
              <div style={label}>Nome do canal (apelido) <AjudaCampo chave="pm.bot.canal_nome" rota={ROTA} /></div>
              <input style={input} value={canal} onChange={(e) => setCanal(e.target.value)} placeholder="#jobs-agencia" inputMode="text" />
            </label>
          </div>

          <div style={{ marginTop: 'var(--ps-space-3)' }}>
            <label>
              <div style={label}>Endereço do webhook <AjudaCampo chave="pm.bot.webhook" rota={ROTA} /></div>
              <input style={input} value={webhook} onChange={(e) => setWebhook(e.target.value)} placeholder="https://hooks.slack.com/services/…" inputMode="url" autoComplete="off" />
            </label>
            <p style={{ color: TEXTM, fontSize: 'var(--ps-fs-xs)', marginTop: 6, display: 'inline-flex', alignItems: 'center', gap: 4 }}><Lock size={13} strokeWidth={1.75} aria-hidden /> Guardado em cofre criptografado. Não aparece de novo depois de salvo.</p>
          </div>

          <div style={{ marginTop: 'var(--ps-space-4)' }}>
            <div style={label}>Quais avisos receber <AjudaCampo chave="pm.bot.conectar" rota={ROTA} /></div>
            {EVENTOS_DEF.map((ev) => (
              <label key={ev.key} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '10px 0', borderTop: `1px solid ${BORDA}`, cursor: 'pointer' }}>
                <input type="checkbox" checked={evForm[ev.key]} onChange={() => setEvForm((s) => ({ ...s, [ev.key]: !s[ev.key] }))} style={{ marginTop: 3, width: 18, height: 18, accentColor: DESTAQUE }} />
                <span style={{ flex: 1 }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 'var(--ps-fs-sm)', color: TEXTO }}>{ev.titulo} <AjudaCampo chave={ev.chave} rota={ROTA} /></span>
                  <span style={{ color: TEXTM, fontSize: 'var(--ps-fs-xs)' }}>{ev.descricao}</span>
                </span>
              </label>
            ))}
          </div>

          {erro && <p style={{ color: VERMELHO, fontSize: 'var(--ps-fs-sm)', marginTop: 'var(--ps-space-3)' }}>{erro}</p>}
          <button style={{ ...btn, marginTop: 'var(--ps-space-4)', opacity: busy ? 0.6 : 1 }} onClick={conectar} disabled={busy}>
            {busy ? 'Conectando…' : 'Conectar canal'}
          </button>
        </div>
      )}

      {/* Eventos (quando conectado) */}
      {conectado && cfg && (
        <div style={card}>
          <div style={label}>Avisos que este canal recebe <AjudaCampo chave="pm.bot.conectar" rota={ROTA} /></div>
          <p style={{ color: TEXTM, fontSize: 'var(--ps-fs-xs)', marginTop: 0 }}>Ligue ou desligue cada aviso. A mudança é salva na hora.</p>
          {EVENTOS_DEF.map((ev) => (
            <div key={ev.key} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '10px 0', borderTop: `1px solid ${BORDA}` }}>
              <span style={{ flex: 1 }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 'var(--ps-fs-sm)', color: TEXTO }}>{ev.titulo} <AjudaCampo chave={ev.chave} rota={ROTA} /></span>
                <span style={{ color: TEXTM, fontSize: 'var(--ps-fs-xs)' }}>{ev.descricao}</span>
              </span>
              <button
                role="switch" aria-checked={cfg.eventos[ev.key]} aria-label={ev.titulo}
                onClick={() => toggleConectado(ev.key)} disabled={busy}
                style={{ width: 46, height: 26, borderRadius: 999, border: 'none', cursor: 'pointer', position: 'relative', flexShrink: 0, background: cfg.eventos[ev.key] ? DESTAQUE : 'color-mix(in srgb, var(--ps-texto-suave) 30%, transparent)', transition: 'background .15s' }}
              >
                <span style={{ position: 'absolute', top: 3, left: cfg.eventos[ev.key] ? 23 : 3, width: 20, height: 20, borderRadius: '50%', background: 'var(--ps-contraste, var(--ps-fundo))', transition: 'left .15s' }} />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Testar envio (quando conectado) */}
      {conectado && (
        <div style={card}>
          <div style={label}>Testar envio <AjudaCampo chave="pm.bot.testar" rota={ROTA} /></div>
          <p style={{ color: TEXTM, fontSize: 'var(--ps-fs-xs)', marginTop: 0, lineHeight: 1.5 }}>
            Manda uma mensagem de teste para o canal conectado agora. Use para confirmar que o Slack está recebendo.
          </p>
          <button style={{ ...btn, opacity: testando ? 0.6 : 1 }} onClick={testar} disabled={testando || busy}>
            {testando ? 'Enviando teste…' : 'Enviar mensagem de teste'}
          </button>
        </div>
      )}

      {/* Histórico de envios (quando conectado) */}
      {conectado && (
        <div style={card}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <div style={{ ...label, marginBottom: 0 }}>Histórico de envios <AjudaCampo chave="pm.bot.historico" rota={ROTA} /></div>
            <button style={{ ...btnGhost, marginLeft: 'auto', padding: '6px 12px' }} onClick={() => void carregarHistorico()}>Atualizar</button>
          </div>
          {historico.length === 0 ? (
            <p style={{ color: TEXTM, fontSize: 'var(--ps-fs-sm)', margin: '12px 0 0' }}>
              Nenhuma mensagem enviada ainda. Toque em <strong>Enviar mensagem de teste</strong> acima para ver o histórico aparecer aqui.
            </p>
          ) : (
            <div style={{ marginTop: 'var(--ps-space-3)' }}>
              {historico.map((h) => {
                const ui = STATUS_UI[h.status] ?? STATUS_UI.enfileirado
                return (
                  <div key={h.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '10px 0', borderTop: `1px solid ${BORDA}` }}>
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ fontWeight: 700, fontSize: 'var(--ps-fs-sm)', color: TEXTO, display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {h.titulo || h.evento}
                      </span>
                      <span style={{ color: TEXTM, fontSize: 'var(--ps-fs-xs)' }}>{dhFmt(h.enviado_em || h.criado_em)}</span>
                      {h.status === 'falhou' && h.erro && (
                        <span style={{ color: VERMELHO, fontSize: 'var(--ps-fs-xs)', display: 'block', marginTop: 2 }}>{h.erro}</span>
                      )}
                    </span>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                      <span style={{ background: ui.bg, color: ui.fg, padding: '3px 10px', borderRadius: 999, fontWeight: 700, fontSize: 'var(--ps-fs-xs)' }}>{ui.rotulo}</span>
                      {historico.indexOf(h) === 0 && <AjudaCampo chave="pm.bot.envio_status" rota={ROTA} />}
                    </span>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* Agentes que pedem sua aprovação (tela 125 · req 3f32b65e): cada agente adianta o trabalho e leva
          você ao lugar de aprovar. A cobrança de aprovação parada é viva (fn_pm_cliente_parado); os demais
          levam à tela real onde você conclui. Leitura pura, nenhum botão morto (RD-98). */}
      <div style={card}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <UserCheck size={18} strokeWidth={1.75} aria-hidden style={{ color: ICONE }} />
          <div style={{ ...label, marginBottom: 0 }}>Agentes que pedem sua aprovação <AjudaCampo chave="pm.bot.agentes_aprovacao" rota={ROTA} /></div>
          <button style={{ ...btnGhost, marginLeft: 'auto', padding: '6px 12px' }} onClick={() => { void carregarCobranca(); void carregarPlano(); void carregarRelatorio() }}>Atualizar</button>
        </div>
        <p style={{ color: TEXTM, fontSize: 'var(--ps-fs-xs)', margin: '4px 0 0', lineHeight: 1.5 }}>
          Os agentes adiantam o trabalho sozinhos e só pedem que você revise e aprove. A decisão é sempre sua.
        </p>
        <div style={{ marginTop: 'var(--ps-space-3)' }}>
          {AGENTES_DEF.map((a) => {
            const r = resumoAgente(a.key, cobranca, cobrancaErro, plano, planoErro, relatorio, relatorioErro)
            const Icone = a.icon
            const cor = r.aceso ? DESTAQUE : ICONE
            return (
              <div key={a.key} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '12px 0', borderTop: `1px solid ${BORDA}` }}>
                <span aria-hidden style={{ display: 'inline-flex', width: 34, height: 34, flexShrink: 0, alignItems: 'center', justifyContent: 'center', borderRadius: 'var(--ps-raio-campo)', background: `color-mix(in srgb, ${cor} 14%, transparent)`, color: cor }}>
                  <Icone size={18} strokeWidth={1.75} />
                </span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 'var(--ps-fs-sm)', color: TEXTO }}>
                    {a.titulo} <AjudaCampo chave={a.chave} rota={ROTA} />
                  </span>
                  <span style={{ color: TEXTM, fontSize: 'var(--ps-fs-xs)', display: 'block' }}>{r.texto}</span>
                  <Link href={a.href} style={{ ...btnGhost, display: 'inline-flex', alignItems: 'center', gap: 6, textDecoration: 'none', marginTop: 8, padding: '6px 12px' }}>
                    {a.cta} <ArrowRight size={13} strokeWidth={2} aria-hidden />
                  </Link>
                </span>
                {a.key === 'cobranca' && r.aceso && cobranca && (
                  <span style={{ fontWeight: 800, fontSize: 'var(--ps-fs-lg)', color: DESTAQUE, flexShrink: 0 }}>{cobranca.total_jobs}</span>
                )}
                {a.key === 'plano' && r.aceso && plano && (
                  <span style={{ fontWeight: 800, fontSize: 'var(--ps-fs-lg)', color: DESTAQUE, flexShrink: 0 }}>{plano.jobs_sugeridos}</span>
                )}
                {a.key === 'relatorio' && r.aceso && relatorio && (
                  <span style={{ fontWeight: 800, fontSize: 'var(--ps-fs-lg)', color: DESTAQUE, flexShrink: 0 }}>{relatorio.pct}%</span>
                )}
              </div>
            )
          })}
        </div>
      </div>

      {/* O que o bot já faz (honesto, RD-38/RD-98) */}
      <div style={{ ...card, background: FUNDO }}>
        <div style={label}>O que o bot já faz <AjudaCampo chave="pm.bot.proximo" rota={ROTA} /></div>
        <p style={{ color: TEXTM, fontSize: 'var(--ps-fs-sm)', margin: 0, lineHeight: 1.6 }}>
          Já funciona: conectar o canal, escolher os avisos e a
          <strong> detecção automática por evento</strong> — novo job, aprovação pendente,
          prazo em 24h, job atrasado e estouro de horas entram na fila sozinhos quando o fato acontece.
          {demo ? (
            <>
              {' '}Nesta <strong>demonstração</strong>, a <strong>entrega ao Slack é simulada</strong>: cada
              aviso segue da fila direto para <strong>&quot;Enviada&quot;</strong> e aparece no
              <strong> histórico</strong> abaixo (o envio de teste também). Numa empresa real, a entrega ao
              Slack usa o webhook do seu canal.
            </>
          ) : (
            <>
              {' '}A <strong>entrega ao Slack está no ar</strong>: assim que você conecta o webhook do seu
              canal, cada aviso marcado é <strong>enviado automaticamente</strong> ao Slack e aparece no
              <strong> histórico</strong> abaixo com o status de envio (o envio de teste também). Se um envio
              falhar, o sistema <strong>tenta de novo sozinho</strong>.
            </>
          )}
        </p>
      </div>

      {confirmDesc && (
        <div role="dialog" aria-modal="true" aria-label="Desconectar canal do Slack" style={overlay} onClick={() => setConfirmDesc(false)}>
          <div style={modal} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, margin: 0, color: TEXTO }}>Desconectar o canal do Slack?</h3>
            <p style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, margin: '8px 0 0' }}>O webhook será removido do cofre e os avisos param. Você pode reconectar depois.</p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--ps-space-2)', marginTop: 'var(--ps-space-4)' }}>
              <button disabled={busy} onClick={() => setConfirmDesc(false)} style={btnGhost}>Cancelar</button>
              <button disabled={busy} onClick={() => void desconectar()} style={btnDelSolido} data-testid="bot-desconectar-confirmar">Desconectar</button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div style={{ position: 'fixed', left: '50%', bottom: 24, transform: 'translateX(-50%)', background: ESTRUT, color: 'var(--ps-contraste, var(--ps-fundo))', padding: '12px 18px', borderRadius: 'var(--ps-raio-botao)', fontSize: 'var(--ps-fs-sm)', boxShadow: 'var(--ps-sombra)', maxWidth: 'calc(100vw - 32px)', zIndex: 80 }}>
          {toast}
        </div>
      )}
    </PaginaPremium>
  )
}

const card: CSSProperties = { background: SUPERF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: 18, marginTop: 'var(--ps-space-4)' }
const label: CSSProperties = { display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 'var(--ps-fs-sm)', marginBottom: 6, color: TEXTO }
const input: CSSProperties = { width: '100%', padding: '11px 12px', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', fontSize: 'var(--ps-fs-base)', background: FUNDO, color: TEXTO, boxSizing: 'border-box' }
const btn: CSSProperties = { padding: '12px 18px', borderRadius: 'var(--ps-raio-botao)', border: 'none', background: ESTRUT, color: 'var(--ps-contraste, var(--ps-fundo))', fontWeight: 700, fontSize: 'var(--ps-fs-base)', cursor: 'pointer', width: '100%' }
const btnGhost: CSSProperties = { padding: '10px 16px', borderRadius: 'var(--ps-raio-botao)', border: `1px solid ${BORDA}`, background: SUPERF, color: TEXTO, fontWeight: 700, fontSize: 'var(--ps-fs-sm)', cursor: 'pointer' }
const btnDelSolido: CSSProperties = { padding: '10px 16px', borderRadius: 'var(--ps-raio-botao)', border: 'none', background: VERMELHO, color: 'var(--ps-contraste, var(--ps-fundo))', fontWeight: 700, fontSize: 'var(--ps-fs-sm)', cursor: 'pointer' }
const ctxLinha: CSSProperties = { display: 'flex', alignItems: 'flex-start', gap: 10 }
const ctxIcone: CSSProperties = { display: 'inline-flex', width: 34, height: 34, flexShrink: 0, alignItems: 'center', justifyContent: 'center', borderRadius: 'var(--ps-raio-campo)', background: 'color-mix(in srgb, var(--ps-destaque) 12%, transparent)', color: DESTAQUE }
const ctxTitulo: CSSProperties = { display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 'var(--ps-fs-sm)', color: TEXTO }
const ctxDetalhe: CSSProperties = { color: TEXTM, fontSize: 'var(--ps-fs-xs)', display: 'block' }
const ctxNumero: CSSProperties = { fontWeight: 800, fontSize: 'var(--ps-fs-lg)', color: DESTAQUE, flexShrink: 0 }
const overlay: CSSProperties = { position: 'fixed', inset: 0, background: 'color-mix(in srgb, var(--ps-texto) 45%, transparent)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 'var(--ps-space-4)', zIndex: 70 }
const modal: CSSProperties = { background: SUPERF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: 'var(--ps-space-5)', width: '100%', maxWidth: 'var(--ps-formulario-max)', boxShadow: 'var(--ps-sombra)' }
