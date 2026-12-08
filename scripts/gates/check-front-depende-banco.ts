// Gate (tarefa d47cfa74, CEO 02/12) — FRONT NÃO ENTRA ANTES DO BANCO.
// Achado da auditoria: /dashboard/pm/conhecimento quebrou em produção porque o FRONT entrou na main
// chamando fn_agency_wiki_listar/salvar/excluir e agency_wiki_pagina, mas a PR de banco (#7475) que cria
// esses objetos ainda estava na fila. Front sem o banco = tela quebrada (PGRST202 "function not found" /
// "relation does not exist").
//
// Regra: toda chamada .rpc('x') ou .from('y') NOVA na PR (linha ADICIONADA em src/) tem de existir em
// alguma migration — da main OU da própria PR. Se o nome não aparece em NENHUMA migration, o check fica
// vermelho com: "a PR de banco que cria '<x>' precisa entrar antes".
//
// Disciplina (RD-94.1 (a) = gate estático, via rápida):
//  - Estático: só lê arquivos do repo (src/ + supabase/migrations/). SEM rede, banco ou variável de ambiente.
//  - Compara com o merge-base da origin/main. Sem git/base (checkout raso) → aviso, NUNCA falha por falta de base.
//  - Só LINHAS ADICIONADAS no diff da PR (como o check-ajuda-campo-telas-alteradas): dívida antiga de src/ não
//    reprova um hotfix; arquivo novo inteiro conta como adicionado.
//  - Só LITERAIS string ('x' / "x"): nome dinâmico (`fn_${v}`, variável) não dá para provar estaticamente — ignora.
//  - EXISTÊNCIA = o nome aparece como palavra (token [a-z0-9_]+) em qualquer .sql de supabase/migrations/ do
//    checkout (que já inclui as migrations da própria PR). Viés de SEGURANÇA: só reprova quando o nome está
//    AUSENTE de TODAS as migrations — é exatamente o caso "front antes do banco". Nome presente (ainda que só
//    citado) passa, para nunca travar PR legítima. Escape: ALLOWLIST abaixo, ou comentário `gate-ignore-front-banco`
//    na própria linha (objeto criado fora de migration — raro; justifique no comentário).
import { execFileSync } from 'node:child_process'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const git = (...a: string[]) => execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()

// merge-base + arquivos AM da PR (ou null sem git/base) — mesmo padrão do check-ajuda-campo-telas-alteradas.
function diffBase(): { base: string; arquivos: string[] } | null {
  for (const ref of ['origin/main', 'main']) {
    try {
      const base = git('merge-base', 'HEAD', ref)
      if (!base) continue
      return { base, arquivos: git('diff', '--name-only', '--diff-filter=AM', `${base}...HEAD`).split('\n').filter(Boolean) }
    } catch { /* tenta a próxima ref */ }
  }
  return null
}

// Números de linha ADICIONADAS/ALTERADAS (lado "+") deste arquivo no diff da PR. Arquivo novo → todas as linhas.
function linhasNovas(base: string, f: string): Set<number> {
  const set = new Set<number>()
  let diff = ''
  try { diff = git('diff', '--unified=0', `${base}...HEAD`, '--', f) } catch { return set }
  for (const m of diff.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
    const ini = Number(m[1])
    const n = m[2] === undefined ? 1 : Number(m[2])
    for (let i = 0; i < n; i++) set.add(ini + i)
  }
  return set
}

// Conjunto de TODOS os tokens [a-z0-9_]+ (minúsculo) de todas as migrations. Membership O(1).
function tokensDasMigrations(): Set<string> {
  const dir = join('supabase', 'migrations')
  const tokens = new Set<string>()
  if (!existsSync(dir)) return tokens
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.sql')) continue
    let sql = ''
    try { sql = readFileSync(join(dir, f), 'utf8').toLowerCase() } catch { continue }
    for (const m of sql.matchAll(/[a-z_][a-z0-9_]*/g)) tokens.add(m[0])
  }
  return tokens
}

// Nomes de objetos que existem FORA de migration (criados pelo Supabase/extensão/sistema) — passam sem migration.
// Mantido mínimo e explícito. Adicione aqui só com justificativa.
const ALLOWLIST = new Set<string>([
  // schemas/relacionamentos do próprio Supabase acessíveis via PostgREST sem migration do app
])

// `.from(` do JS que NÃO é do cliente Supabase (Array.from, Buffer.from, ...). Se o objeto antes de `.from` é um
// desses, a chamada não acessa tabela — ignora.
const FROM_BUILTINS = new Set<string>([
  'Array', 'Buffer', 'Object', 'Date', 'Map', 'Set', 'WeakMap', 'WeakSet', 'BigInt', 'Number', 'String', 'Promise',
  'Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array',
  'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array', 'Reflect', 'Proxy', 'ArrayBuffer',
])

const RAIZ_SRC = 'src/'
const EXT = ['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts']
const MARCA_IGNORA = 'gate-ignore-front-banco'

// .rpc('nome' | "nome") — PostgREST: só o cliente Supabase tem .rpc('literal'); argumento é nome de função.
const RE_RPC = /\.rpc\(\s*(['"])([a-zA-Z_][a-zA-Z0-9_]*)\1/g
// [obj].from('nome') — captura o objeto antes de .from (para descartar Array.from etc.) e o nome literal.
const RE_FROM = /([A-Za-z_$][\w$]*)?\s*\.from\(\s*(['"])([a-z_][a-z0-9_]*)\2/g

type Falha = { arquivo: string; linha: number; tipo: 'rpc' | 'from'; nome: string }

const info = diffBase()
if (!info) {
  console.log('· aviso: sem merge-base com a main (checkout raso?) — gate front→banco não rodou nesta execução')
  process.exit(0)
}

const arquivos = info.arquivos.filter((f) => f.startsWith(RAIZ_SRC) && EXT.some((e) => f.endsWith(e)) && existsSync(f))
console.log(`· ${arquivos.length} arquivo(s) de src/ novo(s) ou alterado(s) na PR`)

const falhas: Falha[] = []
let tokens: Set<string> | null = null // só carrega as migrations se houver candidato (gate barato em PR sem src/)

function existe(nome: string): boolean {
  const n = nome.toLowerCase()
  if (ALLOWLIST.has(n)) return true
  if (!tokens) tokens = tokensDasMigrations()
  return tokens.has(n)
}

for (const f of arquivos) {
  const novas = linhasNovas(info.base, f)
  if (novas.size === 0) continue
  let linhas: string[] = []
  try { linhas = readFileSync(f, 'utf8').split('\n') } catch { continue }
  for (const ln of novas) {
    const texto = linhas[ln - 1]
    if (!texto || texto.includes(MARCA_IGNORA)) continue
    for (const m of texto.matchAll(RE_RPC)) {
      if (!existe(m[2])) falhas.push({ arquivo: f, linha: ln, tipo: 'rpc', nome: m[2] })
    }
    for (const m of texto.matchAll(RE_FROM)) {
      const obj = m[1]
      if (obj && FROM_BUILTINS.has(obj)) continue
      if (!existe(m[3])) falhas.push({ arquivo: f, linha: ln, tipo: 'from', nome: m[3] })
    }
  }
}

if (falhas.length) {
  for (const x of falhas) {
    const chamada = x.tipo === 'rpc' ? `.rpc('${x.nome}')` : `.from('${x.nome}')`
    console.error(`✗ ${x.arquivo}:${x.linha} chama ${chamada} que não existe em NENHUMA migration (main nem desta PR) — a PR de banco que cria '${x.nome}' precisa entrar antes.`)
  }
  console.error(`\n${falhas.length} chamada(s) de front sem o banco. Faça a PR de banco (migration que cria a função/tabela) entrar ANTES — ou, se o objeto existe fora de migration, use a ALLOWLIST do gate ou // ${MARCA_IGNORA} na linha, justificando.`)
  process.exit(1)
}
console.log('✓ front→banco: toda .rpc()/.from() nova na PR existe em migration')
