// Gate (segurança · Protocolo PS a07fa074, camada 6 "anon sem GRANT em tabela de empresa").
// Caixa code-desenvolvedor-3 · achado do Eng. Chefe 12/12: com a chave pública (anon),
// erp_pagar/erp_receber varriam a tabela inteira (statement timeout de 3 s) → DoS do banco.
// Executa a meta já gravada no protocolo: nenhuma tabela de empresa com privilégio para anon.
//
// Esta régua reprova MIGRATION que dê privilégio de TABELA a `anon` ou a `PUBLIC`.
// Sem rede/banco: checagem estática do texto da migration.
//
// PERMITIDO (não é privilégio de dado de tabela):
//   - GRANT EXECUTE ON FUNCTION/ROUTINE ... TO anon   (RPC pública legítima)
//   - GRANT USAGE ON SCHEMA/SEQUENCE ... TO anon
//   - tabela de REFERÊNCIA/catálogo SEM company_id que precise de leitura anônima: ponha,
//     no MESMO comando GRANT, o comentário  -- GRANT-ANON-OK: <motivo (sem company_id)>
//
// REPROVADO:
//   - GRANT {SELECT|INSERT|UPDATE|DELETE|TRUNCATE|REFERENCES|TRIGGER|ALL} ON [TABLE] <x> TO anon/PUBLIC
//   - GRANT ... ON ALL TABLES IN SCHEMA ... TO anon / PUBLIC
import { readFileSync, readdirSync } from 'node:fs'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }

const DIR = 'supabase/migrations'
// Linha-de-base: só guarda migration NOVA. As ~409 tabelas antigas com GRANT a anon são a
// limpeza separada (item 2 do achado 12/12); muitas já foram neutralizadas por REVOKE posterior,
// então varrer o histórico inteiro geraria falso positivo (ex.: v_erp_produtos_estoque, cujo
// GRANT de 20260814120000 já tem anon=false hoje). A régua passa a valer das migrations acima da
// última da main em 12/12 (20261214090145) para a frente.
const CUTOFF_VERSION = '20261214090145'
const versaoDe = (f: string) => (f.match(/^(\d{14})/)?.[1] ?? '')
const arquivos = readdirSync(DIR)
  .filter((f) => f.endsWith('.sql'))
  .filter((f) => versaoDe(f) > CUTOFF_VERSION)
  .sort()

// Captura cada comando GRANT até o ';' MAIS o comentário inline que vier na mesma linha
// (onde fica o marcador de exceção -- GRANT-ANON-OK:).
const comandosGrant = (sql: string): string[] => sql.match(/\bGRANT\b[\s\S]*?;[^\S\n]*(?:--[^\n]*)?/gi) ?? []
const semComentarios = (sql: string) =>
  sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ')

// É um GRANT de privilégio de TABELA para anon/PUBLIC? (analisa o comando sem comentários)
const grantTabelaAnon = (cmdSemComentario: string): boolean => {
  const t = cmdSemComentario.toUpperCase()
  if (!/\bGRANT\b/.test(t)) return false
  if (!/\bTO\s+(ANON|PUBLIC)\b/.test(t)) return false
  // exclusões (não são privilégio de dado de tabela)
  if (/\bON\s+(ALL\s+)?FUNCTION/.test(t) || /\bON\s+(ALL\s+)?ROUTINE/.test(t)) return false
  if (/\bON\s+SCHEMA\b/.test(t) || /\bON\s+(ALL\s+)?SEQUENCE/.test(t)) return false
  if (/\bON\s+DATABASE\b/.test(t) || /\bON\s+TYPE\b/.test(t) || /\bON\s+DOMAIN\b/.test(t) || /\bON\s+LARGE\s+OBJECT\b/.test(t)) return false
  // precisa conceder um privilégio de dado de tabela
  return /\bGRANT\s+(ALL|SELECT|INSERT|UPDATE|DELETE|TRUNCATE|REFERENCES|TRIGGER)/.test(t)
}

const infracoes: string[] = []
for (const f of arquivos) {
  const bruto = readFileSync(`${DIR}/${f}`, 'utf8')
  for (const cmdBruto of comandosGrant(bruto)) {
    const cmd = semComentarios(cmdBruto)
    if (!grantTabelaAnon(cmd)) continue
    if (/GRANT-ANON-OK:/i.test(cmdBruto)) continue // exceção justificada no próprio comando
    infracoes.push(`${f}: ${cmd.replace(/\s+/g, ' ').trim().slice(0, 120)}`)
  }
}

ok(infracoes.length === 0, `nenhuma migration concede privilégio de tabela a anon/PUBLIC (${infracoes.length} infração(ões))`)
if (infracoes.length) {
  console.error('\nMigrations que precisam de REVOKE (ou, se a tabela NÃO tem company_id, do marcador')
  console.error('no próprio GRANT:  -- GRANT-ANON-OK: <motivo>):')
  for (const i of infracoes) console.error('  -', i)
}

if (falhas) { console.error(`\n${falhas} verificação(ões) falharam`); process.exit(1) }
console.log('\ncheck-sem-grant-anon-tabela: ok')
