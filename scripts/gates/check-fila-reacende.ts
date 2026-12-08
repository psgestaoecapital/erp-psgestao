// Gate (ITEM 2, CEO 02/12) — a fila REACENDE o CI que não disparou. Um `git push` de sessão não gera o evento
// `pull_request`, então build-pr/check-migrations podem nunca rodar e a PR fica presa em "ainda não rodou". A fila faz
// close+reopen pela API (evento do PAT reacende os dois workflows — ambos rodam em `reopened`), com guardas que impedem
// loop e nunca deixam a PR fechada. Este gate prova, lendo o fila-merge.sh, que cada guarda está no lugar.
import { readFileSync } from 'node:fs'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }

const sh = readFileSync('scripts/merge/fila-merge.sh', 'utf8')
const fn = sh.slice(sh.indexOf('reacender_ci_parado() {'), sh.indexOf('\ngit fetch -q origin main'))
ok(fn.length > 0 && /reacender_ci_parado\(\)\s*{/.test(sh), 'existe a função reacender_ci_parado')

// 1× por SHA PERSISTENTE entre rodadas: a marca é um comentário na PR (não $TMPF, que é recriado a cada rodada → evita loop)
ok(/comentarios "\$n" \| grep -qF "<!-- fila:reacende-\$sha -->"/.test(fn),
  '1× por SHA: guarda persistente pela marca de comentário <!-- fila:reacende-$sha --> (não $TMPF efêmero)')
ok(/<!-- fila:reacende-\$sha -->/.test(fn.slice(fn.indexOf('comentar "$n"'))),
  'o comentário postado leva a MESMA marca reacende-$sha (fecha o ciclo: a próxima rodada vê e não repete)')

// teto por rodada
ok(/REACENDE_MAX=\$\{REACENDE_MAX:-3\}/.test(sh) && /\[ "\$reacendidos" -lt "\$REACENDE_MAX" \]/.test(fn),
  'teto REACENDE_MAX=3 por rodada (reacendidos < REACENDE_MAX)')
ok(/reacendidos=\$\(\(reacendidos \+ 1\)\)/.test(fn), 'conta cada reacende da rodada (reacendidos++)')

// idade mínima: só reacende depois de 20 min (dá tempo de o CI disparar sozinho)
ok(/REACENDE_IDADE_MIN=\$\{REACENDE_IDADE_MIN:-20\}/.test(sh)
  && /idade_s" -lt \$\(\(REACENDE_IDADE_MIN \* 60\)\)/.test(fn),
  'idade >= REACENDE_IDADE_MIN (20) min do head antes de reacender')
ok(/\.commit\.committer\.date/.test(fn), 'a idade vem da data do commit de cabeça (API)')

// close + reopen, com retry, NUNCA deixa a PR fechada
ok(/-X PATCH "repos\/\$REPO\/pulls\/\$n" -f state=closed/.test(fn), 'fecha a PR (state=closed) para reacender')
ok(/for tent in 1 2 3 4; do api -X PATCH "repos\/\$REPO\/pulls\/\$n" -f state=open/.test(fn),
  'REABRE a PR (state=open) com retry (nunca deixa fechada)')
ok(/::error::.*FECHEI mas N[ÃA]O consegui REABRIR/i.test(fn) && /intervenção humana/.test(fn),
  'se o reopen falhar: erro alto + pedido de intervenção (não repete em silêncio)')
// a ordem importa: só marca/conta DEPOIS de confirmar o reopen
ok(fn.indexOf('ok=1') < fn.indexOf('reacendidos=$((reacendidos + 1))')
  && fn.indexOf('reacendidos=$((reacendidos + 1))') < fn.lastIndexOf('<!-- fila:reacende-$sha -->'),
  'só conta e marca DEPOIS de confirmar o reopen (ok=1 → reacendidos++ → comentário com marca)')

// fiação: só o caso build-pr-ausente chama o reacende (so_docs não chega aqui: estado_checks devolve ok antes)
const laco = sh.slice(sh.indexOf('for n in $fila; do'))
ok(/\[ "\$\{c#esperar:\}" = 'compilação \(build-pr\) ainda não rodou' \]; then reacender_ci_parado "\$n" "\$sha" \|\| true/.test(laco),
  'o reacende é chamado só no caso "build-pr ainda não rodou", com || true (nunca derruba a rodada sob set -e)')
ok(/\[ "\$so_docs" = 1 \] && \{ echo ok; return; \}/.test(sh),
  'so_docs devolve ok antes do build-pr (PR só de .md/docs/.github nunca é reacendida)')

// os dois workflows reacendidos de fato rodam em `reopened`
const build = readFileSync('.github/workflows/build-pr.yml', 'utf8')
ok(/types:\s*\[[^\]]*reopened[^\]]*\]/.test(build), 'build-pr.yml roda em `reopened` (o close+reopen reacende de verdade)')
const cm = readFileSync('.github/workflows/check-migrations.yml', 'utf8')
ok(/pull_request:/.test(cm) && !/types:/.test(cm.slice(cm.indexOf('pull_request:'), cm.indexOf('pull_request:') + 80)),
  'check-migrations.yml roda em pull_request sem filtro de types (inclui reopened)')

if (falhas) { console.error(`\ncheck-fila-reacende: ${falhas} falha(s)`); process.exit(1) }
console.log('\nFila reacende o CI parado: ok')
