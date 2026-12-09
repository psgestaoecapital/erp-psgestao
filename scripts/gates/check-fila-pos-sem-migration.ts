// Gate (P0 inanição — Eng. Chefe 09/12 20:27Z, rodada 48396899952). O deploy-migrations e o @pos rodam em TODO push na
// main, inclusive de commit SEM migration. O estado_main lia só o ÚLTIMO run do @pos: com a fila rápida publicando sem
// parar, sempre havia um @pos "em andamento" de commit sem migration e a crítica (#8297, V2.2 do mútuo, e mais 5) nunca
// saía, embora a última migration da main (7cfd5c5) já tivesse @pos VERDE (run 48388521358). Prova, com o
// fila-merge.sh DE VERDADE contra o gh simulado (main simulada = base + a última migration):
//  (a) verde que CONTÉM a última migration + @pos em andamento num commit posterior sem migration → livre (publica);
//  (b) @pos em andamento no PRÓPRIO commit da última migration (nenhum verde a contém) → espera;
//  (c) último @pos FAILURE → espera (vermelho em produção é trabalho agora), mesmo com verde anterior.
import { readFileSync } from 'node:fs'
import { SCRIPT_FILA, comFilaSimulada, merges, temFerramentas } from '../merge/fila-simulada'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

const sh = readFileSync(SCRIPT_FILA, 'utf8')
const em = sh.slice(sh.indexOf('estado_main() {'), sh.indexOf('\n}\n', sh.indexOf('estado_main() {')))
ok(em.indexOf('ult_mig=$(git log -1 --format=%H origin/main -- supabase/migrations)') >= 0
  && em.indexOf('ult_mig=$(git log') < em.indexOf('aceitacao-pos-migration.yml/runs?branch=main&per_page=1'),
  'estado_main calcula a última migration ANTES de olhar o último run do @pos')
ok(/if \[ "\$st" != completed \]; then[\s\S]*?pos_verde_da_ult_mig "\$ult_mig"[\s\S]*?echo livre[\s\S]*?esperar:@pos-migration da main em andamento/.test(em),
  '@pos não concluído: livre só se a última migration já teve @pos verde; senão espera')
ok(/api_rodada "repos\/\$REPO\/actions\/workflows\/aceitacao-pos-migration\.yml\/runs\?branch=main&status=success&per_page=30"/.test(sh),
  'a lista de @pos verdes é lida 1× por rodada (api_rodada)')
ok(/failure\)[\s\S]*?esperar:@pos-migration da main VERMELHO/.test(em), 'failure continua segurando (sem mudança)')

if (!temFerramentas()) {
  console.log('… cenários pulados: jq ou git ausente')
} else {
  comFilaSimulada((rodar) => {
    const crit = (n: number) => ({ n, labels: ['revisao-eng-chefe'], autorizada: true, migration: true,
      sqlMigration: `create or replace view public.v_${n} as select ${n} as x;` })
    let x = rodar([crit(1)], false, 5000, {}, { status: 'in_progress', verdes: 'ult_mig' })
    ok(merges(x.escritas).join() === '1' && /@pos em andamento \(2\) é de commit sem migration; a última migration \([0-9a-f]{7}\) já teve @pos verde \(run 7001\)/.test(x.log),
      '(a) última migration com @pos verde + @pos em andamento de commit sem migration → livre: a crítica PUBLICA (e o log diz por quê)')
    x = rodar([crit(1)], false, 5000, {}, { status: 'queued', verdes: 'ult_mig' })
    ok(merges(x.escritas).join() === '1', '(a\') idem com o @pos novo ainda na fila (queued) → livre')
    x = rodar([crit(1)], false, 5000, {}, { status: 'in_progress', verdes: 'anterior' })
    ok(merges(x.escritas).length === 0 && /aguardando a main: @pos-migration da main em andamento \(2\)/.test(x.log),
      '(b) @pos em andamento no PRÓPRIO commit da última migration (só há verde de antes dela) → espera')
    x = rodar([crit(1)], false, 5000, {}, { status: 'in_progress', verdes: 'nenhum' })
    ok(merges(x.escritas).length === 0, '(b\') sem nenhum @pos verde → espera')
    x = rodar([crit(1)], false, 5000, {}, { conclusion: 'failure', specs: ['e2e/jornadas/aceitacao/x.spec.ts'], verdes: 'ult_mig' })
    ok(merges(x.escritas).length === 0 && /VERMELHO/.test(x.log), '(c) último @pos FAILURE → espera, mesmo com verde anterior na última migration')
    x = rodar([crit(1)], false, 5000, {}, {})
    ok(merges(x.escritas).join() === '1', 'último @pos verde → livre (como sempre)')
    x = rodar([{ n: 1, migration: true }, { n: 2 }], false, 5000, {}, { status: 'in_progress', verdes: 'nenhum' })
    ok(merges(x.escritas).includes(1), 'via rápida (migration aditiva) não espera o @pos (inalterado)')
  })
}

if (falhas) { console.error(`\ncheck-fila-pos-sem-migration: ${falhas} falha(s)`); process.exit(1) }
console.log('\n@pos de commit sem migration não segura a crítica (inanição resolvida): ok')
