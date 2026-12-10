// Gate (ITEM 1, CEO 02/12) — ESCOPO do @pos-migration da main: rodar só as jornadas da ÁREA do LOTE + SEMPRE as
// jornadas CRÍTICAS (QUARENTENA_CRITICOS), com FALLBACK OBRIGATÓRIO à suíte COMPLETA para núcleo/compartilhado,
// migration que toca objeto existente e qualquer dúvida. NUNCA pula: o pior caso é rodar os 188 @pos-migration.
// Rede de segurança inalterada: a aceitacao-main roda a suíte COMPLETA de hora em hora; migration CRÍTICA cai no full.
//
// Parte 1: fiação do aceitacao-pos-migration.yml. Parte 2: a decisão pura (decidirEscopoPos / specsCriticos).
import { readFileSync } from 'node:fs'
import { decidirEscopoPos, specsCriticos, DIR_ACEITACAO } from '../merge/escopo-aceitacao'
import type { ResolverImportadores } from '../merge/escopo-aceitacao'
import { ehCritico } from '../../e2e/quarentena'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }

// ── Parte 1: workflow ────────────────────────────────────────────────────────────────────────────────────────────
const wf = readFileSync('.github/workflows/aceitacao-pos-migration.yml', 'utf8')
ok(/- name: Escopo do @pos/.test(wf) && /ESCOPO_MODO=pos npx tsx scripts\/merge\/escopo-aceitacao\.ts/.test(wf),
  'passo "Escopo do @pos" chama escopo-aceitacao.ts em ESCOPO_MODO=pos')
ok(/erp_dev_main_teste\?id=eq\.1&select=head_sha/.test(wf) && /merge-base --is-ancestor/.test(wf),
  'BASE = erp_dev_main_teste.head_sha, conferido como ancestral de COMMIT (senão roda tudo)')
ok(/git diff --name-only "\$base" "\$COMMIT"/.test(wf), 'a UNIÃO do lote vem de git diff BASE..COMMIT')
ok(/ACEITACAO_ALVO=e2e\/jornadas\/aceitacao/.test(wf) && /\$\{ACEITACAO_ALVO:-e2e\/jornadas\/aceitacao\}/.test(wf),
  'o run usa $ACEITACAO_ALVO (fallback = diretório inteiro quando full/erro)')
ok(/--grep @pos-migration/.test(wf) && /--pass-with-no-tests/.test(wf),
  'o run continua filtrando @pos-migration (alvo menor, mesmo filtro)')
// o passo do escopo NUNCA derruba o veredito: erro aqui = suíte completa
const passoEscopo = wf.slice(wf.indexOf('- name: Escopo do @pos'), wf.indexOf('- name: Aceitação @pos-migration'))
ok(/continue-on-error: true/.test(passoEscopo), 'o passo de escopo é continue-on-error (erro → suíte completa, nunca falha o job)')
// a suíte não roda mais o diretório inteiro FIXO (sempre pelo alvo)
ok(!/npx playwright test e2e\/jornadas\/aceitacao --project/.test(wf), 'nenhum run roda a suíte inteira fixa (sempre pelo alvo)')
// serialização/segurança do job intactas (grupo demo-e2e, sem cancel-in-progress:true no job producao)
ok(/group: demo-e2e/.test(wf) && /cancel-in-progress: false/.test(wf), 'serialização demo-e2e intacta (queue:max, sem cancel-in-progress:true)')
// CEO 09/12 Frente A item 1: escopo VAZIO (só fora-de-produção) curto-circuita o run — @pos verde SEM rodar
ok(/ACEITACAO_VAZIO=true/.test(wf) && /\$\{ACEITACAO_VAZIO:-\}" = "true"/.test(wf) && /@pos verde sem rodar/.test(wf),
  'escopo VAZIO (full=false, 0 specs) → curto-circuita: @pos verde sem rodar a suíte')
// CEO 09/12 Frente A item 5: cache do navegador do Playwright (chave presa ao package-lock)
ok(/actions\/cache@v4/.test(wf) && /ms-playwright/.test(wf) && /hashFiles\('package-lock\.json'\)/.test(wf),
  'cache do navegador Playwright presente (chave = package-lock)')

// ── Parte 2: decisão pura ────────────────────────────────────────────────────────────────────────────────────────
const SPECS = [
  `${DIR_ACEITACAO}/caminho-obras-cronograma.spec.ts`,
  `${DIR_ACEITACAO}/obras-medicao.spec.ts`,
  `${DIR_ACEITACAO}/pm-copiar-job.spec.ts`,
  `${DIR_ACEITACAO}/caminho-financeiro-pagar.spec.ts`,   // crítico (financeiro)
  `${DIR_ACEITACAO}/seguranca-rls-internas.spec.ts`,     // crítico (rls)
  `${DIR_ACEITACAO}/fiscal-nfe-token.spec.ts`,           // crítico (fiscal/nfe)
  `${DIR_ACEITACAO}/nr36-apurar.spec.ts`,                // crítico (nr-36)
]
const CRITICOS = SPECS.filter(ehCritico)

// specsCriticos pega exatamente as jornadas críticas pelo nome
ok(specsCriticos(SPECS).sort().join(',') === CRITICOS.sort().join(',') && CRITICOS.length === 4,
  'specsCriticos = jornadas de área crítica (financeiro/rls/fiscal/nr-36), 4 das 7')

// 1) lote de área ISOLADA (obras) com migration ADITIVA → escopo por área + TODOS os críticos sempre (nunca pula segurança)
{
  const arqs = ['src/app/dashboard/obras/cronograma/page.tsx', 'supabase/migrations/20261205_obras_nova.sql']
  const d = decidirEscopoPos(arqs, SPECS, new Set(['supabase/migrations/20261205_obras_nova.sql']))
  ok(d.full === false, '1a) lote aditivo de área isolada → escopo (não roda os 188)')
  ok(d.specs.includes(`${DIR_ACEITACAO}/caminho-obras-cronograma.spec.ts`), '1b) inclui a jornada da área (obras)')
  ok(CRITICOS.every((c) => d.specs.includes(c)), '1c) inclui SEMPRE todas as jornadas críticas (financeiro/rls/fiscal/nr-36)')
  ok(!d.specs.includes(`${DIR_ACEITACAO}/pm-copiar-job.spec.ts`), '1d) não arrasta jornada de outra área não-crítica (pm)')
}

// 2) FALLBACK à suíte COMPLETA: migration que toca objeto existente (não-aditiva) → full
{
  const arqs = ['src/app/dashboard/obras/page.tsx', 'supabase/migrations/20261205_altera.sql']
  const d = decidirEscopoPos(arqs, SPECS, new Set())  // migração NÃO marcada aditiva
  ok(d.full === true && /migration/.test(d.motivo), '2) migration não-aditiva no lote → suíte completa (fallback, nunca pula)')
}

// 3) núcleo/compartilhado no lote → full
for (const [arq, rot] of [
  ['src/components/Botao.tsx', 'componente compartilhado (sem grafo → conservador)'],
  ['src/lib/supabase.ts', 'lib de núcleo (cliente supabase)'],
  ['supabase/functions/sync/index.ts', 'edge function'],
] as [string, string][]) {
  ok(decidirEscopoPos([arq, 'src/app/dashboard/obras/page.tsx'], SPECS).full === true,
    `3) fallback → suíte completa quando o lote toca ${rot}`)
}

// 3b) CEO 09/12 item 1 — lote só com arquivos fora de produção → escopo VAZIO (0 specs, nem os críticos entram)
{
  const d = decidirEscopoPos(['docs/x/README.md', 'scripts/gates/check-y.ts', '.github/workflows/z.yml'], SPECS)
  ok(d.full === false && d.specs.length === 0, '3b) lote só fora-de-produção → escopo VAZIO (0 specs, @pos verde sem rodar)')
}

// 3c) CEO 09/12 item 2 — compartilhado não-core no lote vai pelo grafo (telas que importam) + críticos sempre
{
  const fake: ResolverImportadores = (f) => f.includes('propostaPdf') ? ['src/app/dashboard/obras/cronograma/page.tsx'] : []
  const d = decidirEscopoPos(['src/lib/orcamento/propostaPdf.ts'], SPECS, new Set(), fake)
  ok(d.full === false && d.specs.includes(`${DIR_ACEITACAO}/caminho-obras-cronograma.spec.ts`), '3c) compartilhado → grafo → jornada da tela importadora (obras)')
  ok(CRITICOS.every((c) => d.specs.includes(c)), '3c) e SEMPRE todas as jornadas críticas (nunca pula segurança)')
}

// 4) lote vazio / não-mapeável → roda tudo (nunca pula)
ok(decidirEscopoPos([], SPECS).full === true, '4a) lote sem arquivos → roda tudo')
ok(decidirEscopoPos(['src/app/dashboard/page.tsx'], SPECS).full === true, '4b) área não-mapeável (tokens genéricos) → roda tudo')

// 5) área crítica tocada no lote (fiscal) → full (tocaNucleoOuCompartilhado já barra por crítico), com críticos garantidos
{
  const d = decidirEscopoPos(['src/app/dashboard/fiscal/nfe/page.tsx', 'supabase/migrations/20261205_obras_nova.sql'],
    SPECS, new Set(['supabase/migrations/20261205_obras_nova.sql']))
  ok(d.full === true, '5) lote toca área crítica (fiscal) → suíte completa')
}

if (falhas) { console.error(`\ncheck-escopo-pos: ${falhas} falha(s)`); process.exit(1) }
console.log('\nEscopo do @pos: ok')
