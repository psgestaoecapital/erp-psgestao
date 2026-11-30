#!/usr/bin/env tsx
// MEDIR A FILA DE MIGRATIONS (CEO 30/11, PRIORIDADE 00c) — leitura, NÃO muda a fila.
// Para cada PR ABERTA com migration, roda os MESMOS classificadores PUROS da fila de merge e diz em que balde ela cai
// — ADITIVA (via rápida / lote até LOTE_MIG_MAX) · BATELÁVEL (crítica no lote até LOTE_MIG_CRIT_MAX) · SOLO (1 por @pos)
// — com o MOTIVO exato (o token que pegou). Depois imprime a tabela: quantas em cada balde, por vertical, e a previsão
// de horas para drenar. Só leitura (gh api). Não altera critica-solo.ts nem os tetos (isso é decisão do CEO).
//
// Classificadores reusados (sem cópia de regra):
//   migracao-criticidade.migracaoCriticidade  → ADITIVA x CRÍTICA (serializa o @pos)
//   critica-solo.criticaSolo                   → CRÍTICA SOLO x CRÍTICA BATELÁVEL
//   so-demo-batelavel.soDemoBatelavel          → backstop da label `so-demo` (crítica que não vira SOLO)
// (A independência entre as bateláveis — migrations-independentes — é decidida pela fila na hora do lote, não aqui.)
// Labels que a fila trata à parte: `conserto-main` (sempre SOLO), `hub` (via expressa ADITIVA), `nao-publicar` (fora da fila).
//
// Uso:  npx tsx scripts/merge/medir-fila-migrations.ts [--json]
// Precisa do gh autenticado (GH_TOKEN/gh auth). Rede: só a API do GitHub (não é gate).
import { execFileSync } from 'node:child_process'
import { migracaoCriticidade } from './migracao-criticidade'
import { criticaSolo } from './critica-solo'
import { soDemoBatelavel } from './so-demo-batelavel'
import type { Arq } from './exige-via-revisada'

const REPO = process.env.GITHUB_REPOSITORY || 'psgestaoecapital/erp-psgestao'
// Tetos vigentes (fila-merge.sh); só para a PREVISÃO — não mudam nada.
const LOTE_MIG_MAX = Number(process.env.LOTE_MIG_MAX || 6) // aditivas por rodada
const LOTE_MIG_CRIT_MAX = Number(process.env.LOTE_MIG_CRIT_MAX || 10) // críticas batelaváveis por @pos
const POS_MIN = Number(process.env.POS_MIN || 45) // @pos-migration ~35–63 min; média de trabalho ~45 min

type Balde = 'ADITIVA' | 'BATELAVEL' | 'SOLO'
type PRMig = {
  numero: number
  titulo: string
  labels: string[]
  vertical: string
  balde: Balde
  motivo: string
  migrations: string[]
}

const gh = (args: string[]): string =>
  execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 256 << 20 }).trim()

const api = <T>(path: string): T => JSON.parse(gh(['api', path, '-H', 'Accept: application/vnd.github+json']) || 'null') as T

// conteúdo cru de um arquivo no head da PR (base64 → utf8); null se não der para ler
function conteudo(path: string, sha: string): string | null {
  try {
    const r = api<{ content?: string; encoding?: string }>(
      `repos/${REPO}/contents/${encodeURI(path)}?ref=${sha}`,
    )
    if (r?.content && r.encoding === 'base64') return Buffer.from(r.content, 'base64').toString('utf8')
  } catch { /* arquivo grande / inexistente / binário */ }
  return null
}

// vertical pela pista mais forte: caminho de tela > nome da migration > label > 'outros'
const VERTS: [RegExp, string][] = [
  [/dashboard\/pm\/|_pm_|\bpm[-_]/i, 'P&M'],
  [/dashboard\/projetos\/|_hub_|takeoff|\borcamento\b|\bobra/i, 'Hub/Obras'],
  [/dashboard\/(financeiro|fiscal|cadastros|contabil)\/|_fin_|_fiscal_|_ge_/i, 'GE'],
  [/dashboard\/ehs\/|_ehs_|nr-?36/i, 'EHS'],
  [/dashboard\/industria\/|_industria_/i, 'Indústria'],
  [/dashboard\/odonto\/|_odonto_/i, 'Odonto'],
  [/dashboard\/wealth\/|_wealth_|\bcvm\b/i, 'Wealth'],
]
function vertical(files: string[], labels: string[]): string {
  const hay = files.join('\n')
  for (const [re, v] of VERTS) if (re.test(hay)) return v
  for (const [re, v] of VERTS) if (labels.some((l) => re.test(l))) return v
  return 'outros'
}

function classificar(pr: { number: number; title: string; head: { sha: string }; labels: { name: string }[] }): PRMig | null {
  const labels = pr.labels.map((l) => l.name)
  const files = api<{ filename: string }[]>(`repos/${REPO}/pulls/${pr.number}/files?per_page=100`).map((f) => f.filename)
  const migFiles = files.filter((f) => /^supabase\/migrations\/.*\.sql$/.test(f))
  if (!migFiles.length) return null // só PR COM migration

  // monta os Arq (nome + conteúdo das migrations) para os classificadores puros
  const arquivos: Arq[] = files.map((nome) =>
    /^supabase\/migrations\/.*\.sql$/.test(nome) ? { nome, conteudo: conteudo(nome, pr.head.sha) ?? undefined } : nome,
  )
  const sqlPorMig = new Map<string, string | undefined>()
  for (const a of arquivos) if (typeof a !== 'string') sqlPorMig.set(a.nome, a.conteudo)

  const vert = vertical(files, labels)
  const base = { numero: pr.number, titulo: pr.title, labels, vertical: vert, migrations: migFiles }

  // 0) labels que a fila resolve sem olhar conteúdo
  if (labels.includes('conserto-main')) return { ...base, balde: 'SOLO', motivo: 'label conserto-main (sempre SOLO)' }

  // 1) CRÍTICA? (serializa o @pos) — crítica se QUALQUER migration da PR for crítica no conteúdo
  let critica = false
  let motivoCrit = ''
  for (const f of migFiles) {
    const sql = sqlPorMig.get(f)
    const c = migracaoCriticidade(sql ?? '', f) // vazio/ilegível → crítica (viés de segurança, igual à fila)
    if (c.critica) { critica = true; motivoCrit = `${c.motivo} [${f.split('/').pop()}]`; break }
  }

  if (!critica) {
    const via = labels.includes('hub') ? 'via expressa do Hub' : 'via rápida'
    return { ...base, balde: 'ADITIVA', motivo: `aditiva (${via}): ${LOTE_MIG_MAX}/rodada` }
  }

  // 2) CRÍTICA → SOLO x BATELÁVEL
  const solo = criticaSolo(arquivos)
  if (solo.solo) {
    // backstop da label so-demo: crítica so-demo comprovada NÃO vira SOLO (entra no lote de críticas)
    if (labels.includes('so-demo')) {
      const sd = soDemoBatelavel(arquivos)
      if (sd.batelavel) return { ...base, balde: 'BATELAVEL', motivo: `so-demo batelável: ${sd.motivo}` }
    }
    return { ...base, balde: 'SOLO', motivo: `CRÍTICA SOLO — ${solo.motivo}` }
  }
  return { ...base, balde: 'BATELAVEL', motivo: `CRÍTICA batelável — ${motivoCrit}` }
}

function listarPRs(): { number: number; title: string; draft: boolean; head: { sha: string }; labels: { name: string }[] }[] {
  const out: { number: number; title: string; draft: boolean; head: { sha: string }; labels: { name: string }[] }[] = []
  for (let page = 1; page <= 20; page++) {
    const lote = api<typeof out>(`repos/${REPO}/pulls?state=open&per_page=100&page=${page}`)
    if (!lote?.length) break
    out.push(...lote)
    if (lote.length < 100) break
  }
  return out
}

function previsao(itens: PRMig[]): { linhas: string[]; horas: number } {
  const nSolo = itens.filter((i) => i.balde === 'SOLO').length
  const nBat = itens.filter((i) => i.balde === 'BATELAVEL').length
  const nAdit = itens.filter((i) => i.balde === 'ADITIVA').length
  // @pos serializado: cada SOLO ocupa 1 @pos; as bateláveis vão em lotes de LOTE_MIG_CRIT_MAX num mesmo @pos.
  const posRuns = nSolo + Math.ceil(nBat / LOTE_MIG_CRIT_MAX)
  const horasCrit = (posRuns * POS_MIN) / 60
  // aditivas não esperam o @pos crítico (deploy-migrations valida); drenam em paralelo, LOTE_MIG_MAX por rodada.
  const rodadasAdit = Math.ceil(nAdit / LOTE_MIG_MAX)
  return {
    horas: horasCrit,
    linhas: [
      `- SOLO: ${nSolo} → ${nSolo} @pos (1 cada)`,
      `- BATELÁVEL: ${nBat} → ${Math.ceil(nBat / LOTE_MIG_CRIT_MAX)} @pos (lotes de ${LOTE_MIG_CRIT_MAX})`,
      `- Serialização do @pos crítico: **${posRuns} @pos × ~${POS_MIN} min = ~${horasCrit.toFixed(1)} h**`,
      `- ADITIVA: ${nAdit} → ~${rodadasAdit} rodada(s) de ${LOTE_MIG_MAX} (não esperam o @pos crítico)`,
    ],
  }
}

function tabela(itens: PRMig[]): string {
  const baldes: Balde[] = ['ADITIVA', 'BATELAVEL', 'SOLO']
  const verts = [...new Set(itens.map((i) => i.vertical))].sort()
  const l: string[] = []
  l.push(`## Fila de migrations — ${itens.length} PR(s) aberta(s) com migration\n`)
  l.push('### Por balde × vertical')
  l.push(['| Vertical', ...baldes, 'Total |'].join(' | '))
  l.push(['|---', ...baldes.map(() => '---'), '---|'].join(' | '))
  for (const v of verts) {
    const porV = itens.filter((i) => i.vertical === v)
    const cols = baldes.map((b) => String(porV.filter((i) => i.balde === b).length))
    l.push(['| ' + v, ...cols, String(porV.length) + ' |'].join(' | '))
  }
  const tot = baldes.map((b) => String(itens.filter((i) => i.balde === b).length))
  l.push(['| **Total**', ...tot.map((t) => `**${t}**`), `**${itens.length}** |`].join(' | '))
  const p = previsao(itens)
  l.push('\n### Previsão para drenar (serialização do @pos)')
  l.push(...p.linhas)
  l.push('\n### Detalhe por PR (motivo exato)')
  l.push('| PR | vertical | balde | motivo (token) |')
  l.push('|---|---|---|---|')
  for (const i of [...itens].sort((a, b) => (a.balde).localeCompare(b.balde) || a.numero - b.numero)) {
    l.push(`| #${i.numero} | ${i.vertical} | ${i.balde} | ${i.motivo.replace(/\|/g, '/').slice(0, 120)} |`)
  }
  return l.join('\n')
}

async function main(): Promise<void> {
  const prs = listarPRs()
  const itens: PRMig[] = []
  for (const pr of prs) {
    if (pr.draft) continue
    if (pr.labels.some((l) => l.name === 'nao-publicar')) continue
    try {
      const c = classificar(pr)
      if (c) itens.push(c)
    } catch (e) {
      console.error(`· #${pr.number}: não deu para classificar (${(e as Error).message.slice(0, 80)})`)
    }
  }
  if (process.argv.includes('--json')) { process.stdout.write(JSON.stringify(itens, null, 2)); return }
  process.stdout.write(tabela(itens) + '\n')
}
if (process.argv[1] && /\/medir-fila-migrations\.ts$/.test(process.argv[1])) void main()
