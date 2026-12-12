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

// "Espera você" só conta o que REALMENTE depende de alguém (CEO 10/12). As PRs já com MERGE AUTORIZADO do revisor
// NÃO entram aqui: o comentário já está na PR e a fila publica sozinha — viram só o contador informativo (qtdAutorizadasNaFila).
export function temAcaoVoce(a: Acao | null | undefined): boolean {
  return !!a && a.para_fechar.length + a.aguardando_ceo.length + a.docs_aprovar.length > 0
}
/** PRs já autorizadas pelo revisor, só esperando a vez na fila de publicação — informação, não ação de ninguém */
export function qtdAutorizadasNaFila(a: Acao | null | undefined): number {
  return a ? a.merge_autorizado.length : 0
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

// ── PR-2 · gráficos (fn_dev_tv_publicacoes / fn_dev_tv_graficos, migration 20261207114045) ──────────────────────
export type JanelaPub = '24h' | '7d' | '30d' | '90d'
export const JANELAS_PUB: { id: JanelaPub; rotulo: string }[] = [
  { id: '24h', rotulo: '24 h' },
  { id: '7d', rotulo: '7 d' },
  { id: '30d', rotulo: '30 d' },
  { id: '90d', rotulo: '90 d' },
]
/** padrão dos gráficos (exigência do CEO): 30 dias */
export const JANELA_PUB_PADRAO: JanelaPub = '30d'
/** Codes com série própria no empilhado; o resto soma em "outros" */
export const MAX_CODES_EMPILHADOS = 7
/** meta de essenciais atendidos por vertical */
export const META_ESSENCIAIS = 95

export type PontoPub = { rotulo: string; abertas: number; publicadas: number; por_code: Record<string, number>; por_vertical: Record<string, number> }
export type Publicacoes = {
  ok: boolean; gerado_em: string; janela: JanelaPub; por_hora: boolean; codes: string[]; verticais: string[]
  serie: PontoPub[]; total_publicadas: number; total_abertas: number
}
export type Fatia = { nome: string; n: number; esperando_ps?: number }
export type Anel = {
  chave: string; nome: string; pct: number | null; atendidos: number | null; total: number | null
  clientes: number | null; doc_versao: number | null; doc_status: string | null
}
export type EstadoCode = 'rodando' | 'parado' | 'voltou' | 'sem registro'
export type BarraCode = {
  agente: string; nome: string; papel: string | null; pausado: boolean; abertas: number; publicadas_hoje: number
  ultima_exec: string | null; encerrada_em: string | null; estado: EstadoCode; fazendo: string | null
}
export type Prazo = { titulo: string; prioridade: string; data: string; dias: number; proxima_acao?: string | null; responsavel?: string | null; bloqueio?: string | null }
type Serie = (number | null)[]
export type Graficos = {
  ok: boolean; gerado_em: string; dias: string[]
  linhas: {
    prontas_esperando: Serie; min_vermelho: Serie; ciclo_h: Serie; decisao_revisor_h: Serie
    decisao_socios_h: Serie; decisao_nucleo_h: Serie; retrabalho_pct: Serie; essenciais_pct: Record<string, Serie>
  }
  pizzas: { publicado_por_vertical: Fatia[]; chamados_por_carteira: Fatia[]; situacao_prs: Fatia[] }
  aneis: Anel[]; codes: BarraCode[]; limite_prs: number; prazos: Prazo[]
}

export const NOME_VERTICAL: Record<string, string> = {
  revenda_veiculos: 'Revenda', pm: 'P&M', gestao_empresarial: 'Gestão Empresarial', hub_projetos: 'Hub', ehs: 'PS EHS', industria: 'Indústria',
}

/** Codes do empilhado: os MAX primeiros por volume; o resto vira "outros" (o banco já manda em ordem decrescente) */
export function empilhar(p: Publicacoes, nomes: Record<string, string> = {}, max = MAX_CODES_EMPILHADOS) {
  const topo = p.codes.slice(0, max)
  const resto = p.codes.slice(max)
  const series = [...topo.map((c) => ({ chave: c, nome: nomes[c] ?? c })), ...(resto.length ? [{ chave: '__outros', nome: 'outros' }] : [])]
  const linhas = p.serie.map((s) => {
    const o: Record<string, number | string> = { rotulo: s.rotulo, abertas: s.abertas, publicadas: s.publicadas }
    for (const c of topo) o[c] = s.por_code[c] ?? 0
    if (resto.length) o.__outros = resto.reduce((a, c) => a + (s.por_code[c] ?? 0), 0)
    return o
  })
  return { series, linhas }
}

/** Publicações empilhadas por VERTICAL (CEO 06/12): uma série por vertical, na ordem que o banco manda
 *  (fn_dev_vertical_da_pr classifica cada PR pelo título; o banco já ordena por volume decrescente). */
export function empilharVertical(p: Publicacoes) {
  const series = p.verticais.map((v) => ({ chave: v, nome: v }))
  const linhas = p.serie.map((s) => {
    const o: Record<string, number | string> = { rotulo: s.rotulo, abertas: s.abertas, publicadas: s.publicadas }
    for (const v of p.verticais) o[v] = s.por_vertical[v] ?? 0
    return o
  })
  return { series, linhas }
}

/** rótulo do eixo: 'YYYY-MM-DDTHH' → '14h'; 'YYYY-MM-DD' → '05/12' */
export function rotuloEixo(r: string): string {
  if (r.includes('T')) return `${r.slice(11, 13)}h`
  return `${r.slice(8, 10)}/${r.slice(5, 7)}`
}

/** tom da barra do Code contra o limite de PRs abertas */
export const tomAbertas = (n: number, limite: number): Tom => (n > limite ? 'vermelho' : n >= limite * 0.8 ? 'amarelo' : 'verde')
export const tomEstado = (e: EstadoCode, pausado: boolean): Tom =>
  pausado ? 'neutro' : e === 'rodando' ? 'verde' : e === 'voltou' ? 'amarelo' : e === 'parado' ? 'vermelho' : 'neutro'
export const tomPrazo = (dias: number): Tom => (dias < 0 ? 'vermelho' : dias <= 15 ? 'vermelho' : dias <= 45 ? 'amarelo' : 'verde')
export function textoPrazo(dias: number): string {
  if (dias < 0) return `venceu há ${-dias} d`
  if (dias === 0) return 'vence hoje'
  return dias === 1 ? 'falta 1 dia' : `faltam ${dias} dias`
}
export const tomEssencial = (pct: number | null): Tom => (pct == null ? 'neutro' : pct >= META_ESSENCIAIS ? 'verde' : pct >= 60 ? 'amarelo' : 'vermelho')

// ── PR-3 · modo TV: pulso visual (main vermelha, chamado urgente, lei crítica) ──────────────────────────────────
/** lei crítica pulsa quando vence em até isto (dias) ou venceu há no máximo 7 dias (o banco já corta em −7) */
export const LEI_CRITICA_DIAS = 15
/** largura a partir da qual o painel vira 3 colunas (TV) */
export const TV_3_COLUNAS_PX = 1600

export type AlertaTv = { tipo: 'main' | 'chamado' | 'lei'; titulo: string; detalhe: string | null }

/** Só alerta com dado real: main vermelha agora; chamado de prioridade crítica aberto nas últimas 24 h (feed);
 *  norma crítica do radar com prazo em até 15 dias (ou vencida há ≤ 7). Sem dado → sem alerta. */
export function alertasTv(topo: Topo | null, prazos: Prazo[] | null | undefined, agora: number): AlertaTv[] {
  const out: AlertaTv[] = []
  const atual = topo?.main.atual
  if (atual?.verde === false) {
    const min = atual.desde ? Math.max(0, Math.round((agora - new Date(atual.desde).getTime()) / 60000)) : null
    out.push({ tipo: 'main', titulo: min == null ? 'Main vermelha' : `Main vermelha há ${duracaoMin(min)}`, detalhe: atual.spec_falha })
  }
  const urgentes = (topo?.feed ?? []).filter((e) => e.tipo === 'chamado_novo' && e.critico)
  if (urgentes.length) {
    out.push({
      tipo: 'chamado',
      titulo: urgentes.length === 1 ? '1 chamado urgente aberto em 24 h' : `${urgentes.length} chamados urgentes abertos em 24 h`,
      detalhe: urgentes.map((e) => e.titulo).slice(0, 3).join(' · '),
    })
  }
  const leis = (prazos ?? []).filter((p) => p.prioridade === 'critica' && p.dias <= LEI_CRITICA_DIAS)
  if (leis.length) {
    const prox = leis.find((p) => p.dias >= 0) ?? leis[leis.length - 1]
    out.push({
      tipo: 'lei',
      titulo: leis.length === 1 ? '1 lei crítica com prazo em até 15 dias' : `${leis.length} leis críticas com prazo em até 15 dias`,
      detalhe: `${textoPrazo(prox.dias)}: ${prox.titulo}`,
    })
  }
  return out
}
