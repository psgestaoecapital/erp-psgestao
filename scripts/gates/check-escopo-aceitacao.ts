// Gate (CEO 10/10, sessão interativa) — ESCOPO da aceitação: encurtar o run rodando só a ÁREA da PR, com fallback
// OBRIGATÓRIO à suíte COMPLETA para núcleo/compartilhado e para área não-mapeável (NUNCA pula). A serialização entre
// PRs (grupo demo-e2e/aceitacao-testes, FIFO, uma por vez) NÃO muda — só o tamanho do run. O cancelamento do lixo da
// própria PR (Parte B) já vive na triagem do aceitacao-pr.yml.
//
// Parte 1: fiação do workflow. Parte 2: a decisão pura (decidirEscopo) nos 4 cenários do CEO.
import { readFileSync } from 'node:fs'
import { decidirEscopo, tocaNucleoOuCompartilhado, tokensDeArquivos, migracaoEhAditiva, ehNaoProducao, ehCompartilhadoNaoCore, DIR_ACEITACAO } from '../merge/escopo-aceitacao'
import type { ResolverImportadores } from '../merge/escopo-aceitacao'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }

// ── Parte 1: workflow ────────────────────────────────────────────────────────────────────────────────────────────
const wf = readFileSync('.github/workflows/aceitacao-pr.yml', 'utf8')
ok(/- name: Escopo da aceitação/.test(wf) && /npx tsx scripts\/merge\/escopo-aceitacao\.ts/.test(wf),
  'passo "Escopo da aceitação" chama o script escopo-aceitacao.ts')
ok(/ACEITACAO_ALVO=\$alvo/.test(wf) && (wf.match(/\$\{ACEITACAO_ALVO:-e2e\/jornadas\/aceitacao\}/g) ?? []).length === 2,
  'os DOIS `playwright test` usam $ACEITACAO_ALVO (com fallback ao diretório inteiro)')
ok(!/npx playwright test e2e\/jornadas\/aceitacao --project/.test(wf), 'nenhum run roda a suíte inteira fixa (sempre pelo alvo)')
// serialização entre PRs intacta: grupo demo-e2e/aceitacao-testes, FIFO, nunca cancel-in-progress:true
const aceit = wf.slice(wf.indexOf('\n  aceitacao:'))
ok(/group: \$\{\{ vars\.ACEITACAO_BANCO == 'testes' &&[^\n]*aceitacao-testes[^\n]*'demo-e2e' \}\}/.test(aceit)
  && /queue: max/.test(aceit) && !/cancel-in-progress: true/.test(aceit),
  'serialização entre PRs intacta (grupo demo-e2e/aceitacao-testes por vaga, queue:max, sem cancel-in-progress)')
// Parte B (CEO 10/10): a triagem libera a vaga chamando o prune compartilhado (cancela PR morta / SHA superado)
const tri = wf.slice(wf.indexOf('  triagem:'), wf.indexOf('  aceitacao:'))
ok(/- name: Liberar vaga/.test(tri) && /scripts\/merge\/aceitacao-prune\.sh/.test(tri),
  'Parte B: triagem libera a vaga via aceitacao-prune.sh (PR morta / SHA superado), sem esperar os 90 min')

// ── Parte 2: decisão pura ────────────────────────────────────────────────────────────────────────────────────────
const SPECS = [
  `${DIR_ACEITACAO}/caminho-obras-cronograma.spec.ts`,
  `${DIR_ACEITACAO}/obras-medicao.spec.ts`,
  `${DIR_ACEITACAO}/caminho-financeiro-pagar.spec.ts`,
  `${DIR_ACEITACAO}/pm-copiar-job.spec.ts`,
  `${DIR_ACEITACAO}/seguranca-rls-internas.spec.ts`,
]

// 1) PR de área isolada (front de obras) → roda SÓ as jornadas de obras, não tudo
{
  const d = decidirEscopo(['src/app/dashboard/obras/cronograma/page.tsx'], SPECS)
  ok(d.full === false
    && d.specs.includes(`${DIR_ACEITACAO}/caminho-obras-cronograma.spec.ts`)
    && d.specs.includes(`${DIR_ACEITACAO}/obras-medicao.spec.ts`)
    && !d.specs.includes(`${DIR_ACEITACAO}/pm-copiar-job.spec.ts`)
    && !d.specs.includes(`${DIR_ACEITACAO}/caminho-financeiro-pagar.spec.ts`),
    '1) área isolada (obras) → escopo só nas jornadas de obras (run curto)')
}

// 2) núcleo/migration/RLS/fiscal/.github/compartilhado → FALLBACK à suíte completa
for (const [arq, rot] of [
  ['supabase/migrations/20261010170030_x.sql', 'migration'],
  ['db/policies/cliente_rls.sql', '.sql/RLS'],
  ['src/app/dashboard/fiscal/nfe/page.tsx', 'fiscal/nfe'],
  ['src/components/Botao.tsx', 'componente compartilhado (sem grafo → conservador)'],
  ['src/lib/supabase.ts', 'lib de núcleo (cliente supabase)'],
  ['supabase/functions/sync/index.ts', 'edge function'],
  ['package.json', 'config raiz'],
] as [string, string][]) {
  const d = decidirEscopo([arq, 'src/app/dashboard/obras/page.tsx'], SPECS)
  ok(d.full === true, `2) fallback → suíte completa quando toca ${rot} (${arq})`)
}

// 2c) CEO 09/12 Frente A item 1 — arquivos FORA de produção não forçam a suíte e não entram no escopo
{
  const naoProd = ['docs/fiscal/testes/nfe-rtc/README.md', 'scripts/gates/check-x.ts', '.github/workflows/x.yml', 'e2e/jornadas/aceitacao/_helper.ts', 'README.md']
  for (const f of naoProd) ok(ehNaoProducao(f), `2c) reconhece fora de produção: ${f}`)
  const vazio = decidirEscopo(naoProd, SPECS)
  ok(vazio.full === false && vazio.specs.length === 0, '2c) PR só com arquivos fora de produção → escopo VAZIO (0 specs, @pos verde sem rodar)')
  const misto = decidirEscopo(['.github/workflows/x.yml', 'src/app/dashboard/obras/cronograma/page.tsx'], SPECS)
  ok(misto.full === false && misto.specs.includes(`${DIR_ACEITACAO}/caminho-obras-cronograma.spec.ts`),
    '2c) .github + front de obras → escopo por área (fora-de-produção não arrasta a suíte inteira)')
  ok(decidirEscopo(['scripts/merge/fila-merge.sh', 'src/app/dashboard/obras/page.tsx'], SPECS).full === true
    && !ehNaoProducao('scripts/merge/fila-merge.sh'),
    '2c) scripts/ FORA de gates continua forçando a suíte (não é fora-de-produção)')
}

// 2d) CEO 09/12 Frente A item 2 — compartilhado NÃO-core vai pelo GRAFO DE IMPORT (só as telas que o importam)
{
  const fake: ResolverImportadores = (f) =>
    f.includes('ConfiguracaoRamoView') ? ['src/app/dashboard/obras/cronograma/page.tsx'] : []
  const d = decidirEscopo(['src/components/producao/montagem/ConfiguracaoRamoView.tsx'], SPECS, new Set(), fake)
  ok(d.full === false && d.specs.includes(`${DIR_ACEITACAO}/caminho-obras-cronograma.spec.ts`) && !d.specs.includes(`${DIR_ACEITACAO}/pm-copiar-job.spec.ts`),
    '2d) compartilhado → grafo de import → só as jornadas das telas que o importam (obras, não pm)')
  ok(ehCompartilhadoNaoCore('src/components/producao/montagem/ConfiguracaoRamoView.tsx') && ehCompartilhadoNaoCore('src/lib/orcamento/propostaPdf.ts') && !ehCompartilhadoNaoCore('src/app/dashboard/obras/page.tsx'),
    '2d) ehCompartilhadoNaoCore: componente/lib=sim, front de app=não')
  ok(decidirEscopo(['src/components/x/Orfao.tsx'], SPECS, new Set(), () => []).full === true, '2d) compartilhado que não alcança nenhuma tela → suíte completa')
  ok(decidirEscopo(['src/components/x/Y.tsx'], SPECS).full === true, '2d) compartilhado sem resolvedor de grafo → suíte completa (conservador)')
  for (const core of ['src/lib/supabase.ts', 'src/lib/auth/session.ts', 'middleware.ts', 'src/app/layout.tsx']) {
    ok(decidirEscopo([core], SPECS, new Set(), fake).full === true, `2d) core sempre full (nunca grafo): ${core}`)
  }
}

// 2b) tocaNucleoOuCompartilhado isola o motivo
ok(tocaNucleoOuCompartilhado(['supabase/migrations/1_x.sql']) !== null
  && tocaNucleoOuCompartilhado(['src/app/dashboard/obras/page.tsx']) === null,
  '2b) detector de núcleo: migration=sim, front de obras=não')

// 3) área NÃO-mapeável com segurança (só caminho genérico) → roda tudo (nunca pula)
{
  const d = decidirEscopo(['src/app/dashboard/page.tsx'], SPECS)
  ok(d.full === true && /roda tudo/.test(d.motivo), '3) área não-mapeável (tokens só genéricos) → roda tudo (nunca pula)')
  const vazio = decidirEscopo([], SPECS)
  ok(vazio.full === true, '3b) sem lista de arquivos → roda tudo')
}

// 4) spec de aceitação alterada pela própria PR SEMPRE entra no alvo
{
  const d = decidirEscopo([`${DIR_ACEITACAO}/pm-copiar-job.spec.ts`], SPECS)
  ok(d.full === false && d.specs.includes(`${DIR_ACEITACAO}/pm-copiar-job.spec.ts`),
    '4) spec alterada na PR entra no alvo (sem rodar tudo à toa)')
}

// 5) tokens de área ignoram genéricos (src/app/dashboard/page/tsx...) e mantêm a feature
ok(tokensDeArquivos(['src/app/dashboard/obras/cronograma/page.tsx']).sort().join(',') === 'cronograma,obras',
  '5) tokensDeArquivos extrai só a feature (obras,cronograma), sem genéricos')

// 6) migration ADITIVA-SEGURA não força a suíte completa (CEO 21/10) — tabela nova + RLS/policy/grant só nela
{
  const aditiva = `
    CREATE TABLE IF NOT EXISTS public.hub_cronograma (
      id uuid primary key, company_id uuid NOT NULL REFERENCES public.companies(id), nome text);
    CREATE INDEX ix_hc ON public.hub_cronograma(company_id);
    ALTER TABLE public.hub_cronograma ENABLE ROW LEVEL SECURITY;
    CREATE POLICY hub_cronograma_sel ON public.hub_cronograma FOR SELECT TO authenticated USING (true);
    REVOKE ALL ON public.hub_cronograma FROM PUBLIC, anon;
    GRANT SELECT ON public.hub_cronograma TO authenticated;`
  ok(migracaoEhAditiva(aditiva) === true, '6a) migration só cria tabela nova + RLS/policy/grant nela → aditiva (true)')
  // FK para tabela existente é segura (integridade, não altera a existente)
  ok(migracaoEhAditiva('CREATE TABLE nx (id uuid, c uuid REFERENCES public.companies(id));') === true,
    '6b) FK para tabela existente continua aditiva (true)')
  // sinais DUROS de não-aditiva
  ok(migracaoEhAditiva('CREATE TABLE nx(id uuid); ALTER TABLE clientes ADD COLUMN z text;') === false,
    '6c) ALTER em tabela existente → não aditiva (false)')
  ok(migracaoEhAditiva('CREATE TABLE nx(id uuid); CREATE OR REPLACE FUNCTION fn_x() RETURNS int AS $$ SELECT 1 $$ LANGUAGE sql;') === false,
    '6d) CREATE OR REPLACE FUNCTION → não aditiva (false)')
  ok(migracaoEhAditiva("CREATE TABLE nx(id uuid); INSERT INTO module_catalog (id,nome) VALUES ('a','b');") === false,
    '6e) INSERT em catálogo existente → não aditiva (false)')
  ok(migracaoEhAditiva("CREATE TABLE nx(id uuid); CREATE POLICY p ON clientes FOR SELECT TO authenticated USING (true);") === false,
    '6f) CREATE POLICY em tabela existente → não aditiva (false)')
  ok(migracaoEhAditiva('UPDATE clientes SET ativo = true;') === false, '6g) sem CREATE TABLE → não aditiva (false)')
  ok(migracaoEhAditiva('DROP TABLE antiga;') === false, '6h) DROP → não aditiva (false)')
  // fiação: a migration aditiva NÃO cai no fallback de núcleo; a NÃO-aditiva cai
  const arqs = ['src/app/dashboard/projetos/obras/page.tsx', 'supabase/migrations/20261021_nova.sql']
  const comAditiva = decidirEscopo(arqs, SPECS, new Set(['supabase/migrations/20261021_nova.sql']))
  ok(comAditiva.full === false, '6i) PR de tela + migration aditiva → escopo por área (não roda tudo)')
  const semAditiva = decidirEscopo(arqs, SPECS, new Set())
  ok(semAditiva.full === true && /migration/.test(semAditiva.motivo), '6j) mesma PR sem a marca aditiva → roda tudo (fallback migration)')
}

if (falhas) { console.error(`\ncheck-escopo-aceitacao: ${falhas} falha(s)`); process.exit(1) }
console.log('\nEscopo da aceitação: ok')
