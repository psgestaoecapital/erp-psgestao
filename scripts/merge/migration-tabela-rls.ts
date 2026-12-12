// RD-109 (Eng. Chefe 12/12/2026) · prevenção da main vermelha de 12/12 16:41Z (#8934).
// Regra: TODA tabela criada numa migration nova (CREATE TABLE, inclusive CREATE TABLE ... AS e cópias de
// segurança *_bkp_*) tem, NO MESMO ARQUIVO, `ENABLE ROW LEVEL SECURITY` para ela e um `REVOKE ... FROM anon`
// que a cubra. Sem isso a tabela nasce legível pela chave pública (padrão do Supabase) e o
// fn_seguranca_rls_auditar derruba o @pos em produção — só depois do merge.
// Roda no check_migrations (check EXIGIDO pela fila), antes do merge.
//   Uso: tsx scripts/merge/migration-tabela-rls.ts [arquivo.sql ...]   (sem arquivos: migrations novas vs origin/main)
import { readFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

function semComentarios(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ')
}

// Remove corpos de função/DO ($tag$ ... $tag$): CREATE TABLE dentro deles é tabela temporária de execução.
function semCorpos(sql: string): string {
  return sql.replace(/\$([A-Za-z_]*)\$[\s\S]*?\$\1\$/g, ' ')
}

function nomeCurto(n: string): string {
  return n.replace(/"/g, '').replace(/^public\./i, '').toLowerCase()
}

export function tabelasSemProtecao(sqlBruto: string): { tabela: string; falta: string[] }[] {
  const sql = semCorpos(semComentarios(sqlBruto))
  const re = /\bCREATE\s+(?:UNLOGGED\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?((?:"?[A-Za-z_][\w]*"?\.)?"?[A-Za-z_][\w]*"?)/gi
  const tabelas = new Set<string>()
  let m: RegExpExecArray | null
  while ((m = re.exec(sql))) {
    const esquema = m[1].includes('.') ? m[1].split('.')[0].replace(/"/g, '').toLowerCase() : 'public'
    if (esquema !== 'public') continue
    tabelas.add(nomeCurto(m[1]))
  }
  const achados: { tabela: string; falta: string[] }[] = []
  for (const t of tabelas) {
    const alvo = `(?:public\\.)?"?${t}"?`
    const falta: string[] = []
    const rls = new RegExp(`\\bALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:ONLY\\s+)?${alvo}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY`, 'i')
    if (!rls.test(sql)) falta.push('ENABLE ROW LEVEL SECURITY')
    // REVOKE ... ON [TABLE] <lista contendo t> FROM <lista contendo anon ou PUBLIC>
    const revokes = sql.match(/\bREVOKE\b[\s\S]*?;/gi) || []
    const cobre = revokes.some((r) =>
      new RegExp(`\\bON\\b[^;]*?[\\s,]${alvo}(?=[\\s,]|$)[^;]*\\bFROM\\b[^;]*\\b(anon|PUBLIC)\\b`, 'i').test(r)
      || /\bON\s+ALL\s+TABLES\s+IN\s+SCHEMA\s+public\b[\s\S]*\bFROM\b[\s\S]*\b(anon|PUBLIC)\b/i.test(r))
    if (!cobre) falta.push('REVOKE ... FROM anon')
    if (falta.length) achados.push({ tabela: t, falta })
  }
  return achados
}

function migrationsNovas(): string[] {
  try { execFileSync('git', ['rev-parse', '--verify', '-q', 'origin/main'], { stdio: 'ignore' }) } catch {
    console.log('migration-tabela-rls: sem origin/main — nada a checar'); return []
  }
  const out = execFileSync('git', ['diff', '--name-only', '--diff-filter=A', 'origin/main...HEAD', '--', 'supabase/migrations'], { encoding: 'utf8' })
  return out.split('\n').filter((f) => f.endsWith('.sql') && existsSync(f))
}

if (process.argv[1] && /migration-tabela-rls\.ts$/.test(process.argv[1])) {
  const arquivos = process.argv.slice(2).length ? process.argv.slice(2) : migrationsNovas()
  let falhas = 0
  for (const f of arquivos) {
    for (const a of tabelasSemProtecao(readFileSync(f, 'utf8'))) {
      falhas++
      console.error(`✗ ${f}: tabela public.${a.tabela} nasce sem ${a.falta.join(' e sem ')} — acrescente no mesmo arquivo:\n` +
        `    ALTER TABLE public.${a.tabela} ENABLE ROW LEVEL SECURITY;\n    REVOKE ALL ON TABLE public.${a.tabela} FROM anon, PUBLIC;`)
    }
  }
  if (falhas) { console.error(`\nmigration-tabela-rls: ${falhas} tabela(s) nova(s) sem proteção (RD-109, main vermelha 12/12 #8934)`); process.exit(1) }
  console.log(`migration-tabela-rls: OK (${arquivos.length} migration(s) nova(s) conferida(s))`)
}
