// Gate (Eng. Chefe 12/12/2026) — o build da Vercel morria por falta de memória (3 deploys da main em 12/12). A checagem
// de tipos saiu SÓ do build da Vercel (VERCEL=1) porque o build-pr (GitHub Actions) a roda antes de toda publicação.
// Este gate garante que a exceção nunca vire "tipos desligados em todo lugar".
import { readFileSync } from 'node:fs'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

const cfg = readFileSync('next.config.ts', 'utf8')
ok(/typescript:\s*\{\s*ignoreBuildErrors:\s*process\.env\.VERCEL\s*===\s*'1'\s*\}/.test(cfg), 'tipos ignorados SÓ quando VERCEL=1 (nunca true fixo)')
ok(!/ignoreBuildErrors:\s*true/.test(cfg), 'nenhum ignoreBuildErrors: true fixo')
const wf = readFileSync('.github/workflows/build-pr.yml', 'utf8')
ok(!/^\s*VERCEL\s*:/m.test(wf), 'build-pr NÃO define VERCEL (lá os tipos continuam conferidos)')
ok(/run: npx next build/.test(wf), 'build-pr roda o next build (com a checagem de tipos)')

if (falhas) { console.error(`check-vercel-build-memoria: ${falhas} falha(s)`); process.exit(1) }
console.log('check-vercel-build-memoria: OK')
