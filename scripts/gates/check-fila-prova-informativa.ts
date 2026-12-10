// Gate (Eng. Chefe 10/12, conserto-main): a PROVA DA MIGRATION (prova-migration-pr.yml, #8315) nasceu INFORMATIVA —
// "só vira OBRIGATÓRIO depois de 2 dias verdes (quem liga a proteção é o CEO)". A fila tratava o check "prova" como
// qualquer outro, e o vermelho dele (gpg, pooler, esquema restaurado incompleto) segurou ~28 PRs com migration na noite
// de 09→10/12. Prova, contra o `gh` simulado: prova vermelha NÃO segura a PR (padrão); com PROVA_BLOQUEIA=1 segura.
import { readFileSync } from 'node:fs'
import { SCRIPT_FILA, comFilaSimulada, merges, temFerramentas } from '../merge/fila-simulada'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }

const sh = readFileSync(SCRIPT_FILA, 'utf8')
ok(/\[ "\$\{PROVA_BLOQUEIA:-0\}" = 1 \] \|\| linhas=\$\(awk -F'\\t' '\$1 != "prova"'/.test(sh), 'fila-merge.sh: "prova" sai do cálculo salvo PROVA_BLOQUEIA=1')
const wf = readFileSync('.github/workflows/fila-merge.yml', 'utf8')
ok(/PROVA_BLOQUEIA: \$\{\{ vars\.PROVA_BLOQUEIA \|\| '0' \}\}/.test(wf), "fila-merge.yml: PROVA_BLOQUEIA vem da variável do repositório, padrão '0'")

if (!temFerramentas()) {
  console.log('… cenários pulados: jq ou git ausente neste ambiente (a parte estática continua valendo)')
} else {
  comFilaSimulada((rodar) => {
    const provaVermelha = { name: 'prova', status: 'completed', conclusion: 'failure', details_url: '' }
    const comum = () => ({ n: 7, labels: [] as string[], checksExtras: [provaVermelha] })
    let x = rodar([comum()], false, 5000, {}, {})
    ok(merges(x.escritas).includes(7), '1) prova vermelha (padrão, informativa): a PR publica')
    x = rodar([comum()], false, 5000, { PROVA_BLOQUEIA: '1' }, {})
    ok(!merges(x.escritas).includes(7) && /check vermelho: prova/.test(x.log), '2) PROVA_BLOQUEIA=1: a prova vermelha segura a PR')
    x = rodar([{ n: 8, labels: [] as string[], checksExtras: [{ name: 'build-pr', status: 'completed', conclusion: 'failure', details_url: '' }] }], false, 5000, {}, {})
    ok(!merges(x.escritas).includes(8), '3) outro check vermelho (build-pr) continua segurando a PR')
  })
}

if (falhas) { console.error(`\ncheck-fila-prova-informativa: ${falhas} falha(s)`); process.exit(1) }
console.log('\nFila — prova da migration informativa até o CEO ligar: ok')
