'use client'
// MARGEM POR JOB (P&M). valor_job − custo → lucro/margem. Semáforo.
// Z2 item 3 (margem completa, decisão Eng. Chefe): o custo da coluna/semáforo/KPIs soma, além das HORAS medidas
// (fn_pm_job_custos), os TERCEIROS por job — de evento e vinculados (fn_pm_job_margem.jobs #6625/#6590). Mídia (Z3)
// fica fora até o PI autorizado existir (selo "dado não disponível"). O custo não vinculado do mês aparece no KPI.
// CEO 01/10: sem custo/hora não há lucro — a tela pede para cadastrar o custo da hora (regra em src/lib/pm/margem.ts).
// Auditoria P&M 31/10: quem vê salário cadastra o custo/hora da equipe SEM sair da tela (editor inline), para zerar os
// jobs sem custo; e a coluna Margem diferencia PREJUÍZO REAL (custo apurado) de CUSTO ESTIMADO (ainda sem apontamento).
// Onda 1 da P&M da Pdois (Parte S): a mesma margem vista por job, cliente, serviço ou fee (contrato) —
// regra em agruparMargem (src/lib/pm/margem.ts). Escopo por company_id (RD-45).
// RD-106 (CEO 28/11): casco PaginaPremium + kit + tokens --ps-* (padrão de tela no banco), sem hex/fonte solta e sem
// emoji como ícone. Code: desenvolvedor_4_g.
import { Fragment, useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { calcularMargem, totaisMargem, agruparMargem, type ApontamentoMargem, type DimensaoMargem } from '@/lib/pm/margem'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { CampoMoeda } from '@/components/comum/CampoMoeda'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { FormularioLateral } from '@/components/comum/FormularioLateral'
import { EstadoVazio } from '@/components/comum/EstadosTela'
import { carregarCustosEquipe } from '@/lib/pm/equipeCustos'
import { parseNumBR } from '@/lib/num'
import { erroAmigavel } from '@/lib/erroAmigavel'

const TEXTM = 'var(--ps-texto-suave)'
const VERDE = 'var(--ps-verde)', AMBAR = 'var(--ps-amarelo)', VERMELHO = 'var(--ps-vermelho)'
const brl = (v: number) => (v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
// Perda maior que o próprio valor do job (margem <= -100%) vira rótulo "Prejuízo" em vez de um
// número extremo tipo -2042% (auditoria P&M 31/10). O lucro em R$ (negativo) segue mostrado ao lado.
const fmtMargem = (m: number) => (m <= -100 ? 'Prejuízo' : `${m.toFixed(1)}%`)

type Job = { id: string; titulo: string; numero: string | null; valor_job: number | null; custo_estimado: number | null; status: string; cliente_id: string | null; servico_id: string | null; fee_id: string | null; contrato_id: string | null }
type Nome = { id: string; nome: string }
type Contrato = { id: string; cliente_id: string | null; tipo: string | null; status: string | null }
type Cli = { id: string; nome: string; nome_fantasia: string | null }
// custo_hora por pessoa só para quem vê salário (fn_pm_equipe_custos, LGPD 03/10); os demais veem só os totais
type Membro = { id: string; nome: string; custo_hora: number | null }
// custo do mês por fonte (fn_pm_job_margem #6625): o que falta vincular + a mídia que aguarda a Z3 (RD-38)
type CustoFonte = {
  nao_vinculado_mes: { n: number; valor: number; periodo: { ini: string; fim: string } }
  midia: { disponivel: boolean; motivo: string }
}
// composição do custo MEDIDO por job (fn_pm_job_margem.jobs): horas apontadas + terceiros de evento + terceiros
// vinculados (#6590). A mídia (PI/Z3) ainda não entra — mostra o selo "dado não disponível". Detalhe de leitura:
// abre a composição de onde vem o custo real do job, sem mexer no cálculo da coluna Custo.
// custo_horas_estimado (#8068): parcela do custo das horas que NÃO veio do custo/hora gravado no apontamento,
// e sim da tarifa da equipe (fallback). Sem esse recorte, hora medida sem custo/hora próprio inflava a margem.
type JobFonte = { horas: number; custo_horas: number; custo_horas_estimado: number; custo_horas_tem_estimativa: boolean; terceiros_evento: number; terceiros_vinculados: number; custo_total: number }
// #6703: título a pagar do mês sem vínculo a job (candidato a "vincular ao job" no drawer). A P&M só LÊ o título da GE.
type NaoVincItem = { pagar_id: string; descricao: string | null; fornecedor_nome: string | null; numero_documento: string | null; valor: number; data_vencimento: string | null; status: string | null }
// erro cru da rpc fn_pm_job_custo_vincular → linguagem do usuário (RD-95 'f'). rateio_excede_titulo é tratado à parte (traz valores).
const ERRO_VINC: Record<string, string> = {
  sem_acesso: 'Sem acesso a esta empresa.',
  job_invalido: 'Escolha um job válido.',
  titulo_invalido: 'Título não encontrado.',
  valor_invalido: 'Informe um valor maior que zero.',
}

// onde se cadastra o custo da hora: tela Equipe do P&M (custo/hora por pessoa)
const ROTA_CUSTO_HORA = '/dashboard/pm/equipe'
// onde se enxergam os títulos a pagar do mês para ligar ao job (vínculo custo → job, #6590)
const ROTA_PAGAR = '/dashboard/financeiro/pagar'
const MESES_BR = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
// 'YYYY-MM-DD' → 'nov/2026' sem passar por Date (evita deslocamento de fuso no limite do mês)
const mesBR = (iso: string) => { const [y, m] = (iso || '').split('-'); const i = Number(m) - 1; return i >= 0 && i < 12 ? `${MESES_BR[i]}/${y}` : (iso || '') }
// 'YYYY-MM-DD' → 'DD/MM/AAAA' sem passar por Date (evita deslocamento de fuso no limite do dia)
const diaBR = (iso: string | null) => { const [y, m, d] = (iso || '').split('-'); return y && m && d ? `${d}/${m}/${y}` : '—' }

// Tela 108 · Projeção pelo ritmo (fn_pm_projecao_ritmo, #7294): pelo ritmo de horas apontadas,
// quando cada job em andamento deve terminar vs. o prazo. Só leitura.
type ProjSituacao = 'no_prazo' | 'risco' | 'vai_estourar' | 'sem_ritmo'
type ProjJob = {
  job_id: string; titulo: string; status: string; responsavel: string | null
  data_inicio: string | null; data_prazo: string | null; data_prevista: string | null
  dias_vs_prazo: number | null; horas_estimadas: number; estimativa_fonte: string
  horas_realizadas: number; horas_restantes: number; ritmo_dia: number | null
  progresso_pct: number | null; margem_pct: number | null; situacao: ProjSituacao; rota: string
}
type ProjResumo = {
  ok: boolean; gerado_em: string
  resumo: { total: number; vai_estourar: number; risco: number; no_prazo: number; sem_ritmo: number; por_tempo_padrao: number }
  jobs: ProjJob[]
}
// rótulo + tom de cada situação (tokens, sem hex cravado)
const PROJ_SIT: Record<ProjSituacao, { l: string; tom: string }> = {
  vai_estourar: { l: 'Vai estourar', tom: 'var(--ps-vermelho)' },
  risco: { l: 'Em risco', tom: 'var(--ps-amarelo)' },
  no_prazo: { l: 'No prazo', tom: 'var(--ps-verde)' },
  sem_ritmo: { l: 'Sem ritmo ainda', tom: 'var(--ps-texto-suave)' },
}

const DIMENSOES: { v: DimensaoMargem; l: string }[] = [
  { v: 'job', l: 'Job' }, { v: 'cliente', l: 'Cliente' }, { v: 'servico', l: 'Serviço' }, { v: 'fee', l: 'Fee' },
]
const SEM_GRUPO: Record<DimensaoMargem, string> = { job: '—', cliente: 'Sem cliente', servico: 'Sem serviço', fee: 'Fora de fee (avulso)' }

export default function MargemJobPage() {
  const { selInfo, companyIds } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)
  const [jobs, setJobs] = useState<Job[]>([]); const [ts, setTs] = useState<ApontamentoMargem[]>([]); const [clientes, setClientes] = useState<Cli[]>([])
  const [membros, setMembros] = useState<Membro[]>([])
  const [podeVer, setPodeVer] = useState(false)
  const [loading, setLoading] = useState(true)
  const [servicos, setServicos] = useState<Nome[]>([]); const [contratos, setContratos] = useState<Contrato[]>([])
  const [dim, setDim] = useState<DimensaoMargem>('job')
  // editor inline do custo/hora (só para quem vê salário): id da pessoa → texto digitado
  const [custoEdit, setCustoEdit] = useState<Record<string, string>>({})
  const [salvando, setSalvando] = useState(false)
  const [msgSalvar, setMsgSalvar] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null)
  const [custoFonte, setCustoFonte] = useState<CustoFonte | null>(null)
  // composição do custo medido por job (fn_pm_job_margem.jobs) e quais linhas estão com a composição aberta
  const [custoPorJob, setCustoPorJob] = useState<Record<string, JobFonte>>({})
  const [midiaMotivo, setMidiaMotivo] = useState<string>('aguardando PI autorizado (Z3)')
  const [abertos, setAbertos] = useState<Set<string>>(new Set())
  const alternar = useCallback((id: string) => setAbertos((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n }), [])
  // drawer "Vincular ao job": lista os títulos sem vínculo (fn_pm_custo_nao_vinculado_lista #6703) e vincula cada um ao job (#6590)
  const [vincAberto, setVincAberto] = useState(false)
  const [vincItens, setVincItens] = useState<NaoVincItem[] | null>(null)
  const [vincLoading, setVincLoading] = useState(false)
  const [vincJob, setVincJob] = useState<Record<string, string>>({})      // pagar_id → job escolhido
  const [vincValor, setVincValor] = useState<Record<string, string>>({})  // pagar_id → valor a vincular (texto mascarado)
  const [vincSalvando, setVincSalvando] = useState<string | null>(null)   // pagar_id em gravação
  const [vincMsg, setVincMsg] = useState<{ tipo: 'ok' | 'erro'; texto: string; id?: string } | null>(null)
  // Simulador de cenários (what-if) — tela 13, requisito "proteger a margem" (sem_cobertura no blueprint). Só leitura e
  // só no cliente: reusa os MESMOS números da margem (calcularMargem/RD-38), não grava nada. O usuário muda preço
  // (orçamento) e custo (contratação) e vê lucro, margem e o PREÇO MÍNIMO para bater a meta.
  const [simJobId, setSimJobId] = useState<string>('')
  const [simValor, setSimValor] = useState<string>('')
  const [simCusto, setSimCusto] = useState<string>('')
  const [simMeta, setSimMeta] = useState<string>('50')

  const carregar = useCallback(async () => {
    if (!empresa) { setLoading(false); return }
    setLoading(true)
    const [j, t, c, m, custos, sv, co, jm] = await Promise.all([
      supabase.from('agency_jobs').select('id, titulo, numero, valor_job, custo_estimado, status, cliente_id, servico_id, fee_id, contrato_id').eq('company_id', empresa).is('excluido_em', null).order('created_at', { ascending: false }).limit(1000), // RD-98 (exclusão rastreável): não mostra job soft-deleted. PostgREST corta em 1000: sem ordem, o job mais novo some quando a empresa passa disso
      supabase.rpc('fn_pm_job_custos', { p_company_id: empresa }), // agregado por job; ninguém lê custo/hora por pessoa direto (LGPD)
      supabase.from('agency_clientes').select('id, nome, nome_fantasia').eq('company_id', empresa),
      supabase.from('agency_equipe').select('id, nome').eq('company_id', empresa).eq('ativo', true).order('nome'),
      carregarCustosEquipe(supabase, empresa),
      supabase.from('agency_servico').select('id, nome').eq('company_id', empresa),
      supabase.from('agency_contratos').select('id, cliente_id, tipo, status').eq('company_id', empresa),
      supabase.rpc('fn_pm_job_margem', { p_company_id: empresa }), // #6625: custo do mês por fonte (não vinculado + mídia Z3)
    ])
    setServicos((sv.data ?? []) as Nome[]); setContratos((co.data ?? []) as Contrato[])
    const jmd = (jm.data ?? null) as (CustoFonte & { ok?: boolean; jobs?: (JobFonte & { job_id: string })[] }) | null
    setCustoFonte(jmd && jmd.ok !== false && jmd.nao_vinculado_mes ? jmd : null)
    // mapa job_id → composição medida (horas + terceiros). RD-38: só o que a função devolve; mídia fica como selo.
    const mapa: Record<string, JobFonte> = {}
    for (const r of (jmd?.jobs ?? [])) {
      mapa[r.job_id] = {
        horas: Number(r.horas) || 0, custo_horas: Number(r.custo_horas) || 0,
        custo_horas_estimado: Number(r.custo_horas_estimado) || 0,
        custo_horas_tem_estimativa: !!r.custo_horas_tem_estimativa,
        terceiros_evento: Number(r.terceiros_evento) || 0, terceiros_vinculados: Number(r.terceiros_vinculados) || 0,
        custo_total: Number(r.custo_total) || 0,
      }
    }
    setCustoPorJob(mapa)
    setMidiaMotivo(jmd?.midia?.motivo ?? 'aguardando PI autorizado (Z3)')
    setJobs((j.data ?? []) as Job[]); setTs(((t.data ?? []) as { job_id: string; horas: number; tem_custo: boolean; custo_total: number }[]).map((r) => ({ job_id: r.job_id, horas: Number(r.horas), tem_custo: r.tem_custo, custo_total: Number(r.custo_total) })) as ApontamentoMargem[]); setClientes((c.data ?? []) as Cli[])
    setPodeVer(custos.podeVer)
    setMembros(((m.data ?? []) as { id: string; nome: string }[]).map((x) => ({ ...x, custo_hora: custos.custos.get(x.id) ?? null })))
    setLoading(false)
  }, [empresa])

  useEffect(() => { void carregar() }, [carregar])

  // Tela 108 · Projeção pelo ritmo: carrega à parte (bloco só leitura, independente da margem)
  const [proj, setProj] = useState<ProjResumo | null>(null)
  useEffect(() => {
    if (!empresa) { setProj(null); return }
    let vivo = true
    void (async () => {
      const { data, error } = await supabase.rpc('fn_pm_projecao_ritmo', { p_company_id: empresa })
      if (!vivo) return
      const d = data as ProjResumo | null
      setProj(error || !d || d.ok === false ? null : d)
    })()
    return () => { vivo = false }
  }, [empresa])
  const projJobs = useMemo(() => (proj?.jobs ?? []).slice(0, 15), [proj])

  const nomeCli = (id: string | null) => { const c = clientes.find((x) => x.id === id); return c ? (c.nome_fantasia ?? c.nome) : '—' }
  // MARGEM COMPLETA: além das horas (ts = fn_pm_job_custos), soma os TERCEIROS por job (evento + vinculados, de
  // fn_pm_job_margem.jobs). Injeta o terceiro como um apontamento de custo (horas 0, tem_custo=true) para a regra pura
  // (margem.ts) somá-lo sem alterar a lógica compartilhada — e NÃO redobra as horas (só a parcela de terceiros entra).
  // As horas seguem a régua estrita de fn_pm_job_custos (apontamento de baixa confiança não entra no custo).
  const tsComTerceiros = useMemo<ApontamentoMargem[]>(() => {
    const extra: ApontamentoMargem[] = []
    for (const [jobId, cf] of Object.entries(custoPorJob)) {
      const terceiros = (cf.terceiros_evento || 0) + (cf.terceiros_vinculados || 0)
      if (terceiros > 0) extra.push({ job_id: jobId, horas: 0, custo_total: terceiros, tem_custo: true })
    }
    return extra.length ? [...ts, ...extra] : ts
  }, [ts, custoPorJob])
  const linhas = useMemo(() => jobs.map((j) => {
    const m = calcularMargem(j, tsComTerceiros)
    const tom = m.margem == null ? TEXTM : m.margem >= 50 ? VERDE : m.margem >= 25 ? AMBAR : VERMELHO
    return { j, ...m, tom }
  }).sort((a, b) => (a.margem ?? -1e9) - (b.margem ?? -1e9)), [jobs, tsComTerceiros])

  const tot = useMemo(() => totaisMargem(linhas), [linhas])
  // fee = contrato do job (fee_id; job antigo só tem contrato_id)
  const chaveDe = (j: Job): string | null => dim === 'cliente' ? j.cliente_id : dim === 'servico' ? j.servico_id : (j.fee_id ?? j.contrato_id)
  const nomeGrupo = (id: string | null): string => {
    if (!id) return SEM_GRUPO[dim]
    if (dim === 'cliente') return nomeCli(id)
    if (dim === 'servico') return servicos.find((x) => x.id === id)?.nome ?? 'Serviço'
    const c = contratos.find((x) => x.id === id)
    return c ? `${nomeCli(c.cliente_id)} · ${c.tipo === 'projeto' ? 'projeto' : 'fee'}${c.status && c.status !== 'ativo' ? ` (${c.status})` : ''}` : 'Fee'
  }
  const grupos = useMemo(() => dim === 'job' ? [] : agruparMargem(linhas.map((l) => ({ chave: chaveDe(l.j), linha: l }))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [linhas, dim])
  // quem está sem custo/hora é dado por pessoa: só aparece para quem vê salário
  const semCustoHoraMembros = useMemo(() => podeVer ? membros.filter((m) => !(Number(m.custo_hora ?? 0) > 0)) : [], [podeVer, membros])
  const semCustoHora = semCustoHoraMembros.map((m) => m.nome)

  // Simulador: só jobs com custo apurado (situacao 'ok') e valor > 0 — é sobre eles que o "e se?" faz sentido.
  const simJobs = useMemo(() => linhas.filter((l) => l.situacao === 'ok' && (l.valor ?? 0) > 0), [linhas])
  // job em foco: o escolhido, ou o primeiro da lista (ordenada por menor margem → o mais em risco aparece primeiro)
  const simAtual = useMemo(() => simJobs.find((l) => l.j.id === simJobId) ?? simJobs[0] ?? null, [simJobs, simJobId])
  // ao trocar de job, recarrega os campos com o valor e o custo ATUAIS do job (ponto de partida do cenário)
  useEffect(() => {
    if (!simAtual) return
    setSimValor(brl(simAtual.valor ?? 0))
    setSimCusto(brl(simAtual.custo ?? 0))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [simAtual?.j.id])
  // cenário calculado no cliente (mesma conta da margem: lucro = valor − custo; margem = lucro dividido pelo valor).
  const sim = useMemo(() => {
    if (!simAtual) return null
    const v = parseNumBR(simValor) ?? (simAtual.valor ?? 0)
    const c = parseNumBR(simCusto) ?? (simAtual.custo ?? 0)
    const meta = Math.max(0, Math.min(99, parseNumBR(simMeta) ?? 50))
    const lucro = v - c
    const margem = v > 0 ? (lucro / v) * 100 : null
    // preço mínimo para a meta MANTENDO o custo: V tal que (V−c)/V = meta  →  V = c / (1 − meta)
    const precoMin = meta < 100 ? c / (1 - meta / 100) : null
    // alternativa pela contratação: custo máximo para a meta MANTENDO o preço: c = v × (1 − meta)
    const custoMax = v * (1 - meta / 100)
    const atendeMeta = margem != null && margem >= meta
    return { v, c, meta, lucro, margem, precoMin, custoMax, atendeMeta, baseMargem: simAtual.margem ?? null }
  }, [simAtual, simValor, simCusto, simMeta])
  const reiniciarSim = useCallback(() => {
    if (!simAtual) return
    setSimValor(brl(simAtual.valor ?? 0)); setSimCusto(brl(simAtual.custo ?? 0)); setSimMeta('50')
  }, [simAtual])
  // F13 (auditoria P&M 02/12): no simulador, o custo pré-preenchido do job (ex.: R$ 7.080 num carrossel de R$ 151)
  // parecia um erro. Ele é o CUSTO MEDIDO: horas apontadas × custo/hora (+ terceiros), da MESMA fonte que a coluna
  // Custo (fn_pm_job_custos). Esta composição explica a origem na tela — sem mexer no cálculo.
  const simComposicao = useMemo(() => {
    if (!simAtual) return null
    const ap = ts.find((x) => x.job_id === simAtual.j.id)
    const cf = custoPorJob[simAtual.j.id]
    const horas = ap?.horas ?? 0
    const custoHoras = ap?.custo_total ?? 0
    const terceiros = cf ? (cf.terceiros_evento + cf.terceiros_vinculados) : 0
    return { horas, custoHoras, terceiros }
  }, [simAtual, ts, custoPorJob])

  // grava o custo/hora inline pelo MESMO caminho da tela Equipe (RLS por empresa; direito de UPDATE da coluna é de quem
  // vê salário). A leitura do valor continua só pela função protegida — aqui só gravamos o que o usuário digitou.
  const salvarCustos = useCallback(async () => {
    if (!empresa) return
    const alvos = Object.entries(custoEdit)
      .map(([id, v]) => ({ id, v: v.trim() === '' ? NaN : (parseNumBR(v) ?? NaN) })) // aceita vírgula e milhar BR (#5660)
      .filter((x) => Number.isFinite(x.v) && x.v > 0)
    if (alvos.length === 0) { setMsgSalvar({ tipo: 'erro', texto: 'Informe um custo/hora maior que zero em pelo menos uma pessoa.' }); return }
    setSalvando(true); setMsgSalvar(null)
    try {
      for (const a of alvos) {
        const { error } = await supabase.from('agency_equipe').update({ custo_hora: a.v }).eq('id', a.id).eq('company_id', empresa)
        if (error) throw error
      }
      setMsgSalvar({ tipo: 'ok', texto: alvos.length === 1 ? 'Custo/hora salvo. Margem recalculada.' : `${alvos.length} custos/hora salvos. Margem recalculada.` })
      setCustoEdit({})
      await carregar()
    } catch (e) {
      setMsgSalvar({ tipo: 'erro', texto: erroAmigavel(e, 'Não foi possível salvar o custo/hora. Tente de novo.') })
    } finally {
      setSalvando(false)
    }
  }, [empresa, custoEdit, carregar])

  // carrega a lista de títulos sem vínculo (mesma régua/condição do nao_vinculado_mes de fn_pm_job_margem).
  // RD-38 honesto: a função ainda pode não estar em produção → lista vazia com estado-vazio explicativo, nunca erro cru.
  const recarregarNaoVinc = useCallback(async () => {
    if (!empresa) return
    setVincLoading(true)
    const { data, error } = await supabase.rpc('fn_pm_custo_nao_vinculado_lista', { p_company_id: empresa })
    const d = (data ?? null) as { ok?: boolean; itens?: NaoVincItem[] } | null
    if (error || !d || d.ok === false) { setVincItens([]) }
    else {
      const itens = (d.itens ?? []).map((r) => ({ ...r, valor: Number(r.valor) || 0 }))
      setVincItens(itens)
      // valor padrão = valor cheio do título (rateio total); o usuário pode baixar para ratear só parte
      setVincValor((prev) => { const n = { ...prev }; for (const it of itens) if (n[it.pagar_id] === undefined) n[it.pagar_id] = brl(it.valor); return n })
    }
    setVincLoading(false)
  }, [empresa])

  const abrirVincular = useCallback(() => { setVincAberto(true); setVincMsg(null); void recarregarNaoVinc() }, [recarregarNaoVinc])

  const vincular = useCallback(async (it: NaoVincItem) => {
    if (!empresa) return
    const jobId = vincJob[it.pagar_id]
    if (!jobId) { setVincMsg({ tipo: 'erro', texto: 'Escolha o job deste título.', id: it.pagar_id }); return }
    const txt = vincValor[it.pagar_id]
    const valor = txt && txt.trim() !== '' ? (parseNumBR(txt) ?? NaN) : it.valor // aceita "R$ 3.200,00" (parseNumBR, #5660/#6874)
    if (!Number.isFinite(valor) || valor <= 0) { setVincMsg({ tipo: 'erro', texto: 'Informe um valor maior que zero.', id: it.pagar_id }); return }
    setVincSalvando(it.pagar_id); setVincMsg(null)
    try {
      const { data, error } = await supabase.rpc('fn_pm_job_custo_vincular', { p_company_id: empresa, p_job_id: jobId, p_pagar_id: it.pagar_id, p_valor_rateado: valor })
      if (error) throw error
      const d = (data ?? null) as { ok?: boolean; erro?: string; titulo?: number; ja_rateado?: number } | null
      if (!d || d.ok === false) {
        const texto = d?.erro === 'rateio_excede_titulo'
          ? `O rateio ultrapassa o valor do título (${brl(Number(d.titulo) || 0)}). Já vinculado a outros jobs: ${brl(Number(d.ja_rateado) || 0)}.`
          : (ERRO_VINC[d?.erro ?? ''] ?? 'Não foi possível vincular este título.')
        setVincMsg({ tipo: 'erro', texto, id: it.pagar_id }); return
      }
      // sucesso: o título sai da lista e a margem recarrega (entra em "Terceiros vinculados" do job)
      setVincItens((prev) => (prev ?? []).filter((x) => x.pagar_id !== it.pagar_id))
      setVincMsg({ tipo: 'ok', texto: 'Título vinculado — já entra no custo do job.' })
      await carregar()
    } catch (e) {
      setVincMsg({ tipo: 'erro', texto: erroAmigavel(e, 'Não foi possível vincular este título. Tente de novo.'), id: it.pagar_id })
    } finally {
      setVincSalvando(null)
    }
  }, [empresa, vincJob, vincValor, carregar])

  if (!empresa) {
    return (
      <PaginaPremium titulo="Margem por Job" subtitulo="Valor − custo das horas apontadas." ajudaChave="pm.margem.tela">
        <EstadoVazio titulo="Selecione uma empresa" descricao="Escolha uma empresa no topo para ver a margem dos jobs." />
      </PaginaPremium>
    )
  }

  return (
    <PaginaPremium
      titulo="Margem por Job"
      subtitulo="Valor − custo (horas apontadas × custo/hora). Custo estimado quando não há apontamento."
      ajudaChave="pm.margem.tela"
    >
      {(tot.semCustoHora > 0 || semCustoHora.length > 0) && (
        <div data-testid="margem-aviso-custo-hora" style={{ background: 'color-mix(in srgb, var(--ps-destaque) 10%, transparent)', border: '1px solid var(--ps-destaque)', borderRadius: 'var(--ps-raio-cartao)', padding: '12px 14px', marginBottom: 'var(--ps-space-3)', fontSize: 'var(--ps-fs-sm)' }}>
          <div className="inline-flex items-center"><b>Cadastre o custo da hora da equipe.</b><AjudaCampo chave="pm.equipe.custo_hora" /></div>{' '}
          {tot.semCustoHora > 0
            ? <>Há {tot.semCustoHora === 1 ? '1 job com horas apontadas' : `${tot.semCustoHora} jobs com horas apontadas`} por quem não tem custo/hora — sem isso o lucro sairia igual ao valor do job.</>
            : <>Sem custo/hora, as horas apontadas por essas pessoas não entram no custo do job.</>}

          {/* editor inline: quem vê salário informa o custo/hora de cada pessoa sem sair da tela (auditoria 31/10) */}
          {podeVer && semCustoHoraMembros.length > 0 ? (
            <div data-testid="margem-custo-inline" style={{ marginTop: 10, background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo)', padding: '10px 12px' }}>
              <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginBottom: 8 }}>Informe o custo/hora de cada pessoa sem custo cadastrado:</div>
              <div className="flex flex-col" style={{ gap: 8 }}>
                {semCustoHoraMembros.map((m) => (
                  <label key={m.id} className="flex items-center flex-wrap" style={{ gap: 8 }}>
                    <span className="inline-flex items-center" style={{ flex: '1 1 160px', minWidth: 140, fontWeight: 600 }}>{m.nome}<AjudaCampo chave="pm.equipe.custo_hora" /></span>
                    <span className="inline-flex items-center" style={{ gap: 4 }}>
                      {/* #6874 · máscara R$ ao digitar; parseNumBR já aceita "R$ 12,50" no salvar */}
                      <CampoMoeda
                        testId={`margem-custo-input-${m.id}`}
                        value={custoEdit[m.id] ?? ''}
                        onChange={(mascarado) => setCustoEdit((prev) => ({ ...prev, [m.id]: mascarado }))}
                        placeholder="R$ 0,00"
                        style={{ width: 120, minHeight: 40, border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo)', padding: '6px 10px', fontSize: 'var(--ps-fs-sm)' }}
                      />
                      <span style={{ color: TEXTM, fontSize: 'var(--ps-fs-xs)' }}>/h</span>
                    </span>
                  </label>
                ))}
              </div>
              <div className="flex items-center flex-wrap" style={{ gap: 'var(--ps-space-3)', marginTop: 10 }}>
                <button type="button" onClick={() => void salvarCustos()} disabled={salvando} data-testid="margem-custo-salvar"
                  style={{ background: 'var(--ps-estrutura)', color: 'var(--ps-contraste, var(--ps-fundo))', border: 'none', borderRadius: 'var(--ps-raio-botao)', padding: '8px 16px', fontWeight: 700, fontSize: 'var(--ps-fs-sm)', cursor: salvando ? 'default' : 'pointer', opacity: salvando ? 0.6 : 1, minHeight: 40 }}>
                  {salvando ? 'Salvando…' : 'Salvar custo/hora'}
                </button>
                <a href={ROTA_CUSTO_HORA} data-testid="margem-cadastrar-custo-hora" style={{ color: 'var(--ps-texto)', fontWeight: 700, fontSize: 'var(--ps-fs-xs)', textDecoration: 'underline' }}>
                  Abrir a tela Equipe →
                </a>
                {msgSalvar && <span data-testid="margem-custo-msg" style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 600, color: msgSalvar.tipo === 'ok' ? VERDE : VERMELHO }}>{msgSalvar.texto}</span>}
              </div>
            </div>
          ) : (
            <>
              {semCustoHora.length > 0 && <div style={{ color: TEXTM, marginTop: 4 }}>Sem custo/hora: {semCustoHora.join(', ')}.</div>}
              <div style={{ marginTop: 8 }}>
                <a href={ROTA_CUSTO_HORA} data-testid="margem-cadastrar-custo-hora" style={{ display: 'inline-block', background: 'var(--ps-estrutura)', color: 'var(--ps-contraste, var(--ps-fundo))', borderRadius: 'var(--ps-raio-botao)', padding: '6px 12px', fontWeight: 700, textDecoration: 'none' }}>
                  Cadastrar custo da hora →
                </a>
                <span style={{ color: TEXTM, marginLeft: 8, fontSize: 'var(--ps-fs-xs)' }}>Tela Equipe: em cada pessoa, campo &quot;Custo/hora (R$)&quot;.</span>
              </div>
            </>
          )}
        </div>
      )}

      <FaixaKpi
        itens={[
          { rotulo: 'Valor total', valor: brl(tot.valor), ajudaChave: 'pm.margem.kpi_valor' },
          { rotulo: 'Custo total', valor: brl(tot.custo), ajudaChave: 'pm.margem.kpi_custo' },
          { rotulo: 'Lucro', valor: <span style={{ color: tot.lucro >= 0 ? VERDE : VERMELHO }}>{brl(tot.lucro)}</span>, ajudaChave: 'pm.margem.kpi_lucro' },
          { rotulo: 'Margem geral', valor: <span style={{ color: tot.margem >= 50 ? VERDE : tot.margem >= 25 ? AMBAR : VERMELHO }}>{`${tot.margem.toFixed(1)}%`}</span>, ajudaChave: 'pm.margem.kpi_margem' },
        ]}
      />
      {(tot.semCustoHora + tot.semCusto) > 0 && (
        <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginBottom: 6 }} data-testid="margem-fora-do-total">
          {tot.semCustoHora + tot.semCusto} job(s) sem custo completo não entram no lucro nem na margem acima.
        </div>
      )}
      {/* legenda: distingue a margem apurada (custo real) da estimada (custo previsto, ainda sem apontamento) */}
      <div className="inline-flex items-center flex-wrap" style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginBottom: 'var(--ps-space-3)', gap: 14 }} data-testid="margem-legenda">
        <span className="inline-flex items-center"><span style={{ color: VERDE, fontWeight: 700, marginRight: 4 }}>●</span>margem apurada (custo real)</span>
        <span className="inline-flex items-center"><span style={{ color: AMBAR, fontWeight: 700, marginRight: 4 }}>◍</span>estimada (custo previsto, sem apontamento)<AjudaCampo chave="pm.margem.col_custo" /></span>
      </div>

      {/* Custo do mês por fonte (fn_pm_job_margem #6625): o que falta vincular + a mídia que aguarda a Z3 (RD-38).
          Painel só de leitura, aditivo à margem acima — não altera o cálculo da tabela. */}
      {custoFonte && (
        <div data-testid="margem-custo-fonte" className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(240px,1fr))', gap: 'var(--ps-space-2)', marginBottom: 'var(--ps-space-3)' }}>
          <div style={{ background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-cartao)', padding: '12px 14px' }}>
            <div className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 0.5, color: TEXTM, fontWeight: 700 }}>
              Custo de terceiros não vinculado no mês<AjudaCampo chave="pm.margem.nao_vinculado" />
            </div>
            {custoFonte.nao_vinculado_mes.n > 0 ? (
              <>
                <div style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, color: 'var(--ps-texto)', marginTop: 2 }} data-testid="margem-nao-vinculado-valor">{brl(custoFonte.nao_vinculado_mes.valor)}</div>
                <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 2 }}>
                  {custoFonte.nao_vinculado_mes.n} {custoFonte.nao_vinculado_mes.n === 1 ? 'título' : 'títulos'} de {mesBR(custoFonte.nao_vinculado_mes.periodo.ini)} ainda sem job — fora da margem até vincular.
                </div>
                <div className="flex items-center flex-wrap" style={{ gap: 'var(--ps-space-2)', marginTop: 8 }}>
                  <button type="button" onClick={abrirVincular} data-testid="margem-vincular-abrir"
                    style={{ background: 'var(--ps-estrutura)', color: 'var(--ps-contraste, var(--ps-fundo))', border: 'none', borderRadius: 'var(--ps-raio-botao)', padding: '6px 14px', fontWeight: 700, fontSize: 'var(--ps-fs-xs)', cursor: 'pointer', minHeight: 36 }}>
                    Vincular ao job
                  </button>
                  <a href={ROTA_PAGAR} data-testid="margem-nao-vinculado-link" style={{ color: 'var(--ps-texto)', fontWeight: 700, fontSize: 'var(--ps-fs-xs)', textDecoration: 'underline' }}>
                    Ver títulos a pagar →
                  </a>
                </div>
              </>
            ) : (
              <div style={{ fontSize: 'var(--ps-fs-sm)', color: VERDE, fontWeight: 600, marginTop: 6 }} data-testid="margem-nao-vinculado-zero">Tudo vinculado: nenhum título de {mesBR(custoFonte.nao_vinculado_mes.periodo.ini)} ficou fora da margem.</div>
            )}
          </div>
          <div style={{ background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-cartao)', padding: '12px 14px' }}>
            <div className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 0.5, color: TEXTM, fontWeight: 700 }}>
              Custo de mídia (PI)<AjudaCampo chave="pm.margem.midia" />
            </div>
            {custoFonte.midia.disponivel ? (
              <div style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, marginTop: 6 }}>Incluído no custo do job.</div>
            ) : (
              <div data-testid="margem-midia-selo" style={{ marginTop: 6 }}>
                <span style={{ display: 'inline-block', border: '1px solid var(--ps-amarelo)', color: AMBAR, borderRadius: 999, padding: '3px 10px', fontSize: 'var(--ps-fs-xs)', fontWeight: 700 }}>
                  Dado ainda não disponível
                </span>
                <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 6 }}>{custoFonte.midia.motivo}. Não estimado e não zerado: entra na margem quando o PI autorizado passar a gerar o custo.</div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Simulador de cenários (what-if) — tela 13 · "proteger a margem". Só leitura/cliente (RD-38): não grava nada,
          usa o valor e o custo apurados do job. Mostra lucro, margem e o preço mínimo (ou custo máximo) para a meta. */}
      {!loading && simJobs.length > 0 && sim && simAtual && (
        <section data-testid="margem-simulador" style={{ background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-cartao)', padding: '14px 16px', marginBottom: 'var(--ps-space-3)' }}>
          <div className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 0.5, color: TEXTM, fontWeight: 700, marginBottom: 2 }}>
            Simulador de cenários (e se?)<AjudaCampo chave="pm.margem.sim_tela" />
          </div>
          <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginBottom: 10 }}>
            Teste preço (orçamento) e custo (contratação) sem alterar nada: veja o lucro, a margem e o preço mínimo para proteger a meta.
          </div>
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px,1fr))', gap: 'var(--ps-space-2)', marginBottom: 'var(--ps-space-2)' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: 'var(--ps-texto)' }}>Job<AjudaCampo chave="pm.margem.col_job" /></span>
              <select data-testid="margem-sim-job" value={simAtual.j.id} onChange={(e) => setSimJobId(e.target.value)}
                style={{ minHeight: 40, border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo)', padding: '6px 10px', fontSize: 'var(--ps-fs-sm)', background: 'var(--ps-superficie)', color: 'var(--ps-texto)' }}>
                {simJobs.map((l) => <option key={l.j.id} value={l.j.id}>{l.j.numero ? `${l.j.numero} · ` : ''}{l.j.titulo}</option>)}
              </select>
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: 'var(--ps-texto)' }}>Preço (orçamento)<AjudaCampo chave="pm.margem.col_valor" /></span>
              <CampoMoeda testId="margem-sim-valor" value={simValor} onChange={setSimValor} placeholder="R$ 0,00"
                style={{ minHeight: 40, border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo)', padding: '6px 10px', fontSize: 'var(--ps-fs-sm)', width: '100%' }} />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: 'var(--ps-texto)' }}>Custo (contratação)<AjudaCampo chave="pm.margem.col_custo" /></span>
              <CampoMoeda testId="margem-sim-custo" value={simCusto} onChange={setSimCusto} placeholder="R$ 0,00"
                style={{ minHeight: 40, border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo)', padding: '6px 10px', fontSize: 'var(--ps-fs-sm)', width: '100%' }} />
              {simComposicao && (simComposicao.horas > 0 || simComposicao.terceiros > 0) && (
                <span data-testid="margem-sim-custo-origem" style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>
                  Custo medido do job: {simComposicao.horas.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}h apontadas ({brl(simComposicao.custoHoras)})
                  {simComposicao.terceiros > 0 ? ` + terceiros ${brl(simComposicao.terceiros)}` : ''}.
                </span>
              )}
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: 'var(--ps-texto)' }}>Meta de margem (%)<AjudaCampo chave="pm.margem.sim_meta" /></span>
              <input data-testid="margem-sim-meta" type="number" inputMode="decimal" min={0} max={99} value={simMeta} onChange={(e) => setSimMeta(e.target.value)}
                style={{ minHeight: 40, border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo)', padding: '6px 10px', fontSize: 'var(--ps-fs-sm)', background: 'var(--ps-superficie)', color: 'var(--ps-texto)' }} />
            </label>
          </div>
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(160px,1fr))', gap: 'var(--ps-space-2)' }}>
            <div style={{ border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo)', padding: '8px 10px' }}>
              <div className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>Lucro simulado<AjudaCampo chave="pm.margem.kpi_lucro" /></div>
              <div data-testid="margem-sim-lucro" style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, color: sim.lucro >= 0 ? VERDE : VERMELHO, marginTop: 2 }}>{brl(sim.lucro)}</div>
            </div>
            <div style={{ border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo)', padding: '8px 10px' }}>
              <div className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>Margem simulada<AjudaCampo chave="pm.margem.kpi_margem" /></div>
              <div data-testid="margem-sim-margem" style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, marginTop: 2, color: sim.atendeMeta ? VERDE : (sim.margem != null && sim.margem >= sim.meta - 10 ? AMBAR : VERMELHO) }}>
                ● {sim.margem == null ? '—' : fmtMargem(sim.margem)}
              </div>
              {sim.baseMargem != null && <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 2 }}>hoje: {fmtMargem(sim.baseMargem)}</div>}
            </div>
            <div style={{ border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo)', padding: '8px 10px' }}>
              <div className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>Preço mínimo p/ a meta<AjudaCampo chave="pm.margem.sim_preco_min" /></div>
              <div data-testid="margem-sim-preco-min" style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, color: 'var(--ps-texto)', marginTop: 2 }}>{sim.precoMin == null ? '—' : brl(sim.precoMin)}</div>
            </div>
          </div>
          <div data-testid="margem-sim-veredito" style={{ fontSize: 'var(--ps-fs-sm)', marginTop: 10, color: sim.atendeMeta ? VERDE : 'var(--ps-texto)', fontWeight: sim.atendeMeta ? 700 : 400 }}>
            {sim.atendeMeta
              ? `Este cenário protege a meta de ${sim.meta.toFixed(0)}%.`
              : <>Para bater {sim.meta.toFixed(0)}%: cobre ao menos <b>{sim.precoMin == null ? '—' : brl(sim.precoMin)}</b> (hoje {brl(sim.v)}), ou segure o custo em até <b>{brl(sim.custoMax)}</b> (hoje {brl(sim.c)}).</>}
          </div>
          <div style={{ marginTop: 10 }}>
            <button type="button" onClick={reiniciarSim} data-testid="margem-sim-reiniciar"
              style={{ border: '1px solid var(--ps-borda)', background: 'var(--ps-superficie)', color: 'var(--ps-texto)', borderRadius: 'var(--ps-raio-botao)', padding: '6px 14px', fontWeight: 700, fontSize: 'var(--ps-fs-xs)', cursor: 'pointer', minHeight: 36 }}>
              Voltar ao atual
            </button>
          </div>
        </section>
      )}

      {/* Tela 108 · Projeção pelo ritmo: quando cada job em andamento deve terminar, pelo ritmo de horas, vs. o prazo */}
      <section data-testid="margem-projecao" style={{ background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-cartao)', padding: '14px 16px', marginBottom: 'var(--ps-space-3)' }}>
        <div className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 0.5, color: TEXTM, fontWeight: 700, marginBottom: 2 }}>
          Projeção pelo ritmo<AjudaCampo chave="pm.margem.proj_tela" />
        </div>
        <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginBottom: 10 }}>
          Pelo ritmo de horas apontadas, quando cada job em andamento deve terminar — antes de aceitar mais trabalho.
        </div>
        {!proj || proj.resumo.total === 0 ? (
          <EstadoVazio titulo="Nada a projetar ainda" descricao="Projeta os jobs em andamento que têm prazo e estimativa de horas (informada ou aprendida do serviço). Quando houver, a previsão de término aparece aqui." />
        ) : (<>
          <div className="flex items-center flex-wrap" style={{ gap: 'var(--ps-space-2)', marginBottom: 10 }} data-testid="margem-proj-resumo">
            {([['vai_estourar', proj.resumo.vai_estourar], ['risco', proj.resumo.risco], ['no_prazo', proj.resumo.no_prazo], ['sem_ritmo', proj.resumo.sem_ritmo]] as [ProjSituacao, number][])
              .filter(([, n]) => n > 0)
              .map(([s, n]) => (
                <span key={s} className="inline-flex items-center" style={{ border: `1px solid ${PROJ_SIT[s].tom}`, color: PROJ_SIT[s].tom, borderRadius: 999, padding: '3px 10px', fontSize: 'var(--ps-fs-xs)', fontWeight: 700 }}>
                  {n} {PROJ_SIT[s].l}
                </span>
              ))}
          </div>
          <div style={{ overflowX: 'auto', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo)' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--ps-fs-sm)', minWidth: 620 }}>
              <thead style={{ background: 'var(--ps-fundo)' }}><tr>
                <Th chave="pm.margem.col_job">Job</Th>
                <Th chave="pm.margem.proj_prazo">Prazo</Th>
                <Th chave="pm.margem.proj_prevista">Previsão</Th>
                <Th chave="pm.margem.proj_progresso">Progresso</Th>
                <Th chave="pm.margem.proj_ritmo">Ritmo</Th>
                <Th chave="pm.margem.proj_situacao">Situação</Th>
              </tr></thead>
              <tbody>
                {projJobs.map((p) => {
                  const sit = PROJ_SIT[p.situacao]
                  const atraso = p.dias_vs_prazo != null && p.dias_vs_prazo > 0
                  return (
                    <tr key={p.job_id} style={{ borderTop: '1px solid var(--ps-borda)' }} data-testid={`margem-proj-${p.job_id}`}>
                      <Td><b>{p.titulo}</b>{p.responsavel && <span style={{ color: TEXTM }}> · {p.responsavel}</span>}</Td>
                      <Td style={{ color: TEXTM }}>{diaBR(p.data_prazo)}</Td>
                      <Td style={{ fontWeight: 600, color: atraso ? VERMELHO : 'var(--ps-texto)' }}>{p.data_prevista ? diaBR(p.data_prevista) : '—'}</Td>
                      <Td style={{ color: TEXTM }}>{p.progresso_pct != null ? `${p.progresso_pct}%` : '—'}<span style={{ fontSize: 'var(--ps-fs-xs)' }}> · {p.horas_realizadas}/{p.horas_estimadas}h</span></Td>
                      <Td style={{ color: TEXTM }}>{p.ritmo_dia != null && p.ritmo_dia > 0 ? `${p.ritmo_dia}h/dia` : '—'}</Td>
                      <Td><span style={{ fontWeight: 700, color: sit.tom }}>● {sit.l}</span>{p.dias_vs_prazo != null && p.dias_vs_prazo !== 0 && <span style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}> ({atraso ? `+${p.dias_vs_prazo}` : p.dias_vs_prazo}d)</span>}</Td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {proj.resumo.total > projJobs.length && (
            <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 8 }}>Mostrando os {projJobs.length} jobs mais críticos de {proj.resumo.total}. Abra o Painel de Jobs para ver todos.</div>
          )}
        </>)}
      </section>

      <div className="flex items-center flex-wrap" style={{ gap: 'var(--ps-space-2)', marginBottom: 'var(--ps-space-3)' }} data-testid="margem-ver-por">
        <span className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, fontWeight: 700 }}>Ver margem por<AjudaCampo chave="pm.margem.ver_por" /></span>
        {DIMENSOES.map((d) => {
          const ativo = dim === d.v
          return (
            <button key={d.v} type="button" onClick={() => setDim(d.v)} data-testid={`margem-dim-${d.v}`} aria-pressed={ativo}
              style={{ border: `1px solid ${ativo ? 'var(--ps-estrutura)' : 'var(--ps-borda)'}`, background: ativo ? 'var(--ps-estrutura)' : 'var(--ps-superficie)', color: ativo ? 'var(--ps-contraste, var(--ps-fundo))' : 'var(--ps-texto)', borderRadius: 999, padding: '6px 14px', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, cursor: 'pointer', minHeight: 36 }}>
              {d.l}
            </button>
          )
        })}
      </div>

      {loading ? <div style={{ padding: 'var(--ps-space-6)', textAlign: 'center', color: TEXTM }}>Carregando…</div>
        : linhas.length === 0 ? <EstadoVazio titulo="Sem jobs ainda" descricao="Quando houver jobs com valor e custo, a margem de cada um aparece aqui." />
        : dim !== 'job' ? (
          <div style={{ overflowX: 'auto', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-cartao)', background: 'var(--ps-superficie)' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--ps-fs-sm)', minWidth: 620 }}>
              <thead style={{ background: 'var(--ps-fundo)' }}><tr><Th chave="pm.margem.col_dimensao">{DIMENSOES.find((d) => d.v === dim)?.l}</Th><Th chave="pm.margem.col_jobs">Jobs</Th><Th chave="pm.margem.col_valor">Valor</Th><Th chave="pm.margem.col_custo">Custo</Th><Th chave="pm.margem.col_lucro">Lucro</Th><Th chave="pm.margem.grupo">Margem</Th></tr></thead>
              <tbody>
                {grupos.map((g) => {
                  const tom = g.margem == null ? TEXTM : g.margem >= 50 ? VERDE : g.margem >= 25 ? AMBAR : VERMELHO
                  return (
                    <tr key={g.chave ?? 'sem'} style={{ borderTop: '1px solid var(--ps-borda)' }} data-testid={`margem-grupo-${g.chave ?? 'sem'}`}>
                      <Td><b>{nomeGrupo(g.chave)}</b></Td>
                      <Td style={{ color: TEXTM }}>{g.jobs}{g.pendentes > 0 && <span style={{ fontSize: 'var(--ps-fs-xs)', color: AMBAR }}> · {g.pendentes} sem custo</span>}</Td>
                      {g.margem == null ? (
                        <Td colSpan={4} style={{ color: TEXTM }}>Sem custo lançado nos jobs deste grupo</Td>
                      ) : (<>
                        <Td>{brl(g.valor)}</Td>
                        <Td>{brl(g.custo)}</Td>
                        <Td style={{ color: g.lucro >= 0 ? VERDE : VERMELHO, fontWeight: 700 }}>{brl(g.lucro)}</Td>
                        <Td><span style={{ fontWeight: 700, color: tom }}>● {fmtMargem(g.margem)}</span></Td>
                      </>)}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div style={{ overflowX: 'auto', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-cartao)', background: 'var(--ps-superficie)' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--ps-fs-sm)', minWidth: 620 }}>
              <thead style={{ background: 'var(--ps-fundo)' }}><tr><Th chave="pm.margem.col_job">Job</Th><Th chave="pm.margem.col_cliente">Cliente</Th><Th chave="pm.margem.col_valor">Valor</Th><Th chave="pm.margem.col_custo">Custo</Th><Th chave="pm.margem.col_lucro">Lucro</Th><Th chave="pm.margem.grupo">Margem</Th></tr></thead>
              <tbody>
                {linhas.map((l) => {
                  const cf = custoPorJob[l.j.id]
                  // composição só quando a função mediu alguma fonte de custo real desse job (horas ou terceiros)
                  const temComp = !!cf && (cf.custo_horas > 0 || cf.terceiros_evento > 0 || cf.terceiros_vinculados > 0)
                  const aberto = abertos.has(l.j.id)
                  return (
                  <Fragment key={l.j.id}>
                  <tr style={{ borderTop: '1px solid var(--ps-borda)' }} data-testid={`margem-job-${l.j.id}`}>
                    <Td><b>{l.j.titulo}</b></Td>
                    <Td style={{ color: TEXTM }}>{nomeCli(l.j.cliente_id)}</Td>
                    <Td>{brl(l.valor)}</Td>
                    {l.situacao === 'ok' ? (<>
                      <Td>
                        <span className="inline-flex items-center" style={{ gap: 6, flexWrap: 'wrap' }}>
                          {brl(l.custo)}{l.estimado && <span style={{ fontSize: 'var(--ps-fs-xs)', color: AMBAR }}>(est.)</span>}
                          {temComp && (
                            <button type="button" onClick={() => alternar(l.j.id)} data-testid={`margem-custo-abrir-${l.j.id}`}
                              aria-expanded={aberto} title="Ver de onde vem o custo medido do job (horas + terceiros)"
                              style={{ border: '1px solid var(--ps-borda)', background: 'var(--ps-fundo)', color: TEXTM, borderRadius: 999, padding: '1px 8px', fontSize: 'var(--ps-fs-xs)', fontWeight: 700, cursor: 'pointer', lineHeight: 1.6 }}>
                              {aberto ? 'ocultar fontes' : 'ver fontes'}
                            </button>
                          )}
                        </span>
                      </Td>
                      <Td style={{ color: l.estimado ? AMBAR : ((l.lucro ?? 0) >= 0 ? VERDE : VERMELHO), fontWeight: 700 }}>{brl(l.lucro ?? 0)}</Td>
                      {l.estimado ? (
                        <Td data-testid={`margem-estimado-${l.j.id}`}>
                          <span style={{ fontWeight: 700, color: AMBAR }} title="Custo estimado (previsto no job): ainda não há horas apontadas com custo/hora. O número fecha quando o custo real entrar.">
                            ◍ {(l.margem ?? 0) < 0 ? 'Prejuízo' : fmtMargem(l.margem ?? 0)} · estimado
                          </span>
                        </Td>
                      ) : (
                        <Td><span style={{ fontWeight: 700, color: l.tom }} title="Margem apurada pelo custo real das horas apontadas.">● {fmtMargem(l.margem ?? 0)}</span></Td>
                      )}
                    </>) : l.situacao === 'sem_custo_hora' ? (
                      <Td colSpan={3} style={{ color: AMBAR }}>
                        <a href={ROTA_CUSTO_HORA} style={{ color: AMBAR, fontWeight: 700 }}>Cadastre o custo da hora da equipe</a>
                        {' '}— {l.horasSemCusto.toLocaleString('pt-BR')} h apontada(s) sem custo/hora
                      </Td>
                    ) : (
                      <Td colSpan={3} style={{ color: TEXTM }}>Sem custo lançado — aponte as horas do job ou informe o custo estimado</Td>
                    )}
                  </tr>
                  {temComp && aberto && cf && (
                    <tr data-testid={`margem-custo-fontes-${l.j.id}`} style={{ background: 'var(--ps-fundo)' }}>
                      <Td colSpan={6} style={{ padding: '10px 16px' }}>
                        <div style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 0.5, color: TEXTM, fontWeight: 700, marginBottom: 6 }}>Composição do custo medido</div>
                        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(170px,1fr))', gap: 'var(--ps-space-2)' }}>
                          <FonteCusto rotulo="Horas apontadas" valor={cf.custo_horas} detalhe={`${cf.horas.toLocaleString('pt-BR')} h`}
                            ajudaChave={cf.custo_horas_tem_estimativa ? 'pm.margem.custo_horas_estimado' : undefined}
                            nota={cf.custo_horas_tem_estimativa
                              ? <span data-testid={`margem-custo-horas-estimado-${l.j.id}`}>◍ inclui {brl(cf.custo_horas_estimado)} estimado pela tarifa da equipe (horas sem custo/hora no apontamento)</span>
                              : undefined} />
                          <FonteCusto rotulo="Terceiros de evento" valor={cf.terceiros_evento} />
                          <FonteCusto rotulo="Terceiros vinculados" valor={cf.terceiros_vinculados} />
                          <div style={{ border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo)', padding: '8px 10px', background: 'var(--ps-superficie)' }}>
                            <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>Mídia (PI)</div>
                            <span data-testid={`margem-custo-fontes-midia-${l.j.id}`} style={{ display: 'inline-block', marginTop: 4, border: '1px solid var(--ps-amarelo)', color: AMBAR, borderRadius: 999, padding: '2px 8px', fontSize: 'var(--ps-fs-xs)', fontWeight: 700 }}>
                              Dado ainda não disponível
                            </span>
                          </div>
                        </div>
                        <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 8 }}>
                          Soma medida: <b style={{ color: 'var(--ps-texto)' }}>{brl(cf.custo_total)}</b>. {midiaMotivo} — a mídia entra quando o PI autorizado passar a gerar o custo (Z3).
                        </div>
                      </Td>
                    </tr>
                  )}
                  </Fragment>
                )})}
              </tbody>
            </table>
          </div>
        )}

      {/* Drawer "Vincular ao job" (#6703 lista + #6590 vincular) — liga cada título a pagar sem job ao job que o gerou.
          Front-only: usa RPCs já em produção/autorizadas; enquanto a lista não existir em prod, estado-vazio honesto (RD-38). */}
      <FormularioLateral
        aberto={vincAberto}
        aoFechar={() => setVincAberto(false)}
        titulo="Vincular custos ao job"
        subtitulo="Ligue cada título a pagar do mês ao job que o gerou — ele passa a compor o custo real do job."
        ajudaChave="pm.margem.nao_vinculado"
        rodape={
          <button type="button" onClick={() => setVincAberto(false)} data-testid="margem-vincular-fechar"
            style={{ border: '1px solid var(--ps-borda)', background: 'var(--ps-superficie)', color: 'var(--ps-texto)', borderRadius: 'var(--ps-raio-botao)', padding: '8px 16px', fontWeight: 700, fontSize: 'var(--ps-fs-sm)', cursor: 'pointer', minHeight: 40 }}>
            Fechar
          </button>
        }
      >
        {vincLoading ? (
          <div style={{ color: TEXTM, textAlign: 'center', padding: 'var(--ps-space-4)' }}>Carregando títulos…</div>
        ) : !vincItens || vincItens.length === 0 ? (
          <EstadoVazio titulo="Nenhum título a vincular" descricao="Todos os títulos a pagar do mês já estão ligados a um job ou evento. Novos títulos de fornecedor sem job aparecem aqui para você vincular." />
        ) : (
          <div className="flex flex-col" style={{ gap: 'var(--ps-space-3)' }}>
            {vincMsg && !vincMsg.id && (
              <div data-testid="margem-vincular-msg" style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 600, color: vincMsg.tipo === 'ok' ? VERDE : VERMELHO }}>{vincMsg.texto}</div>
            )}
            {vincItens.map((it) => (
              <div key={it.pagar_id} data-testid={`margem-vincular-item-${it.pagar_id}`} style={{ border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-cartao)', padding: '12px 14px', background: 'var(--ps-superficie)' }}>
                <div style={{ fontWeight: 700, color: 'var(--ps-texto)', fontSize: 'var(--ps-fs-sm)' }}>{it.descricao || it.fornecedor_nome || 'Título a pagar'}</div>
                <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 2 }}>
                  {[it.fornecedor_nome, it.numero_documento, it.data_vencimento ? `venc. ${mesBR(it.data_vencimento)}` : null].filter(Boolean).join(' · ')} — <b style={{ color: 'var(--ps-texto)' }}>{brl(it.valor)}</b>
                </div>
                <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px,1fr))', gap: 'var(--ps-space-2)', marginTop: 10 }}>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: 'var(--ps-texto)' }}>Job<AjudaCampo chave="pm.margem.col_job" /></span>
                    <select data-testid={`margem-vincular-job-${it.pagar_id}`} value={vincJob[it.pagar_id] ?? ''} onChange={(e) => setVincJob((prev) => ({ ...prev, [it.pagar_id]: e.target.value }))}
                      style={{ minHeight: 40, border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo)', padding: '6px 10px', fontSize: 'var(--ps-fs-sm)', background: 'var(--ps-superficie)', color: 'var(--ps-texto)' }}>
                      <option value="">Escolha o job…</option>
                      {jobs.map((j) => <option key={j.id} value={j.id}>{j.numero ? `${j.numero} · ` : ''}{j.titulo}</option>)}
                    </select>
                  </label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: 'var(--ps-texto)' }}>Valor a vincular<AjudaCampo chave="pm.margem.col_valor" /></span>
                    <CampoMoeda testId={`margem-vincular-valor-${it.pagar_id}`} value={vincValor[it.pagar_id] ?? ''} onChange={(m) => setVincValor((prev) => ({ ...prev, [it.pagar_id]: m }))} placeholder="R$ 0,00"
                      style={{ minHeight: 40, border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo)', padding: '6px 10px', fontSize: 'var(--ps-fs-sm)', width: '100%' }} />
                  </label>
                </div>
                {vincMsg && vincMsg.id === it.pagar_id && (
                  <div style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 600, color: vincMsg.tipo === 'ok' ? VERDE : VERMELHO, marginTop: 6 }}>{vincMsg.texto}</div>
                )}
                <div style={{ marginTop: 10 }}>
                  <button type="button" onClick={() => void vincular(it)} disabled={vincSalvando === it.pagar_id} data-testid={`margem-vincular-salvar-${it.pagar_id}`}
                    style={{ background: 'var(--ps-estrutura)', color: 'var(--ps-contraste, var(--ps-fundo))', border: 'none', borderRadius: 'var(--ps-raio-botao)', padding: '8px 16px', fontWeight: 700, fontSize: 'var(--ps-fs-sm)', cursor: vincSalvando === it.pagar_id ? 'default' : 'pointer', opacity: vincSalvando === it.pagar_id ? 0.6 : 1, minHeight: 40 }}>
                    {vincSalvando === it.pagar_id ? 'Vinculando…' : 'Vincular ao job'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </FormularioLateral>
    </PaginaPremium>
  )
}

function Th({ children, chave }: { children?: ReactNode; chave?: string }) { return <th style={{ textAlign: 'left', padding: '8px 12px', fontSize: 'var(--ps-fs-xs)', fontWeight: 700, textTransform: 'uppercase', color: TEXTM }}>{chave ? <span className="inline-flex items-center">{children}<AjudaCampo chave={chave} /></span> : children}</th> }
function Td({ children, style, colSpan }: { children?: ReactNode; style?: CSSProperties; colSpan?: number }) { return <td colSpan={colSpan} style={{ padding: '8px 12px', color: 'var(--ps-texto)', ...style }}>{children}</td> }
// cartão de uma fonte de custo na composição (só leitura): rótulo + valor em R$ + detalhe opcional (ex.: horas)
function FonteCusto({ rotulo, valor, detalhe, nota, ajudaChave }: { rotulo: string; valor: number; detalhe?: string; nota?: ReactNode; ajudaChave?: string }) {
  return (
    <div style={{ border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo)', padding: '8px 10px', background: 'var(--ps-superficie)' }}>
      <div className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto-suave)' }}>{rotulo}{ajudaChave && <AjudaCampo chave={ajudaChave} />}</div>
      <div style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 700, color: 'var(--ps-texto)', marginTop: 2 }}>{(valor ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</div>
      {detalhe && <div style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto-suave)', marginTop: 2 }}>{detalhe}</div>}
      {nota && <div style={{ fontSize: 'var(--ps-fs-xs)', color: AMBAR, fontWeight: 700, marginTop: 2 }}>{nota}</div>}
    </div>
  )
}
