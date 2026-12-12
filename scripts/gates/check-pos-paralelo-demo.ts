// Gate (@pos EM PARALELO POR DEMO — Eng. Chefe 09/12, decisão c: etapa intermediária, sem migration e sem mudar spec;
// DESLIGADO atrás de vars.POS_PARALELO_ATIVO). O #6244 rejeitou o shard do @pos porque dois specs disputavam a MESMA
// DEMO. Prova:
//  1. particionamento da suíte REAL: todo spec @pos aparece UMA vez (fase serial ∪ raias); raias com DEMOs DISJUNTAS; todo
//     spec de raia só toca DEMOs da própria raia; quem grava em tabela global/catálogo, reseta DEMO ou toca mais de uma
//     DEMO vai para a fase serial; no máximo 3 raias;
//  2. detecção da DEMO de um spec (ids literais, constante local, constante importada de e2e/support com alias; nome em
//     comentário/texto NÃO conta; template `${X}` conta; sem DEMO → DEMO_REVENDA do storageState);
//  3. orquestração (scripts/merge/pos-paralelo.sh com um Playwright falso): serial ANTES, raias AO MESMO TEMPO, cada raia
//     com POS_RAIA/POS_RAIA_DEMOS/pasta de saída próprias, os mesmos argumentos de sempre, vermelho se QUALQUER fase falhar;
//  4. travas por DEMO (mesmo RPC da trava da suíte, ordem fixa) e teardown da raia sem reset/sem soltar a suíte;
//  5. workflow: desligado = o comando único de sempre; ligado = pos-paralelo.sh + reset final depois de todas as raias.
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEMO_PADRAO, constantesDemo, demosDoSpec, particionar } from '../merge/pos-particionar'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }
const D = (n: string) => `b0700000-0000-4000-a000-0000000000${n}`

// ── 1. suíte real ───────────────────────────────────────────────────────────────────────────────────────────────────
const dirAc = 'e2e/jornadas/aceitacao'
const specs = readdirSync(dirAc).filter((f) => f.endsWith('.spec.ts')).map((f) => join(dirAc, f))
  .map((arquivo) => ({ arquivo, texto: readFileSync(arquivo, 'utf8') })).filter((s) => /@pos-migration/.test(s.texto))
const suporte: Record<string, Record<string, string>> = {}
for (const f of readdirSync('e2e/support').filter((x) => x.endsWith('.ts'))) suporte[f.replace(/\.ts$/, '')] = constantesDemo(readFileSync(join('e2e/support', f), 'utf8'))
let duracoes: Record<string, number> = {}
try { duracoes = JSON.parse(readFileSync('scripts/merge/pos-duracoes.json', 'utf8')) } catch { /* sem durações: 10 s/spec */ }
const p = particionar(specs, suporte, duracoes, 3)
const todos = [...p.serial, ...p.raias.flatMap((r) => r.specs)]
ok(todos.length === specs.length && new Set(todos).size === specs.length, `suíte real: ${specs.length} specs @pos, cada um em exatamente 1 lugar (serial ${p.serial.length} + raias ${p.raias.map((r) => r.specs.length).join('/')})`)
ok(p.raias.length >= 2 && p.raias.length <= 3, `${p.raias.length} raias (máx. 3)`)
const demosRaias = p.raias.flatMap((r) => r.demos)
ok(new Set(demosRaias).size === demosRaias.length, 'nenhuma DEMO aparece em duas raias (disjuntas)')
const porArquivo = new Map(specs.map((s) => [s.arquivo, s.texto]))
let foraDaRaia = 0
for (const r of p.raias) for (const s of r.specs) {
  const ds = demosDoSpec(porArquivo.get(s) ?? '', suporte)
  if (!(ds.length ? ds : [DEMO_PADRAO]).every((d) => r.demos.includes(d))) foraDaRaia++
}
ok(foraDaRaia === 0, 'todo spec de raia só toca DEMOs da própria raia')
ok(p.serial.every((s) => p.motivos[s]), 'todo spec da fase serial tem o motivo registrado')
const globais = specs.filter((s) => /fn_demo_reset|dbInsert\(\s*'erp_ajuda_campo'|dbPatch\(\s*'system_screens'/.test(s.texto)).map((s) => s.arquivo)
ok(globais.every((g) => p.serial.includes(g)), `quem reseta DEMO ou grava catálogo vai para a serial (${globais.length} na suíte)`)
const minAntes = (Object.values(duracoes).reduce((a, b) => a + b, 0) / 60)
const minDepois = (p.serialSegundos + Math.max(...p.raias.map((r) => r.segundos))) / 60
console.log(`… estimativa pelas durações medidas (6 runs completos de 09/12): ${minAntes.toFixed(1)} min de testes em série → serial ${(p.serialSegundos / 60).toFixed(1)} + maior raia ${(Math.max(...p.raias.map((r) => r.segundos)) / 60).toFixed(1)} = ${minDepois.toFixed(1)} min`)
ok(minDepois < minAntes, 'a estimativa paralela é menor que a serial')

// ── 2. detecção da DEMO ─────────────────────────────────────────────────────────────────────────────────────────────
const sup = { api: { DEMO_REVENDA: D('03'), DEMO_COMERCIO: D('04') } }
ok(demosDoSpec(`const X = '${D('05')}'; dbSelect('t', \`company_id=eq.\${X}\`)`).join() === D('05'), 'id literal / constante local usada em template')
ok(demosDoSpec(`import { DEMO_COMERCIO } from '../../support/api'\nfoo(DEMO_COMERCIO)`, sup).join() === D('04'), 'constante importada de e2e/support')
ok(demosDoSpec(`import { DEMO_COMERCIO as GE } from '../../support/api'\nfoo(GE)`, sup).join() === D('04'), 'import com alias')
ok(demosDoSpec(`// usa a DEMO_COMERCIO em outro teste\nconst t = 'DEMO_COMERCIO'`, sup).length === 0, 'nome em comentário ou texto NÃO conta')
const mini = particionar([
  { arquivo: 'a.spec.ts', texto: `x('${D('04')}')` },
  { arquivo: 'b.spec.ts', texto: `x('${D('04')}'); y('${D('02')}')` },
  { arquivo: 'c.spec.ts', texto: `rpc('fn_demo_reset', {})` },
  { arquivo: 'd.spec.ts', texto: 'nada de demo explícita' },
  { arquivo: 'e.spec.ts', texto: null },
  { arquivo: 'f.spec.ts', texto: `x('${D('04')}')` },
], {}, { 'a.spec.ts': 100, 'f.spec.ts': 100, 'd.spec.ts': 5 }, 3)
ok(mini.serial.join() === 'b.spec.ts,c.spec.ts,e.spec.ts' && /2 DEMOs/.test(mini.motivos['b.spec.ts']) && /global|reseta/.test(mini.motivos['c.spec.ts']) && mini.motivos['e.spec.ts'] === 'ilegível',
  'serial: mais de uma DEMO, reset/global e ilegível')
ok(mini.raias.some((r) => r.demos.join() === D('04') && r.specs.join() === 'a.spec.ts,f.spec.ts') && mini.raias.some((r) => r.demos.join() === DEMO_PADRAO && r.specs.join() === 'd.spec.ts'),
  'DEMO inteira numa raia só; spec sem DEMO vai para a DEMO_REVENDA (storageState)')

// ── 3. orquestração com Playwright falso ────────────────────────────────────────────────────────────────────────────
const tmp = mkdtempSync(join(tmpdir(), 'pos-paralelo-'))
try {
  const fake = join(tmp, 'pw')
  writeFileSync(fake, `#!/usr/bin/env bash
# Playwright falso: registra raia, demos, argumentos e o intervalo [início, fim] em ms; dorme; falha se FALHA_RAIA casar
ini=$(date +%s%3N); sleep "\${PW_SLEEP:-1}"; fim=$(date +%s%3N)
echo "\${POS_RAIA:-?}|\${POS_RAIA_DEMOS:-}|$ini|$fim|$*" >> "${tmp}/chamadas"
echo "  1 passed (raia \${POS_RAIA:-?})"
[ -n "\${FALHA_RAIA:-}" ] && [ "\${POS_RAIA:-}" = "\${FALHA_RAIA}" ] && { echo "  1 failed"; exit 1; }
exit 0
`); chmodSync(fake, 0o755)
  const alvo = [...p.serial.slice(0, 2), ...p.raias.map((r) => r.specs[0])].join(' ')
  const rodar = (extra: Record<string, string> = {}) => {
    writeFileSync(join(tmp, 'chamadas'), '')
    const r = spawnSync('bash', ['scripts/merge/pos-paralelo.sh'], { encoding: 'utf8', env: { ...process.env, POS_PLAYWRIGHT: fake, PW_LOG: join(tmp, 'pw.log'), POS_PARALELO_DIR: join(tmp, 'd'), ACEITACAO_ALVO: alvo, PW_SLEEP: '1', ...extra } })
    const ch = readFileSync(join(tmp, 'chamadas'), 'utf8').split('\n').filter(Boolean).map((l) => { const [raia, demos, ini, fim, args] = l.split('|'); return { raia, demos, ini: +ini, fim: +fim, args } })
    return { status: r.status, out: `${r.stdout}${r.stderr}`, ch, log: readFileSync(join(tmp, 'pw.log'), 'utf8') }
  }
  let x = rodar()
  const serial = x.ch.find((c) => c.raia === 'serial'); const raias = x.ch.filter((c) => c.raia !== 'serial')
  ok(x.status === 0 && !!serial && raias.length === p.raias.length, `verde: 1 fase serial + ${raias.length} raias (${x.out.trim().split('\n')[0]})`)
  ok(!!serial && raias.every((r) => r.ini >= serial.fim), 'a fase serial termina ANTES de qualquer raia começar')
  ok(raias.length >= 2 && Math.max(...raias.map((r) => r.ini)) < Math.min(...raias.map((r) => r.fim)), 'as raias rodam AO MESMO TEMPO (intervalos se sobrepõem)')
  ok(raias.every((r) => / --project=celular --pass-with-no-tests --grep @pos-migration /.test(` ${r.args} `) && new RegExp(`--output=test-results/raia-${r.raia}\\b`).test(r.args) && r.demos.length > 0),
    'cada raia: os MESMOS argumentos de sempre + pasta de saída própria + POS_RAIA_DEMOS')
  ok(new Set(raias.map((r) => r.demos)).size === raias.length, 'cada raia recebe as SUAS DEMOs')
  ok(/===== FASE SERIAL[\s\S]*===== RAIA 1[\s\S]*===== RAIA 2/.test(x.log), 'log único na ordem serial → raia 1 → raia 2 (lido pela quarentena-verde e pela fila)')
  x = rodar({ FALHA_RAIA: '2' })
  ok(x.status !== 0 && /VERMELHO/.test(x.log) && /1 failed/.test(x.log), 'qualquer raia vermelha → @pos VERMELHO (nada afrouxa)')
  x = rodar({ FALHA_RAIA: 'serial' })
  ok(x.status !== 0, 'fase serial vermelha → @pos VERMELHO')
} finally { rmSync(tmp, { recursive: true, force: true }) }

// ── 4. travas por DEMO e teardown da raia ───────────────────────────────────────────────────────────────────────────
const api = readFileSync('e2e/support/api.ts', 'utf8')
ok(/for \(const id of \[\.\.\.demos\]\.sort\(\)\)[\s\S]*?fn_e2e_trava_pegar[\s\S]*?travaDaDemo\(id\)/.test(api), 'raia pega a trava `demo:<id>` de cada DEMO dela, em ordem fixa (sem impasse), com o RPC da trava da suíte')
const setup = readFileSync('e2e/global-setup.ts', 'utf8')
ok(/process\.env\.POS_RAIA \? `e2e\/\.auth\/state-raia-\$\{process\.env\.POS_RAIA\}\.json` : 'e2e\/\.auth\/state\.json'/.test(setup), 'cada raia tem o seu storageState (sem corrida no mesmo arquivo); sem raia, o de sempre')
ok(/pegarTravasDaRaia\(demosDaRaia\(\), donoDaRaia\(\)\)/.test(setup), 'global-setup da raia pega as travas das DEMOs dela')
const td = readFileSync('e2e/global-teardown.ts', 'utf8')
const iRaia = td.indexOf('if (raiaAtual())'), iReset = td.indexOf('await resetarDemo()')
ok(iRaia > 0 && iRaia < iReset && /soltarTravasDaRaia\(demosDaRaia\(\), donoDaRaia\(\)\)[\s\S]*?return\s*\n\s*\}/.test(td.slice(iRaia, iReset)),
  'teardown da raia: só solta as travas das DEMOs dela e RETORNA antes do reset e da trava da suíte')
ok(/resetarDemo\(\)/.test(readFileSync('scripts/e2e-pos-final.ts', 'utf8')), 'reset da demo UMA vez, depois de todas as raias (e2e-pos-final.ts)')
ok(/POS_PARALELO_ATIVO === '1'[\s\S]*soltarTravasDaRaia\(DEMOS_CONHECIDAS/.test(readFileSync('scripts/e2e-trava-soltar.ts', 'utf8')), 'cancel/timeout: o passo "sempre" solta as travas por DEMO deste run')

// ── 5. workflow ─────────────────────────────────────────────────────────────────────────────────────────────────────
const wf = readFileSync('.github/workflows/aceitacao-pos-migration.yml', 'utf8')
ok((wf.match(/POS_PARALELO_ATIVO: \$\{\{ inputs\.paralelo \|\| vars\.POS_PARALELO_ATIVO \|\| '0' \}\}/g) ?? []).length === 2,
  'workflow: desligado por padrão (vars.POS_PARALELO_ATIVO); o disparo manual de MEDIÇÃO liga só aquele run (inputs.paralelo)')
ok(/if \[ "\$POS_PARALELO_ATIVO" = 1 \]; then\s*\n\s*PW_LOG=\/tmp\/pw-pos\.log bash scripts\/merge\/pos-paralelo\.sh\s*\n\s*else\s*\n\s*npx playwright test \$\{ACEITACAO_ALVO:-e2e\/jornadas\/aceitacao\} --project=celular --pass-with-no-tests --grep @pos-migration 2>&1 \| tee \/tmp\/pw-pos\.log/.test(wf),
  'workflow: desligado = o comando único de sempre (byte a byte); ligado = pos-paralelo.sh')
ok(/name: Reset final da demo \(@pos em paralelo\)\s*\n\s*if: always\(\) && \(inputs\.paralelo \|\| vars\.POS_PARALELO_ATIVO\) == '1'[\s\S]*?e2e-pos-final\.ts[\s\S]*?name: Soltar a trava da demo \(sempre\)/.test(wf),
  'workflow: reset final só com a variável ligada, ANTES de soltar a trava da suíte')

if (falhas) { console.error(`\ncheck-pos-paralelo-demo: ${falhas} falha(s)`); process.exit(1) }
console.log('\n@pos em paralelo por DEMO (serial + raias disjuntas, travas por DEMO, desligado por padrão): ok')
