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
type Resposta = {
  ok: boolean
  erro?: string
  periodo: { ini: string; fim: string }
  clientes: ClienteMargem[]
  total_indiretas: number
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

type CampoOrdem = 'margem' | 'receita' | 'custo_direto' | 'margem_pct'
const CAMPOS_ORDEM: { valor: CampoOrdem; rotulo: string }[] = [
  { valor: 'margem', rotulo: 'Margem (R$)' },
  { valor: 'margem_pct', rotulo: 'Margem %' },
  { valor: 'receita', rotulo: 'Receita' },
  { valor: 'custo_direto', rotulo: 'Custo direto' },
]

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

  const clientes = dados?.clientes ?? []

  const totais = useMemo(() => {
    const receita = clientes.reduce((s, c) => s + (c.receita ?? 0), 0)
    const margem = clientes.reduce((s, c) => s + (c.margem ?? 0), 0)
    const margemMediaPct = receita > 0 ? (margem / receita) * 100 : 0
    const abaixoMeta = clientes.filter(c => (c.margem_pct ?? 0) < META_MARGEM_PCT).length
    return { receita, margem, margemMediaPct, abaixoMeta }
  }, [clientes])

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
          </>
        )}
      </section>
    </PaginaPremium>
  )
}
