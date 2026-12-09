// Gate (P0 COTA — Eng. Chefe 09/12: "a fila PAROU por cota". A rodada 48402781681 (20:53Z) deu "cota da API baixa
// (874 < 1000)": rodadas frequentes e ~115 leituras de comentários por rodada completa). Prova, com o fila-merge.sh DE
// VERDADE contra o gh simulado e o cache entre rodadas (FILA_CACHE_DIR):
//  1. a 2ª rodada IDÊNTICA (nenhuma PR mudou de updated_at, main/deploy/@pos iguais, nada pendente) gasta ≤ 5 chamadas
//     (cota + lista + deploy + @pos + cota do fim) e encerra logo depois da lista;
//  2. comentário NOVO numa PR (muda o updated_at dela) recalcula SÓ aquela PR: só ela relê os comentários;
//  3. a saída cedo não vale: com PR esperando checks (o check termina sem mudar o updated_at), no evento "build da PR
//     verde", depois de FILA_FP_MAX_MIN (15) min, nem sem cache;
//  4. o redisparo exige cota ACIMA de 2000 (cenários no check-fila-se-reacorda) e a rodada loga quantas chamadas gastou.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SCRIPT_FILA, comFilaSimulada, merges, temFerramentas } from '../merge/fila-simulada'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

const sh = readFileSync(SCRIPT_FILA, 'utf8')
ok(/cache_ler "com-\$1-\$u"/.test(sh), 'comentários com cache entre rodadas por (PR, updated_at)')
ok(/cache_gravar "rodada-quieta"/.test(sh) && /cache_ler "rodada-quieta"/.test(sh), 'impressão digital da última rodada quieta guardada no cache')
ok(/trap 'cota_fim;/.test(sh) && /a rodada gastou/.test(sh), 'fim de toda rodada loga as chamadas gastas (cota antes e depois)')
const red = readFileSync('scripts/merge/fila-redisparo.sh', 'utf8')
ok(/COTA_MINIMA=\$\{REDISPARO_COTA_MINIMA:-2000\}/.test(red), 'redisparo confere a cota contra 2000')

if (!temFerramentas()) {
  console.log('… cenários pulados: jq ou git ausente')
} else {
  for (const volta of [1, 2]) {
    const cacheDir = mkdtempSync(join(tmpdir(), 'fila-cota-gate-'))
    const evDir = mkdtempSync(join(tmpdir(), 'fila-cota-ev-'))
    try {
      comFilaSimulada((rodar) => {
        const env = { FILA_CACHE_DIR: cacheDir }
        const pos = { conclusion: 'failure' as const, specs: ['e2e/jornadas/aceitacao/x.spec.ts'], headPr: 9 }
        // 3 críticas autorizadas esperando o @pos da main + 2 revisadas sem autorização: nada a publicar nem a preparar
        const crit = (n: number, extra: string[] = []) => ({ n, labels: ['revisao-eng-chefe'], autorizada: true, migration: true,
          sqlMigration: `create or replace view public.v_${n} as select ${n} as x;`, comentarios: extra })
        const semAut = (n: number) => ({ n, labels: ['revisao-eng-chefe'], migration: true })
        const base = () => [crit(1), crit(2), crit(3), semAut(4), semAut(5)]
        const gets = (c: string[]) => c.filter((l) => l.startsWith('GET '))
        const comentLidos = (c: string[], n: number) => gets(c).filter((l) => l.startsWith(`GET repos/o/r/issues/${n}/comments `) || l === `GET repos/o/r/issues/${n}/comments`).length

        let x = rodar(base(), false, 5000, env, pos)
        const g1 = gets(x.chamadas).length
        ok(x.status === 0 && merges(x.escritas).length === 0 && !/rodada encerrada cedo/.test(x.log) && g1 > 10,
          `[${volta}] rodada 1: completa (${g1} leituras), nada publicado`)
        ok(/cota: a rodada gastou \d+ chamada\(s\) da API \(cota antes 5000, depois 5000\)/.test(x.log), `[${volta}] rodada 1 loga as chamadas gastas (cota antes/depois)`)
        ok([1, 2, 3, 4, 5].every((n) => comentLidos(x.chamadas, n) === 1), `[${volta}] rodada 1: lê os comentários de cada PR 1×`)

        x = rodar(base(), false, 5000, env, pos)
        const g2 = gets(x.chamadas)
        ok(x.status === 0 && /rodada encerrada cedo/.test(x.log) && g2.length <= 5 && x.escritas.length === 0,
          `[${volta}] rodada 2 IDÊNTICA: encerra cedo com ${g2.length} chamada(s) (≤ 5; era ${g1}) e nada escrito — ${g2.map((l) => l.split(' ')[1]).join(' · ')}`)

        // comentário novo na #2 (muda o updated_at dela): rodada completa, só a #2 relê os comentários
        const novo = () => [crit(1), crit(2, ['comentário novo']), crit(3), semAut(4), semAut(5)]
        x = rodar(novo(), false, 5000, env, pos)
        ok(!/rodada encerrada cedo/.test(x.log) && comentLidos(x.chamadas, 2) === 1 && [1, 3, 4, 5].every((n) => comentLidos(x.chamadas, n) === 0),
          `[${volta}] comentário novo na #2: rodada completa, SÓ a #2 relê os comentários (as outras 4 do cache)`)
        x = rodar(novo(), false, 5000, env, pos)
        ok(/rodada encerrada cedo/.test(x.log) && gets(x.chamadas).length <= 5, `[${volta}] a seguinte, idêntica de novo, volta a encerrar cedo`)

        // o relógio passou de FILA_FP_MAX_MIN (15 min): rodada completa (rede de segurança para o que não muda updated_at)
        const mais16 = String(Math.floor(Date.UTC(2026, 9, 25, 0, 16) / 1000))
        x = rodar(novo(), false, 5000, { ...env, FILA_AGORA_EPOCH: mais16 }, pos)
        ok(!/rodada encerrada cedo/.test(x.log), `[${volta}] passados 16 min (> 15): rodada completa`)

        // evento "build da PR verde": o check muda sem mudar o updated_at → nunca sai cedo
        const ev = join(evDir, 'ev.json'); writeFileSync(ev, JSON.stringify({ workflow_run: { name: 'Build da PR (compilação)' } }))
        x = rodar(novo(), false, 5000, { ...env, FILA_AGORA_EPOCH: mais16, GITHUB_EVENT_NAME: 'workflow_run', GITHUB_EVENT_PATH: ev }, pos)
        ok(!/rodada encerrada cedo/.test(x.log), `[${volta}] evento build-pr verde: rodada completa mesmo idêntica`)

        // main mudou (@pos terminou verde): rodada completa e publica as críticas
        x = rodar(novo(), false, 5000, { ...env, FILA_AGORA_EPOCH: mais16 }, { conclusion: 'success' })
        ok(!/rodada encerrada cedo/.test(x.log) && merges(x.escritas).length > 0, `[${volta}] estado da main mudou: rodada completa e publica`)

        // PR com checks rodando: a rodada NÃO é quieta → a seguinte idêntica não sai cedo
        const rodando = () => [{ n: 6, labels: [] as string[], checksRodando: true }]
        rodar(rodando(), false, 5000, env, pos)
        x = rodar(rodando(), false, 5000, env, pos)
        ok(!/rodada encerrada cedo/.test(x.log), `[${volta}] PR esperando checks: a próxima rodada idêntica olha de novo (check termina sem mudar o updated_at)`)

        // sem cache (gates/local): nunca sai cedo
        rodar(base(), false, 5000, {}, pos)
        x = rodar(base(), false, 5000, {}, pos)
        ok(!/rodada encerrada cedo/.test(x.log), `[${volta}] sem FILA_CACHE_DIR: nunca sai cedo (comportamento de antes)`)
      })
    } finally { rmSync(cacheDir, { recursive: true, force: true }); rmSync(evDir, { recursive: true, force: true }) }
  }
}

if (falhas) { console.error(`\ncheck-fila-cota-rodada: ${falhas} falha(s)`); process.exit(1) }
console.log('\nP0 cota (cache de comentários por updated_at + rodada idêntica sai cedo + redisparo ≥ 2000 + log de chamadas): ok')
