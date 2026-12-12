// Gate (Eng. Chefe 12/12/2026, main vermelha 14:51 — RD-109: toda main vermelha vira prevenção permanente).
//
// Incidente: a #8496 foi publicada pela fila como "lote de migrations 2/6" com a versão 20261214102445, que a #8913 já
// usava na main desde 13:12. O deploy-migrations falhou duas vezes ("versão em 2 arquivos") até a #8947 renomear.
// Causa: no fila-merge.sh, a RÉGUA DE VERSÃO (árvore da main → detectar_renumeracao → renumerar_migrations) morava
// dentro do bloco `if com_migration && corrige_deploy=0 && lote_mig_n = 0`, então a 2ª, 3ª… migration do mesmo lote
// pulava a régua. Conserto: só a ESPERA pela main (estado_main) fica restrita à 1ª do lote; a régua roda para toda PR
// com migration.
//
// Este gate lê o fila-merge.sh e prova, de forma estática, que a régua está num bloco sem a condição de lote.
import { readFileSync } from 'node:fs'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

const linhas = readFileSync('scripts/merge/fila-merge.sh', 'utf8').split('\n')
const iTree = linhas.findIndex((l) => l.includes('main_tree=$(api "repos/$REPO/git/trees/main:supabase/migrations")'))
ok(iTree > 0, 'a régua lê a árvore da main (main_tree) no laço de merge')

// Sobe a partir da régua até o `if` que a envolve (o primeiro `if` com indentação menor que a da linha da régua).
const indent = (l: string) => l.length - l.trimStart().length
let iIf = -1
for (let i = iTree - 1; i >= 0; i--) {
  const l = linhas[i]
  if (l.trim().startsWith('if ') && indent(l) < indent(linhas[iTree])) { iIf = i; break }
}
ok(iIf > 0, 'achei o if que envolve a régua de versão')
const cab = iIf > 0 ? linhas[iIf] : ''
ok(cab.includes('"$com_migration" = 1') && cab.includes('"$corrige_deploy" = 0'),
  `o bloco da régua exige migration e fora do conserto do deploy (achado: ${cab.trim()})`)
ok(!cab.includes('lote_mig_n'), 'o bloco da régua NÃO depende de lote_mig_n (vale também para a 2ª+ migration do lote)')

// A detecção e a renumeração continuam dentro do mesmo bloco da régua.
const resto = linhas.slice(iTree, iTree + 40).join('\n')
ok(/baixas=\$\(detectar_renumeracao "\$ult_main" "\$main_versoes"/.test(resto), 'a régua chama detectar_renumeracao logo depois de ler a árvore')
ok(/renumerar_migrations "\$n"/.test(resto), 'a régua renumera (ou recusa) antes do merge')

// A espera pela main (estado_main) continua restrita à 1ª migration do lote.
const iEstado = linhas.findIndex((l) => l.includes('m=$(estado_main "$mig_via")'))
let iIfEstado = -1
for (let i = iEstado - 1; i >= 0; i--) {
  const l = linhas[i]
  if (l.trim().startsWith('if ') && indent(l) < indent(linhas[iEstado])) { iIfEstado = i; break }
}
ok(iIfEstado > 0 && linhas[iIfEstado].includes('"$lote_mig_n" = 0'), 'a espera pela main (estado_main) segue só para a 1ª migration do lote')
ok(iIfEstado < iIf && iIf < iTree, 'a régua vem DEPOIS da espera, num bloco próprio')

if (falhas) { console.error(`\n🔴 check-fila-regua-versao-lote: ${falhas} falha(s)`); process.exit(1) }
console.log('\n✅ check-fila-regua-versao-lote: régua de versão vale para toda migration do lote')
