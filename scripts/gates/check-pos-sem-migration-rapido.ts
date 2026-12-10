// Gate (P1 esteira, CEO 09/12) — o @pos-migration NÃO roda a suíte em commit SEM migration (job `julgar`).
// Duas partes:
//  (1) FIAÇÃO: o job `julgar` existe sem concurrency, com fetch-depth 0, permissão actions: read e continue-on-error,
//      chama scripts/merge/pos-julgar.sh e expõe outputs.rodar; o `producao` ganhou needs: julgar, a condição que pula
//      quando rodar=0 (fail-safe por result), e MANTÉM o grupo demo-e2e com cancel-in-progress: false (gates
//      check-pos-superado-job e check-esteira-merge leem esses valores).
//  (2) CENÁRIOS: num repo git temporário (base → m1 com migration → semMig → m2 com migration), com `gh` e `npx` falsos,
//      prova a decisão de pos-julgar.sh: (a) sem migration nova desde o verde → rodar=0 (com aviso e sem npx);
//      (b) migration nova não coberta → rodar=1; (c) disparo manual → rodar=1; e o fail-safe (gh falho, sem verde,
//      head desconhecido → rodar=1, exit 0).
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

// ---------- (1) FIAÇÃO (helper bloco() da check-pos-superado-job.ts) ----------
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
ok(!/concurrency:/.test(jul), 'julgar NÃO tem concurrency (decide fora da raia demo-e2e)')
ok(/fetch-depth:\s*0/.test(jul), 'julgar faz checkout com fetch-depth: 0 (histórico completo para o merge-base)')
ok(/actions:\s*read/.test(jul), 'julgar tem permissão actions: read')
ok(/continue-on-error:\s*true/.test(jul), 'julgar é continue-on-error (nunca derruba o @pos)')
ok(/scripts\/merge\/pos-julgar\.sh/.test(jul), 'julgar chama scripts/merge/pos-julgar.sh')
ok(/rodar:\s*\$\{\{ steps\.decide\.outputs\.rodar \}\}/.test(jul), 'julgar expõe outputs.rodar')

const prod = bloco('producao')
ok(/needs:\s*julgar/.test(prod), 'producao tem needs: julgar')
ok(/needs\.julgar\.result != 'success' \|\| needs\.julgar\.outputs\.rodar != '0'/.test(prod),
  'producao é pulado quando rodar=0 (fail-safe: result != success → roda)')
ok(/group: demo-e2e\s*\n\s*cancel-in-progress: false/.test(prod),
  'producao MANTÉM o grupo demo-e2e com cancel-in-progress: false (não mexido)')

// ---------- (2) CENÁRIOS ----------
const SCRIPT = join(process.cwd(), 'scripts', 'merge', 'pos-julgar.sh')
const temp = mkdtempSync(join(tmpdir(), 'pos-julgar-'))
try {
  const repo = join(temp, 'repo'); mkdirSync(repo, { recursive: true })
  const fakebin = join(temp, 'bin'); mkdirSync(fakebin, { recursive: true })
  const git = (...a: string[]) => spawnSync('git', a, { cwd: repo, encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } })

  git('init', '-q', '-b', 'main')
  const commit = (msg: string) => { git('add', '-A'); git('commit', '-q', '-m', msg); return git('rev-parse', 'HEAD').stdout.trim() }

  mkdirSync(join(repo, 'supabase', 'migrations'), { recursive: true })
  writeFileSync(join(repo, 'README.md'), 'base\n'); const base = commit('base')
  writeFileSync(join(repo, 'supabase', 'migrations', '001_a.sql'), 'select 1;\n'); const m1 = commit('m1 migration')
  writeFileSync(join(repo, 'src.txt'), 'x\n'); const semMig = commit('semMig sem migration')
  writeFileSync(join(repo, 'supabase', 'migrations', '002_b.sql'), 'select 2;\n'); const m2 = commit('m2 migration')

  // gh falso: imprime FAKE_VERDES (já no formato "id head"); FAKE_GH_FAIL=1 → sai com erro.
  writeFileSync(join(fakebin, 'gh'), `#!/usr/bin/env bash
[ -n "\${FAKE_GH_FAIL:-}" ] && exit 1
printf '%s' "\${FAKE_VERDES:-}"
exit 0
`)
  // npx falso: marca que foi chamado (para provar que pos-julgar NÃO usa npx).
  writeFileSync(join(fakebin, 'npx'), `#!/usr/bin/env bash
touch "${join(temp, 'npx-chamado')}"
exit 0
`)
  spawnSync('chmod', ['+x', join(fakebin, 'gh'), join(fakebin, 'npx')])

  const rodar = (env: Record<string, string>) => {
    const out = join(temp, `out-${Math.random().toString(36).slice(2)}`)
    try { rmSync(join(temp, 'npx-chamado')) } catch { /* noop */ }
    const r = spawnSync('bash', [SCRIPT], {
      cwd: repo, encoding: 'utf8',
      env: { ...process.env, PATH: `${fakebin}:${process.env.PATH}`, GITHUB_OUTPUT: out, GH_TOKEN: 'x',
        REPO: 'o/r', ...env },
    })
    const output = existsSync(out) ? readFileSync(out, 'utf8') : ''
    const m = output.match(/rodar=(\d)/)
    return { rodar: m ? m[1] : '?', code: r.status, stdout: r.stdout + r.stderr, npx: existsSync(join(temp, 'npx-chamado')) }
  }

  // (a) sem migration nova desde o verde → rodar=0, com aviso e SEM npx
  let a = rodar({ COMMIT: semMig, EVENTO: 'workflow_run', FAKE_VERDES: `100 ${m1}` })
  ok(a.rodar === '0' && a.code === 0, '(a) COMMIT=semMig, verde=[m1] → rodar=0')
  ok(/sem migration desde o último @pos verde/.test(a.stdout), '(a) emite o aviso de "nada a julgar"')
  ok(a.npx === false, '(a) não chama npx')
  let a2 = rodar({ COMMIT: semMig, EVENTO: 'workflow_run', FAKE_VERDES: `100 ${semMig}` })
  ok(a2.rodar === '0' && a2.code === 0, '(a) COMMIT=semMig, verde=[semMig] → rodar=0')

  // (b) migration nova não coberta → rodar=1
  let b = rodar({ COMMIT: m2, EVENTO: 'workflow_run', FAKE_VERDES: `100 ${m1}\n101 ${semMig}` })
  ok(b.rodar === '1' && b.code === 0, '(b) COMMIT=m2, verdes=[m1,semMig] → rodar=1')

  // (c) disparo manual → rodar=1
  let c = rodar({ COMMIT: m2, EVENTO: 'workflow_dispatch', FAKE_VERDES: `100 ${m2}` })
  ok(c.rodar === '1' && c.code === 0, '(c) workflow_dispatch → rodar=1')

  // fail-safe → rodar=1, exit 0
  ok(rodar({ COMMIT: m2, EVENTO: 'workflow_run', FAKE_VERDES: `100 ${base}` }).rodar === '1', 'fail-safe verdes=[base] → rodar=1')
  ok(rodar({ COMMIT: m2, EVENTO: 'workflow_run', FAKE_VERDES: '' }).rodar === '1', 'fail-safe verdes=[] → rodar=1')
  ok(rodar({ COMMIT: m2, EVENTO: 'workflow_run', FAKE_GH_FAIL: '1' }).rodar === '1', 'fail-safe gh exit 1 → rodar=1')
  ok(rodar({ COMMIT: semMig, EVENTO: 'workflow_run', FAKE_VERDES: '100 deadbeefdeadbeefdeadbeefdeadbeefdeadbeef' }).rodar === '1',
    'fail-safe head desconhecido → rodar=1')
} finally {
  try { rmSync(temp, { recursive: true, force: true }) } catch { /* noop */ }
}

console.log(falhas === 0 ? '\n@pos sem migration (job julgar): ok' : `\n${falhas} falha(s)`)
process.exit(falhas === 0 ? 0 : 1)
