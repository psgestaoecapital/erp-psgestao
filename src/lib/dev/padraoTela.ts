// PP3 (CEO 29/11) — regras PURAS do "padrão de tela PS" medido no navegador. Sem DOM, sem React, sem rede: o spec
// Playwright coleta os dados crus da página (page.evaluate) e passa para cá; o gate scripts/gates/check-pp3-padrao-tela.ts
// testa estas regras. Avalia 6 critérios do RD-106 e devolve a NOTA (0–100) que vai para erp_auditor_matriz_resultados
// (mesmo formato que fn_codes_qualidade_vertical lê → gráfico "Qualidade por vertical").

/** Famílias genéricas CSS válidas como fallback final de um font-family (RD-106 (a)). */
export const FAMILIAS_GENERICAS = new Set([
  'serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui',
  'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded', 'math', 'emoji', 'fangsong',
])

/** Dados crus coletados da página pelo spec (no navegador) para UMA rota. */
export type MedidaTela = {
  rota: string
  /** font-family computados distintos vistos em elementos com texto (string completa da pilha). */
  familias: string[]
  /** font-size computados distintos (em px) vistos em elementos com texto. */
  tamanhos: number[]
  /** background-color computados distintos (não transparentes) das superfícies de conteúdo. */
  fundos: string[]
  /** valor computado de --ps-fundo (rgb/rgba) no documento, ou null se não definido. */
  fundoEsperado: string | null
  /** nº de elementos DENTRO do conteúdo com max-width explícito em px (largura deve vir do token, não de max-w interno). */
  maxWidthsInternos: number
  /** emojis encontrados em texto/rótulo usados como ícone. */
  emojis: string[]
  /** literais de cor crava­dos em style inline (#hex ou rgb()/rgba()). */
  hexInline: string[]
}

export type CriterioId = 'familia' | 'fundo' | 'largura' | 'tamanhos' | 'emoji' | 'hex'

export type CriterioResultado = { id: CriterioId; ok: boolean; detalhe: string }

export type AvaliacaoTela = {
  rota: string
  criterios: CriterioResultado[]
  /** nota 0–100 = proporção de critérios atendidos (6 critérios, peso igual). */
  score_pct: number
  /** mensagens dos critérios que falharam (vão para bugs_detectados). */
  bugs: string[]
  ok: boolean
}

/** Último token da pilha de fontes, sem aspas e minúsculo (ex.: `"Inter", system-ui, sans-serif` → `sans-serif`). */
export function familiaFinal(familia: string): string {
  const tokens = familia.split(',').map((t) => t.trim().replace(/^['"]|['"]$/g, '').toLowerCase()).filter(Boolean)
  return tokens[tokens.length - 1] ?? ''
}

/** true se a pilha termina numa família genérica (ou é só uma genérica). */
export function temFamiliaGenerica(familia: string): boolean {
  if (!familia.trim()) return false
  return FAMILIAS_GENERICAS.has(familiaFinal(familia))
}

/** Limite de tamanhos de fonte distintos por tela (RD-106 (d)). */
export const MAX_TAMANHOS_FONTE = 5

/** Avalia os 6 critérios do padrão de tela para uma medida crua. Puro e determinístico. */
export function avaliarTela(m: MedidaTela): AvaliacaoTela {
  const semGenerica = m.familias.filter((f) => !temFamiliaGenerica(f))
  // Fundos distintos que diferem do --ps-fundo (quando conhecido) ou, sem ele, mais de uma superfície.
  const fundosFora = m.fundoEsperado
    ? m.fundos.filter((c) => normalizarCor(c) !== normalizarCor(m.fundoEsperado as string))
    : (m.fundos.length > 1 ? m.fundos : [])

  const criterios: CriterioResultado[] = [
    { id: 'familia', ok: semGenerica.length === 0,
      detalhe: semGenerica.length === 0 ? 'todas as fontes têm família genérica' : `${semGenerica.length} font-family sem família genérica: ${amostra(semGenerica)}` },
    { id: 'fundo', ok: fundosFora.length === 0,
      detalhe: fundosFora.length === 0 ? 'fundo do conteúdo é uma superfície só (--ps-fundo)' : `${fundosFora.length} fundo(s) fora de --ps-fundo: ${amostra(fundosFora)}` },
    { id: 'largura', ok: m.maxWidthsInternos === 0,
      detalhe: m.maxWidthsInternos === 0 ? 'largura pelo token, sem max-w interno' : `${m.maxWidthsInternos} max-width interno(s) (largura deve vir do token)` },
    { id: 'tamanhos', ok: m.tamanhos.length <= MAX_TAMANHOS_FONTE,
      detalhe: m.tamanhos.length <= MAX_TAMANHOS_FONTE ? `${m.tamanhos.length} tamanhos de fonte (≤ ${MAX_TAMANHOS_FONTE})` : `${m.tamanhos.length} tamanhos de fonte (máx. ${MAX_TAMANHOS_FONTE}): ${amostra(m.tamanhos.map(String))}` },
    { id: 'emoji', ok: m.emojis.length === 0,
      detalhe: m.emojis.length === 0 ? 'nenhum emoji como ícone' : `${m.emojis.length} emoji(s) como ícone: ${amostra(m.emojis)}` },
    { id: 'hex', ok: m.hexInline.length === 0,
      detalhe: m.hexInline.length === 0 ? 'sem cor cravada inline' : `${m.hexInline.length} cor(es) cravada(s) inline: ${amostra(m.hexInline)}` },
  ]

  const passaram = criterios.filter((c) => c.ok).length
  const score_pct = Math.round((100 * passaram) / criterios.length)
  const bugs = criterios.filter((c) => !c.ok).map((c) => `[${c.id}] ${c.detalhe}`)
  return { rota: m.rota, criterios, score_pct, bugs, ok: bugs.length === 0 }
}

/** Normaliza uma cor para comparar (tira espaços e caixa; não converte formatos). */
export function normalizarCor(c: string): string {
  return c.replace(/\s+/g, '').toLowerCase()
}

function amostra(xs: string[]): string {
  const vistos = Array.from(new Set(xs))
  const corte = vistos.slice(0, 3).join(' · ')
  return vistos.length > 3 ? `${corte} …(+${vistos.length - 3})` : corte
}
