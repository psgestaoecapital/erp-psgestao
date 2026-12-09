// Gate (FRENTE B — Eng. Chefe 744cc3b6/21d225c9: "rodada da fila < 1 min"). Medido no run 48378498304 (09/12 18:52Z):
// 454 s de varredura para 114 PRs; 107 delas gastaram ~3,8 s cada só para concluir "espera o @pos da crítica anterior"
// (arquivos, SQL, 3 classificadores via npx, patch-id, comentários — tudo de novo a cada rodada). Prova, com o
// fila-merge.sh DE VERDADE contra o gh simulado:
//  1. cache ENTRE rodadas: a 2ª rodada não baixa de novo arquivos nem SQL das PRs cujo head SHA, etiquetas e comentários não
//     mudaram; comentário novo (ou etiqueta, ou commit) recalcula;
//  2. revisada SEM nenhum sinal de autorização sai antes de baixar arquivos/SQL, com o MESMO aviso de sempre;
//  3. PR parada há > 14 dias NÃO vira rascunho (ajuste da #8302, opção b — mudar a PR de outro Code é decisão do CEO):
//     ela só ganha a saída antecipada barata — avaliada a fundo 1× a cada 30 min ou a cada EVENTO (mudança na PR ou no
//     estado da main: a autorizada que espera a vez publica assim que a main libera); legislação/conserto-main nunca saem;
//  4. leituras do estado da main (deploy/@pos) uma vez por rodada, não uma por PR;
//  5. a autorização em cache fica PRESA ao patch-id do comentário do revisor: outro patch-id → recalcula.
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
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
      // P0 COTA: FILA_FP_MAX_MIN=0 desliga a saída cedo da rodada idêntica (provada em check-fila-cota-rodada) — aqui se mede o cache por PR
      const env = { FILA_CACHE_DIR: cacheDir, FILA_FP_MAX_MIN: '0' }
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

      // 3) PR parada > 14 dias (FILA_AGORA_EPOCH do simulador = 25/10; PRs criadas em 07/10): NUNCA vira rascunho
      const paradaDir = mkdtempSync(join(tmpdir(), 'fila-parada-gate-'))
      try {
        const on = { FILA_INATIVA_DIAS: '14', FILA_CACHE_DIR: paradaDir, FILA_FP_MAX_MIN: '0' }
        const prs = [crit(1), { ...crit(2), ativoEm: '2026-10-20T10:00:00Z' }, { ...crit(3), titulo: 'fix(rh · NR-23): saídas de emergência' }]
        x = rodar(prs, false, 5000, on, pos)
        ok(!x.chamadas.some((l) => /convertPullRequestToDraft/.test(l)) && !x.escritas.join('\n').includes('rascunho'),
          'parada: NADA vira rascunho e nenhum aviso de rascunho é postado (mudar a PR de outro Code é decisão do CEO)')
        ok(/#1: parada desde 2026-10-07/.test(x.log) && !/#2: parada/.test(x.log) && !/#3: parada/.test(x.log),
          'parada detectada só na #1 (o merge da main de 24/10 e o aviso da fila não contam); a #2 está ativa; a #3 (NR-23) é legislação e nunca sai cedo')
        x = rodar(prs, false, 5000, on, pos)
        ok(/#1: parada .* pula as contas caras/.test(x.log) && lidos(x.chamadas, /pulls\/1\/files/) === 0,
          'rodada seguinte sem evento: a parada sai cedo (0 leituras de arquivos/SQL dela)')
        ok(!/#3: parada/.test(x.log), 'a legislação (NR-23) continua avaliada a fundo em toda rodada')
        x = rodar(prs, false, 5000, on, { conclusion: 'success' })
        ok(!/#1: parada .* pula/.test(x.log) && merges(x.escritas).includes(1),
          'EVENTO na main (o @pos liberou): a parada autorizada é avaliada na hora e PUBLICA — não espera os 30 min')
        // isola o prazo: volta ao mesmo estado da main (avalia a fundo por causa do evento), repete sem evento (sai cedo) e
        // depois só o relógio anda 31 min (avalia a fundo de novo)
        x = rodar(prs, false, 5000, on, pos)
        ok(!/#1: parada .* pula/.test(x.log), 'evento de novo (o @pos voltou a outro estado): avaliada a fundo')
        x = rodar(prs, false, 5000, on, pos)
        ok(/#1: parada .* pula/.test(x.log), 'mesmo estado e mesmo minuto: sai cedo')
        x = rodar(prs, false, 5000, { ...on, FILA_AGORA_EPOCH: String(Math.floor(Date.UTC(2026, 9, 25, 0, 31) / 1000)) }, pos)
        ok(!/#1: parada .* pula/.test(x.log), 'sem evento, mas passaram 31 min (> FILA_PARADA_REAVALIAR_MIN=30): avaliada a fundo de novo')
      } finally { rmSync(paradaDir, { recursive: true, force: true }) }

      // 5) autorização em cache presa ao patch-id do comentário
      const pinDir = mkdtempSync(join(tmpdir(), 'fila-pin-gate-'))
      try {
        const envPin = { FILA_CACHE_DIR: pinDir, FILA_FP_MAX_MIN: '0' }
        x = rodar([crit(1)], false, 5000, envPin, pos)
        const arqCls = readdirSync(pinDir).filter((f) => f.startsWith('cls-'))
        const conteudo = arqCls.length ? readFileSync(join(pinDir, arqCls[0]), 'utf8') : ''
        ok(arqCls.length === 1 && /^1 \d ok:[0-9a-f]{40}\s*$/.test(conteudo), `cache grava a autorização presa ao patch-id ("${conteudo.trim()}")`)
        if (arqCls.length) writeFileSync(join(pinDir, arqCls[0]), conteudo.replace(/ok:[0-9a-f]{40}/, `ok:${'d'.repeat(40)}`))
        x = rodar([crit(1)], false, 5000, envPin, pos)
        ok(!/#1: classificação da migration em cache/.test(x.log), 'patch-id do cache ≠ patch-id do comentário que autoriza → NÃO usa o cache, recalcula')
        x = rodar([crit(1)], false, 5000, envPin, pos)
        ok(/#1: classificação da migration em cache/.test(x.log), 'recalculado e regravado com o patch-id certo → volta a sair do cache')
      } finally { rmSync(pinDir, { recursive: true, force: true }) }

      // 4) estado da main lido 1× por rodada
      x = rodar([crit(1), crit(2), crit(3)], false, 5000, {}, pos)
      ok(lidos(x.chamadas, /deploy-migrations\.yml\/runs\?branch=main&per_page=1$/) <= 1 && lidos(x.chamadas, /aceitacao-pos-migration\.yml\/runs\?branch=main&per_page=1$/) <= 1,
        'deploy e @pos da main lidos no máximo 1× na rodada (3 PRs com migration)')
    })
  } finally { rmSync(cacheDir, { recursive: true, force: true }) }
}

if (falhas) { console.error(`\ncheck-fila-rodada-rapida: ${falhas} falha(s)`); process.exit(1) }
console.log('\nFrente B (rodada rápida: cache entre rodadas preso ao patch-id + saída cedo da revisada sem autorização e da PR parada, sem rascunho): ok')
