'use client'
// RENTABILIDADE POR CLIENTE (P&M) — Z2 margem completa por cliente (tarefa 04/06) + semáforo da margem vs meta (05/06).
// Mostra, por cliente, a MARGEM COMPLETA do período: receita − custo direto (horas medidas × custo/hora real da
// folha) − despesas indiretas da GE rateadas. É a rentabilidade real do cliente, não só a base das indiretas (RD-38).
// Somente leitura: consome a RPC fn_pm_rentabilidade_cliente (guarda de margem, SECURITY DEFINER). Escopo por
// company_id. "?" em tudo (RD-95). RD-106: casco PaginaPremium + kit (FaixaKpi, CardGrafico, TabelaPremium) + tokens
// --ps-* (padrão de tela no banco), sem hex/fonte solta e sem emoji. A visão "Por serviço" entra num próximo slice
// (depende da receita por entrega).
// Tela 114 · R3 (doc V32 · PM-R R3): além do semáforo, a coluna "Ação sugerida" traduz a margem em DECISÃO
// (manter / ampliar / reajustar / reduzir escopo) com a SIMULAÇÃO do reajuste — a receita-alvo para atingir a meta
// mantendo o custo atual, e quanto isso representa em R$ e %. Derivação de leitura dos números já na tela (não grava
// nada, a P&M só lê a GE). A mesma régua cobre a dimensão fee quando o custo real por fee estiver semeado na DEMO.
// Code: code-desenvolvedor-3.
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { CardGrafico } from '@/components/comum/CardGrafico'
import { TabelaPremium, type ColunaTabela } from '@/components/comum/TabelaPremium'
import { EstadoVazio, ErroAmigavel } from '@/components/comum/EstadosTela'
import Link from 'next/link'

const ROTA = '/dashboard/pm/rentabilidade'
const TEXTM = 'var(--ps-texto-suave)'
const VERDE = 'var(--ps-verde)'; const VERMELHO = 'var(--ps-vermelho)'; const AMARELO = 'var(--ps-amarelo)'
const FONTE_EIXO = 12 // SVG do recharts precisa de número; não é texto de tela.

// Semáforo da margem vs meta (Z2 item 05): meta de margem padrão da carteira; abaixo dela o cliente entra no alerta.
const META_MARGEM_PCT = 30
type Sinal = 'verde' | 'amarelo' | 'vermelho'
// verde ≥ meta; amarelo até 10 pontos abaixo da meta; vermelho abaixo disso.
const sinalMargem = (margemPct: number): Sinal =>
  margemPct >= META_MARGEM_PCT ? 'verde' : margemPct >= META_MARGEM_PCT - 10 ? 'amarelo' : 'vermelho'
const COR_SINAL: Record<Sinal, string> = { verde: VERDE, amarelo: AMARELO, vermelho: VERMELHO }
const ROTULO_SINAL: Record<Sinal, string> = { verde: 'Na meta', amarelo: 'Perto da meta', vermelho: 'Abaixo da meta' }

// meta de margem como fração (0,30) para a simulação do reajuste (R3)
const META_MARGEM_FRAC = META_MARGEM_PCT / 100
// acima da meta por 20 pontos (≥ 50%): folga para ampliar o escopo/fee em vez de só manter
const FOLGA_AMPLIAR_PCT = META_MARGEM_PCT + 20

const brl = (v: number) => (v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const num = (v: number) => (v ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 })
const pct = (v: number) => `${(v ?? 0).toFixed(2)}%`
// Células da tabela "Receita por entrega" — tokens --ps-* (RD-106, sem hex/fonte solta).
const th = (alinhar: 'left' | 'right' = 'left'): CSSProperties => ({ textAlign: alinhar, padding: 'var(--ps-space-2) var(--ps-space-3)', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: TEXTM, whiteSpace: 'nowrap' })
const td = (alinhar: 'left' | 'right' = 'left'): CSSProperties => ({ textAlign: alinhar, padding: 'var(--ps-space-2) var(--ps-space-3)', fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto)' })
// % com sinal e 1 casa, para o delta do reajuste (ex.: "+6,6%")
const pctDelta = (v: number) => `${v >= 0 ? '+' : ''}${(v ?? 0).toFixed(1)}%`
const brlDelta = (v: number) => `${v >= 0 ? '+' : ''}${brl(v)}`

// R3 — da margem para a DECISÃO: recomendação (manter / ampliar / reajustar / reduzir escopo) e a SIMULAÇÃO do
// reajuste. Receita-alvo = custo total ÷ (1 − meta): a receita que, mantido o custo atual, levaria o cliente à meta.
// Só leitura; não altera nenhum dado (a P&M lê a GE). Mesma lógica vale para o fee quando houver custo real por fee.
type AcaoSugerida = { acao: string; tom: string; detalhe: string }
function acaoSugeridaCliente(c: ClienteMargem): AcaoSugerida {
  const receita = c.receita ?? 0
  if (receita <= 0) {
    return { acao: 'Sem receita', tom: TEXTM, detalhe: 'Sem receita no período: fature as entregas na Gestão Empresarial para avaliar a margem.' }
  }
  const mp = c.margem_pct ?? 0
  const custoTotal = (c.custo_direto ?? 0) + (c.indiretas ?? 0)
  // receita que atingiria a meta mantendo o custo; só faz sentido com meta < 100%
  const receitaAlvo = META_MARGEM_FRAC < 1 ? custoTotal / (1 - META_MARGEM_FRAC) : receita
  const reajuste = receitaAlvo - receita
  const reajustePct = receita > 0 ? (reajuste / receita) * 100 : 0
  const alvoTxt = `Para ${META_MARGEM_PCT}% de margem: receita de ${brl(receitaAlvo)} (${brlDelta(reajuste)} · ${pctDelta(reajustePct)}).`
  if (mp >= FOLGA_AMPLIAR_PCT) {
    return { acao: 'Ampliar', tom: VERDE, detalhe: `Margem ${pct(mp)}, bem acima da meta (${META_MARGEM_PCT}%): há folga para ampliar o escopo ou o fee.` }
  }
  if (mp >= META_MARGEM_PCT) {
    return { acao: 'Manter', tom: VERDE, detalhe: `Margem ${pct(mp)}, na meta (${META_MARGEM_PCT}%). Sem reajuste necessário.` }
  }
  if (mp >= META_MARGEM_PCT - 10) {
    return { acao: 'Reajustar', tom: AMARELO, detalhe: alvoTxt }
  }
  return { acao: 'Reajustar ou reduzir escopo', tom: VERMELHO, detalhe: `${alvoTxt} Alternativa: reduzir o custo direto das horas ou o escopo do atendimento.` }
}

type ClienteMargem = {
  cliente_id: string
  cliente_nome: string
  receita: number
  custo_direto: number
  indiretas: number
  margem: number
  margem_pct: number
}
// Custo de horas apontadas SEM cliente (tela 114 · Z2 "custo não vinculado visível"): a margem por cliente só soma
// horas com cliente preenchido; estas ficam de fora de toda margem. Lê fn_pm_rentab_horas_sem_cliente (#7469, aditiva,
// só leitura, mesma guarda de margem). Estado vazio honesto até a RPC existir na base (a tela entra antes do banco).
type SemCliente = {
  ok: boolean
  erro?: string
  periodo?: { ini: string; fim: string }
  custo_sem_cliente?: number
  linhas?: number
  horas?: number
  pessoas?: number
}
type Resposta = {
  ok: boolean
  erro?: string
  periodo: { ini: string; fim: string }
  clientes: ClienteMargem[]
  total_indiretas: number
}
// tela 105 · req 54b08232 — critério de rateio das indiretas da GE DECLARADO e visível (horas ou receita).
// Só leitura: fn_pm_indiretas_rateio já devolve o critério declarado (agency_rateio_config, padrão receita), o total
// rateado no período, a base do rateio e as despesas sem conta no plano (que NÃO entram no rateio). Mesma guarda de
// margem (fn_pm_pode_ver_margem). A tela só EXIBE — não declara nem altera nada (a declaração é na tela de Rateio).
type RateioMeta = {
  ok: boolean
  erro?: string
  criterio?: 'receita' | 'horas'
  base_unidade?: 'receita' | 'horas'
  total_indiretas?: number
  base_total?: number
  nao_classificado?: { n: number; valor: number }
}
// Z2 item 2 (CEO 28/11 · receita REAL por entrega): fee mensal repartido por serviço/entrega, reconciliado com o MRR.
type ReceitaLinha = {
  contrato_id: string
  cliente_nome: string
  servico: string
  tipo_servico: string | null
  quantidade_contratada: number | null
  valor_unitario: number | null
  unidade: string | null
  base_rateio: 'valor_contratado' | 'quantidade' | 'igual' | 'contrato_sem_itens'
  participacao_pct: number
  receita_item: number
  entregas: number
  receita_por_entrega: number | null
  situacao: 'ok' | 'sem_entrega'
}
type ReceitaEntrega = {
  ok: boolean
  erro?: string
  periodo_ref: string
  mrr_total: number
  receita_total: number
  n_entregas: number
  reconcilia: boolean
  linhas: ReceitaLinha[]
}
const BASE_LABEL: Record<ReceitaLinha['base_rateio'], string> = {
  valor_contratado: 'Por valor contratado',
  quantidade: 'Por quantidade',
  igual: 'Por igual',
  contrato_sem_itens: 'Contrato sem itens',
}
// R2 (doc V32 · PM-R R2 — "margem por entrega SOMADA por serviço, cliente/fee, pessoa e mês"): o lado receita somado.
// Agrupa as linhas de "Receita por entrega" (já repartidas do fee) por serviço ou por cliente/fee, client-side, sem
// nova RPC — a soma fecha com a receita distribuída (o MRR do mês). Dá a visão consolidada que faltava para fechar o R2.
type ResumoDim = 'servico' | 'cliente'
type ResumoLinha = { grupo: string; receita: number; linhas: number; participacao: number }

// R2 · dimensão por MÊS: a receita por entrega consolidada nos últimos meses (fn_pm_receita_entrega_mensal, que REUSA
// a fn_pm_receita_por_entrega mês a mês — o mês corrente bate com a tabela acima, RD-38). Mostra como a receita por
// entrega se moveu com o volume. Some sozinha se a RPC ainda não existe na base (tela antes do banco).
type ReceitaMensalLinha = {
  mes: string
  mes_ini: string
  receita_total: number
  n_entregas: number
  receita_por_entrega: number | null
  reconcilia: boolean
}
type ReceitaMensal = { ok: boolean; erro?: string; meses: number; periodo_ref: string; linhas: ReceitaMensalLinha[] }

// Z2 · tela 114 (CEO 28/11 · rentabilidade REAL): CUSTO por serviço, o lado que faltava para a MARGEM por serviço.
// Lê fn_pm_custo_por_servico (custo real = horas medidas × custo/hora, agrupado pelo serviço do job). Se a RPC ainda
// não existe na base (tela antes do banco), a seção se esconde sozinha — igual a "horas sem cliente" acima.
type CustoServLinha = {
  servico_id: string | null
  servico: string
  horas: number
  custo: number
  custo_hora_medio: number | null
  origem_hora: 'medida' | 'manual' | 'mista' | 'indefinida'
  situacao: 'ok' | 'sem_hora'
}
type CustoServico = {
  ok: boolean
  erro?: string
  periodo_ref: string
  custo_total: number
  horas_total: number
  n_servicos: number
  linhas: CustoServLinha[]
}
const ORIGEM_HORA_LABEL: Record<CustoServLinha['origem_hora'], string> = {
  medida: 'Medida', manual: 'Manual', mista: 'Mista', indefinida: 'Indefinida',
}

// Z2 · tela 114 (CEO 28/11 · rentabilidade REAL): MARGEM por entrega = receita por entrega − custo COMPLETO do job
// (folha medida × custo/hora real + terceiros vinculados + indiretas rateadas), alocado por contrato pela mesma
// participação da receita. Lê fn_pm_margem_por_entrega (SECURITY DEFINER, fail-closed por fn_pm_pode_ver_margem),
// mesmo mês da Receita por entrega. Se a RPC ainda não existe na base ou nega acesso, a seção se esconde sozinha.
type MargemEntregaLinha = {
  contrato_id: string
  cliente_nome: string
  servico: string
  tipo_servico: string | null
  receita_item: number
  custo_item: number
  margem_item: number
  margem_pct: number | null
  entregas: number
  receita_por_entrega: number | null
  custo_por_entrega: number | null
  margem_por_entrega: number | null
  dados_insuficientes: boolean
  situacao: 'ok' | 'sem_entrega'
}
type MargemEntrega = {
  ok: boolean
  erro?: string
  periodo_ref: string
  receita_total: number
  custo_total: number
  margem_total: number
  margem_pct: number | null
  n_entregas: number
  custo_avulso: number
  custo_nao_vinculado: { valor?: number } | null
  alerta_periodo: string | null
  linhas: MargemEntregaLinha[]
}

type CampoOrdem = 'margem' | 'receita' | 'custo_direto' | 'margem_pct'
const CAMPOS_ORDEM: { valor: CampoOrdem; rotulo: string }[] = [
  { valor: 'margem', rotulo: 'Margem (R$)' },
  { valor: 'margem_pct', rotulo: 'Margem %' },
  { valor: 'receita', rotulo: 'Receita' },
  { valor: 'custo_direto', rotulo: 'Custo direto' },
]

// ---------- Sinal por fee (tela 114 · R3) ----------
// Lê fn_pm_fee_sinal (SECURITY DEFINER, mês corrente): por fee recorrente ativo, receita − custo real dos jobs do mês
// = margem, comparada à meta (30%). O semáforo e a recomendação (reajustar / reduzir escopo / manter / ampliar) saem
// só desses números. A SIMULAÇÃO do reajuste é client-side: muda a receita por um % e recomputa margem e sinal, sem
// gravar nada (a P&M não escreve financeiro). margem_pct aqui é fração 0..1 (como a RPC devolve).
const META_FEE_FRAC = 0.30 // espelha v_meta de fn_pm_fee_sinal; verde ≥ meta, amarelo ≥ meta−10pts, vermelho abaixo.
type SinalFee = 'verde' | 'amarelo' | 'vermelho' | 'sem_receita'
const COR_FEE: Record<SinalFee, string> = { verde: VERDE, amarelo: AMARELO, vermelho: VERMELHO, sem_receita: TEXTM }
const ROTULO_FEE: Record<SinalFee, string> = {
  verde: 'Na meta', amarelo: 'Perto da meta', vermelho: 'Abaixo da meta', sem_receita: 'Sem receita no mês',
}
const sinalFee = (receita: number, margemFrac: number | null): SinalFee => {
  if (receita <= 0) return 'sem_receita'
  const m = margemFrac ?? 0
  return m >= META_FEE_FRAC ? 'verde' : m >= META_FEE_FRAC - 0.10 ? 'amarelo' : 'vermelho'
}
// Recomendação honesta a partir do sinal (doc V32 · PM-R R3): reajustar / reduzir escopo / manter / ampliar.
const recomendacaoFee = (sinal: SinalFee, margemFrac: number | null): string => {
  if (sinal === 'sem_receita') return 'Definir o fee — sem receita lançada no mês'
  if (sinal === 'vermelho') return 'Reajustar o fee ou reduzir o escopo'
  if (sinal === 'amarelo') return 'Atenção: perto da meta — revisar o escopo'
  if ((margemFrac ?? 0) >= META_FEE_FRAC + 0.20) return 'Espaço para ampliar o escopo'
  return 'Manter'
}
// Simulação do reajuste (what-if): custo fixo, receita × (1 + %); recomputa margem e sinal.
const simularFee = (receita: number, custo: number, reajustePct: number) => {
  const novaReceita = receita * (1 + reajustePct / 100)
  const novaMargem = novaReceita - custo
  const novaMargemFrac = novaReceita > 0 ? novaMargem / novaReceita : null
  return { novaReceita, novaMargem, novaMargemFrac, novoSinal: sinalFee(novaReceita, novaMargemFrac) }
}
type FeeLinha = {
  fee_id: string
  cliente_id: string
  cliente_nome: string
  receita: number
  custo_real: number
  margem: number
  margem_frac: number | null
  sinal: SinalFee
}

const hoje = new Date()
const anoAtual = hoje.getFullYear()
const mesAtual = `${anoAtual}-${String(hoje.getMonth() + 1).padStart(2, '0')}`
const iso = (d: Date) => d.toISOString().slice(0, 10)

export default function RentabilidadePage() {
  const { companyIds } = useCompanyIds()
  const empresa = companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)

  const [ini, setIni] = useState(`${anoAtual}-01-01`)
  const [fim, setFim] = useState(iso(hoje))
  const [dados, setDados] = useState<Resposta | null>(null)
  const [loading, setLoading] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [campoOrdem, setCampoOrdem] = useState<CampoOrdem>('margem')
  const [desc, setDesc] = useState(true)

  // Seção "Receita por entrega" (Z2 item 2): mês de referência próprio (o fee é mensal).
  const [mes, setMes] = useState(mesAtual)
  const [rDados, setRDados] = useState<ReceitaEntrega | null>(null)
  const [rLoading, setRLoading] = useState(false)
  const [rErro, setRErro] = useState<string | null>(null)
  // R2: dimensão do resumo da receita por entrega (somada por serviço ou por cliente/fee).
  const [resumoDim, setResumoDim] = useState<ResumoDim>('servico')
  // R2 · por mês: trend da receita por entrega (últimos 6 meses). Some sozinho se a RPC ainda não existe na base.
  const [rMensal, setRMensal] = useState<ReceitaMensal | null>(null)
  // Custo de horas sem cliente — mesmo período dos clientes acima. Estado vazio honesto se a RPC ainda não existe.
  const [semCliente, setSemCliente] = useState<SemCliente | null>(null)
  // Custo por serviço (mesmo mês da Receita por entrega) — fecha a MARGEM por serviço. Some sozinho se a RPC não existe.
  const [custoServ, setCustoServ] = useState<CustoServico | null>(null)
  // Margem por entrega (Z2 · tela 114): receita − custo COMPLETO do job (folha + terceiros + indiretas) por contrato.
  // Mesmo mês da receita. Some sozinha se a RPC ainda não existe na base (tela antes do banco) ou nega acesso.
  const [margemEntrega, setMargemEntrega] = useState<MargemEntrega | null>(null)
  // tela 105 · req 54b08232 — critério de rateio declarado + base + despesas não classificadas. Some sozinho se a RPC falhar.
  const [rateioMeta, setRateioMeta] = useState<RateioMeta | null>(null)

  // Sinal por fee (R3) — estado próprio: a RPC é do mês corrente, independente do período dos clientes acima.
  const [fees, setFees] = useState<FeeLinha[] | null>(null)
  const [feeErro, setFeeErro] = useState<string | null>(null)
  const [feeCarregando, setFeeCarregando] = useState(false)
  const [reajustePct, setReajustePct] = useState(0) // simulador global de reajuste do fee (%)

  const carregar = useCallback(async () => {
    if (!empresa || !ini || !fim) return
    setLoading(true); setErro(null)
    try {
      const { data, error } = await supabase.rpc('fn_pm_rentabilidade_cliente', {
        p_company_id: empresa, p_ini: ini, p_fim: fim,
      })
      if (error) { console.error('rentabilidade: falha na RPC fn_pm_rentabilidade_cliente', error); setErro(erroAmigavel(error, 'Não foi possível calcular a rentabilidade. Tente de novo.')); setDados(null); return }
      const r = data as Resposta
      if (!r?.ok) {
        setErro(r?.erro === 'sem_acesso'
          ? 'Você não tem permissão para ver margem/rentabilidade nesta empresa.'
          : r?.erro === 'periodo_invalido' ? 'Período inválido.' : 'Não foi possível calcular.')
        setDados(null); return
      }
      setDados(r)
    } catch (e: any) { console.error('rentabilidade: erro ao calcular', e); setErro(erroAmigavel(e, 'Não foi possível calcular a rentabilidade. Tente de novo.')); setDados(null) }
    finally { setLoading(false) }
  }, [empresa, ini, fim])

  useEffect(() => { carregar() }, [carregar])

  const carregarReceita = useCallback(async () => {
    if (!empresa || !mes) return
    setRLoading(true); setRErro(null)
    try {
      const { data, error } = await supabase.rpc('fn_pm_receita_por_entrega', {
        p_company_id: empresa, p_periodo_ref: `${mes}-01`,
      })
      if (error) { console.error('receita-entrega: falha na RPC fn_pm_receita_por_entrega', error); setRErro('Não foi possível calcular a receita por entrega. Tente novamente.'); setRDados(null); return }
      const r = data as ReceitaEntrega
      if (!r?.ok) {
        setRErro(r?.erro === 'sem_acesso'
          ? 'Você não tem permissão para ver receita/margem nesta empresa.'
          : 'Não foi possível calcular a receita por entrega.')
        setRDados(null); return
      }
      setRDados(r)
    } catch (e: any) { console.error('receita-entrega: erro ao calcular', e); setRErro('Não foi possível calcular a receita por entrega. Tente novamente.'); setRDados(null) }
    finally { setRLoading(false) }
  }, [empresa, mes])

  useEffect(() => { carregarReceita() }, [carregarReceita])

  // Receita por entrega por MÊS (últimos 6 meses até o mês de referência). Só leitura; some silenciosamente se a RPC
  // ainda não existe na base (tela antes do banco) ou nega acesso — a seção aparece sozinha quando a função chega à main.
  const carregarReceitaMensal = useCallback(async () => {
    if (!empresa || !mes) { setRMensal(null); return }
    try {
      const { data, error } = await supabase.rpc('fn_pm_receita_entrega_mensal', {
        p_company_id: empresa, p_meses: 6, p_periodo_ref: `${mes}-01`,
      })
      if (error) { console.error('receita-entrega-mensal: RPC fn_pm_receita_entrega_mensal indisponível', error); setRMensal(null); return }
      const r = data as ReceitaMensal
      setRMensal(r?.ok ? r : null)
    } catch (e: any) { console.error('receita-entrega-mensal: erro ao calcular', e); setRMensal(null) }
  }, [empresa, mes])

  useEffect(() => { void carregarReceitaMensal() }, [carregarReceitaMensal])

  // Custo por serviço do mesmo mês da receita. Se a RPC ainda não existe na base (tela antes do banco), esconde a
  // seção de margem silenciosamente — ela aparece sozinha quando fn_pm_custo_por_servico chega à main.
  const carregarCustoServico = useCallback(async () => {
    if (!empresa || !mes) { setCustoServ(null); return }
    try {
      const { data, error } = await supabase.rpc('fn_pm_custo_por_servico', {
        p_company_id: empresa, p_periodo_ref: `${mes}-01`,
      })
      if (error) { console.error('custo-servico: RPC fn_pm_custo_por_servico indisponível', error); setCustoServ(null); return }
      const r = data as CustoServico
      setCustoServ(r?.ok ? r : null)
    } catch (e: any) { console.error('custo-servico: erro ao calcular', e); setCustoServ(null) }
  }, [empresa, mes])

  useEffect(() => { void carregarCustoServico() }, [carregarCustoServico])

  // Margem por entrega do mesmo mês da receita (receita − custo COMPLETO do job). Se a RPC ainda não existe na base
  // (tela antes do banco) ou nega acesso, esconde a seção silenciosamente — ela aparece sozinha quando a função chega.
  const carregarMargemEntrega = useCallback(async () => {
    if (!empresa || !mes) { setMargemEntrega(null); return }
    try {
      const { data, error } = await supabase.rpc('fn_pm_margem_por_entrega', {
        p_company_id: empresa, p_periodo_ref: `${mes}-01`,
      })
      if (error) { console.error('margem-entrega: RPC fn_pm_margem_por_entrega indisponível', error); setMargemEntrega(null); return }
      const r = data as MargemEntrega
      setMargemEntrega(r?.ok ? r : null)
    } catch (e: any) { console.error('margem-entrega: erro ao calcular', e); setMargemEntrega(null) }
  }, [empresa, mes])

  useEffect(() => { void carregarMargemEntrega() }, [carregarMargemEntrega])

  // Critério de rateio das indiretas (req 54b08232): mesma janela dos clientes (ini/fim). Só leitura; some
  // silenciosamente se a RPC não existir ou negar acesso (estado honesto, sem travar a tela).
  const carregarRateioMeta = useCallback(async () => {
    if (!empresa || !ini || !fim) { setRateioMeta(null); return }
    try {
      const { data, error } = await supabase.rpc('fn_pm_indiretas_rateio', {
        p_company_id: empresa, p_ini: ini, p_fim: fim,
      })
      if (error) { console.error('rentabilidade: RPC fn_pm_indiretas_rateio indisponível', error); setRateioMeta(null); return }
      const r = data as RateioMeta
      setRateioMeta(r?.ok ? r : null)
    } catch (e: any) { console.error('rentabilidade: erro no critério de rateio', e); setRateioMeta(null) }
  }, [empresa, ini, fim])

  useEffect(() => { void carregarRateioMeta() }, [carregarRateioMeta])

  // Carrega o custo de horas sem cliente do período. Se a RPC ainda não existe na base (tela antes do banco),
  // esconde a seção silenciosamente (estado vazio honesto) — ela aparece sozinha quando a função chega à main.
  const carregarSemCliente = useCallback(async () => {
    if (!empresa || !ini || !fim) { setSemCliente(null); return }
    try {
      const { data, error } = await supabase.rpc('fn_pm_rentab_horas_sem_cliente', {
        p_company_id: empresa, p_ini: ini, p_fim: fim,
      })
      if (error) { console.error('rentabilidade: RPC fn_pm_rentab_horas_sem_cliente indisponível', error); setSemCliente(null); return }
      const r = data as SemCliente
      setSemCliente(r?.ok ? r : null)
    } catch (e: any) { console.error('rentabilidade: erro no custo sem cliente', e); setSemCliente(null) }
  }, [empresa, ini, fim])

  useEffect(() => { void carregarSemCliente() }, [carregarSemCliente])

  // Carrega o sinal por fee (mês corrente) e resolve o nome do cliente para exibição.
  const carregarFees = useCallback(async () => {
    if (!empresa) return
    setFeeCarregando(true); setFeeErro(null)
    try {
      const { data, error } = await supabase.rpc('fn_pm_fee_sinal', { p_company_id: empresa })
      if (error) { console.error('rentabilidade: falha na RPC fn_pm_fee_sinal', error); setFeeErro(erroAmigavel(error, 'Não foi possível carregar o sinal por fee.')); setFees(null); return }
      const r = data as { ok?: boolean; fees?: any[] }
      if (!r?.ok) { setFeeErro('Não foi possível carregar o sinal por fee.'); setFees(null); return }
      const brutos = (r.fees ?? []) as any[]
      const ids = Array.from(new Set(brutos.map((f) => f.cliente_id).filter(Boolean)))
      const nomes: Record<string, string> = {}
      if (ids.length) {
        const { data: cls } = await supabase.from('agency_clientes').select('id,nome').in('id', ids)
        for (const c of (cls ?? []) as { id: string; nome: string }[]) nomes[c.id] = c.nome
      }
      const linhas: FeeLinha[] = brutos.map((f) => {
        const receita = Number(f.receita ?? 0)
        const custo_real = Number(f.custo_real ?? 0)
        const margem_frac = f.margem_pct === null || f.margem_pct === undefined ? null : Number(f.margem_pct)
        return {
          fee_id: f.fee_id,
          cliente_id: f.cliente_id,
          cliente_nome: nomes[f.cliente_id] ?? 'Cliente sem nome',
          receita,
          custo_real,
          margem: Number(f.margem ?? receita - custo_real),
          margem_frac,
          sinal: (f.sinal as SinalFee) ?? sinalFee(receita, margem_frac),
        }
      }).sort((a, b) => a.margem - b.margem)
      setFees(linhas)
    } catch (e: any) { console.error('rentabilidade: erro no sinal por fee', e); setFeeErro(erroAmigavel(e, 'Não foi possível carregar o sinal por fee.')); setFees(null) }
    finally { setFeeCarregando(false) }
  }, [empresa])

  useEffect(() => { carregarFees() }, [carregarFees])

  const clientes = dados?.clientes ?? []

  const totais = useMemo(() => {
    const receita = clientes.reduce((s, c) => s + (c.receita ?? 0), 0)
    const margem = clientes.reduce((s, c) => s + (c.margem ?? 0), 0)
    const margemMediaPct = receita > 0 ? (margem / receita) * 100 : 0
    const abaixoMeta = clientes.filter(c => (c.margem_pct ?? 0) < META_MARGEM_PCT).length
    return { receita, margem, margemMediaPct, abaixoMeta }
  }, [clientes])

  // Z2 · requisito 8693f086 ("margem por entrega somada por SERVIÇO"): resumo da receita por serviço no mês.
  // Agrega as linhas da Receita por entrega pelo nome do serviço — soma a receita e as entregas de TODOS os contratos —
  // e calcula a receita por entrega média do serviço (receita ÷ entregas; "—" sem entrega medida — RD-38, nunca zero falso).
  // É o lado receita da margem por serviço (o custo por serviço virá com a medição de horas por serviço, próximo slice).
  const porServico = useMemo(() => {
    const linhas = rDados?.linhas ?? []
    const m = new Map<string, { servico: string; receita: number; entregas: number; contratos: Set<string> }>()
    for (const l of linhas) {
      const chave = l.servico || '—'
      const cur = m.get(chave) ?? { servico: chave, receita: 0, entregas: 0, contratos: new Set<string>() }
      cur.receita += Number(l.receita_item ?? 0)
      cur.entregas += Number(l.entregas ?? 0)
      cur.contratos.add(l.contrato_id)
      m.set(chave, cur)
    }
    return Array.from(m.values())
      .map((s) => ({ servico: s.servico, receita: s.receita, entregas: s.entregas, contratos: s.contratos.size }))
      .sort((a, b) => b.receita - a.receita)
  }, [rDados])

  // tela 105 · req 94c1ffa1 (CEO · rentabilidade REAL): MARGEM por serviço = receita por serviço (acima)
  // − (custo direto das horas medidas, fn_pm_custo_por_servico + indiretas da GE rateadas). Casa pelo NOME do
  // serviço. Honesto (RD-38): serviço com custo e sem receita no mês aparece com margem negativa; serviço com
  // receita e SEM hora apontada mostra custo/margem "—" (custo não medido, nunca zero falso). margem só existe
  // quando o custo direto foi medido.
  // Indiretas (SÓ LEITURA): distribui o total já rateado pela GE (rateioMeta.total_indiretas, fn_pm_indiretas_rateio)
  // entre os serviços pela MESMA base declarada — participação na receita (critério 'receita') ou nas horas medidas
  // (critério 'horas'). O resíduo de arredondamento fica no serviço de maior peso, então Σ por serviço = total rateado
  // aos clientes (reconcilia). Sem rateio disponível, a coluna some sozinha e a margem fica só receita − custo direto.
  const margemPorServico = useMemo(() => {
    if (!custoServ) return null
    const receitaDe = new Map(porServico.map((s) => [s.servico, s.receita]))
    const custoDe = new Map(custoServ.linhas.map((l) => [l.servico, l]))
    const chaves = Array.from(new Set<string>([...receitaDe.keys(), ...custoDe.keys()]))

    // Rateio das indiretas por serviço, pela base declarada (receita ou horas), reconciliando com o total da GE.
    const totalIndiretas = rateioMeta?.ok ? (rateioMeta.total_indiretas ?? 0) : 0
    const temIndiretas = !!rateioMeta?.ok && totalIndiretas > 0
    const criterio = rateioMeta?.criterio ?? 'receita'
    const pesoDe = (servico: string): number =>
      criterio === 'horas' ? (custoDe.get(servico)?.horas ?? 0) : (receitaDe.get(servico) ?? 0)
    const pesoTotal = chaves.reduce((acc, s) => acc + pesoDe(s), 0)
    const indiretaDe = new Map<string, number>()
    if (temIndiretas && pesoTotal > 0) {
      let acumulado = 0
      let maiorServ = chaves[0]
      let maiorPeso = -1
      for (const s of chaves) {
        const v = Math.round(((pesoDe(s) / pesoTotal) * totalIndiretas) * 100) / 100
        indiretaDe.set(s, v)
        acumulado += v
        if (pesoDe(s) > maiorPeso) { maiorPeso = pesoDe(s); maiorServ = s }
      }
      const residuo = Math.round((totalIndiretas - acumulado) * 100) / 100
      if (residuo !== 0) indiretaDe.set(maiorServ, Math.round(((indiretaDe.get(maiorServ) ?? 0) + residuo) * 100) / 100)
    }

    const linhas = chaves.map((servico) => {
      const receita = receitaDe.get(servico) ?? 0
      const cl = custoDe.get(servico)
      const temCusto = !!cl && cl.situacao === 'ok'
      const custo = temCusto ? cl!.custo : null
      const indiretas = temIndiretas ? (indiretaDe.get(servico) ?? 0) : null
      // margem só quando o custo direto foi medido; aí desconta também as indiretas rateadas do serviço (quando houver).
      const margem = temCusto ? receita - (custo as number) - (indiretas ?? 0) : null
      const margemPct = margem != null && receita > 0 ? (margem / receita) * 100 : null
      return {
        servico,
        receita,
        custo,
        indiretas,
        margem,
        margemPct,
        origem_hora: (cl?.origem_hora ?? null) as CustoServLinha['origem_hora'] | null,
      }
    })
    // Ordena por margem (as sem custo medido vão para o fim, pela receita).
    linhas.sort((a, b) => {
      if (a.margem == null && b.margem == null) return b.receita - a.receita
      if (a.margem == null) return 1
      if (b.margem == null) return -1
      return b.margem - a.margem
    })
    const custoTotal = custoServ.custo_total
    const receitaTotal = rDados?.receita_total ?? 0
    const indiretasTotal = temIndiretas ? totalIndiretas : null
    const margemTotal = receitaTotal - custoTotal - (indiretasTotal ?? 0)
    const margemTotalPct = receitaTotal > 0 ? (margemTotal / receitaTotal) * 100 : null
    return { linhas, receitaTotal, custoTotal, indiretasTotal, margemTotal, margemTotalPct }
  }, [custoServ, porServico, rDados, rateioMeta])

  const ordenados = useMemo(() => {
    const arr = [...clientes]
    arr.sort((a, b) => {
      const av = a[campoOrdem] ?? 0; const bv = b[campoOrdem] ?? 0
      return desc ? bv - av : av - bv
    })
    return arr
  }, [clientes, campoOrdem, desc])

  const grafico = useMemo(
    () => ordenados.map(c => ({ nome: c.cliente_nome, valor: Number((c.margem_pct ?? 0).toFixed(2)) })),
    [ordenados],
  )

  const colunas: ColunaTabela<ClienteMargem>[] = [
    { chave: 'cliente_nome', titulo: 'Cliente', ajudaChave: 'pm.rentab.cliente', render: (c) => c.cliente_nome },
    { chave: 'receita', titulo: 'Receita', ajudaChave: 'pm.rentab.receita', alinhar: 'fim', render: (c) => brl(c.receita) },
    { chave: 'custo_direto', titulo: 'Custo direto', ajudaChave: 'pm.rentab.custo_direto', alinhar: 'fim', render: (c) => brl(c.custo_direto) },
    { chave: 'indiretas', titulo: 'Indiretas rateadas', ajudaChave: 'pm.rentab.indiretas_rateadas', alinhar: 'fim', render: (c) => brl(c.indiretas) },
    { chave: 'margem', titulo: 'Margem (R$)', ajudaChave: 'pm.rentab.margem', alinhar: 'fim', render: (c) => <strong style={{ color: c.margem < 0 ? VERMELHO : VERDE }}>{brl(c.margem)}</strong> },
    { chave: 'margem_pct', titulo: 'Margem %', ajudaChave: 'pm.rentab.margem_pct', alinhar: 'fim', render: (c) => {
      const s = sinalMargem(c.margem_pct ?? 0)
      return (
        <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: 6, color: COR_SINAL[s] }} title={ROTULO_SINAL[s]}>
          <span aria-hidden style={{ width: 8, height: 8, borderRadius: '50%', background: COR_SINAL[s], display: 'inline-block' }} />
          {pct(c.margem_pct)}
        </span>
      )
    } },
    { chave: 'acao_sugerida', titulo: 'Ação sugerida', ajudaChave: 'pm.rentab.acao_sugerida', render: (c) => {
      const a = acaoSugeridaCliente(c)
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 180 }} data-testid={`rentab-acao-${c.cliente_id}`}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700, color: a.tom }}>
            <span aria-hidden style={{ width: 8, height: 8, borderRadius: '50%', background: a.tom, display: 'inline-block' }} />
            {a.acao}
          </span>
          <span style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>{a.detalhe}</span>
        </div>
      )
    } },
  ]

  // Ponto semáforo reutilizável.
  const Ponto = ({ s }: { s: SinalFee }) => (
    <span aria-hidden style={{ width: 8, height: 8, borderRadius: '50%', background: COR_FEE[s], display: 'inline-block' }} />
  )

  const colunasFee: ColunaTabela<FeeLinha>[] = [
    { chave: 'cliente_nome', titulo: 'Cliente', ajudaChave: 'pm.rentab.cliente', render: (f) => f.cliente_nome },
    { chave: 'receita', titulo: 'Receita do fee', ajudaChave: 'pm.rentab.fee_receita', alinhar: 'fim', render: (f) => brl(f.receita) },
    { chave: 'custo_real', titulo: 'Custo real', ajudaChave: 'pm.rentab.fee_custo', alinhar: 'fim', render: (f) => brl(f.custo_real) },
    { chave: 'margem', titulo: 'Margem (R$)', ajudaChave: 'pm.rentab.fee_margem', alinhar: 'fim', render: (f) => <strong style={{ color: f.margem < 0 ? VERMELHO : VERDE }}>{brl(f.margem)}</strong> },
    { chave: 'margem_frac', titulo: 'Margem %', ajudaChave: 'pm.rentab.fee_margem_pct', alinhar: 'fim', render: (f) => (
      <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: 6, color: COR_FEE[f.sinal] }} title={ROTULO_FEE[f.sinal]}>
        <Ponto s={f.sinal} />{f.margem_frac == null ? '—' : pct(f.margem_frac * 100)}
      </span>
    ) },
    { chave: 'recomendacao', titulo: 'Recomendação', ajudaChave: 'pm.rentab.fee_recomendacao', render: (f) => recomendacaoFee(f.sinal, f.margem_frac) },
    { chave: 'simulacao', titulo: `Simulação (${reajustePct > 0 ? '+' : ''}${reajustePct}%)`, ajudaChave: 'pm.rentab.fee_simulacao', alinhar: 'fim', render: (f) => {
      if (reajustePct === 0) return <span style={{ color: TEXTM }}>—</span>
      const sim = simularFee(f.receita, f.custo_real, reajustePct)
      return (
        <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: 6, color: COR_FEE[sim.novoSinal] }} title={`${ROTULO_FEE[sim.novoSinal]} · nova margem ${brl(sim.novaMargem)}`}>
          <Ponto s={sim.novoSinal} />{sim.novaMargemFrac == null ? '—' : pct(sim.novaMargemFrac * 100)}
        </span>
      )
    } },
  ]

  const resumoFee = useMemo(() => {
    const f = fees ?? []
    const conta = (s: SinalFee) => f.filter(x => x.sinal === s).length
    return { n: f.length, verde: conta('verde'), amarelo: conta('amarelo'), vermelho: conta('vermelho'), semReceita: conta('sem_receita') }
  }, [fees])

  // R2 — receita por entrega somada por serviço ou por cliente/fee (client-side, sobre as linhas já repartidas do fee).
  const resumoReceita = useMemo<ResumoLinha[]>(() => {
    const linhas = rDados?.linhas ?? []
    if (linhas.length === 0) return []
    const total = linhas.reduce((s, l) => s + (l.receita_item ?? 0), 0)
    const mapa = new Map<string, { receita: number; linhas: number }>()
    for (const l of linhas) {
      const chave = resumoDim === 'servico' ? (l.servico || '(sem serviço)') : (l.cliente_nome || '(sem cliente)')
      const atual = mapa.get(chave) ?? { receita: 0, linhas: 0 }
      atual.receita += l.receita_item ?? 0
      atual.linhas += 1
      mapa.set(chave, atual)
    }
    return Array.from(mapa.entries())
      .map(([grupo, v]) => ({ grupo, receita: v.receita, linhas: v.linhas, participacao: total > 0 ? (v.receita / total) * 100 : 0 }))
      .sort((a, b) => b.receita - a.receita)
  }, [rDados, resumoDim])

  // R2 · por mês: dados do gráfico de barras (receita por entrega mês a mês). "mês/ano" curto no eixo (pt-BR).
  const rMensalGraf = useMemo(() => {
    const linhas = rMensal?.linhas ?? []
    return linhas.map((l) => {
      const [ano, m] = l.mes.split('-')
      const d = new Date(Number(ano), Number(m) - 1, 1)
      return {
        rotulo: d.toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' }).replace('.', ''),
        valor: l.receita_por_entrega ?? 0,
        temEntrega: l.n_entregas > 0,
        entregas: l.n_entregas,
      }
    })
  }, [rMensal])
  const rMensalTemDado = rMensalGraf.some((g) => g.temEntrega)

  const label: CSSProperties = { fontSize: 'var(--ps-fs-sm)', color: TEXTM, display: 'flex', alignItems: 'center', gap: 4 }
  const inputS: CSSProperties = {
    border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo)', padding: '8px 10px', fontSize: 'var(--ps-fs-sm)',
    color: 'var(--ps-texto)', background: 'var(--ps-superficie)', fontFamily: 'inherit',
  }

  const semDados = !!dados && clientes.length === 0

  return (
    <PaginaPremium
      titulo="Rentabilidade por cliente"
      subtitulo={`Margem real de cada cliente no período: receita menos o custo direto das horas e menos as despesas indiretas da empresa rateadas. O semáforo compara a margem % com a meta da carteira (${META_MARGEM_PCT}%): verde na meta, amarelo até 10 pontos abaixo, vermelho abaixo disso.`}
    >
      {/* Filtros */}
      <div className="flex flex-wrap items-end" style={{ gap: 'var(--ps-space-4)', marginBottom: 'var(--ps-space-4)' }}>
        <label style={{ ...label, flexWrap: 'wrap', gap: 8 }}>
          <span className="flex items-center" style={{ gap: 4 }}>
            Período <AjudaCampo chave="pm.rentab.periodo" rota={ROTA} />
          </span>
          <input type="date" aria-label="Data inicial" value={ini} onChange={e => setIni(e.target.value)} style={inputS} />
          <span style={{ color: TEXTM }}>até</span>
          <input type="date" aria-label="Data final" value={fim} onChange={e => setFim(e.target.value)} style={inputS} />
        </label>
        <label style={{ ...label, flexWrap: 'wrap', gap: 8 }}>
          <span className="flex items-center" style={{ gap: 4 }}>
            Ordenar por <AjudaCampo chave="pm.rentab.ordenar" rota={ROTA} />
          </span>
          <select aria-label="Ordenar por" value={campoOrdem} onChange={e => setCampoOrdem(e.target.value as CampoOrdem)} style={inputS}>
            {CAMPOS_ORDEM.map(o => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}
          </select>
          <button
            type="button"
            onClick={() => setDesc(d => !d)}
            aria-label={desc ? 'Maior primeiro' : 'Menor primeiro'}
            style={{ ...inputS, cursor: 'pointer', fontWeight: 600 }}
          >
            {desc ? 'Maior primeiro' : 'Menor primeiro'}
          </button>
        </label>
      </div>

      {/* tela 102 · req b5eef5f7 — fronteira P&M × GE na Rentabilidade (mesmo padrão de #8214/#8223/#8233):
          a tela deixa claro que o faturamento (receita) e as despesas da empresa vivem na Gestão Empresarial;
          aqui a P&M só LÊ esses números para calcular a margem por cliente × hora. Nenhum número muda nem o
          dinheiro se move aqui. RD-106: tinta do token destaque sobre a superfície, sem hex. RD-95: "?" do banco. */}
      <div style={{ margin: '0 0 var(--ps-space-4)', border: '1px solid var(--ps-borda)', borderLeft: '3px solid var(--ps-destaque)', borderRadius: 'var(--ps-raio-cartao, 12px)', background: 'var(--ps-superficie)', padding: '10px 12px' }}>
        <div style={{ display: 'inline-flex', alignItems: 'center', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 700, color: 'var(--ps-texto)', marginBottom: 2 }}>
          A receita e o custo vêm da GE; a margem por hora é da P&M<AjudaCampo chave="pm.rentab.fronteira_ge" rota={ROTA} />
        </div>
        <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>
          A <strong>receita faturada</strong> ao cliente e as <strong>despesas da empresa</strong> nascem e são lançadas na <strong>Gestão Empresarial</strong>. Aqui na P&M a margem de cada cliente é <strong>calculada por leitura</strong>: receita menos o custo direto das horas apontadas e menos as despesas indiretas rateadas. Esta tela <strong>não fatura nem lança nada</strong> — para faturar ou registrar despesas, use a Gestão Empresarial.
        </div>
      </div>

      {/* tela 105 · req 54b08232 — critério de rateio das indiretas da GE DECLARADO e visível. Só leitura: declara
          qual base reparte as despesas indiretas (receita faturada ou horas apontadas), quanto foi rateado e quais
          despesas ficaram de fora por não ter conta no plano. A declaração do critério é na tela de Rateio; aqui a
          Rentabilidade só EXIBE. RD-106: borda/token destaque, sem hex. RD-95: "?" do banco (chave existente). */}
      {rateioMeta && (
        <div style={{ margin: '0 0 var(--ps-space-4)', border: '1px solid var(--ps-borda)', borderLeft: '3px solid var(--ps-destaque)', borderRadius: 'var(--ps-raio-cartao, 12px)', background: 'var(--ps-superficie)', padding: '10px 12px' }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 700, color: 'var(--ps-texto)', marginBottom: 2 }}>
            Indiretas rateadas por {rateioMeta.criterio === 'horas' ? 'horas apontadas' : 'receita faturada'}<AjudaCampo chave="pm.rentab.indiretas_rateadas" rota={ROTA} />
          </div>
          <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>
            Critério declarado da empresa: <strong>{rateioMeta.criterio === 'horas' ? 'horas apontadas por cliente' : 'receita faturada por cliente'}</strong>. No período, <strong>{brl(rateioMeta.total_indiretas ?? 0)}</strong> de despesas indiretas da Gestão Empresarial são rateados sobre uma base de <strong>{rateioMeta.criterio === 'horas' ? `${(rateioMeta.base_total ?? 0).toLocaleString('pt-BR')} h` : brl(rateioMeta.base_total ?? 0)}</strong>.
            {rateioMeta.nao_classificado && rateioMeta.nao_classificado.n > 0 ? (
              <> Há <strong>{rateioMeta.nao_classificado.n}</strong> despesa(s) sem conta no plano ({brl(rateioMeta.nao_classificado.valor)}) que <strong>não entram</strong> no rateio — classifique na Gestão Empresarial para incluí-las.</>
            ) : null}
          </div>
        </div>
      )}

      {erro && <div style={{ marginBottom: 'var(--ps-space-4)' }}><ErroAmigavel titulo="Não foi possível calcular a rentabilidade" descricao={erro} aoTentar={() => void carregar()} /></div>}

      {dados && !erro && (
        <>
          {/* KPIs */}
          <FaixaKpi
            itens={[
              { rotulo: 'Receita total', valor: brl(totais.receita), ajudaChave: 'pm.rentab.receita' },
              {
                rotulo: 'Margem total',
                valor: <span style={{ color: totais.margem < 0 ? VERMELHO : VERDE }}>{brl(totais.margem)}</span>,
                ajudaChave: 'pm.rentab.margem',
              },
              {
                rotulo: 'Margem média da carteira',
                valor: <span style={{ color: totais.margemMediaPct < 0 ? VERMELHO : VERDE }}>{pct(totais.margemMediaPct)}</span>,
                ajudaChave: 'pm.rentab.margem_media',
              },
              {
                rotulo: `Clientes abaixo da meta (${META_MARGEM_PCT}%)`,
                valor: <span style={{ color: totais.abaixoMeta > 0 ? VERMELHO : VERDE }}>{totais.abaixoMeta}</span>,
                ajudaChave: 'pm.rentab.abaixo_meta',
              },
            ]}
          />

          {semDados ? (
            <EstadoVazio
              titulo="Nenhum cliente com movimento no período"
              descricao="A rentabilidade por cliente aparece quando há receita faturada, horas apontadas ou despesas da empresa no período. Ajuste as datas ou registre o faturamento e o apontamento dos clientes na Gestão Empresarial e no P&M."
            />
          ) : (
            <>
              {/* Gráfico de margem % por cliente — barra verde (lucro) / vermelha (prejuízo) */}
              <div style={{ marginBottom: 'var(--ps-space-4)' }}>
                <CardGrafico titulo="Margem % por cliente" ajudaChave="pm.rentab.graf_margem" altura={Math.max(220, grafico.length * 46)}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={grafico} layout="vertical" margin={{ left: 8, right: 24 }}>
                      <XAxis type="number" tickFormatter={(v) => `${v}%`} stroke="var(--ps-borda)" tick={{ fontSize: FONTE_EIXO, fill: 'var(--ps-texto-suave)' }} />
                      <YAxis type="category" dataKey="nome" width={150} stroke="var(--ps-borda)" tick={{ fontSize: FONTE_EIXO, fill: 'var(--ps-texto-suave)' }} />
                      <Tooltip
                        formatter={(v: any) => [`${Number(v).toFixed(2)}%`, 'Margem']}
                        cursor={{ fill: 'color-mix(in srgb, var(--ps-texto) 6%, transparent)' }}
                        contentStyle={{ background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo)', fontSize: 'var(--ps-fs-sm)' }}
                        labelStyle={{ color: 'var(--ps-texto)' }}
                        itemStyle={{ color: 'var(--ps-texto)' }}
                      />
                      <Bar dataKey="valor" radius={[0, 4, 4, 0]}>
                        {grafico.map((g, i) => <Cell key={i} fill={COR_SINAL[sinalMargem(g.valor)]} />)}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </CardGrafico>
              </div>

              {/* Tabela ordenável */}
              <TabelaPremium
                colunas={colunas}
                linhas={ordenados}
                chaveLinha={(c) => c.cliente_id}
                carregando={loading}
              />
            </>
          )}
        </>
      )}

      {/* ───────── Z2 item 2: RECEITA POR ENTREGA ───────── */}
      <section style={{ marginTop: 'var(--ps-space-6)', borderTop: '1px solid var(--ps-borda)', paddingTop: 'var(--ps-space-5)' }}>
        <div style={{ marginBottom: 'var(--ps-space-3)' }}>
          <h2 style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, color: 'var(--ps-texto)', margin: 0 }}>Receita por entrega</h2>
          <p style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, margin: '4px 0 0' }}>
            O fee mensal de cada contrato recorrente repartido entre os serviços contratados e, dentro de cada serviço,
            entre as entregas do mês. A soma fecha com o MRR — é o lado receita da margem por entrega.
          </p>
        </div>

        <div className="flex flex-wrap items-end" style={{ gap: 'var(--ps-space-4)', marginBottom: 'var(--ps-space-4)' }}>
          <label style={{ ...label, flexWrap: 'wrap', gap: 8 }}>
            <span className="flex items-center" style={{ gap: 4 }}>
              Mês de referência <AjudaCampo chave="pm.receita_entrega.mes" rota={ROTA} />
            </span>
            <input type="month" aria-label="Mês de referência" value={mes} onChange={e => setMes(e.target.value)} style={inputS} />
          </label>
        </div>

        {rErro && <div style={{ marginBottom: 'var(--ps-space-4)' }}><ErroAmigavel titulo="Não foi possível calcular a receita por entrega" descricao={rErro} aoTentar={() => void carregarReceita()} /></div>}
        {rLoading && <div style={{ color: TEXTM, padding: 'var(--ps-space-3)' }}>Calculando…</div>}

        {rDados && !rLoading && (
          <>
            <FaixaKpi
              itens={[
                { rotulo: 'Receita recorrente (MRR)', valor: brl(rDados.mrr_total), ajudaChave: 'pm.receita_entrega.mrr' },
                {
                  rotulo: 'Receita distribuída',
                  valor: <span style={{ color: rDados.reconcilia ? 'var(--ps-texto)' : VERMELHO }}>{brl(rDados.receita_total)}</span>,
                  apoio: rDados.reconcilia ? 'Reconciliada com o MRR' : 'Não reconciliou — verifique',
                  ajudaChave: 'pm.receita_entrega.receita_total',
                },
                { rotulo: 'Entregas no mês', valor: num(rDados.n_entregas), ajudaChave: 'pm.receita_entrega.n_entregas' },
              ]}
            />

            {rDados.linhas.length === 0 ? (
              <EstadoVazio
                titulo="Nenhum contrato recorrente ativo no mês"
                descricao="A receita por entrega aparece quando a empresa tem contratos recorrentes ativos (com fee mensal) no mês escolhido. Cadastre o contrato e o escopo (serviços) para repartir a receita por serviço e por entrega."
                acao={(
                  <Link href="/dashboard/pm/contratos" style={{ background: 'var(--ps-estrutura)', color: 'white', borderRadius: 'var(--ps-raio-botao)', padding: '8px 14px', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, textDecoration: 'none' }}>
                    Ir para Contratos
                  </Link>
                )}
              />
            ) : (
              <div style={{ background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-cartao)', overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 640 }}>
                  <thead>
                    <tr style={{ background: 'var(--ps-fundo)' }}>
                      <th style={th()}>Cliente <AjudaCampo chave="pm.receita_entrega.cliente" rota={ROTA} /></th>
                      <th style={th()}>Serviço / Entrega <AjudaCampo chave="pm.receita_entrega.servico" rota={ROTA} /></th>
                      <th style={th()}>Base do rateio <AjudaCampo chave="pm.receita_entrega.base" rota={ROTA} /></th>
                      <th style={th('right')}>Receita do serviço <AjudaCampo chave="pm.receita_entrega.receita_item" rota={ROTA} alinhar="fim" /></th>
                      <th style={th('right')}>Entregas <AjudaCampo chave="pm.receita_entrega.entregas" rota={ROTA} alinhar="fim" /></th>
                      <th style={th('right')}>Receita por entrega <AjudaCampo chave="pm.receita_entrega.receita_por_entrega" rota={ROTA} alinhar="fim" /></th>
                    </tr>
                  </thead>
                  <tbody>
                    {rDados.linhas.map((l, i) => (
                      <tr key={`${l.contrato_id}-${l.servico}-${i}`} style={{ borderTop: '1px solid var(--ps-borda)' }}>
                        <td style={td()}>{l.cliente_nome}</td>
                        <td style={td()}>
                          {l.servico}
                          {l.quantidade_contratada != null && (
                            <span style={{ color: TEXTM }}> · {num(l.quantidade_contratada)}{l.unidade ? ` ${l.unidade}` : ''}/mês</span>
                          )}
                        </td>
                        <td style={td()}><span style={{ color: TEXTM }}>{BASE_LABEL[l.base_rateio]}</span></td>
                        <td style={td('right')}>{brl(l.receita_item)}</td>
                        <td style={td('right')}>{num(l.entregas)}</td>
                        <td style={td('right')}>
                          {l.receita_por_entrega != null
                            ? brl(l.receita_por_entrega)
                            : <span style={{ color: TEXTM }} title="Sem entrega medida no mês (dados insuficientes)">—</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr style={{ borderTop: '2px solid var(--ps-borda)', background: 'var(--ps-fundo)', fontWeight: 700 }}>
                      <td style={td()} colSpan={3}>Total ({rDados.linhas.length} linha(s))</td>
                      <td style={td('right')}>{brl(rDados.receita_total)}</td>
                      <td style={td('right')}>{num(rDados.n_entregas)}</td>
                      <td style={td('right')}>—</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}

            {/* Por serviço (Z2 · 8693f086): a mesma receita somada por serviço, com a receita por entrega média. */}
            {porServico.length > 0 && (
              <div style={{ marginTop: 'var(--ps-space-5)' }}>
                <h3 style={{ fontSize: 'var(--ps-fs-md)', fontWeight: 700, color: 'var(--ps-texto)', margin: '0 0 4px' }}>Por serviço</h3>
                <p style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, margin: '0 0 var(--ps-space-3)' }}>
                  A mesma receita acima somada por serviço (todos os contratos recorrentes do mês), com a receita por entrega
                  média de cada serviço. Mostra onde o fee se concentra, por tipo de trabalho.
                </p>
                <div style={{ background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-cartao)', overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 520 }}>
                    <thead>
                      <tr style={{ background: 'var(--ps-fundo)' }}>
                        <th style={th()}>Serviço <AjudaCampo chave="pm.receita_entrega.servico" rota={ROTA} /></th>
                        <th style={th('right')}>Receita do serviço <AjudaCampo chave="pm.receita_entrega.receita_item" rota={ROTA} alinhar="fim" /></th>
                        <th style={th('right')}>Entregas <AjudaCampo chave="pm.receita_entrega.entregas" rota={ROTA} alinhar="fim" /></th>
                        <th style={th('right')}>Receita por entrega <AjudaCampo chave="pm.receita_entrega.receita_por_entrega" rota={ROTA} alinhar="fim" /></th>
                      </tr>
                    </thead>
                    <tbody>
                      {porServico.map((s, i) => (
                        <tr key={`${s.servico}-${i}`} style={{ borderTop: '1px solid var(--ps-borda)' }}>
                          <td style={td()}>
                            {s.servico}
                            {s.contratos > 1 && <span style={{ color: TEXTM }}> · {num(s.contratos)} contratos</span>}
                          </td>
                          <td style={td('right')}>{brl(s.receita)}</td>
                          <td style={td('right')}>{num(s.entregas)}</td>
                          <td style={td('right')}>
                            {s.entregas > 0
                              ? brl(s.receita / s.entregas)
                              : <span style={{ color: TEXTM }} title="Sem entrega medida no mês (dados insuficientes)">—</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr style={{ borderTop: '2px solid var(--ps-borda)', background: 'var(--ps-fundo)', fontWeight: 700 }}>
                        <td style={td()}>Total ({porServico.length} serviço(s))</td>
                        <td style={td('right')}>{brl(rDados.receita_total)}</td>
                        <td style={td('right')}>{num(rDados.n_entregas)}</td>
                        <td style={td('right')}>—</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            )}

            {/* R2 — Receita somada por serviço / cliente-fee (roll-up client-side das linhas acima): acrescenta a
                dimensão por cliente/fee e a participação de cada grupo, sobre a mesma receita por entrega do mês. */}
            {rDados.linhas.length > 0 && (
              <div style={{ marginTop: 'var(--ps-space-5)' }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'end', justifyContent: 'space-between', gap: 'var(--ps-space-4)', marginBottom: 'var(--ps-space-3)' }}>
                  <div>
                    <div style={{ fontSize: 'var(--ps-fs-md)', fontWeight: 700, color: 'var(--ps-texto)' }}>Receita somada</div>
                    <div style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, marginTop: 2 }}>
                      A receita por entrega do mês consolidada por serviço ou por cliente/fee. A soma fecha com a receita
                      distribuída (o MRR do mês) — é o lado receita da margem por serviço e por cliente.
                    </div>
                  </div>
                  <label style={{ ...label, flexWrap: 'wrap', gap: 8 }}>
                    <span className="flex items-center" style={{ gap: 4 }}>
                      Somar por <AjudaCampo chave="pm.receita_entrega.resumo_dimensao" rota={ROTA} />
                    </span>
                    <select aria-label="Somar por" value={resumoDim} onChange={e => setResumoDim(e.target.value as ResumoDim)} style={inputS}>
                      <option value="servico">Serviço</option>
                      <option value="cliente">Cliente / fee</option>
                    </select>
                  </label>
                </div>
                <div style={{ background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-cartao)', overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 420 }}>
                    <thead>
                      <tr style={{ background: 'var(--ps-fundo)' }}>
                        <th style={th()}>{resumoDim === 'servico' ? 'Serviço' : 'Cliente / fee'} <AjudaCampo chave="pm.receita_entrega.resumo_grupo" rota={ROTA} /></th>
                        <th style={th('right')}>Receita somada <AjudaCampo chave="pm.receita_entrega.resumo_receita" rota={ROTA} alinhar="fim" /></th>
                        <th style={th('right')}>Participação <AjudaCampo chave="pm.receita_entrega.resumo_participacao" rota={ROTA} alinhar="fim" /></th>
                      </tr>
                    </thead>
                    <tbody>
                      {resumoReceita.map((r) => (
                        <tr key={r.grupo} style={{ borderTop: '1px solid var(--ps-borda)' }}>
                          <td style={td()}>{r.grupo}</td>
                          <td style={td('right')}>{brl(r.receita)}</td>
                          <td style={td('right')}>{pct(r.participacao)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr style={{ borderTop: '2px solid var(--ps-borda)', background: 'var(--ps-fundo)', fontWeight: 700 }}>
                        <td style={td()}>Total ({resumoReceita.length} {resumoDim === 'servico' ? 'serviço(s)' : 'cliente(s)'})</td>
                        <td style={td('right')}>{brl(rDados.receita_total)}</td>
                        <td style={td('right')}>{pct(100)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            )}
          </>
        )}

        {/* R2 · por MÊS (req 8693f086): a receita por entrega consolidada nos últimos 6 meses. Independente do estado
            acima (RPC própria) e some sozinha se a função ainda não existe na base. */}
        {rMensal && rMensalTemDado && (
          <div style={{ marginTop: 'var(--ps-space-5)' }}>
            <h3 style={{ fontSize: 'var(--ps-fs-md)', fontWeight: 700, color: 'var(--ps-texto)', margin: '0 0 4px' }}>Por mês</h3>
            <p style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, margin: '0 0 var(--ps-space-3)' }}>
              A receita por entrega mês a mês (últimos 6 meses até o mês escolhido): o fee recorrente do mês dividido pelo
              total de entregas daquele mês. Mostra como cada entrega vem rendendo conforme o volume sobe ou desce — mês
              sem entrega não aparece (não há base).
            </p>
            <CardGrafico titulo="Receita por entrega por mês" ajudaChave="pm.receita_entrega.por_mes" altura={260}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={rMensalGraf} margin={{ left: 8, right: 16, top: 8 }}>
                  <XAxis dataKey="rotulo" stroke="var(--ps-borda)" tick={{ fontSize: FONTE_EIXO, fill: 'var(--ps-texto-suave)' }} />
                  <YAxis tickFormatter={(v) => brl(Number(v))} width={90} stroke="var(--ps-borda)" tick={{ fontSize: FONTE_EIXO, fill: 'var(--ps-texto-suave)' }} />
                  <Tooltip
                    formatter={(v: any, _n: any, p: any) => [`${brl(Number(v))} · ${num(p?.payload?.entregas ?? 0)} entrega(s)`, 'Receita por entrega']}
                    cursor={{ fill: 'color-mix(in srgb, var(--ps-texto) 6%, transparent)' }}
                    contentStyle={{ background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo)', fontSize: 'var(--ps-fs-sm)' }}
                    labelStyle={{ color: 'var(--ps-texto)' }}
                    itemStyle={{ color: 'var(--ps-texto)' }}
                  />
                  <Bar dataKey="valor" radius={[4, 4, 0, 0]}>
                    {rMensalGraf.map((g, i) => (
                      <Cell key={i} fill={g.temEntrega ? 'var(--ps-estrutura)' : 'var(--ps-borda)'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </CardGrafico>
          </div>
        )}
      </section>

      {/* ---------- Margem por entrega (tela 114 · Z2 · rentabilidade REAL: receita − custo COMPLETO do job) ----------
          Lê fn_pm_margem_por_entrega: a receita por entrega (fee repartido) menos o custo completo do job alocado por
          contrato (folha medida × custo/hora real + terceiros vinculados + indiretas rateadas), pela mesma participação
          da receita. É a base única da rentabilidade do fee que o CEO pediu. Some sozinha se a RPC não existe/nega
          acesso. Jobs avulsos (sem contrato) e terceiros ainda sem job aparecem à parte — nunca escondidos. RD-95: "?"
          do banco em cada KPI e coluna; RD-106: tokens, sem hex cravado. */}
      {margemEntrega && (
        <section style={{ marginTop: 'var(--ps-space-6)' }}>
          <div style={{ marginBottom: 'var(--ps-space-3)' }}>
            <h2 style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, color: 'var(--ps-texto)', margin: 0 }}>Margem por entrega</h2>
            <p style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, margin: '4px 0 0' }}>
              A receita por entrega (o fee repartido acima) menos o <strong>custo completo do job</strong> — horas medidas
              × custo/hora real, mais terceiros vinculados e indiretas rateadas — alocado por contrato pela mesma
              participação da receita. É a rentabilidade real do fee: quanto sobra por serviço e por peça entregue.
              Serviço com custo e sem receita no mês aparece com margem negativa; sem entrega medida mostra “—” (custo
              ainda não medido, nunca zero falso).
            </p>
          </div>

          {margemEntrega.alerta_periodo === 'custo_do_mes_corrente' && (
            <div style={{ margin: '0 0 var(--ps-space-3)', border: '1px solid var(--ps-borda)', borderLeft: '3px solid var(--ps-destaque)', borderRadius: 'var(--ps-raio-cartao, 12px)', background: 'var(--ps-superficie)', padding: '8px 12px', fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>
              O custo dos jobs usa o mês corrente (o apontamento de horas é sempre do mês atual); a receita é a do mês
              escolhido. Em meses anteriores, compare a receita com cuidado.
            </div>
          )}

          <FaixaKpi
            itens={[
              { rotulo: 'Receita do mês', valor: brl(margemEntrega.receita_total), ajudaChave: 'pm.margem_entrega.kpi_receita' },
              { rotulo: 'Custo completo', valor: brl(margemEntrega.custo_total), ajudaChave: 'pm.margem_entrega.kpi_custo' },
              {
                rotulo: 'Margem do mês',
                valor: <span style={{ color: margemEntrega.margem_total >= 0 ? VERDE : VERMELHO }}>{brl(margemEntrega.margem_total)}</span>,
                ajudaChave: 'pm.margem_entrega.kpi_margem',
              },
              {
                rotulo: 'Margem %',
                valor: margemEntrega.margem_pct != null
                  ? <span style={{ color: margemEntrega.margem_pct >= 0 ? VERDE : VERMELHO }}>{pct(margemEntrega.margem_pct)}</span>
                  : '—',
                ajudaChave: 'pm.margem_entrega.kpi_margem_pct',
              },
            ]}
          />

          {margemEntrega.linhas.length === 0 ? (
            <EstadoVazio
              titulo="Sem contratos recorrentes para medir a margem no mês"
              descricao="A margem por entrega aparece quando há contrato recorrente ativo (com fee mensal) no mês escolhido. Cadastre o contrato e o escopo (serviços) e aponte as horas da equipe por job para ver a rentabilidade real por serviço e por entrega."
            />
          ) : (
            <div style={{ background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-cartao)', overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 760 }}>
                <thead>
                  <tr style={{ background: 'var(--ps-fundo)' }}>
                    <th style={th()}>Cliente <AjudaCampo chave="pm.receita_entrega.cliente" rota={ROTA} /></th>
                    <th style={th()}>Serviço <AjudaCampo chave="pm.receita_entrega.servico" rota={ROTA} /></th>
                    <th style={th('right')}>Receita <AjudaCampo chave="pm.receita_entrega.receita_item" rota={ROTA} alinhar="fim" /></th>
                    <th style={th('right')}>Custo alocado <AjudaCampo chave="pm.margem_entrega.custo_item" rota={ROTA} alinhar="fim" /></th>
                    <th style={th('right')}>Margem <AjudaCampo chave="pm.margem_entrega.margem_item" rota={ROTA} alinhar="fim" /></th>
                    <th style={th('right')}>Margem % <AjudaCampo chave="pm.margem_entrega.margem_pct" rota={ROTA} alinhar="fim" /></th>
                    <th style={th('right')}>Custo por entrega <AjudaCampo chave="pm.margem_entrega.custo_por_entrega" rota={ROTA} alinhar="fim" /></th>
                    <th style={th('right')}>Margem por entrega <AjudaCampo chave="pm.margem_entrega.margem_por_entrega" rota={ROTA} alinhar="fim" /></th>
                  </tr>
                </thead>
                <tbody>
                  {margemEntrega.linhas.map((l, i) => (
                    <tr key={`${l.contrato_id}-${l.servico}-${i}`} style={{ borderTop: '1px solid var(--ps-borda)' }}>
                      <td style={td()}>{l.cliente_nome}</td>
                      <td style={td()}>
                        {l.servico}
                        {l.dados_insuficientes && (
                          <span style={{ color: TEXTM }} title="Há entrega no mês mas algum job do contrato está sem custo/hora medido — a margem subestima o custo"> · dados insuficientes</span>
                        )}
                      </td>
                      <td style={td('right')}>{l.receita_item > 0 ? brl(l.receita_item) : <span style={{ color: TEXTM }}>—</span>}</td>
                      <td style={td('right')}>{brl(l.custo_item)}</td>
                      <td style={td('right')}>
                        <span style={{ color: l.margem_item >= 0 ? VERDE : VERMELHO, fontWeight: 600 }}>{brl(l.margem_item)}</span>
                      </td>
                      <td style={td('right')}>
                        {l.margem_pct != null
                          ? <span style={{ color: l.margem_pct >= 0 ? VERDE : VERMELHO }}>{pct(l.margem_pct)}</span>
                          : <span style={{ color: TEXTM }}>—</span>}
                      </td>
                      <td style={td('right')}>
                        {l.custo_por_entrega != null
                          ? brl(l.custo_por_entrega)
                          : <span style={{ color: TEXTM }} title="Sem entrega medida no mês (dados insuficientes)">—</span>}
                      </td>
                      <td style={td('right')}>
                        {l.margem_por_entrega != null
                          ? <span style={{ color: l.margem_por_entrega >= 0 ? VERDE : VERMELHO }}>{brl(l.margem_por_entrega)}</span>
                          : <span style={{ color: TEXTM }} title="Sem entrega medida no mês (dados insuficientes)">—</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr style={{ borderTop: '2px solid var(--ps-borda)', background: 'var(--ps-fundo)', fontWeight: 700 }}>
                    <td style={td()} colSpan={2}>Total ({margemEntrega.linhas.length} linha(s))</td>
                    <td style={td('right')}>{brl(margemEntrega.receita_total)}</td>
                    <td style={td('right')}>{brl(margemEntrega.custo_total)}</td>
                    <td style={td('right')}>
                      <span style={{ color: margemEntrega.margem_total >= 0 ? VERDE : VERMELHO }}>{brl(margemEntrega.margem_total)}</span>
                    </td>
                    <td style={td('right')}>{margemEntrega.margem_pct != null ? pct(margemEntrega.margem_pct) : '—'}</td>
                    <td style={td('right')}>—</td>
                    <td style={td('right')}>—</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}

          {/* Custos fora da margem do fee — mostrados à parte, nunca escondidos (Z2 "custo não vinculado visível"). */}
          {(margemEntrega.custo_avulso > 0 || (margemEntrega.custo_nao_vinculado?.valor ?? 0) > 0) && (
            <div style={{ marginTop: 'var(--ps-space-3)', display: 'flex', flexWrap: 'wrap', gap: 'var(--ps-space-4)' }}>
              {margemEntrega.custo_avulso > 0 && (
                <div style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  Custo de jobs sem contrato (avulsos): <strong style={{ color: 'var(--ps-texto)' }}>{brl(margemEntrega.custo_avulso)}</strong>
                  <AjudaCampo chave="pm.margem_entrega.custo_avulso" rota={ROTA} />
                </div>
              )}
              {(margemEntrega.custo_nao_vinculado?.valor ?? 0) > 0 && (
                <div style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  Terceiros ainda sem job vinculado: <strong style={{ color: 'var(--ps-texto)' }}>{brl(margemEntrega.custo_nao_vinculado?.valor ?? 0)}</strong>
                  <AjudaCampo chave="pm.margem_entrega.nao_vinculado" rota={ROTA} />
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* ---------- Margem por serviço (tela 114 · Z2 · rentabilidade REAL: receita − custo por serviço) ---------- */}
      {margemPorServico && (
        <section style={{ marginTop: 'var(--ps-space-6)' }}>
          <div style={{ marginBottom: 'var(--ps-space-3)' }}>
            <h2 style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, color: 'var(--ps-texto)', margin: 0 }}>Margem por serviço</h2>
            <p style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, margin: '4px 0 0' }}>
              A receita por serviço (do fee repartido acima) menos o custo real das horas medidas no serviço e menos as
              despesas indiretas da empresa rateadas. É a rentabilidade por tipo de trabalho — onde a agência ganha e onde
              o trabalho sai mais caro que a receita. As indiretas usam a mesma base declarada (receita ou horas) e somam
              o mesmo total rateado aos clientes. Serviço com custo e sem receita no mês aparece com margem negativa;
              serviço com receita e sem hora apontada mostra “—” (custo ainda não medido, nunca zero falso).
            </p>
          </div>

          <FaixaKpi
            itens={[
              { rotulo: 'Receita no mês', valor: brl(margemPorServico.receitaTotal), ajudaChave: 'pm.margem_servico.receita_total' },
              { rotulo: 'Custo medido', valor: brl(margemPorServico.custoTotal), ajudaChave: 'pm.margem_servico.custo_total' },
              ...(margemPorServico.indiretasTotal != null
                ? [{ rotulo: 'Indiretas rateadas', valor: brl(margemPorServico.indiretasTotal), ajudaChave: 'pm.margem_servico.indiretas' }]
                : []),
              {
                rotulo: 'Margem no mês',
                valor: <span style={{ color: margemPorServico.margemTotal >= 0 ? VERDE : VERMELHO }}>{brl(margemPorServico.margemTotal)}</span>,
                ajudaChave: 'pm.margem_servico.margem_total',
              },
              {
                rotulo: 'Margem %',
                valor: margemPorServico.margemTotalPct != null
                  ? <span style={{ color: margemPorServico.margemTotalPct >= 0 ? VERDE : VERMELHO }}>{pct(margemPorServico.margemTotalPct)}</span>
                  : '—',
                ajudaChave: 'pm.margem_servico.margem_pct',
              },
            ]}
          />

          {margemPorServico.linhas.length === 0 ? (
            <EstadoVazio
              titulo="Sem serviços para medir a margem no mês"
              descricao="A margem por serviço aparece quando há receita de contrato recorrente e/ou horas apontadas por serviço no mês escolhido. Cadastre o contrato e aponte as horas da equipe por job para ver a rentabilidade por tipo de trabalho."
            />
          ) : (
            <div style={{ background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-cartao)', overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 640 }}>
                <thead>
                  <tr style={{ background: 'var(--ps-fundo)' }}>
                    <th style={th()}>Serviço <AjudaCampo chave="pm.margem_servico.servico" rota={ROTA} /></th>
                    <th style={th('right')}>Receita <AjudaCampo chave="pm.margem_servico.receita" rota={ROTA} alinhar="fim" /></th>
                    <th style={th('right')}>Custo medido <AjudaCampo chave="pm.margem_servico.custo" rota={ROTA} alinhar="fim" /></th>
                    {margemPorServico.indiretasTotal != null && (
                      <th style={th('right')}>Indiretas <AjudaCampo chave="pm.margem_servico.indiretas" rota={ROTA} alinhar="fim" /></th>
                    )}
                    <th style={th('right')}>Margem <AjudaCampo chave="pm.margem_servico.margem" rota={ROTA} alinhar="fim" /></th>
                    <th style={th('right')}>Margem % <AjudaCampo chave="pm.margem_servico.margem_pct" rota={ROTA} alinhar="fim" /></th>
                    <th style={th()}>Origem da hora <AjudaCampo chave="pm.margem_servico.origem" rota={ROTA} /></th>
                  </tr>
                </thead>
                <tbody>
                  {margemPorServico.linhas.map((l, i) => (
                    <tr key={`${l.servico}-${i}`} style={{ borderTop: '1px solid var(--ps-borda)' }}>
                      <td style={td()}>{l.servico}</td>
                      <td style={td('right')}>{l.receita > 0 ? brl(l.receita) : <span style={{ color: TEXTM }}>—</span>}</td>
                      <td style={td('right')}>
                        {l.custo != null
                          ? brl(l.custo)
                          : <span style={{ color: TEXTM }} title="Sem hora apontada no serviço — custo não medido">—</span>}
                      </td>
                      {margemPorServico.indiretasTotal != null && (
                        <td style={td('right')}>
                          {l.indiretas != null
                            ? <span style={{ color: TEXTM }}>{brl(l.indiretas)}</span>
                            : <span style={{ color: TEXTM }}>—</span>}
                        </td>
                      )}
                      <td style={td('right')}>
                        {l.margem != null
                          ? <span style={{ color: l.margem >= 0 ? VERDE : VERMELHO, fontWeight: 600 }}>{brl(l.margem)}</span>
                          : <span style={{ color: TEXTM }} title="Custo não medido — margem indisponível">—</span>}
                      </td>
                      <td style={td('right')}>
                        {l.margemPct != null
                          ? <span style={{ color: l.margemPct >= 0 ? VERDE : VERMELHO }}>{pct(l.margemPct)}</span>
                          : <span style={{ color: TEXTM }}>—</span>}
                      </td>
                      <td style={td()}>
                        {l.origem_hora
                          ? <span style={{ color: TEXTM }}>{ORIGEM_HORA_LABEL[l.origem_hora]}</span>
                          : <span style={{ color: TEXTM }}>—</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr style={{ borderTop: '2px solid var(--ps-borda)', background: 'var(--ps-fundo)', fontWeight: 700 }}>
                    <td style={td()}>Total ({margemPorServico.linhas.length} serviço(s))</td>
                    <td style={td('right')}>{brl(margemPorServico.receitaTotal)}</td>
                    <td style={td('right')}>{brl(margemPorServico.custoTotal)}</td>
                    {margemPorServico.indiretasTotal != null && (
                      <td style={td('right')}>{brl(margemPorServico.indiretasTotal)}</td>
                    )}
                    <td style={td('right')}>
                      <span style={{ color: margemPorServico.margemTotal >= 0 ? VERDE : VERMELHO }}>{brl(margemPorServico.margemTotal)}</span>
                    </td>
                    <td style={td('right')}>{margemPorServico.margemTotalPct != null ? pct(margemPorServico.margemTotalPct) : '—'}</td>
                    <td style={td()}>—</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </section>
      )}

      {/* ---------- Custo de horas sem cliente (tela 114 · Z2 "custo não vinculado visível") ---------- */}
      {semCliente?.ok && (
        <div style={{ marginTop: 'var(--ps-space-6)' }}>
          <div style={{ marginBottom: 'var(--ps-space-3)' }}>
            <div style={{ fontSize: 'var(--ps-fs-md)', fontWeight: 700, color: 'var(--ps-texto)' }}>Custo de horas sem cliente</div>
            <div style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, marginTop: 2 }}>
              Horas da equipe apontadas no período <strong>sem um cliente</strong>. Esse custo não entra em nenhuma margem
              por cliente acima — é trabalho pago que fica fora da conta. Reduzir essas horas, ou ligá-las ao cliente certo
              no apontamento, melhora a rentabilidade medida.
            </div>
          </div>
          {(semCliente.linhas ?? 0) === 0 ? (
            <EstadoVazio
              titulo="Todas as horas do período têm cliente"
              descricao="Nenhuma hora apontada ficou sem cliente neste período. Todo o custo das horas está refletido na margem por cliente acima."
            />
          ) : (
            <FaixaKpi
              itens={[
                {
                  rotulo: 'Custo fora da margem',
                  valor: <span style={{ color: (semCliente.custo_sem_cliente ?? 0) > 0 ? VERMELHO : VERDE }}>{brl(semCliente.custo_sem_cliente ?? 0)}</span>,
                  ajudaChave: 'pm.rentab.sem_cliente_custo',
                },
                { rotulo: 'Horas sem cliente', valor: `${(semCliente.horas ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} h`, ajudaChave: 'pm.rentab.sem_cliente_horas' },
                { rotulo: 'Pessoas', valor: semCliente.pessoas ?? 0, ajudaChave: 'pm.rentab.sem_cliente_pessoas' },
                { rotulo: 'Apontamentos', valor: semCliente.linhas ?? 0, ajudaChave: 'pm.rentab.sem_cliente_linhas' },
              ]}
            />
          )}
        </div>
      )}

      {/* ---------- Sinal por fee (tela 114 · R3) ---------- */}
      <div style={{ marginTop: 'var(--ps-space-6)' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'end', justifyContent: 'space-between', gap: 'var(--ps-space-4)', marginBottom: 'var(--ps-space-3)' }}>
          <div>
            <div style={{ fontSize: 'var(--ps-fs-md)', fontWeight: 700, color: 'var(--ps-texto)' }}>Sinal por fee (mês corrente)</div>
            <div style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, marginTop: 2 }}>
              Por fee recorrente ativo: receita menos o custo real dos jobs do mês. Verde na meta ({pct(META_FEE_FRAC * 100)}),
              amarelo até 10 pontos abaixo, vermelho abaixo disso. A recomendação e a simulação são um apoio — a P&M não grava financeiro.
            </div>
          </div>
          <label style={{ ...label, flexWrap: 'wrap', gap: 8 }}>
            <span className="flex items-center" style={{ gap: 4 }}>
              Simular reajuste do fee (%) <AjudaCampo chave="pm.rentab.fee_simular" rota={ROTA} />
            </span>
            <input
              type="number" step={1} min={-100} max={200} value={reajustePct}
              aria-label="Simular reajuste do fee em porcentagem"
              onChange={(e) => setReajustePct(Number.isFinite(e.target.valueAsNumber) ? e.target.valueAsNumber : 0)}
              style={{ ...inputS, width: 110 }}
            />
            {reajustePct !== 0 && (
              <button type="button" onClick={() => setReajustePct(0)} aria-label="Limpar simulação" style={{ ...inputS, cursor: 'pointer', fontWeight: 600 }}>Limpar</button>
            )}
          </label>
        </div>

        {feeErro ? (
          <ErroAmigavel titulo="Não foi possível carregar o sinal por fee" descricao={feeErro} aoTentar={() => void carregarFees()} />
        ) : fees && fees.length === 0 ? (
          <EstadoVazio
            titulo="Nenhum fee recorrente ativo"
            descricao="O sinal por fee aparece quando há contrato recorrente (fee) ativo no mês. Cadastre o fee do cliente em Contratos para acompanhar a margem e a recomendação."
          />
        ) : (
          <>
            <FaixaKpi
              itens={[
                { rotulo: 'Fees ativos', valor: resumoFee.n, ajudaChave: 'pm.rentab.fee_receita' },
                { rotulo: 'Na meta', valor: <span style={{ color: VERDE }}>{resumoFee.verde}</span>, ajudaChave: 'pm.rentab.fee_margem_pct' },
                { rotulo: 'Perto da meta', valor: <span style={{ color: AMARELO }}>{resumoFee.amarelo}</span>, ajudaChave: 'pm.rentab.fee_margem_pct' },
                { rotulo: 'Abaixo da meta', valor: <span style={{ color: resumoFee.vermelho > 0 ? VERMELHO : VERDE }}>{resumoFee.vermelho}</span>, ajudaChave: 'pm.rentab.fee_recomendacao' },
              ]}
            />
            <TabelaPremium
              colunas={colunasFee}
              linhas={fees ?? []}
              chaveLinha={(f) => f.fee_id}
              carregando={feeCarregando}
            />
          </>
        )}
      </div>
    </PaginaPremium>
  )
}
