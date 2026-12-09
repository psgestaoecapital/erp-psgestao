#!/usr/bin/env tsx
// @pos EM PARALELO POR DEMO — etapa intermediária (Eng. Chefe 09/12, decisão "c"; atrás de vars.POS_PARALELO_ATIVO).
// O #6244 rejeitou o shard do @pos porque dois specs disputavam a MESMA empresa DEMO. Aqui o paralelismo é por DEMO:
//  · cada RAIA (processo Playwright próprio, 1 worker) recebe DEMOs INTEIRAS — duas raias nunca tocam a mesma DEMO
//    (e a raia ainda pega a trava `demo:<id>` de cada DEMO dela no global-setup, então a disjunção vale também em runtime);
//  · vai para a fase SERIAL (antes das raias, sozinha, 1 worker) todo spec que: grava em tabela GLOBAL/catálogo ou chama
//    fn_demo_reset; toca MAIS DE UMA DEMO; ou não dá para ler. Dúvida → SERIAL.
// A DEMO de um spec sai do texto dele: ids literais b0700000-… e as constantes que apontam para uma DEMO — as declaradas
// NO PRÓPRIO spec e as IMPORTADAS de e2e/support (resolvidas no módulo de origem; nome em comentário/texto não conta).
// Spec sem DEMO explícita usa a empresa selecionada no storageState (DEMO_REVENDA). Nenhum spec é
// alterado. Balanceamento: LPT pelas durações medidas (scripts/merge/pos-duracoes.json; ausente → 10 s por spec).
// Saída (CLI): JSON { serial: string[], raias: [{ demos: string[], specs: string[], segundos }], serialSegundos, motivos }.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

export type Particao = {
  serial: string[]
  raias: { demos: string[]; specs: string[]; segundos: number }[]
  serialSegundos: number
  motivos: Record<string, string>
}

const ID = /b0700000-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g
export const DEMO_PADRAO = 'b0700000-0000-4000-a000-000000000003' // DEMO_REVENDA: ps_empresa_sel do storageState
// Escrita em tabela GLOBAL/catálogo (sem dono por empresa) ou reset de DEMO: não pode rodar ao lado de nada.
export const ESCRITA_GLOBAL = new RegExp(
  "\\b(dbInsert|dbPatch|dbDelete|dbInsertMany)\\(\\s*'(erp_ajuda_campo|erp_ajuda_artigo|erp_ajuda_categoria|system_screens|module_catalog|" +
  "feature_catalog|screen_route_features|blueprint_[a-z_]+|erp_agente_[a-z_]+|erp_contexto_projeto|erp_dev_[a-z_]+|companies|profiles|" +
  "user_[a-z_]+|tenant_[a-z_]+|plan_modules|module_subgrupos|e2e_trava)'|fn_demo_reset|fn_e2e_purgar|resetarDemo\\(")

// constantes `NOME = 'b0700000-…'` declaradas num arquivo
export function constantesDemo(texto: string): Record<string, string> {
  const m: Record<string, string> = {}
  for (const r of texto.matchAll(/(?:export\s+)?const\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*'(b0700000-[0-9a-f-]{31})'/g)) m[r[1]] = r[2]
  return m
}
// código sem comentários e sem textos entre aspas (o NOME de uma constante só conta se for usado como identificador;
// template literals ficam — `…${DEMO_GE}…` é uso real), sem as linhas de import e sem as declarações `const X =`
const soCodigo = (t: string) => t
  .replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ')
  .replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g, "''")
  .replace(/import\s*\{[^}]*\}\s*from\s*''/g, ' ')
  .replace(/const\s+[A-Za-z_][A-Za-z0-9_]*\s*=/g, ' ')

// `suporte` = { 'api': {DEMO_REVENDA: '…03', …}, … } (módulos de e2e/support, pelo nome do arquivo sem .ts)
export function demosDoSpec(texto: string, suporte: Record<string, Record<string, string>> = {}): string[] {
  const ids = new Set(texto.match(ID) ?? [])
  const consts: Record<string, string> = { ...constantesDemo(texto) }
  for (const imp of texto.matchAll(/import\s*\{([^}]*)\}\s*from\s*'(?:\.\.\/)+support\/([\w-]+)'/g)) {
    const mod = suporte[imp[2]] ?? {}
    for (const parte of imp[1].split(',')) {
      const [orig, alias] = parte.trim().split(/\s+as\s+/)
      if (orig && mod[orig]) consts[(alias ?? orig).trim()] = mod[orig]
    }
  }
  const codigo = soCodigo(texto)
  for (const [nome, id] of Object.entries(consts)) if (new RegExp(`\\b${nome}\\b`).test(codigo)) ids.add(id)
  return [...ids].sort()
}

export function particionar(specs: { arquivo: string; texto: string | null }[], suporte: Record<string, Record<string, string>>,
  duracoes: Record<string, number> = {}, nRaias = 3): Particao {
  const motivos: Record<string, string> = {}
  const serial: string[] = []
  const porDemo = new Map<string, string[]>()
  const dur = (a: string) => duracoes[a] ?? 10
  for (const { arquivo, texto } of specs) {
    if (texto === null) { serial.push(arquivo); motivos[arquivo] = 'ilegível'; continue }
    if (ESCRITA_GLOBAL.test(texto)) { serial.push(arquivo); motivos[arquivo] = 'grava em tabela global/catálogo ou reseta DEMO'; continue }
    const ds = demosDoSpec(texto, suporte)
    const demos = ds.length ? ds : [DEMO_PADRAO]
    if (demos.length > 1) { serial.push(arquivo); motivos[arquivo] = `toca ${demos.length} DEMOs`; continue }
    const l = porDemo.get(demos[0]) ?? []; l.push(arquivo); porDemo.set(demos[0], l)
  }
  // LPT: DEMOs (inteiras) da mais pesada para a mais leve, sempre na raia mais leve
  const raias = Array.from({ length: Math.max(1, nRaias) }, () => ({ demos: [] as string[], specs: [] as string[], segundos: 0 }))
  const grupos = [...porDemo.entries()].map(([d, ss]) => ({ d, ss, s: ss.reduce((a, x) => a + dur(x), 0) })).sort((a, b) => b.s - a.s || a.d.localeCompare(b.d))
  for (const g of grupos) {
    const r = raias.reduce((min, x) => (x.segundos < min.segundos ? x : min), raias[0])
    r.demos.push(g.d); r.specs.push(...g.ss.sort()); r.segundos += g.s
  }
  return { serial: serial.sort(), raias: raias.filter((r) => r.specs.length), serialSegundos: serial.reduce((a, x) => a + dur(x), 0), motivos }
}

function listarTs(dir: string): string[] {
  const out: string[] = []
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) out.push(...listarTs(p))
    else if (p.endsWith('.ts')) out.push(p)
  }
  return out
}

function main(): void {
  const alvo = (process.argv.slice(2).join(' ') || process.env.ACEITACAO_ALVO || 'e2e/jornadas/aceitacao').split(/\s+/).filter(Boolean)
  const arquivos = alvo.flatMap((a) => (existsSync(a) && statSync(a).isDirectory() ? listarTs(a).filter((f) => f.endsWith('.spec.ts')) : [a]))
    .map((f) => relative(process.cwd(), f))
  const suporte: Record<string, Record<string, string>> = {}
  for (const f of listarTs('e2e/support')) suporte[f.replace(/^.*\//, '').replace(/\.ts$/, '')] = constantesDemo(readFileSync(f, 'utf8'))
  const specs = [...new Set(arquivos)].map((arquivo) => {
    let texto: string | null = null
    try { texto = readFileSync(arquivo, 'utf8') } catch { texto = null }
    return { arquivo, texto }
  }).filter((s) => s.texto === null || /@pos-migration/.test(s.texto)) // só specs com teste @pos-migration (os outros não rodam)
  let duracoes: Record<string, number> = {}
  try { duracoes = JSON.parse(readFileSync(process.env.POS_DURACOES || 'scripts/merge/pos-duracoes.json', 'utf8')) } catch { duracoes = {} }
  process.stdout.write(JSON.stringify(particionar(specs, suporte, duracoes, Number(process.env.POS_RAIAS) || 3)))
}
if (process.argv[1] && /\/pos-particionar\.ts$/.test(process.argv[1])) main()
