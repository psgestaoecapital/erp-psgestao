// Prova do conserto do orçamento (Eng. Chefe 30/11): a carga grande, que não cabe numa rodada, termina em VÁRIAS
// rodadas lendo CADA página UMA vez, sem reler a página 1, avançando o cursor só no fim de cada recurso, alcançando
// tickets/work_plans e limpando __pagina ao terminar. Roda sem rede/banco: `npx tsx nucleo.test.ts`.
import { sincronizarNucleo, RECURSOS, type EstadoCursor, type Pagina } from "./nucleo.ts"

// --- mock da API: 5 páginas por recurso de dados; tickets → 404; work_plans → 3 páginas (ambos "alcançados") ---
const PAGINAS: Record<string, number> = {}
for (const r of RECURSOS) PAGINAS[r.recurso] = 5
PAGINAS["tickets"] = 0        // 404 (opcional)
PAGINAS["work_plans"] = 3

let relogio = 0
const PASSO_MS = 600          // simula o ritmo de 0,6 s por página
const chamadas: string[] = [] // "<recurso>#<page>" de cada leitura (para provar 1 leitura por página)

async function buscarPaginaMock(recurso: string, page: number, _updatedAfter: string | null): Promise<Pagina> {
  relogio += PASSO_MS
  chamadas.push(`${recurso}#${page}`)
  const total = PAGINAS[recurso] ?? 0
  if (total === 0) return { inexistente: true }                 // tickets → 404
  if (page > total) return { results: [], total_pages: total }
  // 2 registros por página, updated_at crescente (para o maior_updated acumular entre rodadas)
  const base = Date.UTC(2026, 0, 1) + (page * 2) * 3_600_000
  const results = [0, 1].map((i) => ({
    id: `${recurso}-p${page}-r${i}`, name: `${recurso} ${page}.${i}`, status: "finished",
    updated_at: new Date(base + i * 60_000).toISOString(),
  }))
  return { results, total_pages: total }
}

async function run() {
  const ORC = 1500            // pequeno de propósito: força corte NO MEIO do recurso e entre recursos
  let cursor: EstadoCursor = {}
  let rodadas = 0
  const falhas: string[] = []
  // por rodada: recurso com retomada ao fim + se o cursor do recurso em retomada já estava setado
  const snaps: { round: number; retomada: string | null; prox: number | null; cursorDoRetomado: boolean }[] = []

  do {
    const res = await sincronizarNucleo({
      cursorInicial: cursor, buscarPagina: buscarPaginaMock, agora: () => relogio, orcamentoMs: ORC,
      gravarLinhas: async () => {},   // não precisamos persistir para esta prova
    })
    cursor = res.cursor
    rodadas++
    const pag = cursor.__pagina
    snaps.push({ round: rodadas, retomada: pag?.recurso ?? null, prox: pag?.proxima_pagina ?? null,
      cursorDoRetomado: pag ? cursor[pag.recurso] !== undefined : false })
    if (res.status !== "ok") falhas.push(`rodada ${rodadas}: status=${res.status} (${res.erro ?? ""})`)
    if (rodadas > 100) { falhas.push("mais de 100 rodadas — não convergiu"); break }
  } while (cursor.__pagina)

  // (1) cada página lida EXATAMENTE uma vez
  const vistas = new Map<string, number>()
  for (const c of chamadas) vistas.set(c, (vistas.get(c) ?? 0) + 1)
  const duplicadas = [...vistas.entries()].filter(([, n]) => n > 1)
  if (duplicadas.length) falhas.push(`páginas relidas: ${duplicadas.map(([k, n]) => `${k}×${n}`).join(", ")}`)

  // esperado: 8 recursos de dados × 5 + tickets(1, 404) + work_plans(3) = 44 leituras, todas únicas
  const esperadas: string[] = []
  for (const r of RECURSOS) {
    const n = PAGINAS[r.recurso]
    if (n === 0) esperadas.push(`${r.recurso}#1`)                 // 404: lê página 1 e para
    else for (let p = 1; p <= n; p++) esperadas.push(`${r.recurso}#${p}`)
  }
  const faltando = esperadas.filter((e) => !vistas.has(e))
  if (faltando.length) falhas.push(`páginas não lidas: ${faltando.join(", ")}`)
  const sobrando = [...vistas.keys()].filter((k) => !esperadas.includes(k))
  if (sobrando.length) falhas.push(`páginas inesperadas: ${sobrando.join(", ")}`)

  // (2) tickets e work_plans foram alcançados
  if (!vistas.has("tickets#1")) falhas.push("tickets nunca foi alcançado")
  if (!vistas.has("work_plans#1")) falhas.push("work_plans nunca foi alcançado")

  // (3) cursor só avança no FIM do recurso: em toda rodada que parou NO MEIO (proxima_pagina>1), o cursor daquele
  //     recurso ainda NÃO pode estar setado.
  const meioSemCursorOk = snaps.filter((s) => s.retomada && (s.prox ?? 1) > 1)
  const violou = meioSemCursorOk.filter((s) => s.cursorDoRetomado)
  if (violou.length) falhas.push(`cursor avançou com recurso pela metade: ${violou.map((s) => s.retomada).join(", ")}`)
  if (!meioSemCursorOk.length) falhas.push("o teste não exercitou nenhum corte no meio de recurso (aumente as páginas/baixe o orçamento)")

  // (4) __pagina some no fim e cada recurso de dados ficou com cursor
  if (cursor.__pagina) falhas.push("__pagina não foi limpa ao terminar")
  for (const r of RECURSOS) {
    const temDados = PAGINAS[r.recurso] > 0
    const temCursor = cursor[r.recurso] !== undefined
    if (temDados && !temCursor) falhas.push(`cursor final ausente para ${r.recurso}`)
  }

  console.log(`[nucleo.test] rodadas=${rodadas} leituras=${chamadas.length} (esperadas=${esperadas.length}) ORC=${ORC}ms`)
  console.log(`[nucleo.test] cortes no meio de recurso: ${meioSemCursorOk.length} (ex.: ${meioSemCursorOk.slice(0, 3).map((s) => `${s.retomada}@p${s.prox}`).join(", ")})`)
  if (falhas.length) { console.error("FALHOU:\n - " + falhas.join("\n - ")); process.exit(1) }
  console.log("OK — todas as páginas lidas 1×, cursor avança só no fim, tickets/work_plans alcançados, __pagina limpa.")
}

run().catch((e) => { console.error(e); process.exit(1) })
