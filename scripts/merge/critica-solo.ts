#!/usr/bin/env tsx
// DEMO-PRIMEIRO PÓS-MERGE (CEO 08/12 15:23 · erp_contexto_projeto f98d8964): acabou o carve-out SOLO por CATEGORIA.
// A prova é nas empresas DEMO de PRODUÇÃO, DEPOIS do merge, seguida de reauditoria — o @pos já roda depois do deploy,
// então esperar o @pos anterior não protege o cliente (a migration já está no ar), só serve para isolar a culpada, e a
// bissecção já faz isso. Logo, fiscal / financeiro / RLS / NR-36 / LGPD DEIXAM de ser SOLO por categoria: entram no
// LOTE DE CRÍTICAS (independentes entre si, até LOTE_MIG_MAX) e NÃO esperam o @pos da crítica anterior.
//
// CONTINUAM SOLO (1 por @pos), só:
//   (a) `conserto-main` — tratado pela ETIQUETA na fila (não depende do conteúdo) — não entra aqui;
//   (b) migration com ESCRITA DE NÍVEL SUPERIOR (fora de corpo de função/DO), em DADO DE CLIENTE REAL — ou seja,
//       UPDATE/DELETE/INSERT no TOPO sobre uma tabela EXISTENTE, SEM guarda `is_demo` nem ids `b0700000` (DEMO).
//       Cobre backfill e correção de dado real, que um `revert` NÃO desfaz.
//
// Detecção (este classificador, PURO e testado por check-fila-lote-critico.ts): removem-se comentários, literais de
// string e os CORPOS entre dólares (dollar-quote: $$…$$, corpos de função e blocos DO) — a escrita DENTRO de um corpo de
// função/DO vai com a migration e um revert a desfaz, então não serializa. No que sobra (nível superior), procura-se
// UPDATE/DELETE/INSERT numa tabela que NÃO foi criada nesta mesma migration e que NÃO é catálogo append-only; se a
// escrita não estiver guardada por is_demo / b0700000 → é dado de cliente real → SOLO.
// VIÉS DE SEGURANÇA: migration sem conteúdo p/ avaliar → SOLO. Na dúvida → SOLO.
//
// Entrada: uma linha por arquivo "nome<TAB>conteudo-base64" (conteúdo opcional, só p/ migration/.sql), como o
// exige-via-revisada.ts.
import { TABELAS_CATALOGO, TABELAS_CATALOGO_SO_INSERT } from './migracao-catalogo'
import type { Arq } from './exige-via-revisada'

export type Solo = { solo: boolean; motivo: string }

const nomeDe = (a: Arq): string => (typeof a === 'string' ? a : a.nome)
const conteudoDe = (a: Arq): string | undefined => (typeof a === 'string' ? undefined : a.conteudo)

const SO_DOC_TESTE_CI = /^(docs\/|\.github\/|e2e\/|.*\.md$)/

// Escrita de nível superior em DADO DE CLIENTE REAL → devolve "verbo tabela"; senão null.
// `is_demo` (identificador) sobrevive à limpeza de literais; os ids `b0700000…` ficam DENTRO de literais, então, antes de
// neutralizar os literais, os que contêm `b0700000` viram o marcador ` demoguard ` (guarda DEMO reconhecível no stmt).
function escritaDadoRealTopo(sql: string): string | null {
  let s = sql
    .toLowerCase()
    .replace(/\/\*[\s\S]*?\*\//g, ' ') // comentários de bloco
    .replace(/--[^\n]*/g, ' ') // comentários de linha
    .replace(/\$([a-z0-9_]*)\$[\s\S]*?\$\1\$/g, ' corpo_de_funcao ') // corpos entre dólares ($$…$$, funções, DO)
    .replace(/'(?:[^']|'')*'/g, (lit) => (/b0700000/.test(lit) ? ' demoguard ' : " '' ")) // literais ('' escapa)

  // tabelas criadas na PRÓPRIA migration (escrita nelas é semeadura aditiva, não dado de cliente pré-existente)
  const criadas = new Set<string>()
  for (const m of s.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?"?([a-z0-9_]+)"?/g)) criadas.add(m[1])

  for (const stmt of s.split(';').map((t) => t.trim()).filter(Boolean)) {
    let verbo: 'INSERT' | 'UPDATE' | 'DELETE' | null = null
    let tab: string | null = null
    let m: RegExpMatchArray | null
    if ((m = stmt.match(/^insert\s+into\s+(?:public\.)?"?([a-z0-9_]+)"?/))) { verbo = 'INSERT'; tab = m[1] }
    else if ((m = stmt.match(/^update\s+(?:only\s+)?(?:public\.)?"?([a-z0-9_]+)"?/))) { verbo = 'UPDATE'; tab = m[1] }
    else if ((m = stmt.match(/^delete\s+from\s+(?:only\s+)?(?:public\.)?"?([a-z0-9_]+)"?/))) { verbo = 'DELETE'; tab = m[1] }
    if (!verbo || !tab) continue
    if (criadas.has(tab)) continue // tabela nova desta migration → aditivo
    // catálogo append-only / texto de ajuda: não é dado de cliente (INSERT livre; UPDATE do catálogo clássico idem)
    if (verbo === 'INSERT' && (TABELAS_CATALOGO.has(tab) || TABELAS_CATALOGO_SO_INSERT.has(tab))) continue
    if (verbo === 'UPDATE' && TABELAS_CATALOGO.has(tab)) continue
    // guarda DEMO → escrita só em empresa DEMO, revert-safe → batelável
    if (/\bis_demo\b/.test(stmt) || /\bdemoguard\b/.test(stmt)) continue
    return `${verbo} ${tab}`
  }
  return null
}

export function criticaSolo(arquivos: Arq[]): Solo {
  for (const a of arquivos) {
    const nome = nomeDe(a)
    const f = nome.toLowerCase()
    if (SO_DOC_TESTE_CI.test(f)) continue
    // Só a migration/.sql pode forçar SOLO agora — não há mais SOLO por categoria de caminho/tela.
    if (f.startsWith('supabase/migrations/') || f.endsWith('.sql')) {
      const sql = conteudoDe(a)
      if (sql === undefined) return { solo: true, motivo: `migration sem conteúdo p/ avaliar (${nome}) — na dúvida, SOLO` }
      const dml = escritaDadoRealTopo(sql)
      if (dml) return { solo: true, motivo: `escrita de nível superior em dado de cliente real (${dml} · ${nome}) — backfill/correção não revert-safe` }
    }
  }
  return { solo: false, motivo: 'batelável: sem escrita de nível superior em dado real — entra no LOTE DE CRÍTICAS (até LOTE_MIG_MAX, sem esperar o @pos anterior)' }
}

async function main(): Promise<void> {
  let txt = ''
  for await (const c of process.stdin) txt += c
  const arquivos: Arq[] = txt
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const i = l.indexOf('\t')
      if (i < 0) return l
      const nome = l.slice(0, i)
      const b64 = l.slice(i + 1)
      try {
        return { nome, conteudo: Buffer.from(b64, 'base64').toString('utf8') }
      } catch {
        return nome
      }
    })
  process.stdout.write(JSON.stringify(criticaSolo(arquivos)))
}
if (process.argv[1] && /\/critica-solo\.ts$/.test(process.argv[1])) void main()
