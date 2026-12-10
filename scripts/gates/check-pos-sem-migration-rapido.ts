// Gate (Eng. Chefe 09/12) — o @pos NÃO roda a suíte em commit SEM migration. Prova (1) a fiação do workflow (job
// julgar sem concurrency, fetch-depth 0, actions: read, continue-on-error; producao com needs: julgar, a condição
// de pular, e o grupo demo-e2e com cancel-in-progress: false preservados) e (2) o julgador scripts/merge/pos-julgar.sh
// num repo git temporário (base → m1 com migration → semMig → m2 com migration), com gh e npx falsos:
//   (a) COMMIT=semMig e verdes=[m1] → rodar=0, com aviso e sem chamar npx; verdes=[semMig] → 0.
//   (b) COMMIT=m2 e verdes=[m1,semMig] → rodar=1.
//   (c) disparo manual → rodar=1.
//   fail-safe (rodar=1): verdes=[base], verdes=[], gh exit 1, head desconhecido.
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, chmodSync, rmSync, existsSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

// ---- (1) fiação do workflow ----
const wf = readFileSync('.github/workflows/aceitacao-pos-migration.yml', 'utf8')
const bloco = (nome: string) => {
  const i = wf.indexOf(`\n  ${nome}:\n`)
  if (i < 0) return ''
  const resto = wf.slice(i + 1)
  const fim = resto.search(/\n  [a-z_-]+:\n/)
  return fim < 0 ? resto : resto.slice(0, fim)
}

const jul = bloco('julgar')
ok(jul.length > 0, 'o job julgar existe no aceitacao-pos-migration.yml')
ok(!/concurrency:/.test(jul), 'julgar NÃO tem concurrency (não entra na raia demo-e2e)')
ok(/fetch-depth:\s*0/.test(jul), 'julgar faz checkout com fetch-depth: 0 (precisa do histórico para merge-base)')
ok(/actions:\s*read/.test(jul), 'julgar tem permissão actions: read (lê os runs do @pos)')
ok(/continue-on-error:\s*true/.test(jul), 'julgar é continue-on-error (nunca derruba o veredito)')
ok(/rodar:\s*\$\{\{\s*steps\.decide\.outputs\.rodar\s*\}\}/.test(jul), 'julgar expõe o output rodar do passo decide')
ok(/scripts\/merge\/pos-julgar\.sh/.test(jul), 'julgar chama scripts/merge/pos-julgar.sh')

const prod = bloco('producao')
ok(/needs:\s*julgar/.test(prod), 'producao depende do job julgar (needs: julgar)')
ok(/needs\.julgar\.result != 'success' \|\| needs\.julgar\.outputs\.rodar != '0'/.test(prod),
  'producao pula quando julgar decidiu rodar=0 (e roda se julgar não concluiu — fail-safe)')
ok(/always\(\) && !cancelled\(\)/.test(prod), 'producao usa always() && !cancelled() (para ler o needs mesmo pulado)')
ok(/group: demo-e2e\s*\n\s*cancel-in-progress: false/.test(prod),
  'producao segue no grupo demo-e2e com cancel-in-progress: false (fila da demo preservada)')

// ---- (2) cenários do julgador num repo git temporário ----
const script = resolve('scripts/merge/pos-julgar.sh')
ok(existsSync(script), 'scripts/merge/pos-julgar.sh existe')

const raiz = mkdtempSync(join(tmpdir(), 'pos-julgar-'))
const repo = join(raiz, 'repo')
const bin = join(raiz, 'bin')
mkdirSync(repo); mkdirSync(bin)
const npxFlag = join(raiz, 'npx-chamado')

// gh falso: ecoa VERDES_LINES (uma "id sha" por linha) ou falha com GH_FAIL=1.
writeFileSync(join(bin, 'gh'), `#!/usr/bin/env bash\n[ "\${GH_FAIL:-0}" = 1 ] && exit 1\nprintf '%s' "\${VERDES_LINES:-}"\n`)
// npx falso: marca que foi chamado (o julgador NUNCA pode chamar npx).
writeFileSync(join(bin, 'npx'), `#!/usr/bin/env bash\ntouch "${npxFlag}"\nexit 0\n`)
chmodSync(join(bin, 'gh'), 0o755); chmodSync(join(bin, 'npx'), 0o755)

const git = (args: string) => execSync(`git ${args}`, { cwd: repo, stdio: 'pipe' }).toString().trim()
git('init -q')
git('config user.email t@t.t'); git('config user.name t'); git('config commit.gpgsign false')
mkdirSync(join(repo, 'supabase', 'migrations'), { recursive: true })
writeFileSync(join(repo, 'README.md'), 'base\n'); git('add -A'); git('commit -qm base')
const BASE = git('rev-parse HEAD')
writeFileSync(join(repo, 'supabase/migrations/0001_m1.sql'), 'select 1;\n'); git('add -A'); git('commit -qm m1')
const M1 = git('rev-parse HEAD')
writeFileSync(join(repo, 'README.md'), 'base\nsem migration\n'); git('add -A'); git('commit -qm semMig')
const SEMMIG = git('rev-parse HEAD')
writeFileSync(join(repo, 'supabase/migrations/0002_m2.sql'), 'select 2;\n'); git('add -A'); git('commit -qm m2')
const M2 = git('rev-parse HEAD')

let n = 0
const roda = (env: Record<string, string>): { out: string; rodar: string | null; npx: boolean } => {
  const outFile = join(raiz, `out-${n++}`)
  writeFileSync(outFile, '')
  try { rmSync(npxFlag) } catch { /* vazio */ }
  const full = { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_OUTPUT: outFile, REPO: 'o/r', ...env }
  let out = ''
  try { out = execSync(`bash ${script}`, { cwd: repo, env: full, stdio: 'pipe' }).toString() }
  catch (e: any) { out = (e.stdout?.toString() || '') + (e.stderr?.toString() || '') }
  const txt = readFileSync(outFile, 'utf8')
  const m = txt.match(/rodar=(\d)/)
  return { out, rodar: m ? m[1] : null, npx: existsSync(npxFlag) }
}

// (a) COMMIT=semMig, verdes=[m1] → rodar=0, com aviso e sem npx
let r = roda({ COMMIT: SEMMIG, EVENTO: 'workflow_run', VERDES_LINES: `10 ${M1}\n` })
ok(r.rodar === '0', '(a) semMig + verdes=[m1] → rodar=0')
ok(/::notice::/.test(r.out), '(a) escreve ::notice:: (aviso de nada a julgar)')
ok(!r.npx, '(a) o julgador NÃO chama npx (é barato, não roda a suíte)')
// (a') verdes=[semMig] → 0
r = roda({ COMMIT: SEMMIG, EVENTO: 'workflow_run', VERDES_LINES: `11 ${SEMMIG}\n` })
ok(r.rodar === '0', "(a') semMig + verdes=[semMig] → rodar=0")

// (b) COMMIT=m2, verdes=[m1,semMig] → rodar=1
r = roda({ COMMIT: M2, EVENTO: 'workflow_run', VERDES_LINES: `10 ${M1}\n11 ${SEMMIG}\n` })
ok(r.rodar === '1', '(b) m2 + verdes=[m1,semMig] → rodar=1 (migration nova sem @pos verde)')

// (c) dispatch → rodar=1
r = roda({ COMMIT: SEMMIG, EVENTO: 'workflow_dispatch', VERDES_LINES: `10 ${M1}\n` })
ok(r.rodar === '1', '(c) workflow_dispatch → rodar=1 (sempre completo)')

// fail-safe → rodar=1 em todos
r = roda({ COMMIT: M2, EVENTO: 'workflow_run', VERDES_LINES: `9 ${BASE}\n` })
ok(r.rodar === '1', 'fail-safe: verdes=[base] → rodar=1')
r = roda({ COMMIT: M2, EVENTO: 'workflow_run', VERDES_LINES: '' })
ok(r.rodar === '1', 'fail-safe: verdes=[] (nada lido) → rodar=1')
r = roda({ COMMIT: M2, EVENTO: 'workflow_run', VERDES_LINES: `10 ${M1}\n`, GH_FAIL: '1' })
ok(r.rodar === '1', 'fail-safe: gh exit 1 → rodar=1')
r = roda({ COMMIT: M2, EVENTO: 'workflow_run', VERDES_LINES: '999 0000000000000000000000000000000000000000\n' })
ok(r.rodar === '1', 'fail-safe: head desconhecido → rodar=1')

rmSync(raiz, { recursive: true, force: true })
console.log(falhas === 0 ? '\n@pos sem migration (job julgar): ok' : `\n${falhas} falha(s)`)
process.exit(falhas === 0 ? 0 : 1)
