#!/usr/bin/env tsx
// PRIORIDADE 00c (CEO 30/11) · FATIA 1 — MEDIR (sem mudar a fila).
// Para cada PR aberta com migration, roda os MESMOS classificadores da fila de merge e diz em que balde cai
// (ADITIVA / BATELÁVEL / SOLO) e o motivo exato (o token que pegou). Agrega por vertical e estima as horas de drenagem.
//
// NÃO altera nada da fila: é só LEITURA (gh api) + os classificadores puros de scripts/merge. Uso:
//   npx tsx scripts/dev/medir-fila-migrations.ts [--repo owner/nome] [--limite N] [--json]
// Sem rede ao banco; só a API do GitHub (read). O resultado deve bater com o painel "Próximas publicações" da aba Codes.
import { execFileSync } from 'node:child_process'
import { migracaoCriticidade } from '../merge/migracao-criticidade'
import { criticaSolo } from '../merge/critica-solo'
import { soDemoBatelavel } from '../merge/so-demo-batelavel'
import type { Arq } from '../merge/exige-via-revisada'

type Balde = 'ADITIVA' | 'BATELAVEL' | 'SOLO'
type Classificacao = { pr: number; titulo: string; vertical: string; balde: Balde; motivo: string; migrations: string[]; labels: string[] }

const argv = process.argv.slice(2)
const opt = (f: string, d?: string) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : d }
const REPO = opt('--repo', process.env.GITHUB_REPOSITORY || 'psgestaoecapital/erp-psgestao')!
const LIMITE = Number(opt('--limite', '0')) || 0
const SO_JSON = argv.includes('--json')

// Tetos da fila (default de scripts/merge/fila-merge.sh) — para a estimativa de horas.
const LOTE_MIG_MAX = Number(process.env.LOTE_MIG_MAX || 6)        // aditivas por rodada
const LOTE_MIG_CRIT_MAX = Number(process.env.LOTE_MIG_CRIT_MAX || 10) // críticas batelaváveis por @pos
const POS_HORAS = 0.9 // @pos-migration da main leva ~35–63 min; usamos ~0,9 h por rodada de migration com @pos

function gh(path: string): unknown {
  const out = execFileSync('gh', ['api', '-X', 'GET', path], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return JSON.parse(out)
}

// PRs abertas, NÃO-draft, página a página (o --paginate do gh pode parar calado).
function prsAbertas(): { number: number; title: string; draft: boolean; head: { sha: string }; labels: { name: string }[] }[] {
  const acc: ReturnType<typeof prsAbertas> = []
  for (let page = 1; page < 50; page++) {
    const pg = gh(`repos/${REPO}/pulls?state=open&per_page=100&page=${page}`) as typeof acc
    if (!Array.isArray(pg) || pg.length === 0) break
    acc.push(...pg)
    if (pg.length < 100) break
  }
  return acc.filter((p) => !p.draft)
}

function arquivosDaPr(n: number): { filename: string; status: string }[] {
  const acc: { filename: string; status: string }[] = []
  for (let page = 1; page < 30; page++) {
    const pg = gh(`repos/${REPO}/pulls/${n}/files?per_page=100&page=${page}`) as typeof acc
    if (!Array.isArray(pg) || pg.length === 0) break
    acc.push(...pg)
    if (pg.length < 100) break
  }
  return acc
}

function conteudo(path: string, ref: string): string | undefined {
  try {
    const r = gh(`repos/${REPO}/contents/${encodeURIComponent(path).replace(/%2F/g, '/')}?ref=${ref}`) as { content?: string; encoding?: string }
    if (r?.content && r.encoding === 'base64') return Buffer.from(r.content, 'base64').toString('utf8')
  } catch { /* arquivo pode ter sido removido no head; cai no "sem conteúdo" */ }
  return undefined
}

const ehMigration = (f: string) => /^supabase\/migrations\/.*\.sql$/.test(f)

function vertical(migrations: string[], titulo: string): string {
  const base = (migrations[0] || '').replace(/^.*\//, '').toLowerCase() + ' ' + titulo.toLowerCase()
  if (/\bnr-?36\b|\bnr36\b|ehs|epi|seguran[çc]a.?do.?trab/.test(base)) return 'EHS/NR-36'
  if (/\bpm\b|p&m|agency|agencia|agência|m[íi]dia/.test(base)) return 'P&M'
  if (/\bhub\b|obra|projeto|medi[çc][aã]o|orcamento|orçamento/.test(base)) return 'Hub'
  if (/fiscal|nfe|nf-e|nfse|imposto|tribut|sped/.test(base)) return 'Fiscal'
  if (/financ|receber|pagar|titulo|t[íi]tulo|banc|concil|dre|fluxo.?de.?caixa|ge_|gestao|gestão/.test(base)) return 'GE/Financeiro'
  if (/dev|code|esteira|fila|auditor/.test(base)) return 'Dev/Esteira'
  return 'Outros'
}

function classificar(pr: { number: number; title: string; head: { sha: string }; labels: { name: string }[] }): Classificacao | null {
  const files = arquivosDaPr(pr.number)
  const migs = files.filter((f) => ehMigration(f.filename))
  if (migs.length === 0) return null
  const labels = pr.labels.map((l) => l.name)
  const arqs: Arq[] = files.map((f) => ehMigration(f.filename)
    ? { nome: f.filename, conteudo: conteudo(f.filename, pr.head.sha) }
    : f.filename)

  // 1) conserto-main é SOLO pela ETIQUETA (não pelo conteúdo).
  if (labels.includes('conserto-main')) {
    return { pr: pr.number, titulo: pr.title, vertical: vertical(migs.map((m) => m.filename), pr.title), balde: 'SOLO', motivo: 'etiqueta conserto-main', migrations: migs.map((m) => m.filename), labels }
  }

  // 2) crítica? (serialização) — qualquer migration crítica torna a PR crítica.
  let critica = false, motivoCrit = ''
  for (const m of migs) {
    const sql = (arqs.find((a) => typeof a !== 'string' && a.nome === m.filename) as { conteudo?: string } | undefined)?.conteudo ?? ''
    const c = migracaoCriticidade(sql, m.filename)
    if (c.critica) { critica = true; motivoCrit = c.motivo; break }
  }
  if (!critica) {
    return { pr: pr.number, titulo: pr.title, vertical: vertical(migs.map((m) => m.filename), pr.title), balde: 'ADITIVA', motivo: 'migration aditiva (não serializa)', migrations: migs.map((m) => m.filename), labels }
  }

  // 3) crítica: SOLO ou BATELÁVEL? (critica-solo; so-demo pode rebaixar de SOLO para batelável quando label so-demo presente)
  const solo = criticaSolo(arqs)
  const soDemo = labels.includes('so-demo') ? soDemoBatelavel(arqs) : { batelavel: false, motivo: 'sem label so-demo' }
  if (solo.solo && !(labels.includes('so-demo') && soDemo.batelavel)) {
    return { pr: pr.number, titulo: pr.title, vertical: vertical(migs.map((m) => m.filename), pr.title), balde: 'SOLO', motivo: solo.motivo, migrations: migs.map((m) => m.filename), labels }
  }
  const motivo = labels.includes('so-demo') && soDemo.batelavel ? `crítica batelável (so-demo comprovado: ${soDemo.motivo})` : `crítica batelável (${motivoCrit})`
  return { pr: pr.number, titulo: pr.title, vertical: vertical(migs.map((m) => m.filename), pr.title), balde: 'BATELAVEL', motivo, migrations: migs.map((m) => m.filename), labels }
}

function main() {
  const prs = prsAbertas()
  const comMig: Classificacao[] = []
  let vistas = 0
  for (const p of prs) {
    if (LIMITE && comMig.length >= LIMITE) break
    const c = classificar(p)
    vistas++
    if (c) comMig.push(c)
  }

  if (SO_JSON) { process.stdout.write(JSON.stringify({ total: comMig.length, itens: comMig }, null, 2)); return }

  const por: Record<Balde, number> = { ADITIVA: 0, BATELAVEL: 0, SOLO: 0 }
  const porVert: Record<string, Record<Balde, number>> = {}
  for (const c of comMig) {
    por[c.balde]++
    ;(porVert[c.vertical] ??= { ADITIVA: 0, BATELAVEL: 0, SOLO: 0 })[c.balde]++
  }

  // Estimativa de horas: aditivas em lotes de LOTE_MIG_MAX por rodada; batelaváveis em lotes de LOTE_MIG_CRIT_MAX por @pos;
  // SOLO uma por @pos. Aditiva não espera @pos (escala no aditivo), então assumimos ~2 rodadas/h; crítica e SOLO esperam o @pos.
  const hAditiva = Math.ceil(por.ADITIVA / LOTE_MIG_MAX) * 0.5
  const hBatelavel = Math.ceil(por.BATELAVEL / LOTE_MIG_CRIT_MAX) * POS_HORAS
  const hSolo = por.SOLO * POS_HORAS
  const horas = (hAditiva + hBatelavel + hSolo)

  const L: string[] = []
  L.push(`# Fila de migrations — medição (${new Date().toISOString().slice(0, 16)}Z)`)
  L.push(`Repo ${REPO} · PRs abertas não-draft vistas: ${vistas} · com migration: ${comMig.length}`)
  L.push('')
  L.push('| Balde | Qtde | Como publica |')
  L.push('|---|---:|---|')
  L.push(`| ADITIVA | ${por.ADITIVA} | lote de ${LOTE_MIG_MAX}/rodada, não espera @pos |`)
  L.push(`| BATELÁVEL (crítica) | ${por.BATELAVEL} | lote de ${LOTE_MIG_CRIT_MAX}/@pos |`)
  L.push(`| SOLO | ${por.SOLO} | 1 por @pos (serial) |`)
  L.push('')
  L.push('## Por vertical')
  L.push('| Vertical | ADITIVA | BATELÁVEL | SOLO | total |')
  L.push('|---|---:|---:|---:|---:|')
  for (const [v, b] of Object.entries(porVert).sort((a, b) => (b[1].ADITIVA + b[1].BATELAVEL + b[1].SOLO) - (a[1].ADITIVA + a[1].BATELAVEL + a[1].SOLO))) {
    L.push(`| ${v} | ${b.ADITIVA} | ${b.BATELAVEL} | ${b.SOLO} | ${b.ADITIVA + b.BATELAVEL + b.SOLO} |`)
  }
  L.push('')
  L.push(`## Previsão de drenagem (tetos atuais: LOTE_MIG_MAX=${LOTE_MIG_MAX}, LOTE_MIG_CRIT_MAX=${LOTE_MIG_CRIT_MAX}, @pos≈${POS_HORAS} h)`)
  L.push(`- Aditivas: ~${hAditiva.toFixed(1)} h · Bateláveis: ~${hBatelavel.toFixed(1)} h · SOLO: ~${hSolo.toFixed(1)} h`)
  L.push(`- **Total estimado: ~${horas.toFixed(1)} h** (o SOLO domina: ${por.SOLO} × ${POS_HORAS} h).`)
  L.push('')
  L.push('## SOLO em detalhe (o que serializa — o gargalo)')
  L.push('| PR | vertical | motivo (token) |')
  L.push('|---:|---|---|')
  for (const c of comMig.filter((x) => x.balde === 'SOLO').sort((a, b) => a.vertical.localeCompare(b.vertical))) {
    L.push(`| #${c.pr} | ${c.vertical} | ${c.motivo.replace(/\|/g, '/')} |`)
  }
  process.stdout.write(L.join('\n') + '\n')
}

main()
