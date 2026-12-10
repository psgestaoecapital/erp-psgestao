// Gate (P0 inanição 2 — Eng. Chefe 09/12 22:47Z). O estado_main (via revisada) liberava a migration CRÍTICA só com um
// @pos VERDE cujo head contivesse a ÚLTIMA migration da main. Mas a migration ADITIVA (via rápida, Mundo 1) entra sem
// esperar o @pos, por desenho — e cada aditiva que entrava mudava a "última migration": a crítica voltava a esperar um
// @pos novo (20–30 min). Caso real: @pos verde 22:40Z, a #8285 (crítica autorizada, 1ª da ordem, esperando desde 20:42Z)
// devia sair e às 22:47Z a fila publicou a #8313 (aditiva, migration 20261211170045) na frente; a #8285 voltou para o fim.
// Agora a régua é a última migration CRÍTICA da main (scripts/merge/ultima-migration-critica.ts, com os MESMOS
// classificadores da fila: soCatalogo → migracaoCriticidade). Prova com o fila-merge.sh DE VERDADE contra o gh simulado:
//  (a) crítica C1 com @pos verde, depois entra aditiva A1 com migration e um @pos novo fica em andamento → LIBERADA;
//  (b) a última migration é crítica e o único @pos verde é anterior a ela → ESPERA;
//  (c) commit com migration vazia/ilegível conta como crítica → ESPERA;
//  (d) @pos da main VERMELHO continua segurando (e o deploy-migrations em andamento também).
import { readFileSync } from 'node:fs'
import { SCRIPT_FILA, comFilaSimulada, merges, temFerramentas } from '../merge/fila-simulada'
import { ultimaMigrationCritica, commitCritico } from '../merge/ultima-migration-critica'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

// ── SQL de exemplo (os classificadores reais decidem) ──
const SQL_CRIT = 'create or replace view public.v_c1 as select 1 as x;\n'                                  // CREATE OR REPLACE VIEW → crítica
const SQL_CRIT2 = 'alter table public.companies add column x_gate int;\n'                                 // ALTER em tabela existente → crítica
const SQL_CATALOGO = "insert into erp_ajuda_campo (chave, texto) values ('gate.a1', 'texto');\n"          // seed de ajuda (como a #8313) → aditiva
const SQL_ADITIVA = 'create table public.gate_nova_a2 (id bigint primary key);\n'                          // objeto novo → aditiva

// ── 1. Script puro ──
const c = (sha: string, ...arquivos: [string, string | null][]) => ({ sha, arquivos: arquivos.map(([nome, sql]) => ({ nome, sql })) })
let r = ultimaMigrationCritica([c('a1a1a1a', ['20261211170045_a.sql', SQL_CATALOGO]), c('a2a2a2a', ['2_b.sql', SQL_ADITIVA]), c('c1c1c1c', ['1_c.sql', SQL_CRIT]), c('c0c0c0c', ['0_c.sql', SQL_CRIT2])])
ok(r.sha === 'c1c1c1c' && r.indice === 2, 'puro: pula as aditivas (catálogo e objeto novo) e devolve o commit crítico mais NOVO')
r = ultimaMigrationCritica([c('c2c2c2c', ['x.sql', SQL_CRIT2]), c('c1c1c1c', ['y.sql', SQL_CRIT])])
ok(r.sha === 'c2c2c2c', 'puro: a última migration já é crítica → ela mesma')
r = ultimaMigrationCritica([c('a1a1a1a', ['x.sql', SQL_ADITIVA], ['y.sql', SQL_CRIT])])
ok(r.sha === 'a1a1a1a', 'puro: um arquivo crítico basta para o commit ser crítico')
ok(commitCritico(c('e1e1e1e', ['x.sql', ''])).critica && commitCritico(c('e1e1e1e', ['x.sql', '   \n'])).critica
  && commitCritico(c('e1e1e1e', ['x.sql', null])).critica, 'puro: .sql vazio/ilegível → crítica (viés de segurança)')
ok(commitCritico({ sha: 'e1e1e1e', arquivos: [] }).critica, 'puro: commit sem arquivo legível (remoção) → crítica')
ok(commitCritico({ sha: 'e1e1e1e', arquivos: [{ nome: 'x.sql', sql: SQL_ADITIVA }], ilegivel: true }).critica, 'puro: commit marcado ilegível (sem pai / arquivos demais) → crítica')
ok(!commitCritico(c('d1d1d1d', ['supabase/migrations/README.md', '# x'])).critica, 'puro: só arquivo auxiliar (não .sql) não é commit de migration')
r = ultimaMigrationCritica([c('a1a1a1a', ['x.sql', SQL_ADITIVA]), c('a2a2a2a', ['y.sql', SQL_CATALOGO])])
ok(r.sha === null, 'puro: nenhuma crítica no limite → null (a fila usa a régua antiga, fail-closed)')
ok(ultimaMigrationCritica([{ sha: 'zz', arquivos: [] } as never, c('c1c1c1c', ['y.sql', SQL_CRIT])]).sha === null
  && ultimaMigrationCritica('lixo' as never).sha === null, 'puro: entrada torta → null (régua antiga), nunca pula um item')

// ── 2. Estrutura do fila-merge.sh ──
const sh = readFileSync(SCRIPT_FILA, 'utf8')
const em = sh.slice(sh.indexOf('estado_main() {'), sh.indexOf('\n}\n', sh.indexOf('estado_main() {')))
const um = sh.slice(sh.indexOf('ult_mig_critica() {'), sh.indexOf('\n}\n', sh.indexOf('ult_mig_critica() {')))
ok(/ult_mig=\$\(ult_mig_critica\)\n\s*\[ -n "\$ult_mig" \] \|\| ult_mig=\$\(git log -1 --format=%H origin\/main -- supabase\/migrations\)/.test(em)
  && em.indexOf('ult_mig=$(ult_mig_critica)') < em.indexOf('aceitacao-pos-migration.yml/runs?branch=main&per_page=1'),
  'estado_main: régua = última migration CRÍTICA, com a última migration qualquer como reserva (fail-closed)')
ok(em.indexOf('ult_mig=$(ult_mig_critica)') > em.indexOf('[ "$via" = rapida ] && { echo livre; return; }')
  && em.indexOf('[ "$via" = rapida ]') > em.indexOf('deploy-migrations da main em andamento'),
  'deploy-migrations não-verde segura TODAS antes de tudo; a via rápida sai antes da régua (inalterado)')
ok((em.match(/pos_verde_da_ult_mig "\$ult_mig"/g) ?? []).length === 2, 'a régua nova vale nos 2 pontos: @pos em andamento e cancelado/pulado')
ok(/success\) echo livre; return;;/.test(em) && /failure\)[\s\S]*?bissecar_lote "\$id"[\s\S]*?esperar:@pos-migration da main VERMELHO/.test(em),
  'ramos success e failure (bisseção do lote D) intactos')
ok(/ultima-migration-critica\.ts/.test(um) && /git log -n "\$\{FILA_ULT_MIG_LIMITE:-40\}" --format=%H origin\/main -- supabase\/migrations/.test(um)
  && /\$TMPF\/ult-mig-crit-\$head/.test(um) && /--diff-filter=d/.test(um),
  'ult_mig_critica: até 40 commits da main, classificador puro, cache por head da main na rodada')
const pur = readFileSync('scripts/merge/ultima-migration-critica.ts', 'utf8')
ok(/from '\.\/migracao-catalogo'/.test(pur) && /from '\.\/migracao-criticidade'/.test(pur)
  && pur.indexOf('soCatalogo(sql)') < pur.indexOf('migracaoCriticidade(sql'),
  'mesmos classificadores e mesma ordem da fila para a PR (soCatalogo → migracaoCriticidade)')

// ── 3. Cenários contra o gh simulado ──
if (!temFerramentas()) {
  console.log('… cenários pulados: jq ou git ausente')
} else {
  const crit = (n: number) => ({ n, labels: ['revisao-eng-chefe'], autorizada: true, migration: true,
    sqlMigration: `create or replace view public.v_${n} as select ${n} as x;` })
  const C1 = { arquivo: '20261008150015_c1.sql', sql: SQL_CRIT }
  const A1 = { arquivo: '20261008150025_a1.sql', sql: SQL_CATALOGO }
  const A2 = { arquivo: '20261008150035_a2.sql', sql: SQL_ADITIVA }

  // (a) main = base, C1, A1, A2; @pos VERDE no C1; o @pos do A1/A2 em andamento.
  comFilaSimulada((rodar) => {
    let x = rodar([crit(1)], false, 5000, {}, { status: 'in_progress', verdeEm: 1 })
    ok(merges(x.escritas).join() === '1' && /régua = última migration CRÍTICA/.test(x.log),
      '(a) C1 com @pos verde + aditivas A1/A2 depois + @pos novo EM ANDAMENTO → a próxima crítica é LIBERADA (#8285 × #8313)')
    x = rodar([crit(1)], false, 5000, {}, { status: 'queued', verdeEm: 1 })
    ok(merges(x.escritas).join() === '1', '(a\') idem com o @pos novo ainda na fila (queued) → LIBERADA')
    x = rodar([crit(1)], false, 5000, {}, { conclusion: 'cancelled', verdeEm: 1 })
    ok(merges(x.escritas).join() === '1' && !x.escritas.some((l) => /\/rerun/.test(l)),
      '(a\'\') último @pos CANCELADO, verde no C1 → LIBERADA sem re-rodar')
    x = rodar([crit(1)], false, 5000, { FILA_ULT_MIG_LIMITE: '0' }, { status: 'in_progress', verdeEm: 1 })
    ok(merges(x.escritas).length === 0 && /aguardando a main: @pos-migration da main em andamento \(2\)/.test(x.log),
      '(a\'\'\') sem resposta do classificador (limite 0) → régua antiga (última migration qualquer) → ESPERA (fail-closed; é o bug de 22:47Z)')
    x = rodar([{ n: 1, migration: true }, { n: 2 }], false, 5000, {}, { status: 'in_progress', verdeEm: 0 })
    ok(merges(x.escritas).includes(1), 'via rápida (aditiva) segue sem esperar o @pos (inalterado)')
  }, { mainMigs: [C1, A1, A2] })

  // (b) a última migration é crítica e o único @pos verde é anterior a ela
  comFilaSimulada((rodar) => {
    let x = rodar([crit(1)], false, 5000, {}, { status: 'in_progress', verdeEm: 1 })
    ok(merges(x.escritas).length === 0 && /aguardando a main: @pos-migration da main em andamento \(2\)/.test(x.log),
      '(b) main = A1, C1 (última é crítica), verde só no A1 → ESPERA')
    x = rodar([crit(1)], false, 5000, {}, { conclusion: 'cancelled', verdeEm: 1 })
    ok(merges(x.escritas).length === 0, '(b\') idem com o último @pos cancelado → ESPERA')
  }, { mainMigs: [A1, C1] })
  comFilaSimulada((rodar) => {
    const x = rodar([crit(1)], false, 5000, {}, { status: 'in_progress', verdeEm: 2 })
    ok(merges(x.escritas).length === 0, '(b\'\') main = C1, A1, C2 (crítica nova depois da aditiva), verde no A1 → ESPERA')
  }, { mainMigs: [C1, A1, { arquivo: '20261008150045_c2.sql', sql: SQL_CRIT2 }] })

  // (c) commit com migration vazia/ilegível entre a crítica julgada e a aditiva → conta como crítica
  comFilaSimulada((rodar) => {
    const x = rodar([crit(1)], false, 5000, {}, { status: 'in_progress', verdeEm: 1 })
    ok(merges(x.escritas).length === 0, '(c) main = C1 (verde), migration VAZIA, A1 → a vazia conta como crítica → ESPERA')
  }, { mainMigs: [C1, { arquivo: '20261008150020_vazia.sql', sql: '' }, A1] })
  comFilaSimulada((rodar) => {
    const x = rodar([crit(1)], false, 5000, {}, { status: 'in_progress', verdeEm: 1 })
    ok(merges(x.escritas).length === 0, '(c\') idem com migration só de espaços/comentário-zero → ESPERA')
  }, { mainMigs: [C1, { arquivo: '20261008150020_branca.sql', sql: '  \n\n' }, A1] })

  // (d) vermelho continua segurando
  comFilaSimulada((rodar) => {
    let x = rodar([crit(1)], false, 5000, {}, { conclusion: 'failure', specs: ['e2e/jornadas/aceitacao/x.spec.ts'], verdeEm: 1 })
    ok(merges(x.escritas).length === 0 && /VERMELHO/.test(x.log), '(d) @pos da main VERMELHO (do commit da aditiva) → ESPERA, mesmo com verde no C1')
    x = rodar([crit(1)], true, 5000, {}, { status: 'in_progress', verdeEm: 1 })
    ok(merges(x.escritas).length === 0 && /deploy-migrations da main em andamento/.test(x.log),
      '(d\') deploy-migrations da main em andamento segura TODAS as migrations (inalterado)')
  }, { mainMigs: [C1, A1] })
}

if (falhas) { console.error(`\ncheck-fila-inanicao-aditiva: ${falhas} falha(s)`); process.exit(1) }
console.log('\naditiva com migration não reinicia a espera da crítica (inanição 2 resolvida): ok')
