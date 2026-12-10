'use client'
// P&M · Painel 5× (fatia 1: produtividade por PESSOA). Meta do CEO: 5× a linha de base.
// Só leitura. Fonte: fn_pm_produtividade_pessoa (base, LGPD por linha: a pessoa vê só a si, o gestor vê todos)
// + fn_pm_produtividade_pessoa_custo (custo/hora real da folha, liberado só por fn__pode_ver_folha — #6582/#6583).
// O backend faz TODA a guarda: a tela só mostra o que a RPC devolve (sem custo → sem a coluna de custo).
// RD-106: casco PaginaPremium + tokens --ps-* (0 hex solto, 0 font-size solto); FaixaKpi no kit.
// LINHA DE BASE (tela 134, FALTA da auditoria 06h UTC 02/12): o painel compara a produtividade (entregas/hora) da
// equipe no período atual com as 4 semanas IMEDIATAMENTE anteriores ao período — a linha de base da meta 5× do CEO.
// Mesma RPC (fn_pm_produtividade_pessoa) numa 3ª chamada para a janela anterior; sem base de horas → "sem base".
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { fmtR } from '@/lib/psgc-tokens'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi, type KpiBloco } from '@/components/comum/FaixaKpi'
import { EstadoVazio, ErroAmigavel } from '@/components/comum/EstadosTela'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import EmpresaNaoResolvida from '@/components/pm/EmpresaNaoResolvida'

const ROTA = '/dashboard/pm/produtividade-5x'
const TEXTO = 'var(--ps-texto)'
const TEXTM = 'var(--ps-texto-suave)'
const BORDA = 'var(--ps-borda)'
const SUPERF = 'var(--ps-superficie)'

type Pessoa = {
  user_id: string
  pessoa: string | null
  cargo: string | null
  setor: string | null
  entregas_concluidas: number
  horas_confirmadas: number
  horas_faturavel: number
  pct_faturavel: number | null
  entregas_por_hora: number | null
}
type Custo = { user_id: string; custo_total: number | null; custo_hora: number | null }
type Linha = Pessoa & { custo_hora: number | null }
// Visão por FUNÇÃO (agregação da mesma base por cargo, no cliente — sem nova RPC): "produtividade por função".
type LinhaFuncao = {
  funcao: string
  pessoas: number
  entregas: number
  horas: number
  faturavel: number
  pct_faturavel: number | null
  entregas_por_hora: number | null
  custo_hora: number | null // custo/hora médio ponderado pelas horas confirmadas (null quando sem permissão de folha)
}
type Visao = 'pessoa' | 'funcao' | 'etapa'
// Visão por ETAPA do fluxo: tempo real de permanência dos jobs em cada situação, medido pela mudança de
// situação (fn_pm_tempo_etapa_pessoa) — não pelo apontamento, que só tem a etapa genérica "job". Para quem
// pode ver folha, o custo da etapa = tempo de cada pessoa na etapa × custo/hora real dela (sem custo → "—").
type TempoEtapaLinha = { pessoa_id: string; status: string; total_horas: number | string }
type EtapaAgg = { status: string; horas: number; pct: number | null; custo: number | null }
// Situações do fluxo do job → rótulo em linguagem do usuário (situação desconhecida cai no formatador padrão).
const ETAPA_ROTULO: Record<string, string> = {
  aguardando: 'Aguardando',
  em_producao: 'Em produção',
  em_aprovacao: 'Em aprovação',
  concluida: 'Concluída',
  cancelada: 'Cancelada',
  pausada: 'Pausada',
}
const rotuloEtapa = (s: string) => ETAPA_ROTULO[s] ?? (s ? s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ') : 'Sem situação')

// tela 134 · req 06426fda: ganho de IA POR ETAPA do fluxo do job. Cada peça final é creditada à etapa cujo
// tempo cronometrado contém o momento em que a peça saiu; a duração da etapa é dividida entre as peças dela,
// dando as horas/peça de cada lado (com IA × sem IA). O backend (fn_pm_pecas_ia_resumo.por_etapa) faz a conta;
// a tela só compara os dois lados e mostra o ganho SÓ onde os dois têm base (RD-38/RD-107 — nada inventado).
type EtapaIA = {
  etapa: string
  com_ia: number
  sem_ia: number
  nao_marcada: number
  marcadas: number
  horas_com: number
  horas_sem: number
  horas_peca_com: number | null
  horas_peca_sem: number | null
  // req 06426fda fatia 2b: produtividade bruta da etapa (peças/hora, SEM ponderação) e as horas cronometradas dela.
  // pecas_hora = peças com hora ÷ horas da etapa (null = sem hora cronometrada → "sem base"). Independe da IA.
  pecas_com_hora: number
  horas_etapa: number
  pecas_hora: number | null
}

// Tendência: índice de produtividade (entregas/hora) da equipe, semana a semana, nas últimas 8 semanas
// (segunda a domingo). Mesma RPC (fn_pm_produtividade_pessoa) numa janela por semana — só leitura, só o agregado.
type Semana = { ini: string; rot: string; horas: number; entregas: number; eph: number | null }

// req 06426fda fatia 2b (parte 2): métrica PONDERADA da EMPRESA — entregas pesadas por tipo de job ÷ horas reais.
// Já pronta no banco (fn_pm_produtividade_ponderada): produtividade do período, base de 4 semanas, meta (+50%) e %
// atingido. Diferente das peças/hora por etapa (brutas, sem peso): aqui o peso por tipo de job é da empresa inteira.
type PondEmpresa = {
  produtividade: number | null
  base_produtividade: number | null
  meta: number | null
  atingido_pct: number | null
  com_base: boolean
  entregas_ponderadas: number
  horas: number
  mensagem: string
}

// Presets de período (como no restante do P&M): sem <select> para não exigir "?" de formulário — são botões.
type Preset = { k: string; rot: string; dias: number | 'mes' }
const PRESETS: Preset[] = [
  { k: '30', rot: '30 dias', dias: 30 },
  { k: 'mes', rot: 'Este mês', dias: 'mes' },
  { k: '90', rot: '90 dias', dias: 90 },
  { k: '365', rot: '12 meses', dias: 365 },
]

function intervalo(p: Preset): { desde: string; ate: string } {
  const hoje = new Date()
  const ate = hoje.toISOString().slice(0, 10)
  if (p.dias === 'mes') {
    const d = new Date(hoje.getFullYear(), hoje.getMonth(), 1)
    return { desde: d.toISOString().slice(0, 10), ate }
  }
  const d = new Date(hoje)
  d.setDate(d.getDate() - p.dias)
  return { desde: d.toISOString().slice(0, 10), ate }
}

const num = (n: number | null | undefined, casas = 0) =>
  n === null || n === undefined ? '—' : Number(n).toLocaleString('pt-BR', { maximumFractionDigits: casas })

// f45e761d (tela 134): mapa de alavancas por etapa — onde a hora ainda é manual e qual recurso de IA a reduz.
// As HORAS e o CUSTO por etapa são medidos na leitura "Por etapa" (botão de visão) pelo tempo de permanência
// dos jobs em cada situação (fn_pm_tempo_etapa_pessoa), não pelo apontamento (que só tem a etapa genérica "job").
// Os cards abaixo são o mapa qualitativo: a hora manual de cada etapa e o recurso de IA que a reduz.
const ALAVANCAS: { etapa: string; manual: string; ia: string }[] = [
  { etapa: 'Briefing', manual: 'Coletar e organizar o pedido do cliente e o resumo da reunião.', ia: 'Roteiro de briefing e resumo automático da conversa.' },
  { etapa: 'Planejamento', manual: 'Montar o calendário e dividir as tarefas do mês.', ia: 'Sugestão de cronograma e do melhor horário por rede.' },
  { etapa: 'Criação', manual: 'Produzir cada peça do zero e adaptar para cada formato.', ia: 'Peça-mestre com variações e redimensionamento automático.' },
  { etapa: 'Revisão', manual: 'Conferir texto, tom da marca e termos proibidos.', ia: 'Checagem do tom da marca e aviso de palavras bloqueadas.' },
  { etapa: 'Publicação', manual: 'Postar manualmente em cada rede, uma a uma.', ia: 'Publicação pela API oficial com a credencial do próprio cliente.' },
  { etapa: 'Relatório', manual: 'Juntar as métricas e escrever o resumo do mês.', ia: 'Relatório mensal gerado e enviado para aprovação.' },
]

export default function Produtividade5xPage() {
  const { selInfo, companyIds, loading: carregandoEmpresa, companies } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)

  const [preset, setPreset] = useState<Preset>(PRESETS[2]) // 90 dias
  const [visao, setVisao] = useState<Visao>('pessoa')
  const [linhas, setLinhas] = useState<Linha[]>([])
  const [tempoEtapa, setTempoEtapa] = useState<TempoEtapaLinha[]>([])
  const [podeVerCusto, setPodeVerCusto] = useState(false)
  // Linha de base: entregas e horas AGREGADAS das 4 semanas anteriores ao período (null = base vazia → "sem base").
  const [baseAgg, setBaseAgg] = useState<{ entregas: number; horas: number } | null>(null)
  // req 06426fda fatia 2a: linha de base POR PESSOA (entregas/hora nas 4 semanas anteriores), da MESMA RPC já
  // carregada na janela da base. user_id → entregas/hora (null = sem horas na base → "sem base"). Sem nova RPC.
  const [baseEph, setBaseEph] = useState<Map<string, number | null>>(new Map())
  // tela 134 parte 2: peças finais do período com IA × sem IA × não marcada (null = ainda sem leitura).
  const [iaResumo, setIaResumo] = useState<{ com_ia: number; sem_ia: number; nao_marcada: number; total: number } | null>(null)
  // tela 134 · 06426fda: ganho de IA por etapa (mesma RPC, campo por_etapa — sem chamada extra).
  const [etapasIa, setEtapasIa] = useState<EtapaIA[]>([])
  // req 06426fda fatia 2b: peças/hora da etapa na janela ANTERIOR de 28 dias (mesma RPC, campo por_etapa) para o × base.
  // etapa (nome) → peças/hora na base (null = sem hora na base → "sem base"). Sem cálculo novo no banco.
  const [baseEtapaPh, setBaseEtapaPh] = useState<Map<string, number | null>>(new Map())
  // fatia 2b parte 2: métrica ponderada da empresa (base, meta, % atingido) — já pronta na RPC fn_pm_produtividade_ponderada.
  const [pond, setPond] = useState<PondEmpresa | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  // Tendência das últimas 8 semanas (independe do preset — é sempre "as últimas 8 semanas").
  const [tendencia, setTendencia] = useState<Semana[]>([])
  const [tendCarregando, setTendCarregando] = useState(true)

  useEffect(() => {
    if (!empresa) { setCarregando(false); return }
    let vivo = true
    setCarregando(true); setErro(null)
    const { desde, ate } = intervalo(preset)
    // Janela da linha de base: 28 dias imediatamente ANTES de 'desde' (as 4 semanas anteriores ao período atual).
    const d0 = new Date(`${desde}T00:00:00`)
    const bAte = new Date(d0); bAte.setDate(bAte.getDate() - 1)
    const bDe = new Date(d0); bDe.setDate(bDe.getDate() - 28)
    const baseDesde = bDe.toISOString().slice(0, 10)
    const baseAte = bAte.toISOString().slice(0, 10)
    void (async () => {
      const [pes, cus, base, eta, ia, iaBase, pondR] = await Promise.all([
        supabase.rpc('fn_pm_produtividade_pessoa', { p_company_id: empresa, p_desde: desde, p_ate: ate }),
        // custo é gated no backend (fn__pode_ver_folha): sem permissão volta vazio ou erro — toleramos e escondemos a coluna.
        supabase.rpc('fn_pm_produtividade_pessoa_custo', { p_company_id: empresa, p_desde: desde, p_ate: ate }),
        // linha de base: mesma RPC na janela anterior (só precisamos do agregado entregas/horas).
        supabase.rpc('fn_pm_produtividade_pessoa', { p_company_id: empresa, p_desde: baseDesde, p_ate: baseAte }),
        // tempo por etapa do fluxo: permanência dos jobs em cada situação (pela mudança de situação), não pelo apontamento.
        supabase.rpc('fn_pm_tempo_etapa_pessoa', { p_company_id: empresa, p_de: `${desde}T00:00:00Z`, p_ate: `${ate}T23:59:59Z` }),
        // tela 134 parte 2: peças finais do período, com IA × sem IA
        supabase.rpc('fn_pm_pecas_ia_resumo', { p_company_id: empresa, p_desde: desde, p_ate: ate }),
        // fatia 2b: MESMA RPC na janela anterior de 28 dias, só para o × base de peças/hora por etapa (sem cálculo novo).
        supabase.rpc('fn_pm_pecas_ia_resumo', { p_company_id: empresa, p_desde: baseDesde, p_ate: baseAte }),
        // fatia 2b parte 2: métrica ponderada da empresa no período (base/meta/% atingido vêm prontos da RPC).
        supabase.rpc('fn_pm_produtividade_ponderada', { p_company_id: empresa, p_desde: desde, p_ate: ate }),
      ])
      if (!vivo) return
      if (pes.error) {
        setErro('Não foi possível carregar a produtividade agora. Tente de novo em instantes.')
        setCarregando(false); return
      }
      const pessoas = ((pes.data ?? []) as Pessoa[])
      const custos = (!cus.error ? (cus.data ?? []) : []) as Custo[]
      const mapaCusto = new Map(custos.map((c) => [c.user_id, c.custo_hora]))
      const temCusto = custos.length > 0
      const fundidas: Linha[] = pessoas
        .map((p) => ({ ...p, custo_hora: temCusto ? (mapaCusto.get(p.user_id) ?? null) : null }))
        .sort((a, b) => (b.entregas_concluidas - a.entregas_concluidas) || (Number(b.horas_confirmadas) - Number(a.horas_confirmadas)))
      setLinhas(fundidas)
      setPodeVerCusto(temCusto)
      // fn_pm_tempo_etapa_pessoa devolve { ok, linhas: [{ pessoa_id, status, total_horas, ... }] }.
      const etapaLinhas = (!eta.error && eta.data && Array.isArray((eta.data as { linhas?: unknown }).linhas)
        ? (eta.data as { linhas: TempoEtapaLinha[] }).linhas
        : []) as TempoEtapaLinha[]
      setTempoEtapa(etapaLinhas)
      const iaR = (!ia.error ? (ia.data as { com_ia?: number; sem_ia?: number; nao_marcada?: number; total?: number; por_etapa?: EtapaIA[] } | null) : null)
      setIaResumo(iaR ? { com_ia: iaR.com_ia ?? 0, sem_ia: iaR.sem_ia ?? 0, nao_marcada: iaR.nao_marcada ?? 0, total: iaR.total ?? 0 } : null)
      setEtapasIa(Array.isArray(iaR?.por_etapa) ? (iaR!.por_etapa as EtapaIA[]) : [])
      // × base por etapa: peças/hora da MESMA etapa (nome) na janela anterior de 28 dias (null = sem hora → "sem base").
      const iaB = (!iaBase.error ? (iaBase.data as { por_etapa?: EtapaIA[] } | null) : null)
      setBaseEtapaPh(new Map(Array.isArray(iaB?.por_etapa)
        ? (iaB!.por_etapa as EtapaIA[]).map((e) => [e.etapa, e.pecas_hora] as [string, number | null])
        : []))
      // métrica ponderada da empresa (base/meta/% já prontos na RPC); sem acesso/erro → esconde o card.
      const pr = (!pondR.error ? (pondR.data as (PondEmpresa & { ok?: boolean }) | null) : null)
      setPond(pr && pr.ok !== false ? {
        produtividade: pr.produtividade ?? null,
        base_produtividade: pr.base_produtividade ?? null,
        meta: pr.meta ?? null,
        atingido_pct: pr.atingido_pct ?? null,
        com_base: pr.com_base ?? false,
        entregas_ponderadas: pr.entregas_ponderadas ?? 0,
        horas: pr.horas ?? 0,
        mensagem: pr.mensagem ?? '',
      } : null)
      if (!base.error) {
        const bp = (base.data ?? []) as Pessoa[]
        const be = bp.reduce((s, p) => s + (p.entregas_concluidas || 0), 0)
        const bh = bp.reduce((s, p) => s + Number(p.horas_confirmadas || 0), 0)
        setBaseAgg({ entregas: be, horas: bh })
        // base POR PESSOA: entregas/hora de cada pessoa na janela anterior (horas 0 → null = "sem base").
        setBaseEph(new Map(bp.map((p) => {
          const h = Number(p.horas_confirmadas || 0)
          return [p.user_id, h > 0 ? (p.entregas_concluidas || 0) / h : null] as [string, number | null]
        })))
      } else {
        setBaseAgg(null)
        setBaseEph(new Map())
      }
      setCarregando(false)
    })()
    return () => { vivo = false }
  }, [empresa, preset])

  // Tendência das últimas 8 semanas (segunda a domingo) do índice entregas/hora da equipe. É sempre "as últimas 8
  // semanas", por isso depende só da empresa. Uma chamada por semana à MESMA RPC (só leitura, só o agregado).
  useEffect(() => {
    if (!empresa) { setTendCarregando(false); return }
    let vivo = true
    setTendCarregando(true)
    const hoje = new Date()
    const dow = (hoje.getUTCDay() + 6) % 7 // 0 = segunda-feira
    const segAtual = new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth(), hoje.getUTCDate() - dow))
    const janelas: { ini: string; fim: string; rot: string }[] = []
    for (let i = 7; i >= 0; i--) {
      const ini = new Date(segAtual); ini.setUTCDate(ini.getUTCDate() - i * 7)
      const fim = new Date(ini); fim.setUTCDate(fim.getUTCDate() + 6)
      const dd = String(ini.getUTCDate()).padStart(2, '0')
      const mm = String(ini.getUTCMonth() + 1).padStart(2, '0')
      janelas.push({ ini: ini.toISOString().slice(0, 10), fim: fim.toISOString().slice(0, 10), rot: `${dd}/${mm}` })
    }
    void (async () => {
      const res = await Promise.all(janelas.map((j) =>
        supabase.rpc('fn_pm_produtividade_pessoa', { p_company_id: empresa, p_desde: j.ini, p_ate: j.fim }),
      ))
      if (!vivo) return
      const sem: Semana[] = janelas.map((j, idx) => {
        const r = res[idx]
        const ps = (!r.error ? (r.data ?? []) : []) as Pessoa[]
        const entregas = ps.reduce((s, p) => s + (p.entregas_concluidas || 0), 0)
        const horas = ps.reduce((s, p) => s + Number(p.horas_confirmadas || 0), 0)
        return { ini: j.ini, rot: j.rot, horas, entregas, eph: horas > 0 ? entregas / horas : null }
      })
      setTendencia(sem)
      setTendCarregando(false)
    })()
    return () => { vivo = false }
  }, [empresa])

  const kpis = useMemo<KpiBloco[]>(() => {
    const entregas = linhas.reduce((s: number, l: Linha) => s + (l.entregas_concluidas || 0), 0)
    const horas = linhas.reduce((s: number, l: Linha) => s + Number(l.horas_confirmadas || 0), 0)
    const faturavel = linhas.reduce((s: number, l: Linha) => s + Number(l.horas_faturavel || 0), 0)
    const pctFat = horas > 0 ? (faturavel / horas) * 100 : null
    const base: KpiBloco[] = [
      { rotulo: 'Pessoas', valor: num(linhas.length), apoio: 'com horas no período', ajudaChave: 'pm.prod5x.pessoas' },
      { rotulo: 'Entregas concluídas', valor: num(entregas), ajudaChave: 'pm.prod5x.entregas' },
      { rotulo: 'Horas confirmadas', valor: num(horas, 1), apoio: 'no período', ajudaChave: 'pm.prod5x.horas_confirmadas' },
      { rotulo: '% faturável', valor: pctFat === null ? '—' : `${num(pctFat, 1)}%`, apoio: 'horas faturáveis ÷ confirmadas', ajudaChave: 'pm.prod5x.pct_faturavel' },
    ]
    if (podeVerCusto) {
      const custoTotal = linhas.reduce((s: number, l: Linha) => s + (l.custo_hora ? Number(l.custo_hora) * Number(l.horas_confirmadas || 0) : 0), 0)
      base.push({ rotulo: 'Custo da folha', valor: fmtR(custoTotal), apoio: 'horas × custo/hora real', ajudaChave: 'pm.prod5x.custo_folha' })
    }
    // Linha de base (4 semanas) — produtividade da equipe (entregas/hora) do período vs. a janela anterior.
    const ephAtual = horas > 0 ? entregas / horas : null
    const ephBase = baseAgg && baseAgg.horas > 0 ? baseAgg.entregas / baseAgg.horas : null
    const mult = ephAtual !== null && ephBase !== null && ephBase > 0 ? ephAtual / ephBase : null
    const variacao = ephAtual !== null && ephBase !== null && ephBase > 0 ? (ephAtual / ephBase - 1) * 100 : null
    base.push({
      rotulo: 'Produtividade',
      valor: ephAtual === null ? '—' : num(ephAtual, 3),
      variacao,
      apoio: ephBase === null ? 'entregas/hora · sem base de comparação' : `entregas/hora · base ${num(ephBase, 3)}`,
      ajudaChave: 'pm.prod5x.entregas_hora',
    })
    base.push({
      rotulo: '× da linha de base',
      valor: mult === null ? 'sem base' : `${num(mult, 1)}×`,
      apoio: 'vs. 4 semanas anteriores · meta 5×',
      ajudaChave: 'pm.prod5x.linha_base',
    })
    // tela 134 parte 2: peças finais do período com IA × sem IA × não marcada.
    // O % de ganho é sobre as peças MARCADAS (com + sem) — a peça ainda sem marca não distorce o indicador (RD-38).
    if (iaResumo && iaResumo.total > 0) {
      const marcadas = iaResumo.com_ia + iaResumo.sem_ia
      const pctIa = marcadas > 0 ? (iaResumo.com_ia / marcadas) * 100 : null
      const naoMarcada = iaResumo.nao_marcada > 0 ? ` · ${num(iaResumo.nao_marcada)} sem marca` : ''
      base.push({
        rotulo: 'Peças com IA',
        valor: marcadas > 0 ? `${num(iaResumo.com_ia)} de ${num(marcadas)}` : 'sem marca',
        apoio: pctIa === null
          ? `${num(iaResumo.total)} peças, nenhuma marcada ainda`
          : `${num(pctIa, 0)}% das marcadas · ${num(iaResumo.sem_ia)} sem IA${naoMarcada}`,
        ajudaChave: 'pm.prod5x.pecas_ia',
      })
    }
    return base
  }, [linhas, podeVerCusto, baseAgg, iaResumo])

  // Agregação por FUNÇÃO (cargo) a partir da MESMA base — sem redigitar nem nova RPC.
  const linhasFuncao = useMemo<LinhaFuncao[]>(() => {
    const mapa = new Map<string, { pessoas: number; entregas: number; horas: number; faturavel: number; custoHorasPond: number; horasComCusto: number }>()
    for (const l of linhas) {
      const funcao = (l.cargo || '').trim() || 'Sem função'
      const g = mapa.get(funcao) ?? { pessoas: 0, entregas: 0, horas: 0, faturavel: 0, custoHorasPond: 0, horasComCusto: 0 }
      const h = Number(l.horas_confirmadas || 0)
      g.pessoas += 1
      g.entregas += Number(l.entregas_concluidas || 0)
      g.horas += h
      g.faturavel += Number(l.horas_faturavel || 0)
      if (l.custo_hora !== null && l.custo_hora !== undefined) { g.custoHorasPond += Number(l.custo_hora) * h; g.horasComCusto += h }
      mapa.set(funcao, g)
    }
    return [...mapa.entries()]
      .map(([funcao, g]): LinhaFuncao => ({
        funcao,
        pessoas: g.pessoas,
        entregas: g.entregas,
        horas: g.horas,
        faturavel: g.faturavel,
        pct_faturavel: g.horas > 0 ? (g.faturavel / g.horas) * 100 : null,
        entregas_por_hora: g.horas > 0 ? g.entregas / g.horas : null,
        custo_hora: podeVerCusto && g.horasComCusto > 0 ? g.custoHorasPond / g.horasComCusto : null,
      }))
      .sort((a, b) => (b.entregas - a.entregas) || (b.horas - a.horas))
  }, [linhas, podeVerCusto])

  // Agregação por ETAPA (situação do fluxo): horas de permanência somadas, % do tempo e custo real da etapa.
  // Custo = Σ (horas da pessoa na etapa × custo/hora real dela). Usa o custo/hora já carregado por pessoa; quando
  // nenhuma pessoa da etapa tem custo liberado, o custo da etapa fica "—" (sem inventar número — RD-38).
  const etapas = useMemo<EtapaAgg[]>(() => {
    const mapaCusto = new Map(linhas.map((l) => [l.user_id, l.custo_hora]))
    const agg = new Map<string, { horas: number; custo: number; temCusto: boolean }>()
    for (const r of tempoEtapa) {
      const g = agg.get(r.status) ?? { horas: 0, custo: 0, temCusto: false }
      const h = Number(r.total_horas || 0)
      g.horas += h
      const ch = mapaCusto.get(r.pessoa_id)
      if (podeVerCusto && ch !== null && ch !== undefined) { g.custo += Number(ch) * h; g.temCusto = true }
      agg.set(r.status, g)
    }
    const totalHoras = [...agg.values()].reduce((s, g) => s + g.horas, 0)
    return [...agg.entries()]
      .map(([status, g]): EtapaAgg => ({
        status,
        horas: g.horas,
        pct: totalHoras > 0 ? (g.horas / totalHoras) * 100 : null,
        custo: podeVerCusto && g.temCusto ? g.custo : null,
      }))
      .sort((a, b) => b.horas - a.horas)
  }, [tempoEtapa, linhas, podeVerCusto])

  // f45e761d (tela 134): economia por etapa = quanto a IA JÁ poupou no período, medido nas peças finais.
  // Nada inventado (RD-38): só entra a etapa que tem base dos DOIS lados (horas/peça com IA e sem IA) e em que
  // a IA reduziu a hora/peça. Horas poupadas = (horas/peça sem IA − horas/peça com IA) × peças feitas com IA.
  // R$ = horas poupadas × custo/hora médio real da folha (só para quem vê folha; sem folha fica só em horas).
  // A etapa do Mapa (nome fixo) casa com a etapa do job do cliente pelo nome (sem acento, sem caixa).
  const normEtapa = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
  const economiaPorEtapa = useMemo<Map<string, { horas: number; reais: number | null; pecas: number }>>(() => {
    // custo/hora médio da empresa (ponderado pelas horas confirmadas), só quando a folha está liberada.
    let custoPond = 0, horasComCusto = 0
    for (const l of linhas) {
      const h = Number(l.horas_confirmadas || 0)
      if (l.custo_hora !== null && l.custo_hora !== undefined) { custoPond += Number(l.custo_hora) * h; horasComCusto += h }
    }
    const custoHoraMedio = podeVerCusto && horasComCusto > 0 ? custoPond / horasComCusto : null
    const m = new Map<string, { horas: number; reais: number | null; pecas: number }>()
    for (const e of etapasIa) {
      if (e.horas_peca_com === null || e.horas_peca_sem === null) continue
      if (e.com_ia <= 0 || e.horas_peca_sem <= e.horas_peca_com) continue
      const horas = (e.horas_peca_sem - e.horas_peca_com) * e.com_ia
      const reais = custoHoraMedio !== null ? horas * custoHoraMedio : null
      m.set(normEtapa(e.etapa), { horas, reais, pecas: e.com_ia })
    }
    return m
  }, [etapasIa, linhas, podeVerCusto])

  // casa o card do Mapa (nome fixo) com a etapa do job do cliente: nome igual ou um contém o outro.
  const economiaDaAlavanca = (etapa: string) => {
    const alvo = normEtapa(etapa)
    for (const [nome, ec] of economiaPorEtapa) {
      if (nome === alvo || nome.includes(alvo) || alvo.includes(nome)) return ec
    }
    return null
  }

  if (!empresa) return <EmpresaNaoResolvida carregando={carregandoEmpresa} temEmpresa={companies.length > 0} tela="o Painel 5×" />

  return (
    <PaginaPremium titulo="Produtividade 5×" subtitulo="Por pessoa ou por função: entregas, horas e aproveitamento no período">
      <div style={{ display: 'grid', gap: 'var(--ps-space-4, 18px)' }}>
        {/* Período — botões (sem formulário, sem "?" de campo) */}
        <div role="group" aria-label="Período" style={{ display: 'flex', gap: 'var(--ps-space-2, 8px)', flexWrap: 'wrap' }}>
          {PRESETS.map((p) => {
            const on = p.k === preset.k
            return (
              <button key={p.k} type="button" onClick={() => setPreset(p)} aria-pressed={on}
                style={{
                  font: 'inherit', fontSize: 'var(--ps-fs-sm, 14px)', padding: '7px 14px', borderRadius: 999, cursor: 'pointer',
                  border: `1px solid ${on ? TEXTO : BORDA}`, background: on ? TEXTO : SUPERF, color: on ? 'var(--ps-contraste, #fff)' : TEXTO,
                }}>
                {p.rot}
              </button>
            )
          })}
        </div>

        {/* Visão: por pessoa ou por função — botões (ação, sem "?" de campo) */}
        <div role="group" aria-label="Visão" style={{ display: 'flex', gap: 'var(--ps-space-2, 8px)', flexWrap: 'wrap' }}>
          {([{ k: 'pessoa', rot: 'Por pessoa' }, { k: 'funcao', rot: 'Por função' }, { k: 'etapa', rot: 'Por etapa' }] as { k: Visao; rot: string }[]).map((v) => {
            const on = v.k === visao
            return (
              <button key={v.k} type="button" onClick={() => setVisao(v.k)} aria-pressed={on}
                style={{
                  font: 'inherit', fontSize: 'var(--ps-fs-sm, 14px)', padding: '7px 14px', borderRadius: 999, cursor: 'pointer',
                  border: `1px solid ${on ? TEXTO : BORDA}`, background: on ? TEXTO : SUPERF, color: on ? 'var(--ps-contraste, #fff)' : TEXTO,
                }}>
                {v.rot}
              </button>
            )
          })}
        </div>

        <FaixaKpi itens={kpis} carregando={carregando} />

        <p style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, margin: 0 }}>
          Cada pessoa vê só os próprios números; o gestor vê todos. O custo da hora aparece apenas para quem tem permissão de ver a folha.
        </p>

        {/* tela 134 · req 06426fda fatia 2b (parte 2) — Produtividade PONDERADA da empresa: entregas pesadas por tipo de
            job (calibrado pelas horas reais) ÷ horas trabalhadas. base, meta (+50%) e % atingido vêm prontos da RPC
            fn_pm_produtividade_ponderada (RD-38 — nada recalculado na tela). Diferente das peças/hora por etapa (brutas,
            sem peso): aqui o peso por tipo de job é da empresa inteira e não se reparte por etapa. */}
        {pond && (
          <section aria-label="Produtividade ponderada da empresa"
            style={{ border: `1px solid ${BORDA}`, borderRadius: 14, background: SUPERF, padding: 'var(--ps-space-3, 12px)', display: 'grid', gap: 'var(--ps-space-3, 12px)' }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 'var(--ps-fs-md, 16px)', color: TEXTO, fontWeight: 700 }}>Produtividade ponderada da empresa</h2>
              <p style={{ margin: '4px 0 0', fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>
                Entregas pesadas pelo tipo de job (calibrado pelas horas reais) por hora trabalhada. O peso é da empresa
                inteira e não se reparte por etapa — por isso é diferente das peças/hora por etapa, que são sem peso.
              </p>
            </div>
            <div style={{ display: 'grid', gap: 'var(--ps-space-3, 12px)', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
              {([
                { rot: 'Produtividade ponderada', val: pond.produtividade === null ? '—' : num(pond.produtividade, 3), apoio: `${num(pond.entregas_ponderadas, 2)} ponderadas ÷ ${num(pond.horas, 1)}h`, chave: 'pm.prod5x.pond_atual' },
                { rot: 'Base (4 semanas)', val: pond.base_produtividade === null ? 'sem base' : num(pond.base_produtividade, 3), apoio: 'janela anterior', chave: 'pm.prod5x.pond_base' },
                { rot: 'Meta (+50%)', val: pond.meta === null ? 'sem base' : num(pond.meta, 3), apoio: 'base × 1,5', chave: 'pm.prod5x.pond_meta' },
                { rot: '% atingido', val: pond.atingido_pct === null ? 'sem base' : `${num(pond.atingido_pct)}%`, apoio: '100% = igual à base', chave: 'pm.prod5x.pond_atingido' },
              ] as { rot: string; val: string; apoio: string; chave: string }[]).map((b) => (
                <div key={b.chave} style={{ display: 'grid', gap: 2 }}>
                  <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    {b.rot}
                    <AjudaCampo chave={b.chave} rota={ROTA} testid={`pond-${b.chave}`} />
                  </div>
                  <div style={{ fontSize: 'var(--ps-fs-lg, 20px)', color: TEXTO, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{b.val}</div>
                  <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>{b.apoio}</div>
                </div>
              ))}
            </div>
            {pond.mensagem && (
              <p style={{ margin: 0, fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>{pond.mensagem}</p>
            )}
          </section>
        )}

        {/* tela 134 · req 06426fda — Ganho de IA por etapa: peças com IA × sem IA e horas/peça de cada lado, por
            etapa do fluxo do job. O ganho (quantas vezes a IA reduz as horas/peça) aparece SÓ onde os dois lados têm
            base de horas cronometradas (RD-38/RD-107 — nada inventado). Só leitura, do campo por_etapa da mesma RPC. */}
        {etapasIa.length > 0 && (
          <section aria-label="Ganho de IA por etapa"
            style={{ border: `1px solid ${BORDA}`, borderRadius: 14, background: SUPERF, padding: 'var(--ps-space-3, 12px)', display: 'grid', gap: 'var(--ps-space-3, 12px)' }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 'var(--ps-fs-md, 16px)', color: TEXTO, fontWeight: 700 }}>Ganho de IA por etapa</h2>
              <p style={{ margin: '4px 0 0', fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>
                Em cada etapa do fluxo do job: quantas peças com IA, quantas sem IA e as horas por peça de cada lado. O
                ganho (quantas vezes a IA reduz as horas por peça) aparece só onde os dois lados têm base de horas.
              </p>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTO }}>
                <thead>
                  <tr>
                    {([
                      { rot: 'Etapa' },
                      { rot: 'Com IA', chave: 'pm.prod5x.etapa_ia_com', testid: 'etapaia-pm.prod5x.etapa_ia_com' },
                      { rot: 'Sem IA', chave: 'pm.prod5x.etapa_ia_sem', testid: 'etapaia-pm.prod5x.etapa_ia_sem' },
                      { rot: 'h/peça com IA', chave: 'pm.prod5x.etapa_ia_hpeca', testid: 'etapaia-com-pm.prod5x.etapa_ia_hpeca' },
                      { rot: 'h/peça sem IA', chave: 'pm.prod5x.etapa_ia_hpeca', testid: 'etapaia-sem-pm.prod5x.etapa_ia_hpeca' },
                      { rot: 'Ganho', chave: 'pm.prod5x.etapa_ia_ganho', testid: 'etapaia-pm.prod5x.etapa_ia_ganho' },
                      { rot: 'Peças/hora', chave: 'pm.prod5x.etapa_pecas_hora', testid: 'etapaia-ph-pm.prod5x.etapa_pecas_hora' },
                      { rot: '× base', chave: 'pm.prod5x.etapa_pecas_base', testid: 'etapaia-base-pm.prod5x.etapa_pecas_base' },
                    ] as { rot: string; chave?: string; testid?: string }[]).map((c, i) => (
                      <th key={c.testid ?? c.rot} style={{
                        textAlign: i === 0 ? 'left' : 'right', padding: '10px 12px', color: TEXTM, fontWeight: 600,
                        fontSize: 'var(--ps-fs-xs, 12px)', borderBottom: `1px solid ${BORDA}`, whiteSpace: 'nowrap',
                      }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, justifyContent: i === 0 ? 'flex-start' : 'flex-end' }}>
                          {c.rot}
                          {c.chave ? <AjudaCampo chave={c.chave} rota={ROTA} testid={c.testid} /> : null}
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {etapasIa.map((e) => {
                    const ganho = e.horas_peca_com !== null && e.horas_peca_sem !== null && e.horas_peca_com > 0
                      ? e.horas_peca_sem / e.horas_peca_com : null
                    // × base: peças/hora da etapa agora ÷ peças/hora dela nos 28 dias anteriores (RD-38: sem base → "sem base").
                    const basePh = baseEtapaPh.get(e.etapa)
                    const multBase = e.pecas_hora !== null && e.pecas_hora !== undefined
                      && basePh !== null && basePh !== undefined && basePh > 0
                      ? e.pecas_hora / basePh : null
                    return (
                      <tr key={e.etapa}>
                        <td style={{ padding: '10px 12px', borderBottom: `1px solid ${BORDA}`, fontWeight: 600 }}>
                          {e.etapa}
                          {e.nao_marcada > 0 && <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, fontWeight: 400 }}> · {num(e.nao_marcada)} sem marca</span>}
                        </td>
                        <td style={{ padding: '10px 12px', borderBottom: `1px solid ${BORDA}`, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{num(e.com_ia)}</td>
                        <td style={{ padding: '10px 12px', borderBottom: `1px solid ${BORDA}`, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{num(e.sem_ia)}</td>
                        <td style={{ padding: '10px 12px', borderBottom: `1px solid ${BORDA}`, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{e.horas_peca_com === null ? '—' : num(e.horas_peca_com, 2)}</td>
                        <td style={{ padding: '10px 12px', borderBottom: `1px solid ${BORDA}`, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{e.horas_peca_sem === null ? '—' : num(e.horas_peca_sem, 2)}</td>
                        <td style={{ padding: '10px 12px', borderBottom: `1px solid ${BORDA}`, textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>{ganho === null ? 'sem base' : `${num(ganho, 1)}×`}</td>
                        <td style={{ padding: '10px 12px', borderBottom: `1px solid ${BORDA}`, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{e.pecas_hora === null ? 'sem base' : num(e.pecas_hora, 2)}</td>
                        <td style={{ padding: '10px 12px', borderBottom: `1px solid ${BORDA}`, textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>{multBase === null ? 'sem base' : `${num(multBase, 1)}×`}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <p style={{ margin: 0, fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>
              As horas por peça vêm do tempo cronometrado de cada etapa (início → conclusão) dividido pelas peças feitas
              nela. Onde a etapa não é cronometrada, aparece só a contagem (sem horas). Marque cada peça como “feita com
              IA” ou “sem IA” na Pauta para o ganho aparecer. <strong>Peças/hora</strong> é a produtividade bruta da etapa
              (peças ÷ horas cronometradas, sem ponderação); <strong>× base</strong> compara com os 28 dias anteriores. A
              ponderação por tipo de job vale para a pessoa e a empresa e não se reparte por etapa — por isso aqui a conta
              é peça contada por hora.
            </p>
          </section>
        )}

        {/* Tendência das últimas 8 semanas do índice de produtividade (entregas/hora). RD-38: as horas de cada
            semana vêm da MESMA RPC (fn_pm_produtividade_pessoa) numa janela semanal; o índice é entregas ÷ horas
            da equipe na semana. O período (botões acima) não muda esta leitura — é sempre as últimas 8 semanas. */}
        <section aria-label="Tendência das últimas 8 semanas"
          style={{ border: `1px solid ${BORDA}`, borderRadius: 14, background: SUPERF, padding: 'var(--ps-space-3, 12px)', display: 'grid', gap: 'var(--ps-space-3, 12px)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <h2 style={{ margin: 0, fontSize: 'var(--ps-fs-md, 16px)', color: TEXTO, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              Tendência de 8 semanas
              <AjudaCampo chave="pm.prod5x.entregas_hora" rota={ROTA} testid="tend-pm.prod5x.entregas_hora" />
            </h2>
            <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>índice entregas/hora por semana (segunda a domingo)</span>
          </div>
          {tendCarregando ? (
            <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM }}>Carregando…</div>
          ) : (() => {
            const maxEph = Math.max(0, ...tendencia.map((s) => s.eph ?? 0))
            const temIndice = maxEph > 0
            return (
              <>
                <div role="img" aria-label="Índice de produtividade por semana"
                  style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.max(1, tendencia.length)}, 1fr)`, gap: 'var(--ps-space-2, 8px)', alignItems: 'end', minHeight: 128 }}>
                  {tendencia.map((s) => {
                    const alt = temIndice && s.eph ? Math.max(4, Math.round((s.eph / maxEph) * 96)) : 3
                    return (
                      <div key={s.ini} style={{ display: 'grid', gap: 4, justifyItems: 'center', alignContent: 'end' }}>
                        <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTO, fontVariantNumeric: 'tabular-nums' }}>{s.eph === null ? '—' : num(s.eph, 3)}</span>
                        <div title={`${s.rot}: ${s.eph === null ? '0' : num(s.eph, 3)} entregas/hora · ${num(s.horas, 1)}h`}
                          style={{ width: '100%', maxWidth: 34, height: alt, background: 'var(--ps-destaque)', borderRadius: 6 }} />
                        <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, fontVariantNumeric: 'tabular-nums' }}>{s.rot}</span>
                        <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, fontVariantNumeric: 'tabular-nums' }}>{num(s.horas, 1)}h</span>
                      </div>
                    )
                  })}
                </div>
                <p style={{ margin: 0, fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>
                  {temIndice
                    ? 'Cada coluna é uma semana (segunda a domingo): em cima o índice entregas/hora, embaixo as horas confirmadas da equipe. A meta do CEO é multiplicar esse índice por 5× sobre a linha de base.'
                    : 'As horas aparecem semana a semana; o índice (entregas/hora) sobe quando as entregas forem marcadas como concluídas no período.'}
                </p>
              </>
            )
          })()}
        </section>

        {erro ? (
          <ErroAmigavel descricao={erro} />
        ) : visao === 'etapa' ? (
          // Por etapa (situação do fluxo): tempo real de permanência dos jobs em cada etapa, medido pela mudança de
          // situação (fn_pm_tempo_etapa_pessoa). Sem dado no período → estado honesto (nada inventado — RD-38).
          !carregando && etapas.length === 0 ? (
            <EstadoVazio
              titulo="Ainda não há tempo por etapa para medir"
              descricao="O tempo por etapa vem da mudança de situação dos trabalhos (aguardando, em produção, em aprovação, concluída) no período escolhido. Quando os trabalhos passarem pelas situações, cada etapa mostra as horas que consumiu, a fatia do tempo e, para quem vê folha, o custo real da etapa."
            />
          ) : (
            <div style={{ overflowX: 'auto', border: `1px solid ${BORDA}`, borderRadius: 14, background: SUPERF }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTO }}>
                <thead>
                  <tr>
                    {([
                      { rot: 'Etapa' },
                      { rot: 'Horas na etapa', chave: 'pm.prod5x.etapa_horas', testid: 'etapa-pm.prod5x.etapa_horas' },
                      { rot: '% do tempo', chave: 'pm.prod5x.etapa_pct', testid: 'etapa-pm.prod5x.etapa_pct' },
                      ...(podeVerCusto ? [{ rot: 'Custo na etapa', chave: 'pm.prod5x.etapa_custo', testid: 'etapa-pm.prod5x.etapa_custo' }] : []),
                    ] as { rot: string; chave?: string; testid?: string }[]).map((c, i) => (
                      <th key={c.rot} style={{
                        textAlign: i === 0 ? 'left' : 'right', padding: '10px 12px', color: TEXTM, fontWeight: 600,
                        fontSize: 'var(--ps-fs-xs, 12px)', borderBottom: `1px solid ${BORDA}`, whiteSpace: 'nowrap', position: 'sticky', top: 0, background: SUPERF,
                      }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, justifyContent: i === 0 ? 'flex-start' : 'flex-end' }}>
                          {c.rot}
                          {c.chave ? <AjudaCampo chave={c.chave} rota={ROTA} testid={c.testid} /> : null}
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {etapas.map((e) => (
                    <tr key={e.status}>
                      <td style={{ padding: '10px 12px', borderBottom: `1px solid ${BORDA}`, fontWeight: 600 }}>{rotuloEtapa(e.status)}</td>
                      <td style={{ padding: '10px 12px', borderBottom: `1px solid ${BORDA}`, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{num(e.horas, 1)}</td>
                      <td style={{ padding: '10px 12px', borderBottom: `1px solid ${BORDA}`, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{e.pct === null ? '—' : `${num(e.pct, 1)}%`}</td>
                      {podeVerCusto && <td style={{ padding: '10px 12px', borderBottom: `1px solid ${BORDA}`, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{e.custo === null ? '—' : fmtR(Number(e.custo))}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : !carregando && linhas.length === 0 ? (
          <EstadoVazio
            titulo="Ainda não há produtividade para medir"
            descricao="Confirme seu dia (horas e entregas) para o painel começar a medir."
          />
        ) : visao === 'funcao' ? (
          <div style={{ overflowX: 'auto', border: `1px solid ${BORDA}`, borderRadius: 14, background: SUPERF }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTO }}>
              <thead>
                <tr>
                  {([
                    { rot: 'Função' },
                    { rot: 'Pessoas', chave: 'pm.prod5x.pessoas', testid: 'func-pm.prod5x.pessoas' },
                    { rot: 'Entregas', chave: 'pm.prod5x.entregas', testid: 'func-pm.prod5x.entregas' },
                    { rot: 'Horas confirmadas', chave: 'pm.prod5x.horas_confirmadas', testid: 'func-pm.prod5x.horas_confirmadas' },
                    { rot: '% faturável', chave: 'pm.prod5x.pct_faturavel', testid: 'func-pm.prod5x.pct_faturavel' },
                    { rot: 'Entregas/hora', chave: 'pm.prod5x.entregas_hora', testid: 'func-pm.prod5x.entregas_hora' },
                    ...(podeVerCusto ? [{ rot: 'Custo/hora', chave: 'pm.prod5x.custo_hora', testid: 'func-pm.prod5x.custo_hora' }] : []),
                  ] as { rot: string; chave?: string; testid?: string }[]).map((c, i) => (
                    <th key={c.rot} style={{
                      textAlign: i === 0 ? 'left' : 'right', padding: '10px 12px', color: TEXTM, fontWeight: 600,
                      fontSize: 'var(--ps-fs-xs, 12px)', borderBottom: `1px solid ${BORDA}`, whiteSpace: 'nowrap', position: 'sticky', top: 0, background: SUPERF,
                    }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, justifyContent: i === 0 ? 'flex-start' : 'flex-end' }}>
                        {c.rot}
                        {c.chave ? <AjudaCampo chave={c.chave} rota={ROTA} testid={c.testid} /> : null}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {linhasFuncao.map((f) => (
                  <tr key={f.funcao}>
                    <td style={{ padding: '10px 12px', borderBottom: `1px solid ${BORDA}`, fontWeight: 600 }}>{f.funcao}</td>
                    <td style={{ padding: '10px 12px', borderBottom: `1px solid ${BORDA}`, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{num(f.pessoas)}</td>
                    <td style={{ padding: '10px 12px', borderBottom: `1px solid ${BORDA}`, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{num(f.entregas)}</td>
                    <td style={{ padding: '10px 12px', borderBottom: `1px solid ${BORDA}`, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{num(f.horas, 1)}</td>
                    <td style={{ padding: '10px 12px', borderBottom: `1px solid ${BORDA}`, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{f.pct_faturavel === null ? '—' : `${num(f.pct_faturavel, 1)}%`}</td>
                    <td style={{ padding: '10px 12px', borderBottom: `1px solid ${BORDA}`, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{num(f.entregas_por_hora, 3)}</td>
                    {podeVerCusto && <td style={{ padding: '10px 12px', borderBottom: `1px solid ${BORDA}`, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{f.custo_hora === null ? '—' : fmtR(Number(f.custo_hora))}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div style={{ overflowX: 'auto', border: `1px solid ${BORDA}`, borderRadius: 14, background: SUPERF }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTO }}>
              <thead>
                <tr>
                  {([
                    { rot: 'Pessoa' },
                    { rot: 'Entregas', chave: 'pm.prod5x.entregas', testid: 'col-pm.prod5x.entregas' },
                    { rot: 'Horas confirmadas', chave: 'pm.prod5x.horas_confirmadas', testid: 'col-pm.prod5x.horas_confirmadas' },
                    { rot: '% faturável', chave: 'pm.prod5x.pct_faturavel', testid: 'col-pm.prod5x.pct_faturavel' },
                    { rot: 'Entregas/hora', chave: 'pm.prod5x.entregas_hora' },
                    { rot: '× base', chave: 'pm.prod5x.pessoa_base', testid: 'col-pm.prod5x.pessoa_base' },
                    ...(podeVerCusto ? [{ rot: 'Custo/hora', chave: 'pm.prod5x.custo_hora' }] : []),
                  ] as { rot: string; chave?: string; testid?: string }[]).map((c, i) => (
                    <th key={c.rot} style={{
                      textAlign: i === 0 ? 'left' : 'right', padding: '10px 12px', color: TEXTM, fontWeight: 600,
                      fontSize: 'var(--ps-fs-xs, 12px)', borderBottom: `1px solid ${BORDA}`, whiteSpace: 'nowrap', position: 'sticky', top: 0, background: SUPERF,
                    }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, justifyContent: i === 0 ? 'flex-start' : 'flex-end' }}>
                        {c.rot}
                        {c.chave ? <AjudaCampo chave={c.chave} rota={ROTA} testid={c.testid} /> : null}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {linhas.map((l) => {
                  // × base da pessoa: produtividade do período ÷ a dela na janela anterior (RD-38: sem base → "sem base").
                  const bEph = baseEph.get(l.user_id)
                  const mult = l.entregas_por_hora !== null && l.entregas_por_hora !== undefined
                    && bEph !== null && bEph !== undefined && bEph > 0
                    ? l.entregas_por_hora / bEph : null
                  return (
                  <tr key={l.user_id}>
                    <td style={{ padding: '10px 12px', borderBottom: `1px solid ${BORDA}` }}>
                      <div style={{ fontWeight: 600 }}>{l.pessoa || 'Sem nome'}</div>
                      {l.cargo && <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>{l.cargo}</div>}
                    </td>
                    <td style={{ padding: '10px 12px', borderBottom: `1px solid ${BORDA}`, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{num(l.entregas_concluidas)}</td>
                    <td style={{ padding: '10px 12px', borderBottom: `1px solid ${BORDA}`, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{num(l.horas_confirmadas, 1)}</td>
                    <td style={{ padding: '10px 12px', borderBottom: `1px solid ${BORDA}`, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{l.pct_faturavel === null ? '—' : `${num(l.pct_faturavel, 1)}%`}</td>
                    <td style={{ padding: '10px 12px', borderBottom: `1px solid ${BORDA}`, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{num(l.entregas_por_hora, 3)}</td>
                    <td style={{ padding: '10px 12px', borderBottom: `1px solid ${BORDA}`, textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>{mult === null ? 'sem base' : `${num(mult, 1)}×`}</td>
                    {podeVerCusto && <td style={{ padding: '10px 12px', borderBottom: `1px solid ${BORDA}`, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{l.custo_hora === null ? '—' : fmtR(Number(l.custo_hora))}</td>}
                  </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* f45e761d — Mapa de alavancas por etapa: onde a hora ainda é manual, qual recurso de IA a reduz e quanto
            a IA JÁ poupou (horas e R$) no período. A economia vem das peças finais marcadas (com IA × sem IA) pela
            RPC fn_pm_pecas_ia_resumo.por_etapa — só aparece na etapa que tem base dos dois lados (RD-38). */}
        <section aria-label="Mapa de alavancas por etapa" style={{ display: 'grid', gap: 'var(--ps-space-3, 12px)' }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 'var(--ps-fs-md, 16px)', color: TEXTO, fontWeight: 700 }}>Mapa de alavancas por etapa</h2>
            <p style={{ margin: '4px 0 0', fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>
              Em cada etapa do trabalho, onde a hora ainda é manual e qual recurso de IA a reduz. A meta é multiplicar a
              produtividade por pessoa (4–5×) tirando a hora manual onde ela ainda pesa.
            </p>
          </div>
          <div style={{ display: 'grid', gap: 'var(--ps-space-3, 12px)', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))' }}>
            {ALAVANCAS.map((a) => {
              const ec = economiaDaAlavanca(a.etapa)
              return (
              <article key={a.etapa} style={{ border: `1px solid ${BORDA}`, borderRadius: 14, background: SUPERF, padding: 'var(--ps-space-3, 12px)', display: 'grid', gap: 8 }}>
                <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTO, fontWeight: 700 }}>{a.etapa}</div>
                <div>
                  <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, fontWeight: 600 }}>Hora manual hoje</div>
                  <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTO }}>{a.manual}</div>
                </div>
                <div>
                  <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, fontWeight: 600 }}>Recurso de IA que reduz</div>
                  <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTO }}>{a.ia}</div>
                </div>
                <div>
                  <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, fontWeight: 600 }}>Economia com IA no período</div>
                  {ec ? (
                    <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTO, fontWeight: 600 }}>
                      {num(ec.horas, 1)} h{ec.reais !== null ? ` · ${fmtR(ec.reais)}` : ''}
                      <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, fontWeight: 400 }}>
                        {num(ec.pecas)} peça{ec.pecas === 1 ? '' : 's'} com IA · poupadas vs. fazer sem IA
                        {ec.reais === null ? ' · R$ só com acesso à folha' : ''}
                      </div>
                    </div>
                  ) : (
                    <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM }}>Sem base por etapa ainda</div>
                  )}
                </div>
              </article>
              )
            })}
          </div>
          <p style={{ margin: 0, fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>
            A <strong>economia com IA</strong> de cada etapa é medida nas peças finais marcadas como feitas com IA ou
            sem IA: horas poupadas = (horas por peça sem IA − com IA) × peças feitas com IA; em R$, pelo custo/hora real
            da folha (só para quem vê folha). A etapa ainda sem peças marcadas dos dois lados mostra “Sem base por etapa
            ainda” — nada é estimado (RD-38). O tempo bruto por situação do fluxo continua na leitura
            <strong> Por etapa</strong> (botão de visão acima).
          </p>
        </section>
      </div>
    </PaginaPremium>
  )
}
