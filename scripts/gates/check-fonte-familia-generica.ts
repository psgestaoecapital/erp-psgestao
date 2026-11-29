// Gate (RD-106, auditoria premium do Eng. Chefe 29/11 — causa raiz nº 1) — fontFamily sempre com família genérica.
// Em Windows, `fontFamily: 'var(--ps-font-title, "Plus Jakarta Sans")'` SEM genérico cai no serifado padrão
// (Times New Roman) quando a var não está publicada e a fonte não está instalada. A cadeia de fontes tem de
// terminar numa família genérica (sans-serif/serif/monospace/system-ui/…), que o navegador sempre resolve.
//
// Regra, SÓ nas linhas ADICIONADAS/ALTERADAS de .ts/.tsx (a dívida antiga não tocada não reprova — some conforme
// o código é retrofitado, igual ao check-padrao-tela.ts): toda declaração `fontFamily:` cujo VALOR é um literal de
// string (sem interpolação ${}) tem de conter uma família genérica. Valor que é identificador/acesso a objeto
// (ex.: fontFamily: FONTE / tokens.x) ou template com ${…} é ignorado — não dá para julgar estaticamente.
// Compara com o merge-base da origin/main; sem base (checkout raso) → aviso, nunca falha. Sem rede, sem banco.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'

const git = (...a: string[]) =>
  execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 })

function base(): string | null {
  for (const ref of ['origin/main', 'main']) {
    try { const b = git('merge-base', 'HEAD', ref).trim(); if (b) return b } catch { /* próxima ref */ }
  }
  return null
}

const b = base()
if (!b) { console.log('· aviso: sem merge-base com a main — check-fonte-familia-generica não rodou nesta execução'); process.exit(0) }

const arquivos = git('diff', '--name-only', '--diff-filter=AM', `${b}...HEAD`).split('\n')
  .filter((f) => (f.endsWith('.tsx') || f.endsWith('.ts')) && f.startsWith('src/') && existsSync(f))

// Palavras-chave de família genérica do CSS (qualquer uma encerra a cadeia com segurança).
const GENERICAS = /\b(?:sans-serif|serif|monospace|system-ui|ui-sans-serif|ui-serif|ui-monospace|ui-rounded|cursive|fantasy|emoji|math|fangsong|inherit|initial|revert(?:-layer)?|unset)\b/i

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

// Extrai o VALOR literal de string de um `fontFamily:` (JS/TS). Devolve null quando não é string literal simples.
function valorStringLiteral(txt: string): string | null {
  const m = txt.match(/fontFamily\s*:\s*(['"`])((?:\\.|(?!\1).)*)\1/)
  if (!m) return null
  const aspa = m[1]
  const valor = m[2]
  if (aspa === '`' && /\$\{/.test(valor)) return null // template com interpolação → não julga
  return valor
}

let falhas = 0
for (const f of arquivos) {
  for (const { n, txt } of linhasNovas(f)) {
    const s = txt.trim()
    if (s.startsWith('//') || s.startsWith('*') || s.startsWith('/*')) continue
    if (!/fontFamily\s*:/.test(txt)) continue
    const valor = valorStringLiteral(txt)
    if (valor === null) continue // identificador/acesso/template → ignora
    if (!GENERICAS.test(valor)) {
      falhas++
      console.error(`✗ ${f}:${n} (RD-106) fontFamily sem família genérica no fim da cadeia — acrescente , system-ui, sans-serif (ou serif/monospace conforme o caso)\n    ${s.slice(0, 160)}`)
    }
  }
}

if (falhas) {
  console.error(`\n${falhas} fontFamily sem família genérica nas linhas novas. A cadeia tem de terminar numa família genérica para nunca cair no serifado padrão do navegador (causa raiz nº 1 da auditoria premium). A dívida antiga não tocada não entra.`)
  process.exit(1)
}
console.log('✓ RD-106: todo fontFamily novo termina em família genérica')
