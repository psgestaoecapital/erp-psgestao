// Gate (Eng. Chefe 11/12) — o build-pr roda os gates AFETADOS pela PR antes do next build. Origem: a #8620 trocou
// md→lg na barra do Hub, o check-hub-subnav-sem-corte (que lê esse layout) não rodou na PR e a main ficou ~14 h
// vermelha. Prova o seletor (scripts/merge/gates-afetados.ts) e que o passo existe no build-pr.
import { readFileSync } from 'node:fs'
import { gatesAfetados, citaArquivo, abreProcesso, MAX_AFETADOS } from '../merge/gates-afetados'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

const subnav = { nome: 'check-hub-subnav-sem-corte.ts', fonte: "readFileSync('src/app/dashboard/projetos/layout.tsx', 'utf8')" }
const importa = { nome: 'check-importa.ts', fonte: "import { x } from '../../src/lib/permuta/calculo'" }
// o nome do módulo é montado para este próprio gate não parecer "abre processo" ao seletor
const CP = 'child' + '_process'
const lento = { nome: 'check-fila-sim.ts', fonte: `import { spawnSync } from 'node:${CP}'\nreadFileSync('scripts/merge/fila-merge.sh')` }
const alheio = { nome: 'check-alheio.ts', fonte: "readFileSync('src/app/dashboard/pm/page.tsx')" }
const gs = [subnav, importa, lento, alheio]

// o caso real: a #8620 mudou só o layout do Hub → o gate da barra roda
const r1 = gatesAfetados(gs, ['src/app/dashboard/projetos/layout.tsx'])
ok(r1.rodar.includes('check-hub-subnav-sem-corte.ts'), '#8620: mudar o layout do Hub roda o check-hub-subnav-sem-corte')
ok(!r1.rodar.includes('check-alheio.ts'), 'gate que não lê arquivo da PR não roda')
// import sem extensão
ok(gatesAfetados(gs, ['src/lib/permuta/calculo.ts']).rodar.includes('check-importa.ts'), 'import ../../src/lib/x (sem extensão) conta')
ok(!citaArquivo("from '../../src/lib/permuta/calculo-extra'", 'src/lib/permuta/calculo.ts'), 'prefixo de outro arquivo não conta (calculo ≠ calculo-extra)')
// gate que abre processo fica só na main
const r2 = gatesAfetados(gs, ['scripts/merge/fila-merge.sh'])
ok(r2.rodar.length === 0 && r2.pulados.includes('check-fila-sim.ts'), 'gate que abre processo (simulação/git) não roda na PR — só na main')
ok(abreProcesso(`import { execSync } from '${CP}'`) && abreProcesso(`const cp = require('node:${CP}')`) && !abreProcesso("const t = \"execSync('git diff')\"; readFileSync('a')"), 'detector de processo filho (pelo import, não por texto)')
// o próprio gate alterado pela PR roda
ok(gatesAfetados(gs, ['scripts/gates/check-alheio.ts']).rodar.includes('check-alheio.ts'), 'gate alterado pela PR roda')
// PR sem nada que gate leia → nada (custo zero)
ok(gatesAfetados(gs, ['docs/x.md']).rodar.length === 0, 'PR que nenhum gate lê não roda nada')
// teto
const muitos = Array.from({ length: MAX_AFETADOS + 5 }, (_, i) => ({ nome: `check-${String(i).padStart(3, '0')}.ts`, fonte: "readFileSync('src/a.ts')" }))
const r3 = gatesAfetados(muitos, ['src/a.ts'])
ok(r3.rodar.length === MAX_AFETADOS && r3.pulados.length === 5, `teto de ${MAX_AFETADOS} gates por PR (o resto fica na main)`)

// o passo está no build-pr, antes do next build, e o rodador aceita --afetados
const wf = readFileSync('.github/workflows/build-pr.yml', 'utf8')
const iPasso = wf.indexOf('npx tsx scripts/rodar-gates.ts --afetados')
ok(iPasso > 0, 'build-pr roda "rodar-gates.ts --afetados"')
ok(iPasso > 0 && iPasso < wf.indexOf('run: npx next build'), 'gates afetados rodam ANTES do next build')
ok(/fetch-depth: 2/.test(wf), 'checkout com o commit de merge (HEAD^1..HEAD = diff da PR)')
const rod = readFileSync('scripts/rodar-gates.ts', 'utf8')
ok(/'--afetados'/.test(rod) && /gatesAfetados\(/.test(rod) && /'HEAD\^1', 'HEAD'/.test(rod), 'rodar-gates.ts tem o modo --afetados')

if (falhas) { console.error(`check-build-pr-gates-afetados: ${falhas} falha(s)`); process.exit(1) }
console.log('check-build-pr-gates-afetados: OK')
