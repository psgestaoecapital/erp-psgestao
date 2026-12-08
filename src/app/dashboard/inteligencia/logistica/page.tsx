'use client'
// Indústria › Inteligência › BI de Logística — rastreamento da frota (SPEC 27/11, PARTE E).
// Lê só a porta fn_frota_rastreio_painel (posição atual + cruzamento com a frota cadastrada pela placa e o custo
// lançado nos últimos 30 dias). A leitura do rastreador é feita pela edge `frota-rastreio-sync` na cadência da
// empresa; "Atualizar agora" pede uma leitura fora da agenda. Rota histórica: SOB DEMANDA e só quando
// frota_rastreio_config.playback_habilitado = true (decisão HISTÓRICO pendente do CEO — desligada por padrão).
// Sem credencial no cofre: estado vazio explicativo com o caminho para Conectores (nunca erro cru). Celular e notebook.
import { Suspense, useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { Truck, Radio, ArrowLeft, AlertTriangle, Monitor, EyeOff } from 'lucide-react'
import FrotaMapa, { type MapaVeiculo, type Trilha } from '@/components/frota/FrotaMapa'

// RD-106: cores do design system (tokens --ps-*). Status "parado"/rota do mapa (azul) → paleta --ps-grafico-*
// (marca sem azul); semáforo e tons via color-mix sobre os tokens da marca. Sem hex cravado.
const C = {
  esp: 'var(--ps-estrutura)',
  off: 'var(--ps-fundo)',
  gold: 'var(--ps-destaque)',
  bd: 'var(--ps-borda)',
  m: 'var(--ps-texto-suave)',
  ok: 'color-mix(in srgb, var(--ps-verde) 55%, var(--ps-estrutura))',
  warn: 'color-mix(in srgb, var(--ps-amarelo) 70%, var(--ps-estrutura))',
  bad: 'color-mix(in srgb, var(--ps-vermelho) 72%, var(--ps-estrutura))',
  bg2: 'color-mix(in srgb, var(--ps-estrutura) 6%, var(--ps-superficie))',
  azul: 'var(--ps-grafico-1)',
}
const ROTA = '/dashboard/inteligencia/logistica'

type Situacao = 'em_movimento' | 'ligado_parado' | 'parado' | 'sem_sinal'
type Veiculo = {
  imei: string; rotulo: string; placa: string | null; nome: string | null
  gps_em: string | null; latitude: number | null; longitude: number | null; velocidade_kmh: number | null
  ignicao: boolean | null; km_hoje: number | null; motorista: string | null; situacao: Situacao; km_30d: number | null
  cadastrado: boolean; modelo: string | null; marca: string | null; custo_30d: number | null; custo_km_30d: number | null
  metodo: 'manual' | 'placa' | 'nome' | 'sem_par' | 'fora_da_frota' | null; km_mes_ant: number | null; custo_rateado_mes_ant: number | null
}
type CustoMes = { mes: string; km: number; combustivel: number; manutencao: number; pneus: number; total: number; titulos: number; custo_km: number | null; parcial: boolean; dias_km?: number; dias_mes?: number; km_completo?: boolean }
type Divergencias = {
  casados: number; fora_da_frota: number
  rastreador_sem_par: { imei: string; nome: string | null; placa_rastreador: string | null; sugestao_veiculo_id: string | null; sugestao_placa: string | null }[]
  veiculo_sem_rastreador: { veiculo_id: string; placa: string; tipo: string | null }[]
}
type Alarmes = { ultimas_24h: number; por_tipo: { tipo: string; n: number }[]; recentes: { imei: string; tipo: string; em: string; cerca: string | null; velocidade_kmh: number | null }[] }
type Ontem = { dia: string; km: number; viagens: number; paradas: number; horas_rodando: number; copiados: number; cercas: number }
type Painel = {
  tem_credencial: boolean
  config: { cadencia_min: number; playback_habilitado: boolean; copia_diaria_habilitada?: boolean; ultima_sync_em: string | null; ultima_sync_ok_em: string | null; ultimo_status: string | null; ultimo_erro: string | null }
  frota_cadastrada: number
  kpis: { total: number; em_movimento: number; ligado_parado: number; parado: number; sem_sinal: number; km_hoje: number; km_30d: number; cadastrados: number; custo_30d: number }
  custo_mes?: CustoMes[]
  divergencias?: Divergencias
  alarmes?: Alarmes
  ontem?: Ontem
  veiculos: Veiculo[]
}
type Rota = { pontos: { lat: number; lng: number; em: string; velocidade: number | null }[]; resumo: { pontos: number; distancia_km: number; velocidade_max: number } }
// BI Logística (PR-C2): lê SÓ as três portas já em produção (combustível por veículo/dia, qualidade e cargas/notas).
type VeicDia = { veiculo_id: string; placa: string | null; marca: string | null; modelo: string | null; tipo: string | null; uso: string | null; eh_entrega: boolean; dia: string; combustivel_rs: number | string | null; litros: number | string | null; rs_por_litro: number | string | null; lancamentos: number | string | null }
type Qualidade = { combustivel_com_veiculo_rs: number | string | null; litros_com_veiculo: number | string | null; lancamentos_com_veiculo: number | string | null; combustivel_sem_veiculo_rs: number | string | null; litros_sem_veiculo: number | string | null; lancamentos_sem_veiculo: number | string | null }
type BiResumo = { faturamento: number | string | null; kg: number | string | null; notas: number | string | null; cargas: number | string | null; itens: number | string | null; combustivel: number | string | null; combustivel_entrega: number | string | null; litros: number | string | null }
type VeicAgg = { veiculo_id: string; placa: string | null; marca: string | null; modelo: string | null; uso: string | null; eh_entrega: boolean; combustivel_rs: number; litros: number; lancamentos: number; rs_litro: number | null }
const num = (v: number | string | null | undefined) => v == null ? 0 : typeof v === 'number' ? v : Number(v) || 0

const SIT: Record<Situacao, { rot: string; cor: string }> = {
  em_movimento: { rot: 'Em movimento', cor: C.ok },
  ligado_parado: { rot: 'Ligado parado', cor: C.warn },
  parado: { rot: 'Parado', cor: C.azul },
  sem_sinal: { rot: 'Sem sinal', cor: C.bad },
}

const nf = (o: Intl.NumberFormatOptions) => new Intl.NumberFormat('pt-BR', o)
const int = (v: number | null | undefined) => v == null ? '—' : nf({ maximumFractionDigits: 0 }).format(v)
const brl = (v: number | null | undefined, d = 0) => v == null ? '—' : nf({ style: 'currency', currency: 'BRL', maximumFractionDigits: d, minimumFractionDigits: d }).format(v)
const dataHora = (s: string | null) => { if (!s) return '—'; const d = new Date(s); return isNaN(d.getTime()) ? '—' : `${d.toLocaleDateString('pt-BR')} ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` }
function ha(s: string | null): string {
  if (!s) return 'sem posição'
  const min = Math.round((Date.now() - new Date(s).getTime()) / 60000)
  if (min < 1) return 'agora'
  if (min < 60) return `há ${min} min`
  if (min < 48 * 60) return `há ${Math.round(min / 60)} h`
  return `há ${Math.round(min / 1440)} dias`
}
const mesRot = (s: string) => { const [a, m] = s.slice(0, 7).split('-'); return `${['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'][Number(m) - 1]}/${a.slice(2)}` }
const dataBR = (s: string) => { const [a, m, d] = s.slice(0, 10).split('-'); return `${d}/${m}/${a}` }
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
const isoDate = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)

const card: CSSProperties = { background: 'var(--ps-superficie)', border: `1px solid ${C.bd}`, borderRadius: 14, padding: 16, minWidth: 0, display: 'grid', gap: 10, alignContent: 'start' }
const grade = (min: number): CSSProperties => ({ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${min}px), 1fr))`, gap: 12, alignItems: 'start' })
const pill = (on: boolean): CSSProperties => ({ font: 'inherit', fontSize: 'var(--ps-fs-sm, 14px)', padding: '7px 12px', borderRadius: 999, cursor: 'pointer', border: `1px solid ${on ? C.esp : C.bd}`, background: on ? C.esp : 'var(--ps-superficie)', color: on ? 'var(--ps-superficie)' : C.esp })
const btn = (prim: boolean, off = false): CSSProperties => ({ font: 'inherit', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, padding: '9px 16px', borderRadius: 10, cursor: off ? 'not-allowed' : 'pointer', opacity: off ? 0.6 : 1, border: prim ? 'none' : `1px solid ${C.bd}`, background: prim ? C.gold : 'var(--ps-superficie)', color: C.esp })
const inp: CSSProperties = { font: 'inherit', fontSize: 'var(--ps-fs-sm, 14px)', padding: '9px 12px', borderRadius: 10, border: `1px solid ${C.bd}`, background: 'var(--ps-superficie)', color: C.esp, minWidth: 0 }

function Titulo({ t, nota, ajuda }: { t: string; nota?: ReactNode; ajuda: string }) {
  return (
    <div>
      <div style={{ fontSize: 'var(--ps-fs-base, 16px)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 4 }}>{t}<AjudaCampo chave={ajuda} rota={ROTA} /></div>
      {nota && <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: C.m }}>{nota}</div>}
    </div>
  )
}
function Kpi({ rot, v, sub, ajuda, cor }: { rot: string; v: string; sub?: string; ajuda: string; cor?: string }) {
  return (
    <div style={{ ...card, gap: 4 }}>
      <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: C.m, display: 'flex', alignItems: 'center', gap: 4 }}>{rot}<AjudaCampo chave={ajuda} rota={ROTA} /></div>
      <div style={{ fontSize: 'var(--ps-fs-xl, 28px)', fontWeight: 600, color: cor ?? C.esp, fontVariantNumeric: 'tabular-nums' }}>{v}</div>
      {sub && <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: C.m }}>{sub}</div>}
    </div>
  )
}

// Períodos do cabeçalho (igual ao Painel de vendas). Devolvem o intervalo e o DIA do rastro (fim do intervalo).
type PeriodoKey = 'hoje' | '7d' | '30d' | 'mes' | 'mes_ant' | 'ano' | 'custom'
const PERIODOS: { k: PeriodoKey; rot: string }[] = [
  { k: 'hoje', rot: 'Hoje' }, { k: '7d', rot: '7 dias' }, { k: '30d', rot: '30 dias' },
  { k: 'mes', rot: 'Este mês' }, { k: 'mes_ant', rot: 'Mês anterior' }, { k: 'ano', rot: 'Ano' }, { k: 'custom', rot: 'De–até' },
]
function intervaloPeriodo(k: PeriodoKey, ci: string, cf: string): { ini: Date; fim: Date; dia: string } {
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0)
  const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
  let ini = new Date(hoje), fim = new Date(hoje)
  if (k === '7d') ini = new Date(hoje.getTime() - 6 * 864e5)
  else if (k === '30d') ini = new Date(hoje.getTime() - 29 * 864e5)
  else if (k === 'mes') ini = new Date(hoje.getFullYear(), hoje.getMonth(), 1)
  else if (k === 'mes_ant') { ini = new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1); fim = new Date(hoje.getFullYear(), hoje.getMonth(), 0) }
  else if (k === 'ano') ini = new Date(hoje.getFullYear(), 0, 1)
  else if (k === 'custom') { ini = ci ? new Date(ci + 'T00:00') : hoje; fim = cf ? new Date(cf + 'T00:00') : hoje }
  return { ini, fim, dia: iso(fim) }
}

// Rota histórica desenhada em SVG (projeção simples, suficiente para a escala de um dia de viagem).
function RotaSvg({ pontos }: { pontos: Rota['pontos'] }) {
  if (pontos.length < 2) return <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: C.m }}>Poucos pontos no período para desenhar a rota.</div>
  const W = 640, H = 300, P = 14
  const lats = pontos.map((p) => p.lat), lngs = pontos.map((p) => p.lng)
  const [la0, la1, ln0, ln1] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)]
  const k = Math.cos(((la0 + la1) / 2) * Math.PI / 180)
  const sx = (ln1 - ln0) * k || 1e-6, sy = (la1 - la0) || 1e-6
  const esc = Math.min((W - 2 * P) / sx, (H - 2 * P) / sy)
  const xy = (p: { lat: number; lng: number }) => [P + (p.lng - ln0) * k * esc, H - P - (p.lat - la0) * esc]
  const d = pontos.map((p, i) => `${i ? 'L' : 'M'}${xy(p).map((n) => n.toFixed(1)).join(',')}`).join(' ')
  const [x0, y0] = xy(pontos[0]), [x1, y1] = xy(pontos[pontos.length - 1])
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', background: C.off, borderRadius: 10, border: `1px solid ${C.bd}` }} role="img" aria-label="Rota percorrida no período">
      <path d={d} fill="none" stroke={C.azul} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={x0} cy={y0} r={6} fill={C.ok}><title>Início {dataHora(pontos[0].em)}</title></circle>
      <circle cx={x1} cy={y1} r={6} fill={C.bad}><title>Fim {dataHora(pontos[pontos.length - 1].em)}</title></circle>
    </svg>
  )
}

export default function BiLogisticaPage() {
  return (
    <Suspense fallback={<div style={{ background: C.off, minHeight: '100vh', padding: 40, textAlign: 'center', color: C.m, fontSize: 'var(--ps-fs-sm, 14px)' }}>Carregando…</div>}>
      <BiLogistica />
    </Suspense>
  )
}

function BiLogistica() {
  const router = useRouter()
  const { selInfo, sel } = useCompanyIds()
  const companyId = selInfo.tipo === 'empresa' && sel ? sel : null

  const [painel, setPainel] = useState<Painel | null>(null)
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [sincronizando, setSincronizando] = useState(false)
  const [aviso, setAviso] = useState<string | null>(null)
  const [busca, setBusca] = useState('')
  const [filtro, setFiltro] = useState<Situacao | 'todos'>('todos')
  const [selImei, setSelImei] = useState<string | null>(null)
  // L1: abas, período, apresentação e rastro do dia
  const [aba, setAba] = useState<'operacao' | 'bi'>('operacao')
  const [periodo, setPeriodo] = useState<PeriodoKey>('hoje')
  const [custIni, setCustIni] = useState('')
  const [custFim, setCustFim] = useState('')
  const [apresentar, setApresentar] = useState(false)
  const [ocultarNomes, setOcultarNomes] = useState(false)
  const [trilha, setTrilha] = useState<Trilha | null>(null)
  const periodoInfo = useMemo(() => intervaloPeriodo(periodo, custIni, custFim), [periodo, custIni, custFim])
  // BI Logística (aba 'bi'): custo/consumo por veículo, cargas e qualidade do dado.
  const [biVeic, setBiVeic] = useState<VeicDia[]>([])
  const [biQual, setBiQual] = useState<Qualidade | null>(null)
  const [biResumo, setBiResumo] = useState<BiResumo | null>(null)
  const [biLoading, setBiLoading] = useState(false)
  const [biErro, setBiErro] = useState<string | null>(null)
  const [biOrdem, setBiOrdem] = useState<{ col: 'placa' | 'litros' | 'combustivel' | 'rs_litro' | 'lancamentos'; dir: 'asc' | 'desc' }>({ col: 'combustivel', dir: 'desc' })
  const [biNonce, setBiNonce] = useState(0)

  const agora = new Date()
  const [rotaImei, setRotaImei] = useState('')
  const [rotaIni, setRotaIni] = useState(localInput(new Date(agora.getTime() - 12 * 3600 * 1000)))
  const [rotaFim, setRotaFim] = useState(localInput(agora))
  const [rota, setRota] = useState<Rota | null>(null)
  const [rotaErro, setRotaErro] = useState<string | null>(null)
  const [rotaCarregando, setRotaCarregando] = useState(false)

  const carregar = useCallback(async () => {
    if (!companyId) { setLoading(false); return }
    setLoading(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_frota_rastreio_painel', { p_company_id: companyId })
    if (error) setErro(erroAmigavel(error, 'Não foi possível carregar a logística. Tente de novo.'))
    setPainel((data ?? null) as Painel | null)
    setLoading(false)
  }, [companyId])

  /* eslint-disable-next-line react-hooks/set-state-in-effect */
  useEffect(() => { void carregar() }, [carregar])

  // BI Logística: carrega as três portas (período da aba) só quando a aba 'bi' está aberta.
  useEffect(() => {
    if (!companyId || aba !== 'bi') return
    let vivo = true
    const de = isoDate(periodoInfo.ini), ate = isoDate(periodoInfo.fim)
    void (async () => {
      setBiLoading(true); setBiErro(null)
      // Totais (faturamento/kg/notas/cargas/combustível) vêm AGREGADOS no banco — uma só
      // fonte por período, sem SETOF cortado em 1.000 linhas (fn_bi_log_resumo).
      const [vd, q, rs] = await Promise.all([
        supabase.rpc('fn_bi_log_veiculo_dia', { p_company_id: companyId, p_de: de, p_ate: ate }),
        supabase.rpc('fn_bi_log_veiculo_dia_qualidade', { p_company_id: companyId, p_de: de, p_ate: ate }),
        supabase.rpc('fn_bi_log_resumo', { p_company_id: companyId, p_de: de, p_ate: ate }),
      ])
      if (!vivo) return
      const err = vd.error || q.error || rs.error
      if (err) { setBiErro(erroAmigavel(err, 'Não foi possível carregar o BI de logística. Tente de novo.')); setBiLoading(false); return }
      setBiVeic((vd.data ?? []) as VeicDia[])
      setBiQual((((q.data ?? []) as Qualidade[])[0] ?? null))
      setBiResumo((rs.data ?? null) as BiResumo | null)
      setBiLoading(false)
    })()
    return () => { vivo = false }
  }, [companyId, aba, periodoInfo, biNonce])

  // Agrega combustível por veículo no período (as portas devolvem por veículo × dia).
  const biPorVeiculo = useMemo<VeicAgg[]>(() => {
    const m = new Map<string, VeicAgg>()
    for (const r of biVeic) {
      const cur = m.get(r.veiculo_id) ?? { veiculo_id: r.veiculo_id, placa: r.placa, marca: r.marca, modelo: r.modelo, uso: r.uso, eh_entrega: r.eh_entrega, combustivel_rs: 0, litros: 0, lancamentos: 0, rs_litro: null }
      cur.combustivel_rs += num(r.combustivel_rs)
      cur.litros += num(r.litros)
      cur.lancamentos += num(r.lancamentos)
      cur.eh_entrega = cur.eh_entrega || r.eh_entrega
      m.set(r.veiculo_id, cur)
    }
    return [...m.values()].map((v) => ({ ...v, rs_litro: v.litros > 0 ? v.combustivel_rs / v.litros : null }))
  }, [biVeic])

  const biKpis = useMemo(() => {
    // Todos os totais vêm do resumo agregado no banco (fn_bi_log_resumo): nada é
    // somado sobre lista cortável no cliente. As barras/tabela por veículo continuam
    // vindo do veículo×dia (volume pequeno, não cortável).
    const combustivel = num(biResumo?.combustivel)
    const litros = num(biResumo?.litros)
    const combustivelEntrega = num(biResumo?.combustivel_entrega)
    const faturamento = num(biResumo?.faturamento)
    const kg = num(biResumo?.kg)
    const cargas = num(biResumo?.cargas)
    const notas = num(biResumo?.notas)
    return {
      combustivel, litros, combustivelEntrega, faturamento, kg, cargas, notas,
      pctFat: faturamento > 0 ? (combustivel / faturamento) * 100 : null,
      rsKg: kg > 0 ? combustivel / kg : null,
      rsEntrega: notas > 0 ? combustivel / notas : null,
      rsCarga: cargas > 0 ? combustivel / cargas : null,
    }
  }, [biResumo])

  const biTabela = useMemo(() => {
    const { col, dir } = biOrdem
    const s = dir === 'asc' ? 1 : -1
    return [...biPorVeiculo].sort((a, b) => {
      if (col === 'placa') return s * (a.placa ?? '').localeCompare(b.placa ?? '', 'pt-BR')
      const va = col === 'litros' ? a.litros : col === 'rs_litro' ? (a.rs_litro ?? -1) : col === 'lancamentos' ? a.lancamentos : a.combustivel_rs
      const vb = col === 'litros' ? b.litros : col === 'rs_litro' ? (b.rs_litro ?? -1) : col === 'lancamentos' ? b.lancamentos : b.combustivel_rs
      return s * (va - vb)
    })
  }, [biPorVeiculo, biOrdem])
  const biMaxLitros = useMemo(() => Math.max(1, ...biPorVeiculo.map((v) => v.litros)), [biPorVeiculo])

  // L1: atualiza a posição a cada 1 min com a tela aberta na Operação (silencioso, sem spinner)
  useEffect(() => {
    if (!companyId || aba !== 'operacao') return
    const id = window.setInterval(() => {
      void (async () => {
        const { data } = await supabase.rpc('fn_frota_rastreio_painel', { p_company_id: companyId })
        if (data) setPainel(data as Painel)
      })()
    }, 60000)
    return () => window.clearInterval(id)
  }, [companyId, aba])

  // L1: rastro do dia do veículo escolhido (RPC única desta PR)
  useEffect(() => {
    let vivo = true
    ;(async () => {
      if (!companyId || !selImei) { setTrilha(null); return }
      const { data } = await supabase.rpc('fn_frota_operacao_trilha', { p_company_id: companyId, p_imei: selImei, p_dia: periodoInfo.dia })
      if (vivo) setTrilha((data as Trilha | null) ?? null)
    })()
    return () => { vivo = false }
  }, [companyId, selImei, periodoInfo.dia])

  async function atualizarAgora() {
    if (!companyId) return
    setSincronizando(true); setAviso(null)
    const { data, error } = await supabase.functions.invoke('frota-rastreio-sync', { body: { modo: 'sync', company_id: companyId } })
    const j = (data ?? {}) as { ok?: boolean; pulado?: boolean; erro?: string; veiculos?: number }
    if (error) setAviso('Não foi possível pedir a leitura agora. Tente de novo em instantes.')
    else if (j.pulado) setAviso('A última leitura foi há menos de 1 minuto: mostrando o que já foi lido.')
    else if (!j.ok) setAviso(j.erro ?? 'O rastreador não respondeu como esperado. A próxima leitura tenta de novo.')
    else setAviso(`Leitura concluída: ${int(j.veiculos ?? 0)} veículo(s).`)
    setSincronizando(false)
    await carregar()
  }

  async function verRota() {
    if (!companyId || !rotaImei) { setRotaErro('Escolha o veículo.'); return }
    setRotaCarregando(true); setRotaErro(null); setRota(null)
    const { data, error } = await supabase.functions.invoke('frota-rastreio-sync', {
      body: { modo: 'playback', company_id: companyId, imei: rotaImei, inicio: new Date(rotaIni).toISOString(), fim: new Date(rotaFim).toISOString() },
    })
    const j = (data ?? {}) as { ok?: boolean; erro?: string } & Partial<Rota>
    if (error) setRotaErro('Não foi possível consultar a rota agora. Confira o período (até 3 dias) e tente de novo.')
    else if (!j.ok) setRotaErro(j.erro ?? 'O rastreador não devolveu a rota.')
    else setRota({ pontos: j.pontos ?? [], resumo: j.resumo ?? { pontos: 0, distancia_km: 0, velocidade_max: 0 } })
    setRotaCarregando(false)
  }

  const [vinculando, setVinculando] = useState<string | null>(null)
  async function vincular(imei: string, veiculoId: string | null, foraDaFrota = false) {
    if (!companyId) return
    setVinculando(imei); setAviso(null)
    const { error } = await supabase.rpc('fn_frota_rastreio_vincular', { p_company_id: companyId, p_imei: imei, p_veiculo_id: veiculoId, p_fora_da_frota: foraDaFrota })
    if (error) setAviso(erroAmigavel(error, 'Não foi possível salvar o vínculo. Tente de novo.'))
    setVinculando(null)
    await carregar()
  }

  const veiculos = useMemo(() => painel?.veiculos ?? [], [painel])
  const lista = useMemo(() => {
    const q = busca.trim().toLowerCase()
    return veiculos.filter((v) => (filtro === 'todos' || v.situacao === filtro) &&
      (!q || [v.placa, v.nome, v.motorista, v.rotulo].some((s) => (s ?? '').toLowerCase().includes(q))))
  }, [veiculos, busca, filtro])
  const selecionado = veiculos.find((v) => v.imei === selImei) ?? null

  // L1: veículos para o mapa (cor pelo status) e alertas do dia (dos dados que já temos; carga/janela chegam no C1)
  const mapaVeiculos: MapaVeiculo[] = useMemo(() => veiculos.map((v) => ({
    imei: v.imei, rotulo: v.rotulo, placa: v.placa, latitude: v.latitude, longitude: v.longitude, cor: SIT[v.situacao].cor, situacao: v.situacao,
  })), [veiculos])
  const alertas = useMemo(() => {
    const out: { prio: number; cor: string; texto: string; imei: string }[] = []
    for (const v of veiculos) {
      if (v.velocidade_kmh != null && v.velocidade_kmh > 80) out.push({ prio: 1, cor: C.bad, texto: `${v.rotulo}: ${int(v.velocidade_kmh)} km/h (acima de 80)`, imei: v.imei })
      if (v.situacao === 'sem_sinal') out.push({ prio: 2, cor: C.bad, texto: `${v.rotulo}: sem sinal ${ha(v.gps_em)}`, imei: v.imei })
      if (v.situacao === 'ligado_parado') out.push({ prio: 3, cor: C.warn, texto: `${v.rotulo}: motor ligado e parado`, imei: v.imei })
    }
    return out.sort((a, b) => a.prio - b.prio)
  }, [veiculos])
  const nomeMot = useCallback((s: string | null | undefined) => !s ? null : ocultarNomes ? '•••' : s, [ocultarNomes])

  const cfg = painel?.config
  const k = painel?.kpis

  return (
    <div style={{ fontFamily: 'var(--ps-font-body, "Plus Jakarta Sans"), system-ui, sans-serif', background: C.off, minHeight: '100vh', padding: '24px 16px', color: C.esp }}>
      <div style={{ maxWidth: 'var(--ps-pagina-max, 1440px)', margin: '0 auto', display: 'grid', gap: 16 }}>
        <button onClick={() => router.push('/dashboard/inteligencia?area=industrial')} style={{ background: 'transparent', border: 'none', color: C.m, fontSize: 'var(--ps-fs-xs, 12px)', cursor: 'pointer', padding: 0, justifySelf: 'start', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <ArrowLeft size={14} aria-hidden /> Análise de dados
        </button>
        <header style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'end', justifyContent: 'space-between' }}>
          <div>
            <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: C.gold, fontWeight: 600, letterSpacing: 0.4, display: 'flex', alignItems: 'center', gap: 6 }}><Truck size={14} aria-hidden /> Inteligência (BI) · industrial · saída</div>
            <h1 style={{ fontWeight: 600, fontSize: 'var(--ps-fs-xl, 28px)', margin: '4px 0 0' }}>Logística · frota rastreada</h1>
          </div>
          {painel?.tem_credencial && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <button onClick={() => setApresentar((v) => !v)} style={pill(apresentar)} title="Modo TV da reunião"><Monitor size={14} aria-hidden style={{ verticalAlign: 'middle', marginRight: 4 }} />Apresentar</button>
              <button onClick={() => setOcultarNomes((v) => !v)} style={pill(ocultarNomes)} title="Esconde o nome do motorista (LGPD)"><EyeOff size={14} aria-hidden style={{ verticalAlign: 'middle', marginRight: 4 }} />Ocultar nomes</button>
              <AjudaCampo chave="log.op.apresentar" rota={ROTA} />
              {!apresentar && <button onClick={() => void atualizarAgora()} disabled={sincronizando} style={btn(true, sincronizando)}>{sincronizando ? 'Lendo o rastreador…' : 'Atualizar agora'}</button>}
              <AjudaCampo chave="log.bi.atualizar" rota={ROTA} />
            </div>
          )}
        </header>

        {!companyId && <div style={card}>Escolha uma empresa no seletor do topo para ver a frota.</div>}
        {companyId && loading && <div style={{ ...card, color: C.m }}>Carregando a frota…</div>}
        {companyId && !loading && erro && (
          <div style={{ ...card, borderColor: C.bad }}>
            <div>{erro}</div>
            <button onClick={() => void carregar()} style={{ ...btn(false), justifySelf: 'start' }}>Tentar de novo</button>
          </div>
        )}

        {/* Estado vazio: sem credencial no cofre → explica e leva ao cadastro (nunca erro cru) */}
        {companyId && !loading && !erro && painel && !painel.tem_credencial && (
          <div style={{ ...card, padding: 28, textAlign: 'center', justifyItems: 'center' }}>
            <Radio size={36} color={C.gold} aria-hidden />
            <div style={{ fontWeight: 600, fontSize: 'var(--ps-fs-lg, 20px)', display: 'flex', alignItems: 'center', gap: 4 }}>Conecte o rastreador da frota<AjudaCampo chave="log.bi.conexao" rota={ROTA} /></div>
            <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: C.m, maxWidth: 520, margin: 0, lineHeight: 1.5 }}>
              Para ver a posição dos veículos aqui, cadastre uma vez a <b>conta</b> e a <b>senha</b> do rastreador em Conectores › Logística.
              A senha fica guardada no cofre da empresa e a leitura passa a acontecer sozinha a cada {int(cfg?.cadencia_min ?? 10)} minutos.
            </p>
            <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: C.m, display: 'flex', alignItems: 'center', gap: 4 }}>Dica: peça ao fornecedor uma conta só para a integração.<AjudaCampo chave="log.bi.subconta" rota={ROTA} /></div>
            <button onClick={() => router.push('/dashboard/conectores')} style={btn(true)}>Ir para Conectores</button>
            {painel.frota_cadastrada > 0 && <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: C.m }}>{int(painel.frota_cadastrada)} veículo(s) já cadastrados na frota serão cruzados pela placa.</div>}
          </div>
        )}

        {companyId && !loading && !erro && painel?.tem_credencial && cfg && k && (
          <>
            <div style={{ ...card, gridTemplateColumns: '1fr', gap: 4 }}>
              <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span style={{ width: 9, height: 9, borderRadius: 9, background: cfg.ultimo_status === 'ok' ? C.ok : cfg.ultimo_status ? C.bad : C.warn }} />
                <b>{cfg.ultimo_status === 'ok' ? 'Rastreador conectado' : cfg.ultimo_status ? 'A última leitura não deu certo' : 'Aguardando a primeira leitura'}</b>
                <span style={{ color: C.m }}>· última leitura {dataHora(cfg.ultima_sync_em)} · a cada {int(cfg.cadencia_min)} min</span>
                <AjudaCampo chave="log.bi.conexao" rota={ROTA} />
              </div>
              {cfg.ultimo_status && cfg.ultimo_status !== 'ok' && cfg.ultimo_erro && <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: C.bad }}>{cfg.ultimo_erro}</div>}
              {!cfg.ultimo_status && <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: C.m }}>A credencial está salva. Toque em “Atualizar agora” para ler a frota sem esperar a próxima leitura.</div>}
              {aviso && <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: C.m }}>{aviso}</div>}
              <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: C.m, display: 'flex', alignItems: 'center', gap: 4 }}>
                Use uma conta do rastreador só para a integração: cada entrada nova derruba a sessão anterior.<AjudaCampo chave="log.bi.subconta" rota={ROTA} />
              </div>
            </div>

            {/* L1: abas Operação | BI Logística + cabeçalho de período */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <button onClick={() => setAba('operacao')} style={pill(aba === 'operacao')}>Operação</button>
                <button onClick={() => setAba('bi')} style={pill(aba === 'bi')}>BI Logística</button>
                <AjudaCampo chave="log.op.aba" rota={ROTA} />
              </div>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                {PERIODOS.map((p) => <button key={p.k} onClick={() => setPeriodo(p.k)} style={pill(periodo === p.k)}>{p.rot}</button>)}
                <AjudaCampo chave="log.op.periodo" rota={ROTA} />
              </div>
            </div>
            {periodo === 'custom' && (
              <div data-ajuda="log.op.periodo" style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                <input type="date" value={custIni} onChange={(e) => setCustIni(e.target.value)} style={inp} aria-label="Data inicial" />
                <span style={{ color: C.m, fontSize: 'var(--ps-fs-sm, 14px)' }}>até</span>
                <input type="date" value={custFim} onChange={(e) => setCustFim(e.target.value)} style={inp} aria-label="Data final" />
              </div>
            )}

            {aba === 'bi' && (<div style={{ display: 'grid', gap: 16 }} data-testid="log-bi">
              {biLoading && <div style={{ ...card, color: C.m }}>Carregando o BI de logística…</div>}
              {!biLoading && biErro && (
                <div style={{ ...card, borderColor: C.bad }}>
                  <div>{biErro}</div>
                  <button onClick={() => setBiNonce((n) => n + 1)} style={{ ...btn(false), justifySelf: 'start' }}>Tentar de novo</button>
                </div>
              )}
              {!biLoading && !biErro && biPorVeiculo.length === 0 && biKpis.notas === 0 && biKpis.cargas === 0 && (
                <div style={{ ...card, padding: 28, textAlign: 'center', justifyItems: 'center', gap: 8 }}>
                  <Truck size={30} color={C.gold} aria-hidden />
                  <div style={{ fontWeight: 600, fontSize: 'var(--ps-fs-lg, 20px)' }}>Sem dados de logística neste período</div>
                  <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: C.m, maxWidth: 520, margin: 0, lineHeight: 1.5 }}>
                    Não há combustível casado a veículo nem cargas no período escolhido. Troque o período no topo ou confira os abastecimentos (NF do posto com a placa) e as cargas lançadas.
                  </p>
                </div>
              )}
              {!biLoading && !biErro && (biPorVeiculo.length > 0 || biKpis.notas > 0 || biKpis.cargas > 0) && (<>
                {/* Bloco A — faixa de KPIs de custo e consumo no período */}
                <div style={grade(apresentar ? 190 : 160)}>
                  <Kpi rot="Custo logístico (combustível)" v={brl(biKpis.combustivel)} sub={`${int(biKpis.litros)} L · frota de entregas ${brl(biKpis.combustivelEntrega)}`} ajuda="log.bi.custo_total" cor={C.gold} />
                  <Kpi rot="% do faturamento" v={biKpis.pctFat != null ? `${nf({ minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(biKpis.pctFat)}%` : '—'} sub={`sobre ${brl(biKpis.faturamento)} faturados`} ajuda="log.bi.pct_faturamento" />
                  <Kpi rot="R$ por kg" v={biKpis.rsKg != null ? `${brl(biKpis.rsKg, 2)}/kg` : '—'} sub={`${int(biKpis.kg)} kg entregues`} ajuda="log.bi.rs_kg" />
                  <Kpi rot="R$ por entrega" v={biKpis.rsEntrega != null ? brl(biKpis.rsEntrega, 2) : '—'} sub={`${int(biKpis.notas)} notas`} ajuda="log.bi.rs_entrega" />
                  <Kpi rot="R$ por carga" v={biKpis.rsCarga != null ? brl(biKpis.rsCarga) : '—'} sub={`${int(biKpis.cargas)} cargas`} ajuda="log.bi.rs_carga" />
                  <Kpi rot="R$ por km" v="—" sub="depende do km do rastreador" ajuda="log.bi.rs_km" />
                </div>

                {/* Bloco B — consumo por veículo (barras) + custo por veículo (tabela ordenável) */}
                {biPorVeiculo.length > 0 && (
                  <div style={card}>
                    <Titulo t="Consumo por veículo" ajuda="log.bi.consumo" nota="Litros abastecidos no período. A frota de entregas vem destacada." />
                    <div style={{ display: 'grid', gap: 6 }}>
                      {[...biPorVeiculo].sort((a, b) => b.litros - a.litros).map((v) => (
                        <div key={v.veiculo_id} style={{ display: 'grid', gridTemplateColumns: 'minmax(96px, 150px) 1fr auto', gap: 8, alignItems: 'center', fontSize: 'var(--ps-fs-sm, 14px)' }}>
                          <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{v.placa ?? '—'}</span>
                            {v.eh_entrega && <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 600, color: C.gold, whiteSpace: 'nowrap' }}>entrega</span>}
                          </span>
                          <span style={{ height: 14, borderRadius: 7, background: C.bg2, overflow: 'hidden' }}>
                            <span style={{ display: 'block', height: '100%', width: `${Math.max(2, (v.litros / biMaxLitros) * 100)}%`, background: v.eh_entrega ? C.gold : C.azul, borderRadius: 7 }} />
                          </span>
                          <b style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{int(v.litros)} L</b>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {biPorVeiculo.length > 0 && (() => {
                  const th = (col: typeof biOrdem.col, label: string, right = false) => (
                    <th style={{ textAlign: right ? 'right' : 'left', padding: '8px 10px', borderBottom: `1px solid ${C.bd}`, position: 'sticky', top: 0, background: 'var(--ps-superficie)' }}>
                      <button onClick={() => setBiOrdem((o) => ({ col, dir: o.col === col && o.dir === 'desc' ? 'asc' : 'desc' }))}
                        style={{ font: 'inherit', fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 600, color: C.m, background: 'transparent', border: 'none', cursor: 'pointer', padding: 0, display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                        {label}{biOrdem.col === col ? (biOrdem.dir === 'desc' ? ' ↓' : ' ↑') : ''}
                      </button>
                    </th>
                  )
                  const td: CSSProperties = { padding: '8px 10px', borderBottom: `1px solid ${C.bg2}`, fontSize: 'var(--ps-fs-sm, 14px)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }
                  return (
                    <div style={card}>
                      <Titulo t="Custo por veículo" ajuda="log.bi.custo_veiculo" nota="Combustível por veículo no período. Toque num título para ordenar." />
                      <div style={{ overflowX: 'auto' }}>
                        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 540 }}>
                          <thead><tr>
                            {th('placa', 'Veículo')}
                            {th('lancamentos', 'Abastec.', true)}
                            {th('litros', 'Litros', true)}
                            {th('combustivel', 'Combustível', true)}
                            {th('rs_litro', 'R$/L', true)}
                          </tr></thead>
                          <tbody>
                            {biTabela.map((v) => (
                              <tr key={v.veiculo_id}>
                                <td style={{ ...td, whiteSpace: 'normal' }}>
                                  <b>{v.placa ?? '—'}</b>{v.eh_entrega && <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 600, color: C.gold, marginLeft: 6 }}>entrega</span>}
                                  <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: C.m }}>{[v.marca, v.modelo].filter(Boolean).join(' ') || '—'}</div>
                                </td>
                                <td style={{ ...td, textAlign: 'right' }}>{int(v.lancamentos)}</td>
                                <td style={{ ...td, textAlign: 'right' }}>{int(v.litros)} L</td>
                                <td style={{ ...td, textAlign: 'right' }}>{brl(v.combustivel_rs)}</td>
                                <td style={{ ...td, textAlign: 'right' }}>{v.rs_litro != null ? brl(v.rs_litro, 2) : '—'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )
                })()}

                {/* Bloco C — qualidade do dado */}
                <div style={card}>
                  <Titulo t="Qualidade do dado" ajuda="log.bi.qualidade" nota="O que entra e o que fica de fora do custo por veículo." />
                  {biQual ? (
                    <div style={{ display: 'grid', gap: 8, fontSize: 'var(--ps-fs-sm, 14px)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', borderTop: `1px solid ${C.bg2}`, paddingTop: 6 }}>
                        <span style={{ color: C.ok }}>● Casado a um veículo (placa na NF)</span>
                        <b>{brl(num(biQual.combustivel_com_veiculo_rs))} · {int(num(biQual.litros_com_veiculo))} L · {int(num(biQual.lancamentos_com_veiculo))} lançamentos</b>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                        <span style={{ color: num(biQual.combustivel_sem_veiculo_rs) > 0 ? C.warn : C.m }}>● Sem veículo (NF sem placa)</span>
                        <b>{brl(num(biQual.combustivel_sem_veiculo_rs))} · {int(num(biQual.litros_sem_veiculo))} L · {int(num(biQual.lancamentos_sem_veiculo))} lançamentos</b>
                      </div>
                      <p style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: C.m, margin: 0, lineHeight: 1.5 }}>
                        Só o combustível com placa na NF entra no custo por veículo. O que está sem placa aparece acima e deve ser cobrado do posto/fornecedor.
                        O <b>rendimento km/L</b> por veículo chega quando o km do rastreador estiver casado ao combustível; por ora a eficiência aparece por R$/L.
                        <b> Manutenção, pneus, equipe e custos fixos</b> entram no custo quando o motor de custo completo estiver ligado.
                      </p>
                    </div>
                  ) : <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: C.m }}>Sem informação de qualidade para o período.</div>}
                </div>
              </>)}
            </div>)}

            {aba === 'operacao' && (<>
            {alertas.length > 0 && (
              <div style={{ ...card, gap: 6 }} data-testid="log-op-alertas">
                <Titulo t={`Alertas do dia · ${alertas.length}`} ajuda="log.op.alertas" />
                <div style={{ display: 'grid', gap: 4 }}>
                  {alertas.slice(0, 12).map((a, i) => (
                    <button key={a.imei + i} onClick={() => setSelImei(a.imei)}
                      style={{ font: 'inherit', textAlign: 'left', cursor: 'pointer', border: 'none', background: 'transparent', color: C.esp, display: 'flex', alignItems: 'center', gap: 6, fontSize: 'var(--ps-fs-sm, 14px)' }}>
                      <AlertTriangle size={14} color={a.cor} aria-hidden /> {a.texto}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div style={{ ...card, gap: 8 }} data-testid="log-op-hoje">
              <Titulo t="Hoje" ajuda="log.op.hoje" nota="Cargas, hora de saída/retorno e entregas feitas × previstas chegam no motor de custo (C1)." />
              <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', fontSize: 'var(--ps-fs-sm, 14px)' }}>
                <div><b style={{ fontSize: 'var(--ps-fs-lg, 20px)', color: C.ok }}>{int(k.em_movimento)}</b> em movimento</div>
                <div><b style={{ fontSize: 'var(--ps-fs-lg, 20px)', color: C.azul }}>{int(k.parado + k.ligado_parado)}</b> parados</div>
                <div><b style={{ fontSize: 'var(--ps-fs-lg, 20px)', color: k.sem_sinal ? C.bad : C.esp }}>{int(k.sem_sinal)}</b> sem sinal</div>
                <div><b style={{ fontSize: 'var(--ps-fs-lg, 20px)' }}>{int(k.km_hoje)}</b> km hoje</div>
              </div>
            </div>

            <div style={grade(160)}>
              <Kpi rot="Veículos rastreados" v={int(k.total)} sub={`${int(k.cadastrados)} cruzados com a frota cadastrada`} ajuda="log.bi.total" />
              <Kpi rot="Em movimento" v={int(k.em_movimento)} ajuda="log.bi.movimento" cor={C.ok} />
              <Kpi rot="Parados" v={int(k.parado + k.ligado_parado)} sub={`${int(k.ligado_parado)} com motor ligado`} ajuda="log.bi.parado" cor={C.azul} />
              <Kpi rot="Sem sinal" v={int(k.sem_sinal)} sub="última posição há mais de 1 h" ajuda="log.bi.sem_sinal" cor={k.sem_sinal ? C.bad : C.esp} />
              <Kpi rot="Km rodados" v={`${int(k.km_hoje)} km`} sub={`hoje · ${int(k.km_30d)} km em 30 dias`} ajuda="log.bi.km" />
              {(() => {
                const fechado = (painel.custo_mes ?? []).find((m) => !m.parcial)
                return <Kpi rot="Custo × km" v={fechado?.custo_km != null ? `${brl(fechado.custo_km, 2)}/km` : '—'}
                  sub={fechado ? (fechado.km > 0 ? `${mesRot(fechado.mes)} · ${brl(fechado.total)} ÷ ${int(fechado.km)} km` : `${mesRot(fechado.mes)} · ${brl(fechado.total)} · sem km oficial ainda`) : 'sem títulos de frota'}
                  ajuda="log.bi.custo_mes" />
              })()}
            </div>

            <div style={grade(300)}>
              {painel.ontem && (
                <div style={card}>
                  <Titulo t={`Ontem · ${dataBR(painel.ontem.dia)}`} ajuda="log.bi.ontem" nota={cfg.copia_diaria_habilitada ? 'Copiado do rastreador na madrugada.' : 'Cópia diária desligada para esta empresa.'} />
                  {painel.ontem.copiados === 0
                    ? <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: C.m }}>A cópia do dia anterior ainda não rodou. Ela acontece toda madrugada.</div>
                    : <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8, fontSize: 'var(--ps-fs-sm, 14px)' }}>
                        <div><b style={{ fontSize: 'var(--ps-fs-lg, 20px)' }}>{int(painel.ontem.km)}</b> km</div>
                        <div><b style={{ fontSize: 'var(--ps-fs-lg, 20px)' }}>{int(painel.ontem.viagens)}</b> viagens</div>
                        <div><b style={{ fontSize: 'var(--ps-fs-lg, 20px)' }}>{int(painel.ontem.paradas)}</b> paradas</div>
                        <div><b style={{ fontSize: 'var(--ps-fs-lg, 20px)' }}>{nf({ maximumFractionDigits: 1 }).format(painel.ontem.horas_rodando)}</b> h rodando</div>
                      </div>}
                </div>
              )}
              {(painel.custo_mes ?? []).length > 0 && (
                <div style={card}>
                  <Titulo t="Custo da frota por km" ajuda="log.bi.custo_mes" nota="Títulos a pagar do ERP (postos, oficinas, pneus) ÷ km oficial do mês." />
                  {(painel.custo_mes ?? []).map((m) => (
                    <div key={m.mes} style={{ display: 'grid', gap: 2, fontSize: 'var(--ps-fs-sm, 14px)', borderTop: `1px solid ${C.bg2}`, paddingTop: 6 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <b>{mesRot(m.mes)}{m.parcial ? ' (em andamento)' : ''}</b>
                        <b>{m.custo_km != null ? `${brl(m.custo_km, 2)}/km` : '—'}</b>
                      </div>
                      <div style={{ color: C.m, fontSize: 'var(--ps-fs-xs, 12px)' }}>
                        Combustível {brl(m.combustivel)} · manutenção {brl(m.manutencao)} · pneus {brl(m.pneus)} · {int(m.km)} km
                      </div>
                      {m.km_completo === false && (
                        <div style={{ color: C.m, fontSize: 'var(--ps-fs-xs, 12px)' }}>
                          Km de {int(m.dias_km ?? 0)} de {int(m.dias_mes ?? 0)} dias. O custo por km aparece quando o mês estiver completo; os dias que faltam são copiados na madrugada.
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {painel.alarmes && (
                <div style={card}>
                  <Titulo t="Alarmes" ajuda="log.bi.alarmes" nota={`${int(painel.alarmes.ultimas_24h)} nas últimas 24 h`} />
                  {painel.alarmes.recentes.length === 0
                    ? <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: C.m }}>Nenhum alarme recebido. Os alarmes são ligados na plataforma do rastreador.</div>
                    : <div style={{ display: 'grid', gap: 4, fontSize: 'var(--ps-fs-xs, 12px)', maxHeight: 180, overflow: 'auto' }}>
                        {painel.alarmes.recentes.map((a, i) => (
                          <div key={a.imei + a.em + i} style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                            <span><b>{veiculos.find((v) => v.imei === a.imei)?.rotulo ?? a.imei}</b> · {a.tipo}{a.cerca ? ` · ${a.cerca}` : ''}</span>
                            <span style={{ color: C.m, whiteSpace: 'nowrap' }}>{ha(a.em)}</span>
                          </div>
                        ))}
                      </div>}
                </div>
              )}
            </div>

            {painel.divergencias && (painel.divergencias.rastreador_sem_par.length > 0 || painel.divergencias.veiculo_sem_rastreador.length > 0) && (
              <div style={card}>
                <Titulo t="Divergências: rastreador × frota cadastrada" ajuda="log.bi.casamento"
                  nota={`${int(painel.divergencias.casados)} de ${int(veiculos.length)} rastreadores ligados a um veículo cadastrado.`} />
                {painel.divergencias.rastreador_sem_par.map((d) => (
                  <div key={d.imei} style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between', fontSize: 'var(--ps-fs-sm, 14px)', borderTop: `1px solid ${C.bg2}`, paddingTop: 6 }}>
                    <span>
                      <b>{d.nome ?? d.imei}</b>{' '}
                      {d.sugestao_placa ? <span style={{ color: C.warn }}>parece {d.sugestao_placa} (1 caractere diferente)</span> : <span style={{ color: C.m }}>sem placa conhecida no nome</span>}
                    </span>
                    <span style={{ display: 'flex', gap: 6 }}>
                      {d.sugestao_veiculo_id && (
                        <button disabled={vinculando === d.imei} onClick={() => void vincular(d.imei, d.sugestao_veiculo_id)} style={btn(true, vinculando === d.imei)}>Confirmar {d.sugestao_placa}</button>
                      )}
                      <button disabled={vinculando === d.imei} onClick={() => void vincular(d.imei, null, true)} style={btn(false, vinculando === d.imei)}>Não é da frota</button>
                    </span>
                  </div>
                ))}
                {painel.divergencias.veiculo_sem_rastreador.length > 0 && (
                  <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: C.m, display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap', borderTop: `1px solid ${C.bg2}`, paddingTop: 6 }}>
                    Sem rastreador: {painel.divergencias.veiculo_sem_rastreador.map((v) => v.placa).join(', ')}<AjudaCampo chave="log.bi.sem_rastreador" rota={ROTA} />
                  </div>
                )}
              </div>
            )}

            {veiculos.length === 0 ? (
              <div style={{ ...card, color: C.m }}>O rastreador ainda não devolveu veículos para esta conta. Depois da primeira leitura, a frota aparece aqui.</div>
            ) : (
              <div style={{ display: 'grid', gap: 16, alignItems: 'start' }}>
                <div style={card}>
                  <Titulo t="Mapa da operação" ajuda="log.op.seguir"
                    nota={selecionado
                      ? `Rastro de ${selecionado.rotulo} · ${dataBR(periodoInfo.dia)} · ${ha(selecionado.gps_em)}. Toque de novo no veículo para soltar.`
                      : `${mapaVeiculos.filter((v) => v.latitude != null).length} veículo(s) no mapa. Toque num veículo para ver o rastro do dia (paradas numeradas) e segui-lo.`} />
                  <FrotaMapa veiculos={mapaVeiculos} sel={selImei} trilha={trilha}
                    onSelect={(imei) => setSelImei(imei === selImei ? null : imei)} altura={apresentar ? 540 : 420} />
                </div>
                <div style={card}>
                  <Titulo t="Veículos e posição atual" ajuda="log.bi.lista" nota="Toque em um veículo para ver o rastro no mapa." />
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar placa, nome ou motorista" style={{ ...inp, flex: 1 }} aria-label="Buscar veículo" />
                    <AjudaCampo chave="log.bi.busca" rota={ROTA} />
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                    <button onClick={() => setFiltro('todos')} style={pill(filtro === 'todos')}>Todos · {veiculos.length}</button>
                    {(Object.keys(SIT) as Situacao[]).map((s) => (
                      <button key={s} onClick={() => setFiltro(s)} style={pill(filtro === s)}>{SIT[s].rot} · {veiculos.filter((v) => v.situacao === s).length}</button>
                    ))}
                    <AjudaCampo chave="log.bi.situacao" rota={ROTA} />
                  </div>
                  <div style={{ display: 'grid', gap: 6, maxHeight: 560, overflow: 'auto' }}>
                    {lista.length === 0 && <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: C.m }}>Nenhum veículo com esse filtro.</div>}
                    {lista.map((v) => (
                      <button key={v.imei} onClick={() => setSelImei(v.imei === selImei ? null : v.imei)}
                        style={{ font: 'inherit', textAlign: 'left', cursor: 'pointer', border: `1px solid ${v.imei === selImei ? C.gold : C.bg2}`, background: v.imei === selImei ? 'color-mix(in srgb, var(--ps-destaque) 8%, var(--ps-superficie))' : 'var(--ps-superficie)', borderRadius: 10, padding: '10px 12px', display: 'grid', gap: 3, color: C.esp }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                          <b style={{ fontSize: 'var(--ps-fs-sm, 14px)' }}>{v.rotulo}</b>
                          <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 600, color: SIT[v.situacao].cor }}>● {SIT[v.situacao].rot}</span>
                        </div>
                        <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: C.m, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                          <span>{ha(v.gps_em)}</span>
                          {v.velocidade_kmh != null && <span>{int(v.velocidade_kmh)} km/h</span>}
                          {v.km_hoje != null && <span>{int(v.km_hoje)} km hoje</span>}
                          {v.motorista && <span>{nomeMot(v.motorista)}</span>}
                        </div>
                        <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: C.m }}>
                          {v.cadastrado
                            ? <>{[v.marca, v.modelo].filter(Boolean).join(' ') || 'Na frota'}{v.metodo === 'manual' ? ' · vínculo confirmado' : ''}</>
                            : v.metodo === 'fora_da_frota' ? <>Marcado como fora da frota</> : <>Sem par na frota cadastrada (veja Divergências)</>}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
                {/* Rota histórica: SOB DEMANDA e atrás da flag playback_habilitado (decisão HISTÓRICO pendente) */}
                {cfg.playback_habilitado && (
                    <div style={card}>
                      <Titulo t="Rota histórica" ajuda="log.bi.rota" nota="Consulta direta no rastreador, até 3 dias por vez." />
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        <select value={rotaImei} onChange={(e) => setRotaImei(e.target.value)} style={{ ...inp, flex: 1 }} aria-label="Veículo da rota">
                          <option value="">Escolha o veículo</option>
                          {veiculos.map((v) => <option key={v.imei} value={v.imei}>{v.rotulo}</option>)}
                        </select>
                        <AjudaCampo chave="log.bi.rota" rota={ROTA} />
                      </div>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                        <input type="datetime-local" value={rotaIni} onChange={(e) => setRotaIni(e.target.value)} style={inp} aria-label="Início da rota" />
                        <span style={{ color: C.m, fontSize: 'var(--ps-fs-sm, 14px)' }}>até</span>
                        <input type="datetime-local" value={rotaFim} onChange={(e) => setRotaFim(e.target.value)} style={inp} aria-label="Fim da rota" />
                        <AjudaCampo chave="log.bi.rota_periodo" rota={ROTA} />
                      </div>
                      <button onClick={() => void verRota()} disabled={rotaCarregando} style={{ ...btn(true, rotaCarregando), justifySelf: 'start' }}>{rotaCarregando ? 'Buscando a rota…' : 'Ver rota'}</button>
                      {rotaErro && <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: C.bad }}>{rotaErro}</div>}
                      {rota && (
                        <>
                          <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: C.m }}>{int(rota.resumo.distancia_km)} km aproximados · máx. {int(rota.resumo.velocidade_max)} km/h · {int(rota.resumo.pontos)} pontos</div>
                          <RotaSvg pontos={rota.pontos} />
                        </>
                      )}
                    </div>
                  )}
              </div>
            )}
            </>)}
          </>
        )}
      </div>
    </div>
  )
}
