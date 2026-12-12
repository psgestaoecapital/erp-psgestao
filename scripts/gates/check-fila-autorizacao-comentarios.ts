// Gate (conserto 09/12): a #7593 foi recusada pela fila às 20:27Z com "PR sensível sem a autorização do revisor" logo
// depois da #8302, embora o MERGE AUTORIZADO de 04/12 (patch-id certo) estivesse na PR. Causa: a saída cedo da revisada
// fazia `comentarios | jq | grep -qE` sob `set -o pipefail`; o grep -q sai no 1º acerto, o jq leva SIGPIPE ao escrever o
// resto (a autorização era o 3º de 23 comentários, com ~4,7 KB de 1ªs linhas) e o pipeline "falha" — o ACERTO virava
// "sem autorização". Além disso, `comentarios()` gravava o cache da rodada mesmo quando a leitura da API falhava.
// Prova, com o fila-merge.sh DE VERDADE contra o gh simulado:
//  1. autorização no MEIO de uma lista longa de comentários → a PR publica (antes: recusada quase sempre);
//  2. leitura dos comentários falhando → a PR fica para a próxima rodada, SEM o aviso falso de "sem autorização";
//  3. revisada sem autorização continua saindo cedo com o aviso de sempre;
//  4. estático: nenhum `comentarios ... | grep -q` no script e a leitura que falha não vira cache.
import { readFileSync } from 'node:fs'
import { SCRIPT_FILA, comFilaSimulada, comentariosEm, merges, temFerramentas } from '../merge/fila-simulada'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

const sh = readFileSync(SCRIPT_FILA, 'utf8')
const codigo = sh.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n')
ok(!/comentarios "\$[a-z]+"[^\n]*\|\s*grep -q/.test(codigo), 'nenhum `comentarios … | grep -q` (SIGPIPE + pipefail transforma o acerto em erro)')
ok(!/api "repos\/\$REPO\/issues\/\$1\/comments"[^\n]*> "\$TMPF\/c-\$1"\s*$/m.test(codigo)
  && /> "\$TMPF\/c-\$1\.tmp"; then\s*\n\s*mv "\$TMPF\/c-\$1\.tmp" "\$TMPF\/c-\$1"/.test(codigo),
  'comentarios_baixar: baixa em .tmp e só move no sucesso (leitura que falha não vira cache vazio da rodada)')
ok(/sinal_aut=\$\(sinal_autorizacao "\$n"\)/.test(codigo) && /"\$sinal_aut" = erro/.test(codigo),
  'saída cedo da revisada usa sinal_autorizacao (sim/nao/erro) e não conclui "sem autorização" no erro')

if (!temFerramentas()) {
  console.log('… cenários pulados: jq ou git ausente')
} else {
  comFilaSimulada((rodar) => {
    const longos = Array.from({ length: 200 }, (_, i) =>
      `🔢 **Fila de merge:** aviso ${i} ${'x'.repeat(120)}\n<!-- fila:x${i} -->`)
    const vc = `[vc]: #${'A'.repeat(780)}`
    let x = rodar([{ n: 1, labels: ['revisao-eng-chefe'], autorizada: true, comentarios: [vc, '🚫 **Fila de merge:** aviso antigo'], comentariosDepois: longos }])
    ok(merges(x.escritas).join() === '1' && !comentariosEm(x.escritas, 1).some((l) => /sem a autorização do revisor/.test(l)),
      'autorização no meio de 200 comentários longos: publica, sem o aviso falso (caso #7593)')
    x = rodar([{ n: 1, labels: ['revisao-eng-chefe'], autorizada: true, comentariosFalham: true }])
    ok(merges(x.escritas).length === 0 && comentariosEm(x.escritas, 1).length === 0 && /#1: comentários ilegíveis nesta rodada/.test(x.log),
      'comentários ilegíveis (API): não publica, não posta "sem autorização" — fica para a próxima rodada')
    x = rodar([{ n: 1, labels: ['revisao-eng-chefe'], comentariosDepois: longos }])
    ok(merges(x.escritas).length === 0 && comentariosEm(x.escritas, 1).some((l) => /sem a autorização do revisor nem OK de sócio/.test(l)),
      'revisada SEM autorização (lista longa): continua saindo com o aviso de sempre')
  })
}

if (falhas) { console.error(`\n${falhas} falha(s) — check-fila-autorizacao-comentarios`); process.exit(1) }
console.log('\ncheck-fila-autorizacao-comentarios: ok')
