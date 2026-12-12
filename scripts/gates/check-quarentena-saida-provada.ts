#!/usr/bin/env tsx
// Gate (RD-109, Eng. Chefe 12/12/2026) — SAÍDA da quarentena só COM PROVA de 3 @pos-migration da main VERDES CONSECUTIVOS.
// Origem: a #8911 removeu pauta-p2.spec.ts de e2e/quarentena.ts afirmando o conserto SEM prova; o spec voltou a flakar
// (:85) e re-derrubou o portão @pos da main (re-quarentena #8966; lição licao_esteira 12/12). "Toda [LIÇÃO ESTEIRA]
// nasce junto com o gate que impede a repetição" — este é o gate.
//
// Duas partes:
//  (A) INVARIANTE ESTÁTICO do ledger QUARENTENA_RESOLVIDA + lógica da prova (fixtures) — sempre roda (inclusive na suíte
//      `gates` da main): toda entrada tem >=3 provas distintas, data e autor, e nenhum spec está em QUARENTENA e
//      QUARENTENA_RESOLVIDA ao mesmo tempo.
//  (B) COMPARAÇÃO COM A MAIN (na PR, dentro do build-pr: origin/main = HEAD^1): todo spec REMOVIDO de QUARENTENA nesta
//      mudança precisa de uma entrada em QUARENTENA_RESOLVIDA com prova válida. Sem git/base (fora de PR, ou na main
//      onde base == HEAD) → nada removido → só a parte A. Sem rede.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import {
  QUARENTENA_RESOLVIDA, MIN_VERDES_SAIDA, provaSaidaOk, specsResolvidos,
  specsEmQuarentena, specsQuarentenaDoTexto,
} from '../../e2e/quarentena'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }
const git = (...a: string[]) => execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()

// ── (A) lógica da prova (fixtures) ──
ok(!provaSaidaOk([]), 'prova vazia não basta para sair')
ok(!provaSaidaOk([1]), '1 run verde não basta')
ok(!provaSaidaOk([1, 2]), '2 runs verdes não bastam (precisa 3)')
ok(!provaSaidaOk([7, 7, 7]), '3 runs IGUAIS não são 3 consecutivos distintos')
ok(!provaSaidaOk([1, 2, -3]), 'run id inválido (<=0) não conta')
ok(!provaSaidaOk('nada' as unknown), 'prova não-lista é inválida')
ok(provaSaidaOk([101, 102, 103]), '3 runs verdes DISTINTOS = saída provada')
ok(provaSaidaOk([1, 2, 3, 4]), 'mais de 3 também vale')
ok(MIN_VERDES_SAIDA === 3, 'o mínimo de verdes para sair é 3 (ordem do Eng. Chefe)')

// ── (A) invariante do ledger vivo ──
const emQuar = new Set(specsEmQuarentena())
for (const r of QUARENTENA_RESOLVIDA) {
  ok(provaSaidaOk(r.provas), `resolvida com >=${MIN_VERDES_SAIDA} provas distintas: ${r.spec}`)
  ok(typeof r.resolvido_em === 'string' && r.resolvido_em.length >= 10, `resolvida com data (resolvido_em): ${r.spec}`)
  ok(typeof r.por === 'string' && r.por.length > 0, `resolvida com autor (por): ${r.spec}`)
  ok(!emQuar.has(r.spec), `spec não está em QUARENTENA e QUARENTENA_RESOLVIDA ao mesmo tempo: ${r.spec}`)
}

// parser do texto bate com a lista viva (prova que a comparação com a main lê os mesmos specs que specsEmQuarentena)
{
  const txt = readFileSync('e2e/quarentena.ts', 'utf8')
  const doTexto = new Set(specsQuarentenaDoTexto(txt))
  const vivos = specsEmQuarentena()
  ok(doTexto.size === vivos.length && vivos.every((s) => doTexto.has(s)),
    'parser do texto == specsEmQuarentena() (QUARENTENA atual)')
}

// ── (B) comparação com a main (só na PR; base = origin/main via HEAD^1 no build-pr) ──
function baseTexto(): string | null {
  for (const ref of ['origin/main', 'main']) {
    try {
      const base = git('merge-base', 'HEAD', ref)
      if (base) return git('show', `${base}:e2e/quarentena.ts`)
    } catch { /* tenta a próxima ref */ }
  }
  return null
}
const txtBase = baseTexto()
if (txtBase === null) {
  console.log('· aviso: sem merge-base com a main (checkout raso / fora de PR) — comparação de remoção não rodou nesta execução')
} else {
  const base = new Set(specsQuarentenaDoTexto(txtBase))
  const atual = new Set(specsEmQuarentena())
  const removidos = [...base].filter((s) => !atual.has(s))
  const resolvidos = new Set(specsResolvidos())
  if (!removidos.length) {
    console.log('· nenhum spec saiu da quarentena nesta mudança')
  } else {
    for (const spec of removidos) {
      const r = QUARENTENA_RESOLVIDA.find((x) => x.spec === spec)
      if (resolvidos.has(spec) && r && provaSaidaOk(r.provas)) {
        console.log(`✓ saída provada (${new Set(r.provas).size} @pos verdes): ${spec}`)
      } else {
        falhas++
        console.error(`✗ ${spec} saiu da QUARENTENA sem prova de ${MIN_VERDES_SAIDA} @pos-migration da main verdes consecutivos — adicione a entrada em QUARENTENA_RESOLVIDA (provas: [runId,runId,runId] distintos, resolvido_em, por) ANTES de remover (RD-109)`)
      }
    }
  }
}

if (falhas) {
  console.error(`\n${falhas} falha(s) — saída de quarentena sem prova (RD-109). Remover um spec de e2e/quarentena.ts exige prova de ${MIN_VERDES_SAIDA} @pos-migration da main verdes consecutivos registrada em QUARENTENA_RESOLVIDA.`)
  process.exit(1)
}
console.log(`✓ RD-109: toda saída de quarentena tem prova de ${MIN_VERDES_SAIDA} @pos verdes consecutivos`)
