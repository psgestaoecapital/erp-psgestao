// Gate RD-108 (CEO 12/12/2026 10:15 — "chamado de cliente vira PRODUTO, nunca personalização"): nada no código pode
// funcionar só para UMA empresa. O sinal mais concreto disso é o id de uma empresa escrito direto no código (UUID
// literal em src/): a tela/rota passa a se comportar diferente para aquele cliente e esconde o problema das outras
// verticais. Comportamento por empresa vem de CONFIGURAÇÃO no banco (parâmetro por company_id), nunca de id cravado.
// Permitidos: ids das empresas DEMO (prefixo b0700000-) e o UUID nulo. PENDENTES = o que já existia em 12/12 — a lista
// só DIMINUI (quem consertar remove a linha). Estático, sem rede.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const PENDENTES = new Set<string>([
  // rotas de teste de integração com empresa real cravada — tarefa ao Dev 3 (12/12): ler a empresa do usuário logado
  'src/app/api/banco/sicoob/ping/route.ts:b26c19c0-bf6d-495b-b8d1-9fa8d6896725',
  'src/app/api/integracoes/iopoint/ping/route.ts:975365cc-9e5a-4251-9022-68c6bfde10d8',
  'src/app/api/omie/sync/route.ts:1163bb56-616b-435d-a9a3-621e562dfb55',
  // seed da DEMO: id fixo de registro de demonstração (não é empresa de cliente)
  'src/app/api/demo/seed/route.ts:c830f980-9be9-40c1-bb46-584cdc92dd65',
])

const UUID = /['"`]([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})['"`]/gi
const PERMITIDO = (u: string) => /^b0700000-/i.test(u) || /^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(u)

function arquivos(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) { if (n !== 'node_modules' && !n.startsWith('.')) arquivos(p, out) }
    else if (/\.(ts|tsx)$/.test(n) && !/\.(test|spec)\.tsx?$/.test(n)) out.push(p)
  }
  return out
}

const novos: string[] = []
const achados = new Set<string>()
for (const f of arquivos('src')) {
  const txt = readFileSync(f, 'utf8')
  for (const m of txt.matchAll(UUID)) {
    const u = m[1].toLowerCase()
    if (PERMITIDO(u)) continue
    const chave = `${f}:${u}`
    achados.add(chave)
    if (!PENDENTES.has(chave)) novos.push(chave)
  }
}

for (const p of PENDENTES) if (!achados.has(p)) console.log(`· pendente já resolvido — remova da lista: ${p}`)

if (novos.length) {
  console.error('✗ RD-108: id de empresa (UUID) escrito direto no código — funcionalidade feita para UM cliente:')
  for (const n of novos) console.error('   ' + n)
  console.error('  Comportamento por empresa vem de configuração no banco (por company_id), nunca de id cravado.')
  console.error('  Para dado de demonstração use as empresas DEMO (prefixo b0700000-).')
  process.exit(1)
}
console.log(`✓ RD-108: nenhum id de empresa novo cravado em src/ (${PENDENTES.size} pendentes antigos em conserto)`)
