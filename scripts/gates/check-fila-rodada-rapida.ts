// Gate (FRENTE B — Eng. Chefe 744cc3b6/21d225c9: "rodada da fila < 1 min"). Medido no run 48378498304 (09/12 18:52Z):
// 454 s de varredura para 114 PRs; 107 delas gastaram ~3,8 s cada só para concluir "espera o @pos da crítica anterior"
// (arquivos, SQL, 3 classificadores via npx, patch-id, comentários — tudo de novo a cada rodada). Prova, com o
// fila-merge.sh DE VERDADE contra o gh simulado:
//  1. cache ENTRE rodadas: a 2ª rodada não baixa de novo arquivos nem SQL das PRs cujo head SHA, etiquetas e comentários não
//     mudaram; comentário novo (ou etiqueta, ou commit) recalcula;
//  2. revisada SEM nenhum sinal de autorização sai antes de baixar arquivos/SQL, com o MESMO aviso de sempre;
//  3. PR parada há > 14 dias (sem commit do autor nem comentário fora da fila) volta para RASCUNHO com aviso reversível e
//     sai da varredura; o merge da main feito pela fila e os avisos da fila NÃO contam como atividade; conserto-main fica;
//  4. leituras do estado da main (deploy/@pos) uma vez por rodada, não uma por PR.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SCRIPT_FILA, comFilaSimulada, comentariosEm, merges, temFerramentas } from '../merge/fila-simulada'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

const sh = readFileSync(SCRIPT_FILA, 'utf8')
ok(/api_rodada "repos\/\$REPO\/actions\/workflows\/deploy-migrations\.yml\/runs\?branch=main&per_page=1"/.test(sh)
  && /api_rodada "repos\/\$REPO\/actions\/workflows\/aceitacao-pos-migration\.yml\/runs\?branch=main&per_page=1"/.test(sh),
  'estado da main (deploy/@pos) lido 1× por rodada (api_rodada), não 1× por PR')
ok(/cache_ler "arq-\$sha"/.test(sh) && /cls_chave="cls-\$sha-/.test(sh), 'cache entre rodadas: arquivos e classificação por head SHA')
ok(/find "\$CACHE" -type f -mtime/.test(sh), 'cache entre rodadas é podado (não cresce sem fim)')
const wf = readFileSync('.github/workflows/fila-merge.yml', 'utf8')
ok(/actions\/cache\/restore@v4[\s\S]*path: \/tmp\/fila-cache[\s\S]*FILA_CACHE_DIR: \/tmp\/fila-cache[\s\S]*actions\/cache\/save@v4[\s\S]*path: \/tmp\/fila-cache/.test(wf),
  'fila-merge.yml: restaura o cache antes da rodada e salva depois (FILA_CACHE_DIR)')

if (!temFerramentas()) {
  console.log('… cenários pulados: jq ou git ausente')
} else {
  const cacheDir = mkdtempSync(join(tmpdir(), 'fila-cache-gate-'))
  try {
    comFilaSimulada((rodar) => {
      const pos = { conclusion: 'failure' as const, specs: ['e2e/jornadas/aceitacao/x.spec.ts'], headPr: 9 }
      const crit = (n: number, extra: string[] = []) => ({ n, labels: ['revisao-eng-chefe'], autorizada: true, migration: true,
        sqlMigration: `create or replace view public.v_${n} as select ${n} as x;`, comentarios: extra })
      const lidos = (c: string[], re: RegExp) => c.filter((l) => l.startsWith('GET ') && re.test(l)).length
      const env = { FILA_CACHE_DIR: cacheDir }
      // 1) cache entre rodadas — @pos vermelho: as 3 críticas esperam; 1ª rodada calcula, 2ª lê do cache
      let x = rodar([crit(1), crit(2), crit(3)], false, 5000, env, pos)
      const arq1 = lidos(x.chamadas, /pulls\/[123]\/files/), sql1 = lidos(x.chamadas, /contents\/supabase\/migrations/)
      ok(merges(x.escritas).length === 0 && arq1 >= 3 && sql1 >= 3, `rodada 1: calcula (arquivos lidos ${arq1}, SQL lido ${sql1}) e as críticas esperam o @pos`)
      x = rodar([crit(1), crit(2), crit(3)], false, 5000, env, pos)
      const arq2 = lidos(x.chamadas, /pulls\/[123]\/files/), sql2 = lidos(x.chamadas, /contents\/supabase\/migrations/)
      ok(merges(x.escritas).length === 0 && arq2 === 0 && sql2 === 0 && (x.log.match(/classificação da migration em cache/g) ?? []).length === 3,
        `rodada 2: 0 arquivos e 0 SQL relidos (era ${arq1}/${sql1}); as 3 saem do cache com a MESMA decisão (esperam o @pos)`)
      x = rodar([crit(1, ['comentário novo do revisor']), crit(2), crit(3)], false, 5000, env, pos)
      ok(lidos(x.chamadas, /contents\/supabase\/migrations/) >= 1 && (x.log.match(/classificação da migration em cache/g) ?? []).length === 2,
        'comentário novo na #1 muda a chave: ela recalcula; as outras 2 seguem do cache')
      x = rodar([crit(1), crit(2), crit(3)], false, 5000, {}, pos)
      ok(!/em cache/.test(x.log), 'sem FILA_CACHE_DIR (gates/local): cache desligado, tudo calculado como antes')

      // 2) revisada sem nenhuma autorização: sai antes de baixar arquivos/SQL, com o aviso de sempre
      x = rodar([{ n: 1, labels: ['revisao-eng-chefe'], migration: true }])
      ok(lidos(x.chamadas, /pulls\/1\/files/) === 0 && lidos(x.chamadas, /contents\//) === 0
        && comentariosEm(x.escritas, 1).some((l) => /sem a autorização do revisor nem OK de sócio/.test(l)),
        'revisada sem autorização: 0 arquivos/SQL lidos e o MESMO aviso "sem a autorização do revisor nem OK de sócio"')
      x = rodar([{ n: 1, labels: ['revisao-eng-chefe'], autorizada: true }])
      ok(merges(x.escritas).join() === '1', 'revisada COM MERGE AUTORIZADO segue o caminho normal e publica')
      x = rodar([{ n: 1, labels: ['revisao-eng-chefe', 'hub'] }])
      ok(!comentariosEm(x.escritas, 1).some((l) => /sem a autorização do revisor/.test(l)), 'hub (via expressa) não sai pela regra da revisada sem autorização')

      // 3) inatividade > 14 dias → rascunho (FILA_AGORA_EPOCH do simulador = 25/10; PRs criadas em 07/10)
      const on = { FILA_INATIVA_DIAS: '14' }
      x = rodar([{ n: 1 }, { n: 2, ativoEm: '2026-10-20T10:00:00Z' }, { n: 3, labels: ['conserto-main'] }], false, 5000, on)
      const drafts = x.chamadas.filter((l) => /graphql/.test(l) && /convertPullRequestToDraft/.test(l))
      ok(drafts.length === 1 && /PR_1/.test(drafts[0]), 'PR sem commit do autor desde 07/10 (o merge da main de 24/10 feito pela fila não conta) → RASCUNHO')
      ok(comentariosEm(x.escritas, 1).some((l) => /voltou para rascunho por inatividade/.test(l)) && x.escritas.join('\n').includes('Marque Ready for review para voltar à fila'),
        'aviso reversível na PR ("marque Ready for review para voltar à fila")')
      ok(!merges(x.escritas).includes(1) && merges(x.escritas).includes(2), 'a PR que virou rascunho sai da varredura; a ativa (commit de 20/10) segue e publica')
      ok(!drafts.some((l) => /PR_3/.test(l)), 'conserto-main nunca vira rascunho por inatividade')
      x = rodar([{ n: 1 }, { n: 2 }], false, 5000, { ...on, FILA_INATIVA_MAX: '1' })
      ok(x.chamadas.filter((l) => /convertPullRequestToDraft/.test(l)).length === 1, 'no máximo FILA_INATIVA_MAX conferidas por rodada (custo limitado)')
      x = rodar([{ n: 1 }], false, 5000, {})
      ok(!x.chamadas.some((l) => /convertPullRequestToDraft/.test(l)), 'FILA_INATIVA_DIAS=0 desliga (padrão do simulador para os outros gates)')

      // 4) estado da main lido 1× por rodada
      x = rodar([crit(1), crit(2), crit(3)], false, 5000, {}, pos)
      ok(lidos(x.chamadas, /deploy-migrations\.yml\/runs\?branch=main&per_page=1$/) <= 1 && lidos(x.chamadas, /aceitacao-pos-migration\.yml\/runs\?branch=main&per_page=1$/) <= 1,
        'deploy e @pos da main lidos no máximo 1× na rodada (3 PRs com migration)')
    })
  } finally { rmSync(cacheDir, { recursive: true, force: true }) }
}

if (falhas) { console.error(`\ncheck-fila-rodada-rapida: ${falhas} falha(s)`); process.exit(1) }
console.log('\nFrente B (rodada rápida: cache entre rodadas + saída cedo da revisada sem autorização + rascunho por inatividade): ok')
