/**
 * Gate (RD-107) — base da nota de adiantamento (nota de débito tipo 06, NT 2025.002 v1.60 + NT 2026.008) e a ligação
 * automática com a nota de entrega do mesmo pedido (grupo VD). Prova src/lib/fiscal/rtcNotaDebitoAntecipacao.ts contra
 * B25-80 (1001 e exceções do tipo 06), B25-120 (1162), B25.1-10/20/30 (1139/1009/1289), NB01-10/20/30 (1280/1281),
 * o filtro das chaves automáticas, a emissão DESLIGADA enquanto houver pendência, a migration (achada pelo sufixo) e a
 * fiação (rota e card puxam as chaves do pedido).
 *
 *   tsx scripts/gates/check-rtc-nota-debito-antecipacao.ts   (ou `npm run gates -- nota-debito`)
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import {
  PRE_REQUISITOS_ANTECIPACAO,
  campoIcmsPrevistoFocus,
  camposNotaDebitoFocus,
  chavesAntecipacaoDoPedido,
  conferirNotaDebito,
  pendenciasEmissaoAntecipacao,
  unirChavesAntecipacao,
} from '../../src/lib/fiscal/rtcNotaDebitoAntecipacao'
import { dvChaveNumerica } from '../../src/lib/fiscal/rtcAntecipacao'

let falhas = 0
function ok(cond: boolean, msg: string): void {
  if (!cond) { falhas++; console.error(`✘ ${msg}`) } else console.log(`✓ ${msg}`)
}
const raiz = join(__dirname, '../..')
const ler = (p: string) => readFileSync(join(raiz, p), 'utf8')
const regras = (f: { regra: string }[]) => f.map((x) => x.regra)

// ── Texto da norma no repositório (a regra existe como citada) ──
const xsd = ler('docs/fiscal/xsd/nfe/PL_010i_v1.02/NFe/leiauteNFe_v4.00.xsd')
ok(/name="tpNFDebito"/.test(xsd), 'XSD: tpNFDebito existe')
ok(/name="ICMSPrevistoPagtoAntecip"|name="vICMSPrevisto"/.test(xsd), 'XSD: grupo NB (ICMS previsto) existe')

// ── Regras ──
const itemIbs = { icmsPrevisto: 0 }
ok(conferirNotaDebito({ modelo: 55, finalidade: 'debito', tipoNotaDebito: '06', dataEmissaoISO: '2026-12-20', itens: [itemIbs] }).length === 0, 'débito 06 só com IBS/CBS e ICMS previsto 0 passa')
ok(regras(conferirNotaDebito({ modelo: 55, finalidade: 'debito', tipoNotaDebito: '06', itens: [{}] })).includes('NB01-30'), 'NB01-30: tipo 06 sem ICMS previsto → 1281')
ok(regras(conferirNotaDebito({ modelo: 55, finalidade: 'debito', tipoNotaDebito: '06', itens: [{ temIcms: true, icmsPrevisto: 10 }] })).includes('B25-80'), 'B25-80: débito com ICMS → 1001')
ok(conferirNotaDebito({ modelo: 55, finalidade: 'debito', tipoNotaDebito: '06', dataEmissaoISO: '2026-12-20', itens: [{ temPis: true, temCofins: true, temIpi: true, icmsPrevisto: 0 }] }).length === 0, 'B25-80 exc. 2/3: tipo 06 em 2026 aceita PIS/COFINS/IPI')
ok(regras(conferirNotaDebito({ modelo: 55, finalidade: 'debito', tipoNotaDebito: '06', dataEmissaoISO: '2027-01-05', itens: [{ temPis: true, icmsPrevisto: 0 }] })).includes('B25-80'), 'B25-80 exc. 2: PIS/COFINS no tipo 06 só em 2026')
ok(regras(conferirNotaDebito({ modelo: 55, finalidade: 'debito', tipoNotaDebito: '04', itens: [{ temIpi: true }] })).includes('B25-80'), 'B25-80: IPI fora do tipo 06 → 1001')
ok(regras(conferirNotaDebito({ modelo: 55, finalidade: 'debito', tipoNotaDebito: '04', itens: [{ icmsPrevisto: 0 }] })).includes('NB01-20'), 'NB01-20: ICMS previsto fora do tipo 06 → 1280')
ok(regras(conferirNotaDebito({ modelo: 55, finalidade: 'debito', tipoNotaDebito: '06', tipoOperacao: 0, itens: [itemIbs] })).includes('B25-120'), 'B25-120: débito de entrada → 1162')
ok(regras(conferirNotaDebito({ modelo: 55, finalidade: 'debito', itens: [itemIbs] })).includes('B25.1-20'), 'B25.1-20: débito sem tipo → 1009')
ok(regras(conferirNotaDebito({ modelo: 55, finalidade: 'debito', tipoNotaDebito: '03', itens: [{}] })).includes('B25.1-30'), 'B25.1-30: tipo 03 bloqueado → 1289')
ok(regras(conferirNotaDebito({ modelo: 55, finalidade: 'debito', tipoNotaDebito: '08', itens: [{}] })).includes('B25.1-30'), 'B25.1-30: tipo 08 bloqueado → 1289')
ok(regras(conferirNotaDebito({ modelo: 55, finalidade: 'normal', tipoNotaDebito: '06', itens: [{}] })).includes('B25.1-10'), 'B25.1-10: tipo de débito em nota normal → 1139')
ok(regras(conferirNotaDebito({ modelo: 55, finalidade: 'normal', itens: [{ icmsPrevisto: 0 }] })).includes('NB01-20'), 'NB01-20: ICMS previsto em nota normal → 1280')
ok(regras(conferirNotaDebito({ modelo: 65, finalidade: 'normal', itens: [{ icmsPrevisto: 0 }] })).includes('NB01-10'), 'NB01-10: ICMS previsto na NFC-e → 1280')
ok(conferirNotaDebito({ modelo: 55, finalidade: 'normal', itens: [{ temIcms: true }] }).length === 0, 'nota normal com ICMS: nada muda')
ok(regras(conferirNotaDebito({ modelo: 55, finalidade: 'debito', tipoNotaDebito: '06', itens: [{ icmsPrevisto: 1.005 }] })).includes('XSD-NB02'), 'NB02: no máximo 2 casas')

// ── Emissão desligada (RD-107: nada a confirmar é aplicado) ──
const pend = pendenciasEmissaoAntecipacao(PRE_REQUISITOS_ANTECIPACAO)
ok(pend.length === 3, `emissão desligada: 3 pendências (${pend.length})`)
ok(Object.values(PRE_REQUISITOS_ANTECIPACAO).every((v) => v === false), 'nenhum pré-requisito marcado como pronto sem a PR que o entrega')
ok(pendenciasEmissaoAntecipacao({ ibsCbsProdutoNoEmissor: true, regraRateioAdiantamento: true, regraIcmsPrevisto: true }).length === 0, 'com os três prontos, a lista zera')

// ── Chaves automáticas do pedido ──
const base = '42261211222333000181550010000001231' + '12345678'
const chave = base + String(dvChaveNumerica(base))
const base2 = '42261211222333000181550010000001241' + '12345678'
const chave2 = base2 + String(dvChaveNumerica(base2))
const notas = [
  { chave, status: 'autorizada', finalidade: 'debito', tipo_nota_debito: '06', modelo: '55' },
  { chave: chave2, status: 'cancelada', finalidade: 'debito', tipo_nota_debito: '06', modelo: '55' },
  { chave: chave2, status: 'autorizada', finalidade: 'debito', tipo_nota_debito: '04', modelo: '55' },
  { chave: chave2, status: 'autorizada', finalidade: 'normal', tipo_nota_debito: null, modelo: '55' },
  { chave: '123', status: 'autorizada', finalidade: 'debito', tipo_nota_debito: '06', modelo: '55' },
]
const auto = chavesAntecipacaoDoPedido(notas)
ok(auto.length === 1 && auto[0] === chave, 'automáticas: só débito 06 autorizado com chave válida')
ok(unirChavesAntecipacao(auto, [chave, chave2]).length === 2, 'une automáticas e digitadas sem repetir (VD03-05)')

// ── Provedor ──
ok(camposNotaDebitoFocus({ finalidade: 'debito', tipoNotaDebito: '6' }).tipo_nota_debito === '06', 'provedor: tipo_nota_debito com 2 dígitos')
ok(Object.keys(camposNotaDebitoFocus({ finalidade: 'normal', tipoNotaDebito: '06' })).length === 0, 'provedor: fora do débito nada vai')
ok(campoIcmsPrevistoFocus({ tipoNotaDebito: '06', icmsPrevisto: 0 }).icms_valor_previsto_pagamento_antecipado === 0, 'provedor: ICMS previsto 0 vai (valor válido)')
ok(Object.keys(campoIcmsPrevistoFocus({ tipoNotaDebito: '04', icmsPrevisto: 5 })).length === 0, 'provedor: ICMS previsto só no tipo 06')

// ── Migration e fiação ──
const mig = readdirSync(join(raiz, 'supabase/migrations')).find((f) => f.endsWith('_fiscal_nfe_debito_antecipacao_base.sql'))
ok(!!mig, 'migration da base existe (achada pelo sufixo)')
if (mig) {
  const sql = ler(`supabase/migrations/${mig}`)
  for (const v of ['normal', 'complementar', 'ajuste', 'devolucao', 'debito']) ok(sql.includes(`'${v}'::text`), `CHECK de finalidade mantém/aceita '${v}'`)
  ok(/ADD COLUMN IF NOT EXISTS tipo_nota_debito text;/.test(sql), 'coluna tipo_nota_debito nula, sem default')
  ok(!/\bUPDATE\s+public\./i.test(sql) && !/\bDELETE\s+FROM/i.test(sql), 'sem UPDATE/DELETE em dado de cliente')
  ok(sql.includes("'otc.nfe.nota_adiantamento'"), 'ajuda do bloco cadastrada')
}
const rota = ler('src/app/api/fiscal/nfe/emitir/route.ts')
ok(/chavesAntecipacaoDoPedido\(/.test(rota) && rota.indexOf('chavesAntecipacaoDoPedido(') < rota.indexOf('conferirAntecipacaoNota({'), 'rota: junta as chaves do pedido antes de conferir')
const card = ler('src/components/comum/NFeCard.tsx')
ok(/chave="otc\.nfe\.nota_adiantamento"/.test(card), 'card: bloco com "?"')
ok(/disabled=\{pendenciasAdiantamento\.length > 0\}/.test(card), 'card: botão desligado enquanto houver pendência')
ok(/\.neq\('finalidade', 'debito'\)/.test(card), 'card: nota de adiantamento não vira a "última nota" da entrega')

if (falhas) { console.error(`\n${falhas} falha(s) — nota de adiantamento (RD-107)`); process.exit(1) }
console.log('\n✓ base da nota de adiantamento conforme NT 2025.002 v1.60 + NT 2026.008')
