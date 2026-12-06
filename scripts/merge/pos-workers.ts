// CADÊNCIA (Eng. Chefe 06/12) — @pos-migration com 2 workers em modo de prova. NÚCLEO PURO e testável da trava nº 1
// do Eng. Chefe: "specs que mexem no MESMO dado não podem rodar juntos; agrupe por empresa DEMO (mesma DEMO no mesmo
// worker); spec sem DEMO identificável fica no worker 1 (índice 0)".
//
// Este arquivo NÃO liga nada no workflow — é só a decisão determinística (spec → índice de worker). A fiação no
// aceitacao-pos-migration.yml (atrás de POS_WORKERS, default 1 = comportamento de hoje) e a prova de 3 runs entram
// numa PR seguinte (conserto-main + revisao-eng-chefe, sessão vigiada pelo Eng. Chefe).
//
// GARANTIA que a partição dá: cada empresa DEMO vive em UM único worker. Dois specs que citam a mesma DEMO caem
// SEMPRE no mesmo worker (nunca rodam em paralelo em workers diferentes) — é o que impede a colisão de dado.

/** Reconhece a empresa DEMO citada num spec: o identificador simbólico (DEMO_GE, DEMO_PM…) e o id da DEMO
 *  (b0700000-0000-4000-a000-0000000000NN). Case-sensitive de propósito: DEMO_* é constante, não texto livre. */
const RE_DEMO_CONST = /\bDEMO_[A-Z][A-Z0-9_]*\b/g
const RE_DEMO_ID = /b0700000-0000-4000-a000-0000000000[0-9a-f]{2}\b/g

/** Extrai, do conteúdo de um spec, o conjunto (ordenado, sem repetição) de empresas DEMO que ele toca. */
export function tokensDemoDeConteudo(conteudo: string): string[] {
  const set = new Set<string>()
  for (const m of conteudo.match(RE_DEMO_CONST) ?? []) set.add(m)
  for (const m of conteudo.match(RE_DEMO_ID) ?? []) set.add(m.toLowerCase())
  return [...set].sort()
}

/** Union-find simples sobre rótulos (as empresas DEMO) para achar os componentes conexos de specs que compartilham
 *  dado. */
class UniaoBusca {
  private pai = new Map<string, string>()
  private achar(x: string): string {
    if (!this.pai.has(x)) this.pai.set(x, x)
    let r = x
    while (this.pai.get(r) !== r) r = this.pai.get(r)!
    // compressão de caminho
    let c = x
    while (this.pai.get(c) !== r) { const n = this.pai.get(c)!; this.pai.set(c, r); c = n }
    return r
  }
  unir(a: string, b: string): void { this.pai.set(this.achar(a), this.achar(b)) }
  raiz(x: string): string { return this.achar(x) }
}

export type EntradaSpec = { spec: string; tokens: string[] }

/**
 * Decide o worker (0-based) de cada spec, dado o conjunto de empresas DEMO que cada um toca.
 *  - nWorkers <= 1  → todos no worker 0 (exatamente o comportamento de hoje).
 *  - spec SEM DEMO identificável → worker 0 (trava nº 1: "fica no worker 1").
 *  - specs ligados pela MESMA DEMO (direta ou transitivamente) → o MESMO worker.
 *  - balanceia por nº de specs, de forma determinística (não depende da ordem de entrada).
 */
export function particionarPorDemo(entradas: EntradaSpec[], nWorkers = 2): Record<string, number> {
  const out: Record<string, number> = {}
  const n = Math.max(1, Math.floor(nWorkers))
  if (n === 1) { for (const e of entradas) out[e.spec] = 0; return out }

  // ordem estável de entrada (não deixa a partição depender da ordem do readdir)
  const specs = [...entradas].sort((a, b) => a.spec.localeCompare(b.spec))

  // 1) specs sem DEMO → worker 0, e não entram em nenhum componente
  const comDemo: EntradaSpec[] = []
  for (const e of specs) {
    if (e.tokens.length === 0) out[e.spec] = 0
    else comDemo.push(e)
  }

  // 2) componentes conexos: una as DEMOs que aparecem juntas no MESMO spec; a raiz identifica o componente
  const uf = new UniaoBusca()
  for (const e of comDemo) {
    const base = e.tokens[0]
    for (const t of e.tokens) uf.unir(base, t)
  }
  const componentes = new Map<string, EntradaSpec[]>()
  for (const e of comDemo) {
    const r = uf.raiz(e.tokens[0])
    ;(componentes.get(r) ?? componentes.set(r, []).get(r)!).push(e)
  }

  // 3) carga inicial de cada worker = quantos specs "sem DEMO" já foram para o worker 0
  const carga = new Array(n).fill(0)
  for (const e of specs) if (e.tokens.length === 0) carga[0]++

  // 4) atribui cada componente ao worker de MENOR carga (empate → menor índice); maiores primeiro, ordem determinística
  const ordenados = [...componentes.values()].sort((a, b) =>
    b.length - a.length || a[0].spec.localeCompare(b[0].spec))
  for (const comp of ordenados) {
    let alvo = 0
    for (let w = 1; w < n; w++) if (carga[w] < carga[alvo]) alvo = w
    for (const e of comp) out[e.spec] = alvo
    carga[alvo] += comp.length
  }
  return out
}

/** Lista os workers (0-based) presentes na partição, em ordem. */
export function workersUsados(part: Record<string, number>): number[] {
  return [...new Set(Object.values(part))].sort((a, b) => a - b)
}
