// Roda TODOS os gates do build, descobertos pela pasta scripts/gates/ (CEO 30/09). Antes, cada PR somava um
// "tsx scripts/check-x.ts &&" na linha "build" do package.json e quase toda PR em fila conflitava ali. Agora gate novo =
// um arquivo novo em scripts/gates/ (nome livre, .ts, sem "_" no começo). Nada a editar no package.json.
//
// Cada gate roda num processo próprio (como antes: process.exit, efeitos de topo), em ordem alfabética. Roda todos —
// não para no primeiro vermelho — e no fim lista os que falharam; qualquer vermelho sai com código 1 e quebra o build.
//
//   tsx scripts/rodar-gates.ts            (todos)
//   tsx scripts/rodar-gates.ts etiquetas  (só os que têm "etiquetas" no nome)
import { readdirSync, existsSync, appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { gatesAfetados } from './merge/gates-afetados'

// CEO 22/10 (esteira contínua): um check OBRIGATÓRIO tem que ser LEGÍVEL e LIMITADO. Um gate que trava não pode estourar
// o job inteiro de forma opaca — cada gate tem teto de tempo (POR_GATE_MS), e os culpados vão para o GITHUB_STEP_SUMMARY
// (aparece no check, sem precisar do log). Assim nunca mais ficamos cegos sobre QUAL gate reprovou.
const POR_GATE_MS = Number(process.env.GATE_TIMEOUT_MS || 180000) // 3 min por gate (gate estático sério roda em segundos)

const DIR = join('scripts', 'gates')
// SHARDS (rodrigo-manual): particiona os gates em N fatias ESTÁVEIS para rodar em paralelo (matriz do CI) e acabar
// com o timeout de 15 min do job único. `--shard i/N` roda só a fatia i (1..N) da lista alfabética — índice % N ==
// i-1. A UNIÃO das N fatias = TODOS os gates, sem sobreposição e sem repetição. Sem `--shard`, roda tudo (atual).
// O filtro por substring (uso local, ex.: `npm run gates -- etiquetas`) continua valendo e combina com o shard.
const argv = process.argv.slice(2)
let filtro = ''
let shardI = 0
let shardN = 0
// --afetados (Eng. Chefe 11/12): só os gates estáticos que citam um arquivo alterado pela PR (scripts/merge/gates-afetados.ts).
// Arquivos: GATES_ARQUIVOS (um por linha) ou o diff do commit de merge da PR (HEAD^1..HEAD).
let afetados = false
for (let k = 0; k < argv.length; k++) {
  const a = argv[k]
  if (a === '--afetados') { afetados = true; continue }
  const inline = a.match(/^--shard=(\d+)\/(\d+)$/)
  if (a === '--shard') {
    const v = argv[++k] ?? ''
    const m = v.match(/^(\d+)\/(\d+)$/)
    if (!m) { console.error(`[gates] --shard inválido: "${v}" (use i/N, ex.: 1/4)`); process.exit(1) }
    shardI = Number(m[1]); shardN = Number(m[2])
  } else if (inline) {
    shardI = Number(inline[1]); shardN = Number(inline[2])
  } else if (!a.startsWith('-')) {
    filtro = a
  } else {
    console.error(`[gates] argumento desconhecido: "${a}"`); process.exit(1)
  }
}
if (shardN > 0 && (shardI < 1 || shardI > shardN)) {
  console.error(`[gates] --shard i/N inválido: i deve ser 1..N (recebido ${shardI}/${shardN})`); process.exit(1)
}

const todos = readdirSync(DIR).filter((f) => f.endsWith('.ts') && !f.startsWith('_') && f.includes(filtro)).sort()
if (todos.length === 0) {
  console.error(`[gates] nenhum gate em ${DIR}${filtro ? ` com "${filtro}"` : ''} — algo está errado`)
  process.exit(1)
}
// a fatia deste shard (ou todos). A verificação "todos vazio" fica ANTES do recorte: shard sem nenhum gate (N > total)
// é legítimo e passa — a cobertura é a UNIÃO das fatias, não cada fatia isolada.
let gates = shardN > 0 ? todos.filter((_, i) => i % shardN === shardI - 1) : todos
if (afetados) {
  let lista = process.env.GATES_ARQUIVOS ?? ''
  if (!lista.trim()) {
    const d = spawnSync('git', ['diff', '--name-only', 'HEAD^1', 'HEAD'], { encoding: 'utf8' })
    if (d.status !== 0) { console.error(`[gates] --afetados: não consegui ler o diff da PR (HEAD^1..HEAD): ${d.stderr}`); process.exit(1) }
    lista = d.stdout
  }
  const arquivos = lista.split('\n').map((l) => l.trim()).filter(Boolean)
  const sel = gatesAfetados(gates.map((nome) => ({ nome, fonte: readFileSync(join(DIR, nome), 'utf8') })), arquivos)
  console.log(`[gates] --afetados: ${arquivos.length} arquivo(s) na PR → ${sel.rodar.length} gate(s) a rodar`)
  for (const n of sel.rodar) console.log(`  · ${n} — ${sel.motivo[n]}`)
  for (const n of sel.pulados) console.log(`  - ${n} — ${sel.motivo[n]}`)
  if (sel.rodar.length === 0) { console.log('[gates] --afetados: nenhum gate estático lê os arquivos desta PR — nada a rodar'); process.exit(0) }
  gates = sel.rodar
}
const rotulo = shardN > 0 ? ` [shard ${shardI}/${shardN}: ${gates.length} de ${todos.length}]` : ''

const tsxLocal = join('node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx')
const tsx = existsSync(tsxLocal) ? tsxLocal : 'tsx'
const falharam: string[] = []
const t0 = Date.now()
for (const g of gates) {
  const ini = Date.now()
  console.log(`\n── gate: ${g}`)
  const r = spawnSync(tsx, [join(DIR, g)], { stdio: 'inherit', timeout: POR_GATE_MS, killSignal: 'SIGKILL' })
  const ms = Date.now() - ini
  const travou = r.error && (r as { error?: { code?: string } }).error?.code === 'ETIMEDOUT'
  if (r.status !== 0 || travou) {
    falharam.push(travou ? `${g} (TRAVOU > ${POR_GATE_MS / 1000}s)` : g)
    console.error(`✗ ${g} (${ms} ms${travou ? ', TIMEOUT' : ''})`)
  } else console.log(`✓ ${g} (${ms} ms)`)
}
const seg = Math.round((Date.now() - t0) / 1000)
if (falharam.length) {
  const resumo = `[gates]${rotulo} ${falharam.length} de ${gates.length} vermelho(s) em ${seg}s:\n  - ${falharam.join('\n  - ')}`
  console.error(`\n${resumo}`)
  // esteira contínua: nomeia os culpados no resumo do check (aparece no GitHub sem precisar do log, que dá 403)
  const resumoFile = process.env.GITHUB_STEP_SUMMARY
  if (resumoFile) { try { appendFileSync(resumoFile, `### ❌ Gates vermelhos${rotulo}\n\`\`\`\n${resumo}\n\`\`\`\n`) } catch { /* sem summary neste ambiente */ } }
  process.exit(1)
}
console.log(`\n[gates] ${gates.length} gate(s) verdes em ${seg}s${rotulo}`)
