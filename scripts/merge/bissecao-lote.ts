#!/usr/bin/env tsx
// FRENTE D — BISSEÇÃO do LOTE DE CRÍTICAS quando o @pos do lote falha (CEO 08/12 21:59, caixa 34644ae5). Atrás de
// vars.LOTE_CRITICAS_ATIVO (DESLIGADA). PURO e testado (scripts/gates/check-fila-lote-criticas-d.ts).
//
// Por que não "reverter metade do lote e republicar" sozinho: um `git revert` de PR com migration APAGA o arquivo da
// migration na main → o `db push` do deploy-migrations vê versão remota sem arquivo local e fica VERMELHO (o incidente de
// 31/08–01/09), e reverter o arquivo não desfaz o que já rodou no banco (AGENTS.md: reverter = código + migration que
// devolve o estado). Por isso a bisseção automática NÃO mexe na main: ela ISOLA a culpada pelos dados que já existem —
//  1. ATRIBUIÇÃO: cada spec que falhou é cruzado com cada PR do lote pela ÁREA (palavras do nome do spec × caminhos dos
//     arquivos da PR × nomes de tabela/função do SQL). Se TODOS os specs apontam para a MESMA PR (e nenhuma outra
//     encosta neles) → culpada isolada, sem rodada extra de @pos.
//  2. AMBÍGUO (mais de uma PR, ou nenhuma): devolve o PLANO de bisseção em metades pela ordem de merge — a metade A é a
//     que o guardião reverte primeiro (com a migration de volta), roda o @pos e segue para a metade que mantém o vermelho.
//     Com o lote de no máximo 5 (LOTE_CRITICAS_MAX, CEO 09/12 18:11; era 3), o pior caso são 3 rodadas de @pos
//     (ceil(log2 5)) — `rodadas_max` na saída.
// Entrada (stdin, JSON): { prs: [{ n, arquivos: string[], sql: string }] (ordem de merge), specs: string[] }
// Saída: { culpada: number|null, suspeitas: number[], plano: number[][], motivo, rodadas_max }

export type PrLote = { n: number; arquivos: string[]; sql: string }
export type Bissecao = { culpada: number | null; suspeitas: number[]; plano: number[][]; motivo: string; rodadas_max?: number }
// rodadas de @pos no PIOR caso para isolar 1 culpada entre k suspeitas por metades: ceil(log2 k) (5 → 3, 3 → 2, 1 → 0)
export const rodadasPiorCaso = (k: number): number => (k <= 1 ? 0 : Math.ceil(Math.log2(k)))

// palavras que não dizem a área (estrutura de pasta, verbos SQL, genéricos do produto)
const RUIDO = new Set(['e2e', 'jornadas', 'aceitacao', 'spec', 'src', 'app', 'dashboard', 'supabase', 'migrations', 'sql', 'ts', 'tsx',
  'erp', 'fn', 'public', 'components', 'lib', 'page', 'api', 'route', 'index', 'pos', 'migration', 'tela', 'create', 'table', 'function',
  'replace', 'insert', 'update', 'delete', 'into', 'select', 'from', 'where', 'and', 'not', 'null', 'exists', 'returns', 'language',
  'plpgsql', 'security', 'definer', 'search', 'path', 'grant', 'revoke', 'execute', 'authenticated', 'service', 'role', 'anon',
  'company', 'companies', 'uuid', 'text', 'jsonb', 'boolean', 'numeric', 'integer', 'timestamptz', 'default', 'true', 'false', 'demo',
  'listar', 'salvar', 'novo', 'nova', 'the', 'with', 'for', 'policy', 'using', 'check', 'alter', 'add', 'column', 'if', 'then', 'end',
  'begin', 'declare', 'return', 'on', 'to', 'as', 'or', 'id', 'ids', 'v', 'p'])
const palavras = (s: string): Set<string> => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !RUIDO.has(w) && !/^\d+$/.test(w)))

// identificadores do SQL (tabelas/funções criadas ou tocadas) — sem comentários e literais
const idsDoSql = (sql: string): string => sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ').replace(/'(?:[^']|'')*'/g, ' ')
  .match(/\b(?:table|function|view|into|update|from|on)\s+(?:if\s+(?:not\s+)?exists\s+)?(?:public\.)?"?([a-z0-9_]+)/gi)?.join(' ') ?? ''

export function bissecaoLote(prs: PrLote[], specs: string[]): Bissecao {
  const r = bissecaoLoteBase(prs, specs)
  return { ...r, rodadas_max: r.culpada !== null ? 0 : rodadasPiorCaso(r.suspeitas.length) }
}
function bissecaoLoteBase(prs: PrLote[], specs: string[]): Bissecao {
  const ordem = prs.map((p) => p.n)
  const metades = (l: number[]): number[][] => { const k = Math.ceil(l.length / 2); return [l.slice(0, k), l.slice(k)].filter((x) => x.length) }
  if (prs.length === 0) return { culpada: null, suspeitas: [], plano: [], motivo: 'lote vazio — sem PR com migration desde o último @pos verde' }
  if (prs.length === 1) return { culpada: prs[0].n, suspeitas: [prs[0].n], plano: [], motivo: `lote de 1: a culpada é a #${prs[0].n}` }
  const specsValidos = specs.filter(Boolean)
  if (specsValidos.length === 0) return { culpada: null, suspeitas: ordem, plano: metades(ordem), motivo: '@pos vermelho sem spec identificado (falha de infra?) — bisseção pelo plano de metades' }
  const areaPr = prs.map((p) => ({ n: p.n, w: new Set([...palavras(p.arquivos.join(' ')), ...palavras(idsDoSql(p.sql))]) }))
  const apontadas = new Set<number>()
  for (const s of specsValidos) {
    const ws = palavras(s.replace(/^.*\//, ''))
    const hits = areaPr.filter((a) => [...ws].some((w) => a.w.has(w))).map((a) => a.n)
    if (hits.length !== 1) {
      const sus = hits.length ? hits : ordem
      return { culpada: null, suspeitas: sus, plano: metades(sus), motivo: hits.length ? `spec ${s} encosta em mais de uma PR do lote (${hits.map((h) => `#${h}`).join(', ')}) — bisseção pelo plano de metades` : `spec ${s} não encosta em nenhuma PR do lote pela área — bisseção pelo plano de metades` }
    }
    apontadas.add(hits[0])
  }
  if (apontadas.size === 1) {
    const c = [...apontadas][0]
    return { culpada: c, suspeitas: [c], plano: [], motivo: `todos os specs que falharam (${specsValidos.join(', ')}) apontam só para a #${c} pela área` }
  }
  const sus = ordem.filter((n) => apontadas.has(n))
  return { culpada: null, suspeitas: sus, plano: metades(sus), motivo: `specs apontam para PRs diferentes (${sus.map((n) => `#${n}`).join(', ')}) — pode haver mais de uma culpada; bisseção pelo plano` }
}

async function main(): Promise<void> {
  let txt = ''
  for await (const c of process.stdin) txt += c
  try {
    const j = JSON.parse(txt) as { prs: PrLote[]; specs: string[] }
    process.stdout.write(JSON.stringify(bissecaoLote(j.prs ?? [], j.specs ?? [])))
  } catch {
    process.stdout.write(JSON.stringify({ culpada: null, suspeitas: [], plano: [], motivo: 'entrada ilegível — bisseção manual' }))
  }
}
if (process.argv[1] && /\/bissecao-lote\.ts$/.test(process.argv[1])) void main()
