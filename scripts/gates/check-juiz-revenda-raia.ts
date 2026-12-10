// Gate (P0 esteira · Eng. Chefe 10/12): o "Juiz Revenda (gatilho + semanal)" estourava os 45 min em TODO disparo e
// segurava a raia demo-e2e (o @pos da main ficava pending até 45 min → main vermelha). Causa: o passo de jornadas rodava
// `npm run jornadas:revenda` = `playwright test` sem escopo → as 297 jornadas de todas as verticais com workers:1.
// Este gate prova, sem rede, que o workflow:
//   (a) roda só as jornadas da Revenda (e2e/jornadas/revenda), não a suíte inteira;
//   (b) tem teto de 15 min (não mais 45) no job que entra na raia;
//   (c) o gatilho por push só dispara quando a PR mexe em Revenda (filtro paths revenda, sem caminho amplo);
//   (d) continua na fila demo-e2e (CEO 30/09) — não sai da serialização, só deixa de poder prender a raia.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }

const FILE = join('.github/workflows', 'juiz-revenda.yml')
const txt = readFileSync(FILE, 'utf8')

// (a) jornadas da Revenda escopadas; a suíte completa (bare `playwright test` / `npm run jornadas:revenda`) não roda no gatilho
ok(/npx playwright test e2e\/jornadas\/revenda\b/.test(txt),
  'juiz-revenda: passo de jornadas roda só e2e/jornadas/revenda')
ok(!/run:\s*npm run jornadas:revenda\s*$/m.test(txt),
  'juiz-revenda: não usa o script sem escopo `npm run jornadas:revenda`')

// (b) teto de 15 min (≤ 15), não 45
const to = txt.match(/^    timeout-minutes:\s*(\d+)\s*$/m)
ok(!!to && Number(to[1]) <= 15, `juiz-revenda: timeout-minutes ≤ 15 (achado: ${to?.[1] ?? 'ausente'})`)

// (c) gatilho por push só em caminhos da Revenda
const push = txt.match(/push:\s*\n\s*branches:\s*\[main\]\s*\n\s*paths:\s*\n((?:\s*#.*\n|\s*-\s*'[^']+'\s*\n)+)/)?.[1] ?? ''
const paths = [...push.matchAll(/-\s*'([^']+)'/g)].map((m) => m[1])
ok(paths.length > 0, 'juiz-revenda: gatilho push tem filtro de paths')
ok(paths.length > 0 && paths.every((p) => /revenda/.test(p)),
  `juiz-revenda: todo path do gatilho push é da Revenda (achado: ${paths.join(', ') || 'nenhum'})`)

// (d) segue na fila demo-e2e (não sai da serialização)
ok(/group:\s*demo-e2e\s*$/m.test(txt) && /queue:\s*max\s*$/m.test(txt) && !/cancel-in-progress:\s*true/.test(txt),
  'juiz-revenda: job continua na raia demo-e2e (queue: max, sem cancelar)')

if (falhas) { console.error(`\n${falhas} falha(s) no gate do Juiz Revenda`); process.exit(1) }
console.log('\nJuiz Revenda fora da raia (sem prender): ok')
