'use client'
// APONTAMENTO DE HORAS (P&M). Cronômetro no job + manual → agency_timesheet. custo_total = horas ×
// custo_hora (agency_equipe). Escopo por company_id (RD-45).
// LGPD (03/10): o custo/hora por pessoa vem de fn_pm_equipe_custos (só para quem vê salário); os demais apontam as
// horas sem ver o custo de ninguém — o apontamento sai sem custo/hora e a Margem avisa.
// 1 toque (onda 2 da P&M da Pdois, Parte S, atrito 18): o link "Lançar horas"/"apontar" (?job=) já abre com o job
// escolhido e os atalhos +15 min/+30 min/+1 h/+2 h gravam direto, sem digitar.
// RD-106 (CEO 28/11): casco PaginaPremium + tokens --ps-* (sem hex/fonte solta e sem emoji; cronômetro com ícone lucide).
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import Link from 'next/link'
import { Play, Square, CalendarCheck, ShieldCheck, Timer } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { carregarCustosEquipe } from '@/lib/pm/equipeCustos'
import { ATALHOS_HORAS, jobDoLink } from '@/lib/pm/apontamentoRapido'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { CampoDecimal } from '@/components/comum/CampoDecimal'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { EstadoVazio } from '@/components/comum/EstadosTela'
import Modal from '@/components/ui/Modal'

// Tokens do padrão de tela (RD-106): publicados pelo ThemeApplier como variáveis CSS --ps-*.
const ESTRUT = 'var(--ps-texto)'; const SURF = 'var(--ps-superficie)'; const DOURADO = 'var(--ps-destaque)'
const BORDA = 'var(--ps-borda)'; const TEXTM = 'var(--ps-texto-suave)'; const GREEN = 'var(--ps-verde)'; const RED = 'var(--ps-vermelho)'
const brl = (v: number | null | undefined) => (v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
// Quantos lançamentos a tabela carrega por vez (os mais recentes). O cartão mostra o recorte contra o total.
const TS_LIMITE = 50
// Data em pt-BR (dd/mm/aaaa). Parse por partes do 'YYYY-MM-DD' para não deslocar o dia por fuso (new Date('YYYY-MM-DD') é UTC).
const fmtData = (d: string | null | undefined) => {
  if (!d) return '—'
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d)
  return m ? `${m[3]}/${m[2]}/${m[1]}` : d
}

type JobOpt = { id: string; titulo: string; numero: string | null }
type MembroOpt = { id: string; nome: string; custo_hora: number | null }
type Linha = { id: string; job_id: string | null; data: string; horas: number; descricao: string | null; custo_total: number | null; user_id: string | null; etapa_tipo?: string | null; origem?: string | null; confianca?: string | null }
// Relógio automático (fatia D): a procedência da hora lançada vira etiqueta na tabela. O rótulo é em
// linguagem do usuário; a confiança (alta/media/baixa) vira dica no título da etiqueta. Fonte: colunas
// agency_timesheet.origem/confianca (migration 20261130223145, já na main).
const ORIGEM_ROTULO: Record<string, string> = { sistema: 'pelo sistema', conector: 'por conector', confirmada: 'confirmada', manual: 'manual' }
const CONFIANCA_ROTULO: Record<string, string> = { alta: 'confiança alta', media: 'confiança média', baixa: 'confiança baixa' }
const origemLabel = (o?: string | null) => ORIGEM_ROTULO[o ?? 'manual'] ?? (o ?? 'manual')
const confiancaLabel = (c?: string | null) => CONFIANCA_ROTULO[c ?? 'alta'] ?? (c ?? 'alta')
// Relógio automático (fatia A): tempo medido sem clique, origem = 'sistema' (fatia D).
type AutoLinha = { pessoa_id: string | null; pessoa_nome: string | null; job_id: string | null; numero: string | null; titulo: string | null; horas: number; origem: string }
type AutoDia = { total: number; linhas: AutoLinha[] }
// Fechamento do dia (fatia C): jobs montados pelo sistema com as horas sugeridas; o que ainda não foi lançado vira
// apontamento confirmado (origem='confirmada') em 1 toque. ja_lancado marca o que a pessoa já lançou à mão.
type FechJob = { job_id: string; numero: string | null; titulo: string | null; horas_sugerida: number; ja_lancado: boolean }
type Fechamento = { jobs: FechJob[]; total_sugerida: number }
// Tempo padrão por serviço/etapa (req de05cacd): mediana das etapas concluídas nas últimas 4 semanas (fn_pm_servico_etapa_tempo_padrao).
type EtapaPadrao = { servico_etapa_id: string; nome: string; ordem: number; amostras: number; tempo_padrao_horas: number | null; media_horas: number | null; maduro: boolean }
type ServicoPadrao = { servico_id: string; servico_nome: string; etapas: EtapaPadrao[] }
// Tempo por etapa (fatia D · requisito dfccf434): o tempo de calendário de cada etapa é medido SOZINHO pela mudança de
// situação do job (quando entrou e saiu de cada etapa), via fn_pm_tempo_etapa_pessoa (lê agency_job_status_hist).
// LGPD: a RPC já limita o não-admin a si mesmo (auth.uid()); o gestor vê a equipe. Só leitura.
const ETAPA_ROTULO: Record<string, string> = { aguardando: 'Aguardando', em_producao: 'Em produção', em_aprovacao: 'Em aprovação', concluida: 'Concluída' }
const etapaLabel = (s?: string | null) => ETAPA_ROTULO[s ?? ''] ?? (s ?? '—')
type EtapaTempoRow = { status: string | null; total_horas: number | null; n_jobs: number | null }
type EtapaAgg = { status: string; horas: number }

export default function ApontamentoHorasPage() {
  const { selInfo, companyIds } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)
  const [jobs, setJobs] = useState<JobOpt[]>([])
  const [membros, setMembros] = useState<MembroOpt[]>([])
  const [linhas, setLinhas] = useState<Linha[]>([])
  const [loading, setLoading] = useState(true)
  const [podeVerCusto, setPodeVerCusto] = useState(false)
  const [jobSel, setJobSel] = useState(''); const [membroSel, setMembroSel] = useState('')
  // tela 12 · "Horas × estimado" do job em tempo real com alerta em 80% (req kpi 4b99c6da · doc V32 · PM-T 6–8).
  // Realizado = soma VIVA do agency_timesheet do job (reflete o que acabou de ser lançado); estimado = agency_jobs.horas_estimadas.
  // padrao = tempo padrão aprendido do serviço do job (mediana das entregas das últimas 4 semanas, req de05cacd):
  // entra como base da previsão de estouro quando não há estimativa manual, e como contraponto quando há.
  const [jobProg, setJobProg] = useState<{ est: number; real: number; padrao: number | null } | null>(null)
  const [horasManual, setHorasManual] = useState<number | null>(null); const [desc, setDesc] = useState('')
  const [rodando, setRodando] = useState<number | null>(null); const [tick, setTick] = useState(0)
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)
  // req 4968ba7f (auditoria 09/12) — estado vazio do kit com ação em 1 toque: leva a pessoa direto ao
  // seletor de job do compositor (onde começa qualquer lançamento), em vez de só descrever o que fazer.
  const jobSelRef = useRef<HTMLSelectElement | null>(null)
  function focarComposer() {
    const el = jobSelRef.current
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    el.focus()
  }
  const [busy, setBusy] = useState(false); const [toast, setToast] = useState<string | null>(null)
  // RD-106: exclusão por MODAL de confirmação (sem window.confirm).
  const [excluirAlvo, setExcluirAlvo] = useState<Linha | null>(null)
  // tela 12 · edição de lançamento (req 4fc0e873): titular livre 2 dias, depois só o gestor (fn_pm_timesheet_editar, #7478)
  const [editarAlvo, setEditarAlvo] = useState<Linha | null>(null)
  const [edHoras, setEdHoras] = useState(''); const [edData, setEdData] = useState(''); const [edDesc, setEdDesc] = useState('')
  // mapa id→job p/ a tabela resolver o nome mesmo quando o job não está na lista do seletor (corte de 1000 do PostgREST)
  const [jobMap, setJobMap] = useState<Map<string, JobOpt>>(new Map())
  const [ocultarRuido, setOcultarRuido] = useState(true)
  const [autoDia, setAutoDia] = useState<AutoDia | null>(null)
  const [fechamento, setFechamento] = useState<Fechamento | null>(null)
  const [tempoEtapa, setTempoEtapa] = useState<EtapaAgg[] | null>(null)
  // req de05cacd (tela 135): tempo padrão próprio da agência por serviço e etapa, aprendido nas últimas 4 semanas
  // (mediana das etapas concluídas). Só leitura (fn_pm_servico_etapa_tempo_padrao, guarda de empresa).
  const [tempoPadrao, setTempoPadrao] = useState<ServicoPadrao[] | null>(null)
  // A tabela mostra só os LIMITE mais recentes; guardamos o total para o cartão deixar o recorte honesto ("últimos N de TOTAL").
  const [totalLancamentos, setTotalLancamentos] = useState<number | null>(null)

  const carregar = async () => {
    if (!empresa) { setLoading(false); return }
    setLoading(true)
    const [j, e, t, c, tot] = await Promise.all([
      supabase.from('agency_jobs').select('id, titulo, numero').eq('company_id', empresa).is('excluido_em', null).order('created_at', { ascending: false }),
      supabase.from('agency_equipe').select('id, nome').eq('company_id', empresa).eq('ativo', true).order('nome'),
      supabase.from('agency_timesheet').select('id, job_id, data, horas, descricao, user_id, etapa_tipo, origem, confianca').eq('company_id', empresa).is('excluido_em', null).order('data', { ascending: false }).limit(TS_LIMITE),
      carregarCustosEquipe(supabase, empresa),
      supabase.from('agency_timesheet').select('id', { count: 'exact', head: true }).eq('company_id', empresa).is('excluido_em', null),
    ])
    setTotalLancamentos(typeof tot.count === 'number' ? tot.count : null)
    // LGPD (20261005180000): custo por apontamento é custo por pessoa — só quem vê salário recebe (fn_pm_timesheet_custos)
    const custosTs = new Map<string, number>()
    if (c.podeVer) {
      const { data: cs } = await supabase.rpc('fn_pm_timesheet_custos', { p_company_id: empresa, p_limite: 500 })
      for (const r of (cs ?? []) as { id: string; custo_total: number | null }[]) custosTs.set(r.id, Number(r.custo_total ?? 0))
    }
    setPodeVerCusto(c.podeVer)
    const lista = (j.data ?? []) as JobOpt[]
    setJobs(lista)
    setJobSel((atual) => atual || jobDoLink(window.location.search, lista))
    const ts = ((t.data ?? []) as Omit<Linha, 'custo_total'>[]).map((l) => ({ ...l, custo_total: custosTs.get(l.id) ?? null }))
    setLinhas(ts)
    // A lista do seletor é cortada em 1000 linhas pelo PostgREST; com milhares de jobs, os jobs usados nos
    // apontamentos podiam ficar de fora e a coluna Job mostrava "—". Busca os títulos exatamente dos jobs
    // referenciados nestes lançamentos para a tabela sempre resolver o nome real (RD-98).
    const idsUsados = Array.from(new Set(ts.map((l) => l.job_id).filter((x): x is string => !!x)))
    const mapa = new Map<string, JobOpt>(lista.map((o) => [o.id, o] as [string, JobOpt]))
    const faltam = idsUsados.filter((id) => !mapa.has(id))
    if (faltam.length) {
      const { data: extra } = await supabase.from('agency_jobs').select('id, titulo, numero').in('id', faltam)
      for (const o of (extra ?? []) as JobOpt[]) mapa.set(o.id, o)
    }
    setJobMap(mapa)
    setMembros(((e.data ?? []) as { id: string; nome: string }[]).map((m) => ({ ...m, custo_hora: c.custos.get(m.id) ?? null })))
    // Relógio automático (fatia A): tempo medido pelo sistema HOJE, sem clique. fn_pm_cronometro_auto já limita o
    // não-admin a si mesmo (auth.uid()) — LGPD: a pessoa vê o próprio dia; o gestor vê a equipe. É só leitura/prévia.
    const ini = new Date(); ini.setHours(0, 0, 0, 0)
    const { data: cron } = await supabase.rpc('fn_pm_cronometro_auto', { p_company_id: empresa, p_de: ini.toISOString(), p_ate: new Date().toISOString(), p_user_id: null, p_pausa_min: 30 })
    const cr = cron as { total_horas?: number | null; linhas?: AutoLinha[] } | null
    const linhasAuto = (cr?.linhas ?? []).map((l) => ({ ...l, horas: Number(l.horas ?? 0) })).filter((l) => l.horas > 0)
    setAutoDia(cr ? { total: Number(cr.total_horas ?? 0), linhas: linhasAuto } : null)
    // Fechamento do dia (fatia C): o sistema monta o dia (fn_pm_dia_fechamento usa auth.uid() → só o próprio dia, LGPD).
    // Dá o que CONFIRMAR como lançado com 1 toque (horas sugeridas ainda não lançadas).
    const { data: fech } = await supabase.rpc('fn_pm_dia_fechamento', { p_company_id: empresa, p_user_id: null, p_data: null })
    const f = fech as { jobs?: FechJob[]; total_sugerida?: number } | null
    setFechamento(f ? { jobs: (f.jobs ?? []).map((j) => ({ ...j, horas_sugerida: Number(j.horas_sugerida ?? 0), ja_lancado: !!j.ja_lancado })), total_sugerida: Number(f.total_sugerida ?? 0) } : null)
    // Tempo por etapa (requisito dfccf434): últimos 30 dias, medido sozinho pela mudança de situação do job.
    // fn_pm_tempo_etapa_pessoa já aplica a guarda de empresa e a regra LGPD (não-admin só a si). Agrupa por etapa,
    // somando as horas de calendário de cada status — sem ninguém digitar.
    const deEtapa = new Date(); deEtapa.setDate(deEtapa.getDate() - 30)
    const { data: te } = await supabase.rpc('fn_pm_tempo_etapa_pessoa', { p_company_id: empresa, p_de: deEtapa.toISOString(), p_ate: new Date().toISOString(), p_user_id: null })
    const ter = te as { linhas?: EtapaTempoRow[] } | null
    const aggEtapa = new Map<string, number>()
    for (const r of (ter?.linhas ?? [])) {
      const k = r.status ?? '—'
      aggEtapa.set(k, (aggEtapa.get(k) ?? 0) + Number(r.total_horas ?? 0))
    }
    const etapas = Array.from(aggEtapa.entries()).map(([status, horas]) => ({ status, horas })).filter((e) => e.horas > 0).sort((a, b) => b.horas - a.horas)
    setTempoEtapa(etapas)
    // Tempo padrão por serviço/etapa (req de05cacd): aprendido nas últimas 4 semanas (mediana), só leitura.
    const { data: tp } = await supabase.rpc('fn_pm_servico_etapa_tempo_padrao', { p_company_id: empresa, p_semanas: 4, p_min_amostras: 4 })
    const tpr = tp as { ok?: boolean; servicos?: ServicoPadrao[] } | null
    setTempoPadrao(tpr?.ok ? (tpr.servicos ?? []) : [])
    setLoading(false)
  }
  useEffect(() => { void carregar() }, [empresa]) // eslint-disable-line react-hooks/exhaustive-deps
  // tela 12 · carrega o progresso do job selecionado (estimado × realizado VIVO). Re-busca quando muda o job ou quando
  // a lista de lançamentos muda (após gravar/editar/excluir), para o indicador andar "em tempo real".
  useEffect(() => {
    let ativo = true
    if (!empresa || !jobSel) { setJobProg(null); return }
    void (async () => {
      const [jr, tr] = await Promise.all([
        supabase.from('agency_jobs').select('horas_estimadas, servico_id').eq('company_id', empresa).eq('id', jobSel).is('excluido_em', null).maybeSingle(),
        supabase.from('agency_timesheet').select('horas').eq('company_id', empresa).eq('job_id', jobSel).is('excluido_em', null),
      ])
      if (!ativo) return
      const jrow = jr.data as { horas_estimadas?: number | null; servico_id?: string | null } | null
      const est = Number(jrow?.horas_estimadas ?? 0)
      const real = ((tr.data ?? []) as Array<{ horas: number | null }>).reduce((s, r) => s + Number(r.horas ?? 0), 0)
      // Tempo padrão aprendido do serviço do job (req de05cacd): mediana por entrega das últimas 4 semanas, só
      // quando há amostra suficiente (fn_pm_tempo_padrao_entrega devolve mediana_horas null até 5 entregas).
      let padrao: number | null = null
      if (jrow?.servico_id) {
        const { data: tp } = await supabase.rpc('fn_pm_tempo_padrao_entrega', { p_company_id: empresa, p_servico_id: jrow.servico_id, p_semanas: 4 })
        if (!ativo) return
        const linha = ((tp ?? []) as Array<{ mediana_horas: number | null; suficiente: boolean }>).find((r) => r.suficiente && r.mediana_horas != null)
        padrao = linha ? Number(linha.mediana_horas) : null
      }
      setJobProg({ est, real, padrao })
    })()
    return () => { ativo = false }
  }, [empresa, jobSel, linhas]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!toast) return; const x = setTimeout(() => setToast(null), 3000); return () => clearTimeout(x) }, [toast])
  useEffect(() => () => { if (timer.current) clearInterval(timer.current) }, [])

  // Ruído de cronômetro: lançamento com menos de ~3 min (0,05 h) — iniciar/parar sem trabalho real.
  const ehRuido = (l: Linha) => Number(l.horas ?? 0) < 0.05
  const ruidoCount = useMemo(() => linhas.filter((l) => Number(l.horas ?? 0) < 0.05).length, [linhas])
  const linhasVis = useMemo(() => (ocultarRuido ? linhas.filter((l) => Number(l.horas ?? 0) >= 0.05) : linhas), [linhas, ocultarRuido])
  // Os totais acompanham o que está à vista: com o ruído oculto, "Horas" e "Custo" refletem só o trabalho real (RD-98).
  const totalHorasMes = useMemo(() => linhasVis.reduce((s, l) => s + Number(l.horas ?? 0), 0), [linhasVis])
  const custoMes = useMemo(() => linhasVis.reduce((s, l) => s + Number(l.custo_total ?? 0), 0), [linhasVis])
  // Horas agrupadas por job nestes lançamentos: a cadeia horas → job → margem fica visível numa olhada (RD-98).
  const porJob = useMemo(() => {
    const m = new Map<string, { titulo: string; numero: string | null; horas: number; custo: number }>()
    for (const l of linhasVis) {
      const key = l.job_id ?? 'sem'
      const job = l.job_id ? jobMap.get(l.job_id) : undefined
      const cur = m.get(key) ?? { titulo: job?.titulo ?? 'Sem job vinculado', numero: job?.numero ?? null, horas: 0, custo: 0 }
      cur.horas += Number(l.horas ?? 0); cur.custo += Number(l.custo_total ?? 0)
      m.set(key, cur)
    }
    return Array.from(m.values()).sort((a, b) => b.horas - a.horas)
  }, [linhasVis, jobMap])

  // Confiança das horas (fatia D · relógio automático): quanto das horas à vista foi MEDIDO/CONFIRMADO pelo
  // sistema × digitado à mão. Usa a MESMA base dos totais (linhasVis), então o resumo é honesto com o que está
  // na tela (RD-38). "Firme" = origem sistema/conector/confirmada; manual fica à parte — os painéis de custo e
  // produtividade usam essa procedência para sinalizar o quanto confiar na margem.
  const porOrigem = useMemo(() => {
    const m = new Map<string, number>()
    for (const l of linhasVis) {
      const o = l.origem ?? 'manual'
      m.set(o, (m.get(o) ?? 0) + Number(l.horas ?? 0))
    }
    const ordem = ['sistema', 'conector', 'confirmada', 'manual']
    const itens = Array.from(m.entries())
      .map(([origem, horas]) => ({ origem, horas }))
      .sort((a, b) => ordem.indexOf(a.origem) - ordem.indexOf(b.origem))
    const total = itens.reduce((s, i) => s + i.horas, 0)
    const firme = itens.filter((i) => i.origem !== 'manual').reduce((s, i) => s + i.horas, 0)
    const pctFirme = total > 0 ? (firme / total) * 100 : 0
    return { itens, total, pctFirme }
  }, [linhasVis])

  // Fechar o dia (fatia C write): só o que o sistema inferiu e a pessoa ainda não lançou entra como confirmado.
  const aConfirmar = useMemo(() => {
    const js = (fechamento?.jobs ?? []).filter((j) => !j.ja_lancado && Number(j.horas_sugerida ?? 0) > 0)
    return { jobs: js.length, horas: js.reduce((s, j) => s + Number(j.horas_sugerida ?? 0), 0) }
  }, [fechamento])

  async function confirmarDia() {
    if (!empresa || busy) return
    setBusy(true)
    // fn_pm_dia_confirmar grava as horas sugeridas ainda não lançadas com origem='confirmada'; nunca sobrescreve o
    // que foi lançado à mão e não duplica se o dia já foi confirmado (idempotente). Só o PRÓPRIO dia (auth.uid()).
    const { data, error } = await supabase.rpc('fn_pm_dia_confirmar', { p_company_id: empresa, p_data: null })
    setBusy(false)
    if (error) { setToast(erroAmigavel(error, 'Não foi possível confirmar o dia. Tente de novo.')); return }
    const r = data as { jobs_confirmados?: number; horas_confirmadas?: number } | null
    const n = Number(r?.jobs_confirmados ?? 0)
    setToast(n > 0 ? `Dia confirmado · ${n} job(s) · ${Number(r?.horas_confirmadas ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}h lançada(s)` : 'Dia já estava confirmado — nada novo a lançar.')
    void carregar()
  }

  function iniciar() {
    if (!jobSel) { setToast('Escolha o job.'); return }
    setRodando(Date.now())
    timer.current = setInterval(() => setTick((t) => t + 1), 1000)
  }
  async function parar() {
    if (rodando == null) return
    const horas = Math.max(0.01, (Date.now() - rodando) / 3_600_000)
    if (timer.current) clearInterval(timer.current)
    setRodando(null); setTick(0)
    await gravar(Number(horas.toFixed(2)))
  }
  async function gravarManual() {
    const h = horasManual
    if (!h || h <= 0) { setToast('Informe as horas.'); return }
    await gravar(h)
  }
  async function gravar(horas: number) {
    if (!empresa || !jobSel) { setToast('Escolha o job.'); return }
    setBusy(true)
    // custo_total é coluna GERADA e custo_hora não é gravável pelo logado (LGPD): o servidor preenche.
    // fim_em setado = entrada concluída (o índice único é só p/ timer aberto: fim_em IS NULL).
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { setBusy(false); setToast('Sessão expirada, entre de novo.'); return }
    const fim = new Date(); const ini = new Date(fim.getTime() - horas * 3_600_000)
    // o custo/hora da pessoa é resolvido no servidor (fn_pm_timesheet_apontar); quem não vê salário apontou sem ver o valor
    const { data: ap, error } = await supabase.rpc('fn_pm_timesheet_apontar', {
      p_company_id: empresa, p_job_id: jobSel, p_membro_id: membroSel || null, p_data: fim.toISOString().slice(0, 10),
      p_horas: horas, p_descricao: desc || null, p_inicio: ini.toISOString(), p_fim: fim.toISOString(),
    })
    setBusy(false)
    if (error) { setToast(erroAmigavel(error, 'Não foi possível lançar as horas. Tente de novo.')); return }
    setHorasManual(null); setDesc(''); const custoAp = (ap as { custo_total?: number | null } | null)?.custo_total
    setToast(`Apontamento CRIADO · ${horas}h${custoAp ? ` · ${brl(Number(custoAp))}` : ''}`); void carregar()
  }

  // Excluir um lançamento errado (RD-98 p4): soft-delete rastreável no servidor (excluido_em + quem + audit_log).
  // RD-106: abre o modal de confirmação (sem window.confirm); a exclusão real é confirmarExcluir().
  function excluir(l: Linha) { if (!busy) setExcluirAlvo(l) }
  async function confirmarExcluir() {
    const l = excluirAlvo
    if (!empresa || !l || busy) return
    setBusy(true)
    const { error } = await supabase.rpc('fn_pm_timesheet_excluir', { p_company_id: empresa, p_id: l.id })
    setBusy(false)
    if (error) { setToast(erroAmigavel(error, 'Não foi possível excluir o lançamento. Tente de novo.')); return }
    setExcluirAlvo(null); setToast('Lançamento EXCLUÍDO'); void carregar()
  }

  // Editar um lançamento (RD-98 p3). A regra (2 dias / gestor) e a auditoria ficam no servidor (fn_pm_timesheet_editar).
  // RD-106: abre o modal de edição (sem window.prompt); a gravação real é confirmarEditar().
  function editar(l: Linha) {
    if (busy) return
    setEditarAlvo(l)
    setEdHoras(String(Number(l.horas ?? 0))); setEdData(l.data ?? ''); setEdDesc(l.descricao ?? '')
  }
  // A fn_pm_timesheet_editar devolve as frases do PORQUÊ (2 dias / não é seu) via RAISE 42501; erroAmigavel colapsaria
  // 42501 numa frase genérica (perderia o motivo — CEO 01/12). Então preferimos a frase específica quando ela vem.
  function msgErroEditar(e: unknown): string {
    const m = (e && typeof e === 'object' && typeof (e as { message?: unknown }).message === 'string') ? (e as { message: string }).message.trim() : ''
    if (/mais de 2 dias|não é seu|não pode editar este lançamento|Informe as horas|outra empresa|não encontrado/i.test(m)) return m
    return erroAmigavel(e, 'Não foi possível editar o lançamento. Tente de novo.')
  }
  async function confirmarEditar() {
    const l = editarAlvo
    if (!l || !empresa) return
    const h = Number(String(edHoras).replace(',', '.'))
    if (!(h > 0)) { setToast('Informe as horas (um número maior que zero).'); return }
    setBusy(true)
    const { error } = await supabase.rpc('fn_pm_timesheet_editar', {
      p_company_id: empresa, p_id: l.id, p_horas: h, p_descricao: edDesc.trim() || null, p_data: edData || null,
    })
    setBusy(false)
    if (error) { setToast(msgErroEditar(error)); return }
    setEditarAlvo(null); setToast('Lançamento EDITADO'); void carregar()
  }

  const elapsed = rodando != null ? Math.floor((Date.now() - rodando) / 1000) : 0
  const fmtT = (s: number) => `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
  void tick

  if (!empresa) return <div style={{ padding: 32, color: TEXTM }}>Selecione uma empresa no topo.</div>

  return (
    <PaginaPremium
      titulo="Apontamento de horas"
      subtitulo="Cronômetro no job ou manual. O custo vem do custo/hora da equipe."
    >
        <section style={{ background: SURF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: 16, marginBottom: 14 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px,1fr))', gap: 10 }}>
            <label style={lbl}><span>Job <AjudaCampo chave="pm.apontamento.job" /></span>
              <select ref={jobSelRef} data-testid="apont-job" style={inp} value={jobSel} onChange={(e) => setJobSel(e.target.value)}>
                <option value="">Selecione…</option>
                {jobs.map((j) => <option key={j.id} value={j.id}>{j.titulo}</option>)}
              </select>
            </label>
            <label style={lbl}><span>Responsável <AjudaCampo chave="pm.apontamento.responsavel" /></span>
              <select style={inp} value={membroSel} onChange={(e) => setMembroSel(e.target.value)}>
                <option value="">—</option>
                {membros.map((m) => <option key={m.id} value={m.id}>{m.nome}{m.custo_hora != null ? ` · ${brl(Number(m.custo_hora))}/h` : ''}</option>)}
              </select>
            </label>
          </div>
          {/* tela 12/135 · Horas × base do job em tempo real, com alerta em 80% e previsão de estouro (req kpi 4b99c6da
              + de05cacd): a base é a estimativa manual quando existe; senão o tempo padrão aprendido do serviço. */}
          {jobSel && jobProg && (() => {
            const { est, real, padrao } = jobProg
            const fmtH = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 2 })
            // Base da previsão de estouro: estimativa manual do job; na falta dela, o tempo padrão aprendido (de05cacd).
            const base = est > 0 ? est : (padrao ?? 0)
            const fonte = est > 0 ? 'estimado' : 'tempo padrão do serviço'
            if (!(base > 0)) {
              return (
                <div data-testid="apont-horas-estimado" style={{ marginTop: 12, fontSize: 'var(--ps-fs-sm)', color: TEXTM, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <span>Sem horas estimadas e sem tempo padrão aprendido ainda para este serviço — defina a estimativa no job, ou aponte mais entregas (4 semanas) para a previsão de estouro aparecer sozinha.</span>
                  <AjudaCampo chave="pm.apontamento.horas_estimado" />
                </div>
              )
            }
            const pct = Math.round((real / base) * 100)
            const estourou = real > base
            const atencao = pct >= 80 && !estourou
            const cor = estourou ? RED : atencao ? 'var(--ps-amarelo)' : GREEN
            return (
              <div data-testid="apont-horas-estimado" style={{ marginTop: 12 }}>
                <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 0.5, color: TEXTM, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    Horas × {fonte} do job <AjudaCampo chave="pm.apontamento.horas_estimado" />
                  </span>
                  <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 700, color: cor }} data-testid="apont-horas-estimado-valor">
                    {fmtH(real)} h de {fmtH(base)} h · {pct}%
                  </span>
                </div>
                <div style={{ height: 8, borderRadius: 999, background: 'color-mix(in srgb, var(--ps-texto) 10%, transparent)', overflow: 'hidden', marginTop: 6 }}>
                  <div style={{ height: '100%', width: `${Math.min(pct, 100)}%`, background: cor, borderRadius: 999 }} />
                </div>
                {(atencao || estourou) && (
                  <div style={{ marginTop: 6, fontSize: 'var(--ps-fs-sm)', color: cor, fontWeight: 600 }}>
                    {estourou
                      ? `Estourou o ${fonte} em ${fmtH(real - base)} h — reveja o escopo ou renegocie as horas.`
                      : `Atenção: já passou de 80% do ${fonte} deste job.`}
                  </div>
                )}
                {/* Previsão de estouro pelo tempo padrão aprendido, quando a base é o estimado manual (de05cacd). */}
                {est > 0 && padrao != null && padrao > 0 && (
                  <div data-testid="apont-tempo-padrao-previsao" style={{ marginTop: 6, fontSize: 'var(--ps-fs-xs)', color: TEXTM, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <span>No tempo padrão do serviço (<b>{fmtH(padrao)} h</b>, aprendido em 4 semanas), este job {real > padrao ? `já passou em ${fmtH(real - padrao)} h` : `tem folga de ${fmtH(padrao - real)} h`}.</span>
                    <AjudaCampo chave="pm.apontamento.horas_estimado" />
                  </div>
                )}
              </div>
            )
          })()}
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 12 }} data-testid="apont-atalhos">
            <span style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>1 toque <AjudaCampo chave="pm.apontamento.atalho" /></span>
            {ATALHOS_HORAS.map((a) => (
              <button key={a.horas} type="button" disabled={busy || !jobSel || rodando != null} onClick={() => void gravar(a.horas)}
                data-testid={`apont-atalho-${a.horas}`} style={{ ...btnSec, fontWeight: 700, opacity: !jobSel ? 0.5 : 1 }}>{a.rotulo}</button>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 12 }}>
            <AjudaCampo chave="pm.apontamento.cronometro" />
            {rodando == null
              ? <button onClick={iniciar} style={btnPri}><Play size={14} strokeWidth={1.75} /> Iniciar cronômetro</button>
              : <><span style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{fmtT(elapsed)}</span><button onClick={parar} style={btnStop}><Square size={14} strokeWidth={1.75} /> Parar e gravar</button></>}
            <span style={{ color: TEXTM }}>ou</span>
            <label style={{ ...lbl, flexDirection: 'row', alignItems: 'center' }}>
              <CampoDecimal placeholder="horas" style={{ ...inp, width: 100 }} value={horasManual} onChange={setHorasManual} />
              <AjudaCampo chave="pm.apontamento.horas" />
            </label>
            <label style={{ ...lbl, flexDirection: 'row', alignItems: 'center', flex: 1, minWidth: 160 }}>
              <input placeholder="descrição" style={{ ...inp, flex: 1, minWidth: 140 }} value={desc} onChange={(e) => setDesc(e.target.value)} />
              <AjudaCampo chave="pm.apontamento.descricao" />
            </label>
            <button disabled={busy} onClick={gravarManual} style={btnSec}>+ Manual</button>
          </div>
        </section>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px,1fr))', gap: 10, marginBottom: 14 }}>
          <Kpi l="Horas (últimas)" v={totalHorasMes.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} ajuda="pm.apontamento.kpi_horas" />
          {podeVerCusto && <Kpi l="Custo apontado" v={brl(custoMes)} ajuda="pm.apontamento.kpi_custo" />}
          <Kpi l="Lançamentos" v={String(linhas.length)} sub={[
            totalLancamentos != null && totalLancamentos > linhas.length ? `últimos ${linhas.length} de ${totalLancamentos.toLocaleString('pt-BR')}` : null,
            ruidoCount > 0 ? `${linhas.length - ruidoCount} reais · ${ruidoCount} de ruído` : null,
          ].filter(Boolean).join(' · ') || undefined} ajuda="pm.apontamento.kpi_lancamentos" />
        </div>

        {/* Relógio automático (fatia A + D): tempo medido pelo sistema hoje, sem clique, com a origem do dado. Só leitura. */}
        {!loading && (
          <section data-testid="apont-tempo-automatico" style={{ background: SURF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: '12px 14px', marginBottom: 14 }}>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, marginBottom: 8, flexWrap: 'wrap' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 0.5, color: TEXTM, fontWeight: 700 }}>Tempo automático do dia (prévia pelo sistema)</span>
                <AjudaCampo chave="pm.apontamento.tempo_automatico" />
              </span>
              <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 700, color: ESTRUT }} data-testid="apont-auto-total">
                {(autoDia?.total ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}h hoje
              </span>
            </div>
            {autoDia && autoDia.linhas.length > 0 ? (
              <div style={{ display: 'grid', gap: 6 }}>
                {autoDia.linhas.map((l, i) => (
                  <div key={i} style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, fontSize: 'var(--ps-fs-sm)' }}>
                    <span style={{ color: ESTRUT, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {l.pessoa_nome ? <span style={{ color: TEXTM }}>{l.pessoa_nome} · </span> : null}
                      {l.titulo ?? 'Sem job'}{l.numero ? <span style={{ color: TEXTM, fontSize: 'var(--ps-fs-xs)' }}> · {l.numero}</span> : null}
                    </span>
                    <span style={{ display: 'flex', gap: 10, flexShrink: 0, alignItems: 'center', fontVariantNumeric: 'tabular-nums' }}>
                      <span style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: TEXTM, border: `1px solid ${BORDA}`, borderRadius: 999, padding: '1px 8px' }}>{l.origem === 'sistema' ? 'medido pelo sistema' : l.origem}</span>
                      <b>{l.horas.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}h</b>
                    </span>
                  </div>
                ))}
                <span style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 2 }}>Medido sem clique pelo tempo em produção e pela sua atividade (pausas acima de 30 min não contam). Vira hora lançada quando você confirmar o dia.</span>
              </div>
            ) : (
              <div style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM }}>Nada medido ainda hoje. O relógio liga sozinho quando um job entra em produção e você age nele — sem precisar iniciar o cronômetro.</div>
            )}
            {/* Fechar o dia (fatia C write): confirmar com 1 toque transforma o que o sistema mediu em horas lançadas. */}
            <div style={{ borderTop: `1px solid ${BORDA}`, marginTop: 12, paddingTop: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }} data-testid="apont-fechar-dia">
              <span style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                <span>
                  {aConfirmar.jobs > 0
                    ? <>A confirmar como lançado: <b style={{ color: ESTRUT }}>{aConfirmar.jobs} job(s) · {aConfirmar.horas.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}h</b></>
                    : <>Nada a confirmar: o que o sistema mediu já virou hora lançada.</>}
                </span>
                <AjudaCampo chave="pm.apontamento.fechar_dia" />
              </span>
              <button type="button" onClick={() => void confirmarDia()} disabled={busy || aConfirmar.jobs === 0}
                data-testid="apont-confirmar-dia" style={{ ...btnPri, opacity: aConfirmar.jobs === 0 ? 0.5 : 1 }}>
                <CalendarCheck size={14} strokeWidth={1.75} /> Confirmar o dia
              </button>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>
              <ShieldCheck size={12} strokeWidth={1.75} />
              <span>Você vê e confirma só o seu próprio dia. O tempo é medido pela sua atividade no sistema — nunca por captura de tela ou teclas.</span>
            </div>
          </section>
        )}
        {/* Tempo por etapa (requisito dfccf434): o calendário de cada etapa é medido sozinho pela mudança de situação do
            job — sem ninguém digitar. Mostra as horas de calendário por etapa nos últimos 30 dias. */}
        {!loading && tempoEtapa && tempoEtapa.length > 0 && (() => {
          const totalEtapa = tempoEtapa.reduce((s, e) => s + e.horas, 0)
          return (
          <section data-testid="apont-tempo-etapa" style={{ background: SURF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: '12px 14px', marginBottom: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
              <span style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 0.5, color: TEXTM, fontWeight: 700 }}>Tempo por etapa (automático · 30 dias)</span>
              <AjudaCampo chave="pm.apontamento.tempo_etapa" />
            </div>
            <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginBottom: 8 }}>Medido sozinho pela mudança de situação do job — quando entrou e saiu de cada etapa. Você vê o seu; o gestor vê a equipe.</div>
            <div style={{ display: 'grid', gap: 6 }}>
              {tempoEtapa.map((e) => (
                <div key={e.status} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 'var(--ps-fs-sm)' }}>
                  <span style={{ color: ESTRUT, flexShrink: 0, minWidth: 110 }}>{etapaLabel(e.status)}</span>
                  <span aria-hidden style={{ flex: 1, height: 8, borderRadius: 999, background: BORDA, overflow: 'hidden' }}>
                    <span style={{ display: 'block', width: `${totalEtapa > 0 ? Math.min(100, (e.horas / totalEtapa) * 100) : 0}%`, height: '100%', background: DOURADO }} />
                  </span>
                  <span style={{ flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>
                    <b>{e.horas.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}h</b>
                    <span style={{ color: TEXTM, marginLeft: 8, width: 42, display: 'inline-block', textAlign: 'right' }}>{totalEtapa > 0 ? ((e.horas / totalEtapa) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 0 }) : '0'}%</span>
                  </span>
                </div>
              ))}
            </div>
          </section>
          )
        })()}
        {/* Tempo padrão por serviço e etapa (req de05cacd): a agência aprende o seu próprio tempo padrão pela
            mediana das etapas concluídas nas últimas 4 semanas — sem ninguém digitar. Só leitura. */}
        {!loading && tempoPadrao && tempoPadrao.length > 0 && (
          <section data-testid="apont-tempo-padrao" style={{ background: SURF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: '12px 14px', marginBottom: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
              <span style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 0.5, color: TEXTM, fontWeight: 700 }}>Tempo padrão por serviço e etapa (aprendido · 4 semanas)</span>
              <AjudaCampo chave="pm.apontamento.tempo_padrao" />
            </div>
            <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginBottom: 8 }}>A agência aprende o próprio tempo padrão pela mediana das etapas concluídas nas últimas 4 semanas. A etapa com menos de 4 amostras ainda está aprendendo.</div>
            <div style={{ display: 'grid', gap: 12 }}>
              {tempoPadrao.map((s) => {
                // Total aprendido do serviço = soma das etapas MADURAS (>= 4 amostras) — exatamente a base de horas
                // que fn_pm_preco_sugerido e fn_pm_projecao_ritmo usam (FILTER amostras >= 4), req de05cacd.
                const totalMaduro = s.etapas.filter((e) => e.maduro).reduce((a, e) => a + Number(e.tempo_padrao_horas ?? 0), 0)
                return (
                <div key={s.servico_id}>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 6, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 700, color: ESTRUT }}>{s.servico_nome}</span>
                    {totalMaduro > 0 && (
                      <span data-testid="apont-tempo-padrao-total" style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, fontVariantNumeric: 'tabular-nums' }}>
                        total aprendido <b style={{ color: ESTRUT }}>{totalMaduro.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}h</b>
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'grid', gap: 4 }}>
                    {s.etapas.map((e) => (
                      <div key={e.servico_etapa_id} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 'var(--ps-fs-sm)' }}>
                        <span style={{ color: ESTRUT, flexShrink: 0, minWidth: 140 }}>{e.nome}</span>
                        <span style={{ flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>
                          <b>{Number(e.tempo_padrao_horas ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}h</b>
                        </span>
                        <span style={{ color: TEXTM, fontSize: 'var(--ps-fs-xs)' }}>
                          {e.maduro ? `${e.amostras} medições` : `aprendendo (${e.amostras}/4)`}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
                )
              })}
            </div>
            {/* req de05cacd: deixa visível para o usuário QUE o tempo padrão aprendido não fica só na tela — ele
                alimenta o preço sugerido, a previsão de estouro E a prova do ganho 4–5× com IA. Links de 1 toque
                para cada um dos três usos do número (requisito: "usado no preço, na previsão e no 4–5×"). */}
            <div data-testid="apont-tempo-padrao-usos" style={{ marginTop: 10, paddingTop: 10, borderTop: `1px solid ${BORDA}`, fontSize: 'var(--ps-fs-xs)', color: TEXTM, display: 'flex', alignItems: 'flex-start', gap: 6, flexWrap: 'wrap' }}>
              <span>
                Este tempo padrão aprendido alimenta o{' '}
                <Link href="/dashboard/pm/ia-preco" style={{ color: DOURADO, fontWeight: 600 }}>preço sugerido</Link>{' '}
                (base de horas quando o serviço ainda não tem horas apontadas), a{' '}
                <Link href="/dashboard/pm/margem-job" style={{ color: DOURADO, fontWeight: 600 }}>previsão de estouro</Link>{' '}
                (estimativa do job quando não há uma informada) e é a referência da{' '}
                <Link href="/dashboard/pm/produtividade-5x" style={{ color: DOURADO, fontWeight: 600 }}>prova do ganho 4–5× com IA</Link>.
              </span>
              <AjudaCampo chave="pm.apontamento.tempo_padrao_usos" />
            </div>
          </section>
        )}
        {!loading && linhasVis.length > 0 && (
          <section data-testid="apont-por-job" style={{ background: SURF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: '12px 14px', marginBottom: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
              <span style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 0.5, color: TEXTM, fontWeight: 700 }}>Horas por job (nestes lançamentos)</span>
              <AjudaCampo chave="pm.apontamento.job" />
            </div>
            <div style={{ display: 'grid', gap: 6 }}>
              {porJob.map((g, i) => (
                <div key={i} style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, fontSize: 'var(--ps-fs-sm)' }}>
                  <span style={{ color: ESTRUT, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {g.titulo}{g.numero ? <span style={{ color: TEXTM, fontSize: 'var(--ps-fs-xs)' }}> · {g.numero}</span> : null}
                  </span>
                  <span style={{ display: 'flex', gap: 12, flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>
                    <b>{g.horas.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}h</b>
                    {podeVerCusto && <span style={{ color: GREEN, fontWeight: 600 }}>{brl(g.custo)}</span>}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}
        {/* Confiança das horas (fatia D): resumo da procedência das horas à vista, com a parte firme (medida/confirmada
            pelo sistema) × manual — para saber o quanto confiar no custo/produtividade antes de ler a margem. */}
        {!loading && porOrigem.total > 0 && (
          <section data-testid="apont-confianca-horas" style={{ background: SURF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: '12px 14px', marginBottom: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
              <span style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 0.5, color: TEXTM, fontWeight: 700 }}>Confiança das horas (nestes lançamentos)</span>
              <AjudaCampo chave="pm.apontamento.confianca_horas" />
            </div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
              <span data-testid="apont-confianca-pct" style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, color: porOrigem.pctFirme >= 50 ? GREEN : ESTRUT, fontVariantNumeric: 'tabular-nums' }}>{porOrigem.pctFirme.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}%</span>
              <span style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM }}>das horas foram medidas ou confirmadas pelo sistema</span>
            </div>
            <div aria-hidden style={{ height: 8, borderRadius: 999, background: BORDA, overflow: 'hidden', marginBottom: 10 }}>
              <div style={{ width: `${Math.min(100, Math.max(0, porOrigem.pctFirme))}%`, height: '100%', background: GREEN }} />
            </div>
            <div style={{ display: 'grid', gap: 6 }}>
              {porOrigem.itens.map((g) => (
                <div key={g.origem} style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, fontSize: 'var(--ps-fs-sm)' }}>
                  <span style={{ color: ESTRUT }}>{origemLabel(g.origem)}</span>
                  <span style={{ display: 'flex', gap: 12, flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>
                    <b>{g.horas.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}h</b>
                    <span style={{ color: TEXTM, width: 48, textAlign: 'right' }}>{porOrigem.total > 0 ? ((g.horas / porOrigem.total) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 0 }) : '0'}%</span>
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}
        {/* Honestidade do dado (RD-98): só horas vinculadas a um job entram na margem do job. */}
        {!loading && linhas.length > 0 && (
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', marginBottom: 8 }}>
            <span style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>A cadeia é <b>horas → job → margem</b>: só horas com um job vinculado entram na margem daquele job.</span>
            {ruidoCount > 0 && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <button type="button" onClick={() => setOcultarRuido((v) => !v)} data-testid="apont-toggle-ruido"
                  style={{ ...btnSec, fontWeight: 700 }}>
                  {ocultarRuido ? `Mostrar ruído de cronômetro (${ruidoCount})` : `Ocultar ruído de cronômetro (${ruidoCount})`}
                </button>
                <AjudaCampo chave="pm.apontamento.ruido" />
              </span>
            )}
          </div>
        )}
        {loading ? <div style={{ padding: 40, textAlign: 'center', color: TEXTM }}>Carregando…</div>
          : linhas.length === 0 ? (
            // req 4968ba7f (auditoria 09/12) — estado vazio do kit (RD-106/RD-95 d): diz o que fazer E traz o botão.
            <EstadoVazio
              icone={<Timer size={28} strokeWidth={1.5} aria-hidden />}
              titulo="Nenhuma hora lançada ainda"
              descricao="Toda margem de job vem das horas apontadas. Escolha o job e inicie o cronômetro, ou lance as horas manual — o custo entra pelo custo/hora da equipe."
              acao={<button type="button" onClick={focarComposer} style={btnPri}><Timer size={14} strokeWidth={1.75} aria-hidden /> Lançar meu primeiro apontamento</button>}
            />
          ) : linhasVis.length === 0 ? (
            <div style={{ padding: 40, textAlign: 'center', color: TEXTM, background: SURF, border: `1px dashed ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)' }}>
              Todos os {linhas.length} lançamentos recentes são ruído de cronômetro (menos de 3 min).{' '}
              <button type="button" onClick={() => setOcultarRuido(false)} style={{ ...btnSec, marginLeft: 6 }}>Mostrar mesmo assim</button>
            </div>
          ) : (
            <div style={{ overflowX: 'auto', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', background: SURF }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--ps-fs-sm)', minWidth: 520 }}>
                <thead style={{ background: SURF }}><tr><Th><span style={THWRAP}>Data <AjudaCampo chave="pm.apontamento.col_data" /></span></Th><Th><span style={THWRAP}>Job <AjudaCampo chave="pm.apontamento.col_job" /></span></Th><Th><span style={THWRAP}>Etapa <AjudaCampo chave="pm.apontamento.col_etapa" /></span></Th><Th><span style={THWRAP}>Horas <AjudaCampo chave="pm.apontamento.col_horas" /></span></Th><Th><span style={THWRAP}>Origem <AjudaCampo chave="pm.apontamento.col_origem" /></span></Th>{podeVerCusto && <Th><span style={THWRAP}>Custo <AjudaCampo chave="pm.apontamento.col_custo" /></span></Th>}<Th><span style={THWRAP}>Descrição <AjudaCampo chave="pm.apontamento.col_descricao" /></span></Th><Th><span style={THWRAP}>Ações <AjudaCampo chave="pm.apontamento.editar" /><AjudaCampo chave="pm.apontamento.excluir" /></span></Th></tr></thead>
                <tbody>
                  {linhasVis.map((l) => {
                    const job = l.job_id ? jobMap.get(l.job_id) : undefined
                    const ruido = ehRuido(l)
                    return (
                    <tr key={l.id} style={{ borderTop: `1px solid ${BORDA}`, opacity: ruido ? 0.6 : 1 }}>
                      <Td>{fmtData(l.data)}</Td>
                      <Td>{job
                        ? <>{job.titulo}{job.numero ? <span style={{ color: TEXTM, fontSize: 'var(--ps-fs-xs)' }}> · {job.numero}</span> : null}</>
                        : <span style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: TEXTM, border: `1px dashed ${BORDA}`, borderRadius: 999, padding: '2px 8px' }}>sem job vinculado</span>}</Td>
                      <Td>{l.etapa_tipo ?? '—'}</Td>
                      <Td>{Number(l.horas).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}h{ruido && <span style={{ marginLeft: 6, fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: TEXTM, border: `1px dashed ${BORDA}`, borderRadius: 999, padding: '2px 7px' }}>ruído</span>}</Td>
                      <Td><span title={confiancaLabel(l.confianca)} style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: TEXTM, border: `1px solid ${BORDA}`, borderRadius: 999, padding: '2px 8px', whiteSpace: 'nowrap' }}>{origemLabel(l.origem)}</span></Td>
                      {podeVerCusto && <Td style={{ color: GREEN, fontWeight: 600 }}>{brl(Number(l.custo_total ?? 0))}</Td>}
                      <Td style={{ color: TEXTM }}>{l.descricao ?? ''}</Td>
                      <Td><span style={{ display: 'inline-flex', gap: 6 }}>
                        <button type="button" onClick={() => editar(l)} disabled={busy} data-testid={`apont-editar-${l.id}`} title="Editar lançamento" style={btnSec}>Editar</button>
                        <button type="button" onClick={() => void excluir(l)} disabled={busy} data-testid={`apont-excluir-${l.id}`} title="Excluir lançamento" style={btnDel}>Excluir</button>
                      </span></Td>
                    </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
      <Modal
        open={!!excluirAlvo}
        onClose={() => setExcluirAlvo(null)}
        title={`Excluir o lançamento de ${Number(excluirAlvo?.horas ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}h?`}
        subtitle="A exclusão fica registrada (quem e quando)."
        footer={<>
          <button type="button" disabled={busy} onClick={() => setExcluirAlvo(null)}
            style={{ border: `1px solid ${BORDA}`, background: SURF, color: ESTRUT, borderRadius: 'var(--ps-raio-botao)', padding: '8px 14px', fontWeight: 600, cursor: 'pointer', minHeight: 40 }}>Cancelar</button>
          <button type="button" disabled={busy} onClick={() => void confirmarExcluir()} data-testid="apont-excluir-confirmar"
            style={{ border: 'none', background: RED, color: 'var(--ps-contraste, var(--ps-fundo))', borderRadius: 'var(--ps-raio-botao)', padding: '8px 14px', fontWeight: 700, cursor: 'pointer', minHeight: 40 }}>Excluir lançamento</button>
        </>}
      >
        <p style={{ margin: 0, fontSize: 'var(--ps-fs-sm)', color: TEXTM }}>
          O lançamento sai da lista de horas. A ação fica no histórico de auditoria e pode ser recuperada pelo suporte.
        </p>
      </Modal>
      <Modal
        open={!!editarAlvo}
        onClose={() => setEditarAlvo(null)}
        title="Editar lançamento"
        subtitle="Você edita o seu lançamento por 2 dias; depois disso, só o gestor da equipe. A edição fica registrada."
        footer={<>
          <button type="button" disabled={busy} onClick={() => setEditarAlvo(null)}
            style={{ border: `1px solid ${BORDA}`, background: SURF, color: ESTRUT, borderRadius: 'var(--ps-raio-botao)', padding: '8px 14px', fontWeight: 600, cursor: 'pointer', minHeight: 40 }}>Cancelar</button>
          <button type="button" disabled={busy} onClick={() => void confirmarEditar()} data-testid="apont-editar-confirmar"
            style={{ border: 'none', background: ESTRUT, color: 'var(--ps-contraste, var(--ps-fundo))', borderRadius: 'var(--ps-raio-botao)', padding: '8px 14px', fontWeight: 700, cursor: 'pointer', minHeight: 40 }}>Salvar edição</button>
        </>}
      >
        <div style={{ display: 'grid', gap: 10 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: ESTRUT }}>Horas<AjudaCampo chave="pm.apontamento.col_horas" /></span>
            <input type="number" inputMode="decimal" min={0} step="0.25" value={edHoras} onChange={(e) => setEdHoras(e.target.value)} data-testid="apont-editar-horas" style={inp} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: ESTRUT }}>Data<AjudaCampo chave="pm.apontamento.col_data" /></span>
            <input type="date" value={edData} onChange={(e) => setEdData(e.target.value)} data-testid="apont-editar-data" style={inp} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: ESTRUT }}>Descrição<AjudaCampo chave="pm.apontamento.col_descricao" /></span>
            <input type="text" value={edDesc} onChange={(e) => setEdDesc(e.target.value)} placeholder="opcional" data-testid="apont-editar-descricao" style={inp} />
          </label>
        </div>
      </Modal>
      {toast && <div style={toastStyle}>{toast}</div>}
    </PaginaPremium>
  )
}

function Kpi({ l, v, sub, ajuda }: { l: string; v: string; sub?: string; ajuda?: string }) {
  return <div style={{ background: SURF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: '12px 14px' }}>
    <div style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 0.5, color: TEXTM, fontWeight: 700, display: 'flex', alignItems: 'center' }}>{l}{ajuda && <AjudaCampo chave={ajuda} />}</div>
    <div style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, color: ESTRUT, marginTop: 2 }}>{v}</div>
    {sub && <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 2 }}>{sub}</div>}
  </div>
}
function Th({ children }: { children?: React.ReactNode }) { return <th style={{ textAlign: 'left', padding: '8px 12px', fontSize: 'var(--ps-fs-xs)', fontWeight: 700, textTransform: 'uppercase', color: TEXTM }}>{children}</th> }
function Td({ children, style }: { children?: React.ReactNode; style?: CSSProperties }) { return <td style={{ padding: '8px 12px', color: ESTRUT, ...style }}>{children}</td> }
const inp: CSSProperties = { border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '8px 10px', fontSize: 'var(--ps-fs-sm)', minHeight: 40, background: SURF, color: ESTRUT }
const lbl: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--ps-fs-xs)', color: TEXTM }
const btnPri: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, border: 'none', background: DOURADO, color: 'var(--ps-contraste, var(--ps-fundo))', borderRadius: 'var(--ps-raio-botao)', padding: '10px 16px', cursor: 'pointer', fontWeight: 700, minHeight: 42 }
const btnStop: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, border: 'none', background: RED, color: 'var(--ps-contraste, var(--ps-fundo))', borderRadius: 'var(--ps-raio-botao)', padding: '10px 16px', cursor: 'pointer', fontWeight: 700, minHeight: 42 }
const btnSec: CSSProperties = { border: `1px solid ${BORDA}`, color: ESTRUT, background: SURF, borderRadius: 'var(--ps-raio-botao)', padding: '8px 12px', fontSize: 'var(--ps-fs-sm)', cursor: 'pointer', minHeight: 40 }
const btnDel: CSSProperties = { border: `1px solid ${BORDA}`, color: RED, background: SURF, borderRadius: 'var(--ps-raio-botao)', padding: '5px 10px', fontSize: 'var(--ps-fs-xs)', fontWeight: 600, cursor: 'pointer' }
const toastStyle: CSSProperties = { position: 'fixed', bottom: 20, left: '50%', transform: 'translateX(-50%)', background: 'var(--ps-estrutura)', color: 'var(--ps-contraste, var(--ps-fundo))', padding: '10px 18px', borderRadius: 999, fontSize: 'var(--ps-fs-sm)', zIndex: 60 }
// "?" (RD-95) nas colunas da tabela: rótulo + AjudaCampo lado a lado no cabeçalho.
const THWRAP: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 4 }
