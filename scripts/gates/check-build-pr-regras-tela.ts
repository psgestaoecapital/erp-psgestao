// Gate (CEO 09/12 23:33, "Liga"): as regras rápidas de tela rodam NA PR, antes do merge, dentro do build-pr.
// Origem: desde 22/10 a suíte `gates` roda só na main (pós-merge, informativa). A #8333 publicou 2 campos sem "?" e a
// main ficou vermelha ~1h10 (conserto #8345). Agora o build-pr (check que a fila já exige) roda RD-95 (campo novo/alterado
// sem "?") e RD-100 (nome de terceiro em texto visível), sem runner novo. Este gate garante que o passo continua lá,
// antes do `next build`, comparando com a base certa (commit de merge, fetch-depth 2) e fail-closed. Sem rede.
import { readFileSync, existsSync } from 'node:fs'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }
const s = readFileSync('.github/workflows/build-pr.yml', 'utf8')
const semComentario = s.replace(/^\s*#[^\n]*\n/gm, '')

ok(/actions\/checkout@v4\n\s+with:\n\s+fetch-depth: 2/.test(semComentario), 'build-pr.yml: checkout com fetch-depth 2 (commit de merge + os dois pais)')
const iPasso = semComentario.indexOf('name: Regras rápidas de tela')
const iBuild = semComentario.indexOf('name: next build')
ok(iPasso > 0 && iBuild > iPasso, 'build-pr.yml: passo "Regras rápidas de tela" existe e vem ANTES do next build')
const passo = iPasso > 0 ? semComentario.slice(iPasso, iBuild > iPasso ? iBuild : undefined) : ''
ok(/scripts\/gates\/check-ajuda-campo-telas-alteradas\.ts/.test(passo), 'passo roda o RD-95 (check-ajuda-campo-telas-alteradas)')
ok(/scripts\/gates\/check-sem-nome-de-terceiros-ui\.ts/.test(passo), 'passo roda o RD-100 (check-sem-nome-de-terceiros-ui)')
ok(/scripts\/gates\/check-ajuda-chave-formato\.ts/.test(passo), 'passo roda o formato da chave de ajuda (check-ajuda-chave-formato)')
ok(/scripts\/gates\/check-quarentena-saida-provada\.ts/.test(passo), 'passo roda o RD-109 (saída de quarentena só com prova de 3 @pos verdes)')
ok(/git update-ref refs\/remotes\/origin\/main 'HEAD\^1'/.test(passo), 'passo usa a main do commit de merge (HEAD^1) como base')
ok(/HEAD\^2/.test(passo) && /exit 1/.test(passo), 'passo é fail-closed sem commit de merge')
ok(/não rodou/.test(passo), 'passo reprova se o RD-95 avisar que não conseguiu comparar com a base')
ok(!/continue-on-error/.test(passo), 'passo bloqueia (sem continue-on-error)')
for (const f of ['scripts/gates/check-ajuda-campo-telas-alteradas.ts', 'scripts/gates/check-sem-nome-de-terceiros-ui.ts', 'scripts/gates/check-ajuda-chave-formato.ts', 'scripts/gates/check-quarentena-saida-provada.ts'])
  ok(existsSync(f), `${f} existe`)
// a fila trata "build-pr" vermelho como bloqueio (não pode virar informativo)
const fila = readFileSync('scripts/merge/fila-merge.sh', 'utf8')
ok(!/ACEITACAO_INFORMATIVA='[^']*build-pr/.test(fila) && /\$1 == "build-pr" && \$3 == "success"/.test(fila), 'fila-merge.sh: build-pr segue obrigatório (não informativo)')

if (falhas) { console.error(`\n${falhas} falha(s) — as regras rápidas de tela saíram do build-pr`); process.exit(1) }
console.log('✓ regras rápidas de tela (RD-95/RD-100) rodam na PR, dentro do build-pr')
