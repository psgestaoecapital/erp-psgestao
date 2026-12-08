// Gate (P&M · CEO 28/11 10:08 — parte 2 da limpeza da agência piloto). Impede que volte a acontecer o vazamento que
// a parte 1 (#6474) consertou: 3 pessoas "[DEMO]" (Ana/Bruno/Carla) tinham sido semeadas em agency_equipe de uma
// empresa REAL (is_demo=false) e contavam na capacidade da equipe.
//
// REGRA: uma migration/seed NOVA ou ALTERADA não pode INSERIR uma pessoa marcada "[DEMO]" numa TABELA DE EQUIPE
// (agency_equipe, projetos_equipe, projetos_equipe_membro) sem GUARDA de empresa de demonstração — ou seja, a escrita
// tem de estar presa a companies.is_demo = true, ou aos ids fixos da DEMO (b0700000-…). Semente legítima da DEMO já
// tem essa guarda e passa; um vazamento como o da piloto (INSERT direto, sem is_demo) reprova.
//
// Escopo NARROW e viés SOLO/segurança (qualquer dúvida → reprova):
//   · só olha arquivos .sql ADICIONADOS/ALTERADOS vs o merge-base da main (dívida histórica não entra);
//   · só o verbo INSERT (UPDATE/soft-delete como o da parte 1 não é alvo); só o marcador literal "[DEMO]";
//   · NÃO sinaliza INSERT em audit_log* (trilha), nem o marcador em COMENTÁRIO (-- ou /* */) ou fora de um INSERT de equipe.
// Sem rede, sem banco. Sem merge-base (checkout raso) → aviso, nunca falha.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'

const TABELAS_EQUIPE = ['agency_equipe', 'projetos_equipe_membro', 'projetos_equipe']
const MARCADOR = '[DEMO]'
const git = (...a: string[]) =>
  execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 })

function base(): string | null {
  for (const ref of ['origin/main', 'main']) {
    try { const b = git('merge-base', 'HEAD', ref).trim(); if (b) return b } catch { /* próxima ref */ }
  }
  return null
}

// Remove comentários SQL (-- até o fim da linha e /* … */), preservando o resto do texto.
function semComentarios(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
}

// Uma escrita é "guardada" quando o trecho se prende a empresa de demonstração.
function temGuardaDemo(trecho: string): boolean {
  if (/is_demo\s*(=\s*true|is\s+true|is\s+distinct\s+from\s+false)/i.test(trecho)) return true
  // ids fixos das empresas DEMO (b0700000-0000-4000-a000-00000000000X)
  if (/b0700000-0000-4000-a000-0000000000/i.test(trecho)) return true
  return false
}

const b = base()
if (!b) { console.log('· aviso: sem merge-base com a main — check-seed-demo-equipe-guard não rodou nesta execução'); process.exit(0) }

const arquivos = git('diff', '--name-only', '--diff-filter=AM', `${b}...HEAD`).split('\n')
  .filter((f) => f.endsWith('.sql') && existsSync(f))

const tabelasRe = TABELAS_EQUIPE.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
// pega "INSERT INTO [public.]<tabela de equipe>" até o próximo ';'
const insertRe = new RegExp(`insert\\s+into\\s+(?:public\\.)?(?:${tabelasRe})\\b[\\s\\S]*?;`, 'gi')

let falhas = 0
for (const f of arquivos) {
  const sql = semComentarios(readFileSync(f, 'utf8'))
  for (const m of sql.matchAll(insertRe)) {
    const stmt = m[0]
    if (!stmt.includes(MARCADOR)) continue            // só INSERT de equipe que carrega "[DEMO]"
    // guarda no próprio statement OU no arquivo (função com IF is_demo … no corpo que envolve o INSERT)
    if (temGuardaDemo(stmt) || temGuardaDemo(sql)) continue
    falhas++
    const tabela = /insert\s+into\s+(?:public\.)?([a-z_]+)/i.exec(stmt)?.[1] ?? '?'
    console.error(`✗ ${f}: INSERT de pessoa "[DEMO]" em ${tabela} SEM guarda de empresa de demonstração ` +
      `(companies.is_demo = true ou id b0700000-…). Semente só pode gravar [DEMO] em empresa de demonstração.`)
  }
}

if (falhas) {
  console.error(`\n${falhas} INSERT de "[DEMO]" em tabela de equipe sem guarda is_demo (CEO 28/11). ` +
    `Prenda a escrita a companies.is_demo = true (ou aos ids b0700000-…) — como a parte 1 (#6474) consertou na agência piloto.`)
  process.exit(1)
}
console.log('✓ nenhuma semente [DEMO] em tabela de equipe sem guarda is_demo (CEO 28/11)')
