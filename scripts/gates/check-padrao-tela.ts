// Gate (CEO 28/11, RD-106) — Padrão de Tela PS no banco. Substitui o check-padrao-premium (que não chegou a existir).
// Cobra o padrão SÓ nas telas da P&M (src/app/dashboard/pm) tocadas pela PR, e SÓ nas linhas ADICIONADAS/ALTERADAS
// (a dívida antiga da tela não reprova — some conforme a tela é retrofitada). Emoji-como-ícone já é coberto pelo
// check-icones-premium.ts (todo o app), então aqui NÃO se duplica.
//
// Regras (RD-106), nas linhas novas de .tsx sob src/app/dashboard/pm:
//   1. Sem window.alert/alert/confirm/prompt — usar o padrão de UI, não diálogo cru do navegador.
//   2. Sem cor hex solta (#RGB/#RRGGBB) — usar var(--ps-*) / token. Documentos cliente-facing e semáforo têm token próprio.
//   3. Sem largura mágica em Tailwind arbitrário: max-w-[…] / w-[…px] / min-w-[…px] — usar --ps-pagina-max/--ps-formulario-max.
//   4. Sem font-size solto: text-[…px] / style fontSize numérico/px — usar os tamanhos do token (--ps-fs-*).
//   5. page.tsx NOVO sob pm → tem de usar o casco PaginaPremium (kit RD-106).
// Compara com o merge-base da origin/main; sem base (checkout raso) → aviso, nunca falha. Sem rede, sem banco.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'

const RAIZ_PM = 'src/app/dashboard/pm'
const git = (...a: string[]) =>
  execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 })

function base(): string | null {
  for (const ref of ['origin/main', 'main']) {
    try { const b = git('merge-base', 'HEAD', ref).trim(); if (b) return b } catch { /* próxima ref */ }
  }
  return null
}

const b = base()
if (!b) { console.log('· aviso: sem merge-base com a main — check-padrao-tela não rodou nesta execução'); process.exit(0) }

// arquivos .tsx da P&M adicionados (A) ou alterados (M)
const arquivos = git('diff', '--name-only', '--diff-filter=AM', `${b}...HEAD`).split('\n')
  .filter((f) => f.endsWith('.tsx') && f.startsWith(RAIZ_PM + '/') && existsSync(f))

// status por arquivo (A = novo) para a regra do casco
const statusRaw = git('diff', '--name-status', '--diff-filter=AM', `${b}...HEAD`).split('\n').filter(Boolean)
const novos = new Set(statusRaw.filter((l) => l.startsWith('A')).map((l) => l.split('\t').pop() as string))

// linhas ADICIONADAS do lado "+" (texto), por arquivo
function linhasNovas(f: string): { n: number; txt: string }[] {
  const out: { n: number; txt: string }[] = []
  let diff = ''
  try { diff = git('diff', '--unified=0', `${b}...HEAD`, '--', f) } catch { return out }
  let linha = 0
  for (const raw of diff.split('\n')) {
    const h = raw.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/)
    if (h) { linha = Number(h[1]); continue }
    if (raw.startsWith('+') && !raw.startsWith('+++')) { out.push({ n: linha, txt: raw.slice(1) }); linha++ }
  }
  return out
}

function ehComentario(t: string): boolean {
  const s = t.trim()
  return s.startsWith('//') || s.startsWith('*') || s.startsWith('/*')
}

const REGRAS: { nome: string; re: RegExp }[] = [
  { nome: 'diálogo cru do navegador (window.alert/alert/confirm/prompt)', re: /\b(?:window\.)?(?:alert|confirm|prompt)\s*\(/ },
  { nome: 'cor hex solta — use var(--ps-*)', re: /#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/ },
  { nome: 'largura mágica (max-w-[…]/w-[…px]/min-w-[…px]) — use --ps-pagina-max/--ps-formulario-max', re: /\b(?:max-w|min-w|w)-\[[^\]]*(?:px|rem)[^\]]*\]/ },
  { nome: 'font-size solto (text-[…px]/fontSize) — use --ps-fs-*', re: /text-\[[^\]]*px[^\]]*\]|fontSize\s*:\s*(?:['"`]?\d|\{?\s*\d)/ },
]

let falhas = 0
for (const f of arquivos) {
  for (const { n, txt } of linhasNovas(f)) {
    if (ehComentario(txt)) continue
    for (const r of REGRAS) {
      if (r.re.test(txt)) {
        falhas++
        console.error(`✗ ${f}:${n} (RD-106) ${r.nome}\n    ${txt.trim().slice(0, 140)}`)
      }
    }
  }
  // Casco obrigatório em tela NOVA da P&M
  if (novos.has(f) && f.endsWith('/page.tsx')) {
    const src = readFileSync(f, 'utf8')
    if (!/PaginaPremium/.test(src)) {
      falhas++
      console.error(`✗ ${f} (RD-106) tela P&M nova sem o casco PaginaPremium (src/components/comum/PaginaPremium.tsx)`)
    }
  }
}

if (falhas) {
  console.error(`\n${falhas} violação(ões) do Padrão de Tela PS (RD-106) nas telas da P&M tocadas. Use o casco PaginaPremium e os tokens --ps-* (nada de hex/largura/fonte solta nem diálogo cru). A dívida antiga não tocada não entra.`)
  process.exit(1)
}
console.log('✓ RD-106: padrão de tela PS respeitado nas telas da P&M tocadas')
