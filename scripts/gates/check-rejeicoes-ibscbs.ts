/**
 * Gate (teste unitário) — tradução das rejeições de totais de IBS/CBS da Reforma (NT 2026.005,
 * produção SEFAZ 14/12/2026) para linguagem do usuário, e extração do cStat de 3 OU 4 dígitos.
 * Prova src/lib/fiscal/rejeicoes-sefaz.ts. Qualquer falha sai com código 1 e QUEBRA O BUILD.
 *
 *   tsx scripts/gates/check-rejeicoes-ibscbs.ts   (ou `npm run gates -- rejeicoes-ibscbs`)
 */
import { extrairCodigoRejeicao, traduzirRejeicaoSefaz } from '../../src/lib/fiscal/rejeicoes-sefaz'

let falhas = 0
function ok(cond: boolean, msg: string): void {
  if (!cond) {
    falhas++
    console.error(`✘ ${msg}`)
  } else {
    console.log(`✓ ${msg}`)
  }
}

// ── 4 dígitos extraídos e traduzidos (IBS/CBS, regular e Simples) ──
for (const [cod, termo] of [
  ['1275', 'IBS'],
  ['1276', 'CBS'],
  ['1277', 'IBS do Simples'],
  ['1284', 'CBS do Simples'],
] as const) {
  ok(extrairCodigoRejeicao(`Rejeicao: ${cod} - totais`) === cod, `extrai cStat 4 dígitos ${cod}`)
  const msg = traduzirRejeicaoSefaz(`Rejeicao: ${cod} - totais inconsistentes`)
  ok(!msg.includes('motivo não informado') && msg.length > 40, `${cod} traduz para mensagem amigável (${termo})`)
  ok(msg.includes(`detalhe SEFAZ: Rejeicao: ${cod}`), `${cod} preserva o detalhe técnico original`)
}

// ── Não regride o caminho de 3 dígitos ──
ok(extrairCodigoRejeicao('539 - Duplicidade de NF-e') === '539', '3 dígitos ainda extraídos (539)')
ok(extrairCodigoRejeicao('cStat 204') === '204', '3 dígitos com prefixo (204)')

// ── Com mais de um número, prefere o código CONHECIDO (não deixa 4 dígitos "lixo" preemptar) ──
ok(extrairCodigoRejeicao('ano 2026: Rejeicao 539 duplicidade') === '539', 'prefere o conhecido 539 sobre 2026')
ok(extrairCodigoRejeicao('item 1500 reais, Rejeicao 1277 total IBS SN') === '1277', 'prefere o conhecido 1277')

// ── Número de 4 dígitos desconhecido: mesmo comportamento de antes (cai no texto cru, sem inventar) ──
{
  const msg = traduzirRejeicaoSefaz('erro no ano 2026')
  ok(msg.includes('erro no ano 2026') && !msg.includes('O que fazer'), '4 dígitos desconhecido → texto cru, sem tradução inventada')
}
ok(extrairCodigoRejeicao('') === undefined, 'vazio → undefined')
ok(extrairCodigoRejeicao(null) === undefined, 'null → undefined')

if (falhas > 0) {
  console.error(`\n[check-rejeicoes-ibscbs] ${falhas} falha(s).`)
  process.exit(1)
}
console.log('\n[check-rejeicoes-ibscbs] OK')
