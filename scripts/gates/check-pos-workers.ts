// Gate (CADÊNCIA, Eng. Chefe 06/12) — partição do @pos por worker: prova a trava nº 1 ("mesma DEMO no mesmo worker;
// spec sem DEMO no worker 1"). Núcleo PURO; não confere workflow (a fiação atrás de POS_WORKERS vem na PR seguinte).
import { tokensDemoDeConteudo, particionarPorDemo, workersUsados, type EntradaSpec } from '../merge/pos-workers'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }

// ── 1) Extração de tokens de DEMO do conteúdo do spec ──────────────────────────────────────────────────────────────
{
  const t = tokensDemoDeConteudo(`
    import { DEMO_GE, DEMO_PM } from '../../_apoio/empresas'
    await login(DEMO_GE); const id = 'b0700000-0000-4000-a000-000000000004'
    // ruído: demonstracao, demora, DEMOnstrar não contam; DEMO_GE repetido
    await abrir(DEMO_GE)
  `)
  ok(JSON.stringify(t) === JSON.stringify(['DEMO_GE', 'DEMO_PM', 'b0700000-0000-4000-a000-000000000004']),
    '1) extrai DEMO_* e id b07, sem repetição, ordenado; ignora "demonstracao/DEMOnstrar"')
  ok(tokensDemoDeConteudo('nenhuma empresa demo aqui').length === 0, '1b) spec sem DEMO → zero tokens')
}

// ── 2) nWorkers <= 1 → todos no worker 0 (comportamento de hoje, revertível) ───────────────────────────────────────
{
  const e: EntradaSpec[] = [
    { spec: 'e2e/a.spec.ts', tokens: ['DEMO_GE'] },
    { spec: 'e2e/b.spec.ts', tokens: ['DEMO_PM'] },
    { spec: 'e2e/c.spec.ts', tokens: [] },
  ]
  const p = particionarPorDemo(e, 1)
  ok(Object.values(p).every((w) => w === 0), '2) POS_WORKERS=1 → todos os specs no worker 0')
}

// ── 3) spec SEM DEMO identificável → worker 0 ──────────────────────────────────────────────────────────────────────
{
  const e: EntradaSpec[] = [
    { spec: 'e2e/sem1.spec.ts', tokens: [] },
    { spec: 'e2e/sem2.spec.ts', tokens: [] },
    { spec: 'e2e/com.spec.ts', tokens: ['DEMO_SST'] },
  ]
  const p = particionarPorDemo(e, 2)
  ok(p['e2e/sem1.spec.ts'] === 0 && p['e2e/sem2.spec.ts'] === 0, '3) todo spec sem DEMO fica no worker 0')
}

// ── 4) GARANTIA central: cada DEMO vive em UM só worker (specs da mesma DEMO nunca se separam) ─────────────────────
const sintetico: EntradaSpec[] = []
// 3 grupos de DEMO disjuntos, tamanhos diferentes, + specs encadeados por DEMO compartilhada + specs sem DEMO
for (let i = 0; i < 7; i++) sintetico.push({ spec: `e2e/ge-${i}.spec.ts`, tokens: ['DEMO_GE'] })
for (let i = 0; i < 4; i++) sintetico.push({ spec: `e2e/pm-${i}.spec.ts`, tokens: ['DEMO_PM'] })
for (let i = 0; i < 3; i++) sintetico.push({ spec: `e2e/sst-${i}.spec.ts`, tokens: ['DEMO_SST'] })
// ponte: um spec que toca GE e PM funde os dois grupos num só componente
sintetico.push({ spec: 'e2e/ge-pm-ponte.spec.ts', tokens: ['DEMO_GE', 'DEMO_PM'] })
for (let i = 0; i < 2; i++) sintetico.push({ spec: `e2e/sem-${i}.spec.ts`, tokens: [] })
{
  const p = particionarPorDemo(sintetico, 2)
  const porToken = new Map<string, Set<number>>()
  for (const e of sintetico) for (const t of e.tokens) {
    if (!porToken.has(t)) porToken.set(t, new Set())
    porToken.get(t)!.add(p[e.spec])
  }
  ok([...porToken.values()].every((ws) => ws.size === 1), '4) cada empresa DEMO cai em UM único worker')
  // a ponte GE↔PM garante que GE e PM terminam no MESMO worker
  ok([...porToken.get('DEMO_GE')!][0] === [...porToken.get('DEMO_PM')!][0],
    '4b) specs encadeados por DEMO compartilhada (ponte GE↔PM) ficam no mesmo worker')
  // todo spec recebe exatamente um worker válido em [0, nWorkers)
  ok(sintetico.every((e) => p[e.spec] === 0 || p[e.spec] === 1), '4c) todo spec recebe worker em {0,1}')
  ok(Object.keys(p).length === sintetico.length, '4d) nenhum spec fica de fora da partição')
}

// ── 5) Usa de fato os 2 workers quando há grupos independentes o bastante ──────────────────────────────────────────
{
  const e: EntradaSpec[] = [
    ...Array.from({ length: 5 }, (_, i) => ({ spec: `e2e/x-${i}.spec.ts`, tokens: ['DEMO_GE'] })),
    ...Array.from({ length: 5 }, (_, i) => ({ spec: `e2e/y-${i}.spec.ts`, tokens: ['DEMO_PM'] })),
  ]
  ok(workersUsados(particionarPorDemo(e, 2)).length === 2, '5) dois grupos disjuntos equilibrados → usa os 2 workers')
}

// ── 6) Determinismo: mesma entrada (em qualquer ordem) → mesma partição ────────────────────────────────────────────
{
  const a = particionarPorDemo(sintetico, 2)
  const b = particionarPorDemo([...sintetico].reverse(), 2)
  ok(JSON.stringify(a) === JSON.stringify(b), '6) partição é determinística (independe da ordem de entrada)')
}

if (falhas) { console.error(`\ncheck-pos-workers: ${falhas} falha(s)`); process.exit(1) }
console.log('\nPartição @pos por worker: ok')
