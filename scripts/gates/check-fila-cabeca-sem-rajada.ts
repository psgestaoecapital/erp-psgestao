// Gate (conserto-esteira, Eng. Chefe 09/12, item 3620b90e) — a fila só cria commit em PR da CABEÇA, nunca em massa.
//
// Incidente medido (run 48357005352 da "Fila de merge", 09/12 17:04–17:12Z): numa rodada só a fila RENUMEROU a migration
// de 22 PRs (cada uma um commit no ramo) e fez update-branch de mais 6 (mergeable=null = "o GitHub ainda calculando",
// tratado como "precisa atualizar") → 28 PRs sincronizadas = 112 runs de CI por PR de uma vez; nenhuma publicou e a
// fila/deploy ficaram QUEUED esperando runner. Regras provadas aqui contra o `gh` simulado (fila-merge.sh DE VERDADE):
//  1. update-branch e renumeração gastam a MESMA vaga; teto padrão 2 (ATUALIZA_NA_VEZ) e nunca acima do LOTE_MAX;
//  2. mergeable=null é relido antes de decidir; null persistente só atualiza dentro do teto;
//  3. PR da cabeça com checks RODANDO (qualquer via) ocupa vaga — a fila não cria commit em mais ninguém enquanto isso;
//  4. PR com migration que ainda vai esperar a main (deploy/@pos) NÃO é atualizada agora;
//  5. check cancelado pela concurrency ao lado de um run do MESMO check que completou não re-roda nada.
import { readFileSync } from 'node:fs'
import { SCRIPT_FILA, comFilaSimulada, commitsEmPr, merges, temFerramentas, updates } from '../merge/fila-simulada'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

// ── Parte 1: leitura do script ──────────────────────────────────────────────────────────────────────────────────────
const sh = readFileSync(SCRIPT_FILA, 'utf8')
ok(/ATUALIZA_NA_VEZ=\$\{ATUALIZA_NA_VEZ:-2\}/.test(sh), 'teto padrão de PRs em preparo = 2 (as próximas 1–2 a publicar)')
ok(/\[ "\$ATUALIZA_NA_VEZ" -gt "\$LOTE_MAX" \] && ATUALIZA_NA_VEZ=\$LOTE_MAX/.test(sh), 'o teto de preparo nunca passa do teto do lote da rodada')
// Eng. Chefe 10/12 (vazão): na fila de produção o preparo acompanha o lote de críticas (5), ajustável pela variável do repo.
ok(/ATUALIZA_NA_VEZ: \$\{\{ vars\.ATUALIZA_NA_VEZ \|\| '5' \}\}/.test(readFileSync('.github/workflows/fila-merge.yml', 'utf8')),
  'fila-merge.yml: preparo de até 5 PRs por rodada (= lote de críticas), ajustável por vars.ATUALIZA_NA_VEZ')
ok(/mergeavel=\$\(mergeavel_de "\$n"\)/.test(sh) && /MERGEAVEL_TENTATIVAS/.test(sh), 'mergeable é relido (null = ainda calculando) antes de decidir o update-branch')
const iRenum = sh.indexOf('if renumerar_migrations "$n"')
ok(iRenum > 0 && /em_preparo" -ge "\$ATUALIZA_NA_VEZ" \][\s\S]{0,400}$/.test(sh.slice(0, iRenum)), 'renumeração confere a vaga ANTES de criar o commit')
ok(/renumerar_migrations[^\n]*em_preparo=\$\(\(em_preparo \+ 1\)\)/.test(sh), 'renumeração bem-sucedida ocupa a vaga')
ok(/case "\$\{c#esperar:\}" in 'checks rodando:'\*\) em_preparo=/.test(sh), 'checks rodando ocupam a vaga nas duas vias (não só a rápida)')

// ── Parte 2: cenários contra o gh simulado ──────────────────────────────────────────────────────────────────────────
if (!temFerramentas()) {
  console.log('… cenários pulados: jq ou git ausente neste ambiente (a parte 1 continua valendo)')
} else {
  comFilaSimulada((rodar) => {
    // Réplica da rajada das 17:04Z: 8 PRs com migration abaixo da última da main (todas precisariam renumerar) + 4 PRs
    // atrás da main com mergeable=null persistente. Antes: 8 renumerações + 4 updates = 12 commits (×4 CI = 48 runs).
    const rajada = [
      ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ n, migration: true, migrationBaixa: true })),
      ...[9, 10, 11, 12].map((n) => ({ n, atras: 5, mergeavel: null })),
    ]
    let x = rodar(rajada)
    const c = commitsEmPr(x.escritas)
    ok(c.length === 2 && c.join() === '1,2', `rajada 17:04Z: só as 2 PRs da cabeça ganham commit (obtido: ${c.length} — ${c.join(',') || 'nenhum'}); as outras 10 esperam a vez`)
    ok(/#3: migration precisa renumerar, mas já há 2 PR\(s\) da vez em preparo \(teto 2\)/.test(x.log), 'rajada: a 3ª PR que precisaria renumerar espera a vez (sem commit)')
    ok(/#9 está 5 atrás da main \(mergeable=null\), mas já há 2 PR\(s\) da vez em preparo/.test(x.log), 'rajada: PR atrás com mergeable=null espera a vez')

    x = rodar(rajada, false, 5000, { ATUALIZA_NA_VEZ: '6', LOTE_MAX: '1' })
    const cLote = commitsEmPr(x.escritas)
    ok(cLote.length === 1, `teto do lote: LOTE_MAX=1 limita o preparo a 1 commit mesmo com ATUALIZA_NA_VEZ=6 (obtido: ${cLote.length} — ${cLote.join(',') || 'nenhum'})`)
    if (cLote.length !== 1) console.error(x.log)

    // mergeable=null persistente na cabeça, nada em preparo → atualiza só até o teto (2), relendo o mergeable antes
    x = rodar([{ n: 1, atras: 3, mergeavel: null }, { n: 2, atras: 3, mergeavel: null }, { n: 3, atras: 3, mergeavel: null }])
    ok(updates(x.escritas).join() === '1,2', 'null persistente: atualiza só as 2 da cabeça; a 3ª espera')
    // PR atrás e limpa (mergeable=true) não ganha commit — mergeia direto (já era a regra; continua)
    x = rodar([{ n: 1, atras: 3 }, { n: 2, atras: 3 }])
    ok(commitsEmPr(x.escritas).length === 0 && merges(x.escritas).join() === '1,2', 'atrás-mas-limpa (mergeable=true): nenhum commit, mergeia direto')

    // checks rodando na cabeça (via rápida E via revisada autorizada) ocupam as vagas → ninguém mais é atualizado
    x = rodar([
      { n: 1, checksRodando: true },
      { n: 2, checksRodando: true, labels: ['revisao-eng-chefe'], autorizada: true, aceitacao: 'success' },
      { n: 3, atras: 4, mergeavel: null },
    ])
    ok(commitsEmPr(x.escritas).length === 0 && /#3 está 4 atrás da main \(mergeable=null\), mas já há 2 PR\(s\) da vez em preparo/.test(x.log),
      'cabeça compilando (uma via rápida + uma revisada autorizada) → a 3ª não ganha commit agora')

    // PR com migration atrás da main enquanto a main não liberou (deploy-migrations rodando) → NÃO atualiza agora
    x = rodar([{ n: 1, migration: true, atras: 4, mergeavel: null }], true)
    ok(commitsEmPr(x.escritas).length === 0 && /#1 \(com migration\) está 4 atrás da main, mas a main não liberou/.test(x.log),
      'migration esperando a main (deploy rodando): não é atualizada — será quando a main liberar')
    // com a main livre, a mesma PR é atualizada (dentro do teto)
    x = rodar([{ n: 1, migration: true, atras: 4, mergeavel: null }])
    ok(updates(x.escritas).join() === '1', 'migration atrás com a main livre: atualizada (cabeça, dentro do teto)')

    // check cancelado pela concurrency (mesmo SHA) ao lado de um run do MESMO check que completou verde → nada a re-rodar
    x = rodar([{ n: 1, checksExtras: [{ name: 'check_menu', status: 'completed', conclusion: 'cancelled', details_url: 'https://github.com/o/r/actions/runs/555/job/1' }] }])
    ok(!x.escritas.some((l) => /runs\/555\/rerun/.test(l)) && merges(x.escritas).join() === '1',
      'check cancelado ao lado de um verde do mesmo check: não re-roda, publica')
  })
}

if (falhas) { console.error(`\ncheck-fila-cabeca-sem-rajada: ${falhas} falha(s)`); process.exit(1) }
console.log('\nFila só prepara a cabeça (sem rajada de CI): ok')
