// Central de Desenvolvimento em MODO TV (CEO 05/12) — regras puras do painel de parede (sem React, sem rede).
// Os dados vêm de fn_dev_tv_topo (migration 20261207113045). Aqui só formatação, limiares e cores por TOKEN
// (var(--ps-*) publicadas pelo ThemeApplier a partir de fn_ui_padrao_vigente) — nunca hex solto.

export type Janela = '24h' | '7d' | '30d'
export const JANELAS: { id: Janela; rotulo: string }[] = [
  { id: '24h', rotulo: '24 h' },
  { id: '7d', rotulo: '7 d' },
  { id: '30d', rotulo: '30 d' },
]

/** atualização automática do painel (sem recarregar a página) */
export const ATUALIZA_MS = 30_000
/** Code sem execução por mais que isto = parado (mesma regra do feed no banco) */
export const PARADO_H = 2
/** publicação mais nova que isto zera o cronômetro com destaque (> 30 s da carga automática) */
export const DESTAQUE_S = 75
/** evento crítico mais novo que isto faz o mostrador ligado piscar */
export const PISCA_MIN = 30

/** limiares do cronômetro "última PR publicada" (min). Parâmetro: ?verde=15&amarelo=45 na URL sobrepõe. */
export type Limiares = { verde: number; amarelo: number }
export const LIMIARES_PADRAO: Limiares = { verde: 15, amarelo: 45 }
export function lerLimiares(busca: string | null | undefined): Limiares {
  const p = new URLSearchParams(busca ?? '')
  const n = (k: string, d: number) => {
    const v = Number(p.get(k))
    return Number.isFinite(v) && v > 0 ? v : d
  }
  const verde = n('verde', LIMIARES_PADRAO.verde)
  const amarelo = Math.max(verde, n('amarelo', LIMIARES_PADRAO.amarelo))
  return { verde, amarelo }
}

// Tokens de cor (RD-106): semáforo só para status.
export const COR = {
  verde: 'var(--ps-verde)',
  amarelo: 'var(--ps-amarelo)',
  vermelho: 'var(--ps-vermelho)',
  semDado: 'var(--ps-borda)',
  texto: 'var(--ps-texto)',
  suave: 'var(--ps-texto-suave)',
  superficie: 'var(--ps-superficie)',
  fundo: 'var(--ps-fundo)',
  borda: 'var(--ps-borda)',
  destaque: 'var(--ps-destaque)',
  estrutura: 'var(--ps-estrutura)',
  azul: 'var(--ps-azul)',
} as const

export type Tom = 'verde' | 'amarelo' | 'vermelho' | 'neutro'
export const corTom = (t: Tom) => (t === 'neutro' ? COR.suave : COR[t])

export function tomCronometro(minutos: number | null, l: Limiares = LIMIARES_PADRAO): Tom {
  if (minutos == null || !Number.isFinite(minutos)) return 'neutro'
  if (minutos <= l.verde) return 'verde'
  if (minutos <= l.amarelo) return 'amarelo'
  return 'vermelho'
}

const TZ = 'America/Sao_Paulo'
export const relogio = (d: Date) =>
  d.toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
export const dataLonga = (d: Date) => {
  const s = d.toLocaleDateString('pt-BR', { timeZone: TZ, weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })
  return s.charAt(0).toUpperCase() + s.slice(1)
}
export const horaMin = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }) : '—'
export const diaHora = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }) : '—'

/** cronômetro corrido: "4:07", "38:12", "2 h 05" */
export function cronometro(seg: number): string {
  const s = Math.max(0, Math.floor(seg))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  if (h > 0) return `${h} h ${String(m).padStart(2, '0')}`
  return `${m}:${String(r).padStart(2, '0')}`
}

/** duração humana a partir de minutos: "45 min", "3 h 20", "2 d 4 h" */
export function duracaoMin(min: number | null | undefined): string {
  if (min == null || !Number.isFinite(min)) return '—'
  const m = Math.max(0, Math.round(min))
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  if (h < 48) return `${h} h ${String(m % 60).padStart(2, '0')}`
  return `${Math.floor(h / 24)} d ${h % 24} h`
}

export const numero = (n: number | null | undefined, casas = 0) =>
  n == null || !Number.isFinite(Number(n)) ? '—' : Number(n).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas })

/** posição (0–100%) de um instante dentro da janela */
export function posicao(iso: string, ini: number, fim: number): number {
  const t = new Date(iso).getTime()
  if (fim <= ini) return 0
  return Math.min(100, Math.max(0, ((t - ini) / (fim - ini)) * 100))
}

export function corMain(verde: boolean | null | undefined): string {
  return verde === true ? COR.verde : verde === false ? COR.vermelho : COR.semDado
}
export function rotuloMain(verde: boolean | null | undefined): string {
  return verde === true ? 'Main verde' : verde === false ? 'Main vermelha' : 'Main sem dado'
}

// ── tipos da resposta de fn_dev_tv_topo ────────────────────────────────────────────────────────────────────────
export type Segmento = { ini: string; fim: string; verde: boolean | null; spec_falha: string | null }
export type Vermelho = { em: string; spec_falha: string | null; queda: boolean }
export type Mostradores = {
  pubs_24h: number
  cadencia_min: number | null
  min_vermelho_24h: number
  min_sem_dado_24h: number
  main_verde_pct_24h: number
  registros_vermelhos_24h: number
  quedas_24h: number
  fila_esperando: number
  fila_mais_antiga_em: string | null
  fila_mais_antiga_dias: number | null
  chamados_abertos: number
  chamados_esperando_ps: number
}
export type ItemPr = { pr: number; titulo: string | null; url?: string | null; patch_id?: string | null; em: string }
export type ItemBandeja = { pr: number; titulo: string | null; code: string | null; url: string | null; entrou_em: string; marca: 'autorizado' | 'ajuste' | 'recusado' | null; marca_em: string | null }
export type Acao = {
  merge_autorizado: ItemPr[]
  para_fechar: ItemPr[]
  aguardando_ceo: { pr: number; motivo: string | null; em: string }[]
  docs_aprovar: { vertical: string; versao: number; titulo: string | null; em: string }[]
  bandeja_socios: ItemBandeja[]
  pedidos_ok: { id: string; para: string; assunto: string | null; em: string; chamado: number | null }[]
}
export type Ligado = 'cadencia' | 'main' | 'fila' | 'chamados' | null
export type EventoFeed = { tipo: string; em: string; titulo: string; detalhe: string | null; critico: boolean; ligado: Ligado }
export type Topo = {
  ok: boolean
  gerado_em: string
  janela: Janela
  janela_ini: string
  ultima_pub: { pr: number; titulo: string | null; code: string | null; em: string } | null
  main: {
    atual: { verde: boolean | null; desde: string | null; spec_falha: string | null } | null
    segmentos: Segmento[]
    vermelhos: Vermelho[]
    publicacoes: { em: string; pr: number }[]
    min_vermelho: number
    min_sem_dado: number
  }
  mostradores: Mostradores
  acao: Acao
  feed: EventoFeed[]
}

export function temAcaoVoce(a: Acao | null | undefined): boolean {
  return !!a && a.merge_autorizado.length + a.para_fechar.length + a.aguardando_ceo.length + a.docs_aprovar.length > 0
}
export function temAcaoSocios(a: Acao | null | undefined): boolean {
  return !!a && a.bandeja_socios.length + a.pedidos_ok.length > 0
}

/** texto pronto para colar na PR (formato oficial da autorização, AGENTS.md › regra c) */
export function textoMergeAutorizado(pr: number, patchId: string | null | undefined): string {
  return patchId ? `MERGE AUTORIZADO #${pr} — gilberto-revisor · patch-id ${patchId}` : `MERGE AUTORIZADO #${pr}`
}

/** mostradores que devem piscar: ligados a um evento crítico recente */
export function mostradoresPiscando(feed: EventoFeed[], agora: number, janelaMin = PISCA_MIN): Set<Exclude<Ligado, null>> {
  const s = new Set<Exclude<Ligado, null>>()
  for (const e of feed) {
    if (!e.critico || !e.ligado) continue
    if (agora - new Date(e.em).getTime() <= janelaMin * 60_000) s.add(e.ligado)
  }
  return s
}
