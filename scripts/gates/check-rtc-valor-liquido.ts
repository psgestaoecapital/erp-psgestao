/**
 * Gate (RD-107 · PR D fatia 1) — valor líquido do item e da nota (NT 2026.008 v1.01, PL_010i v1.02).
 * Prova src/lib/fiscal/rtcValorLiquido.ts contra as regras I11c-20 (1279), W01a-10 (1282),
 * W01a-20 (1283) e a sequência vUnComLiq/vProdLiq do XSD; e confere que o padrão dos valores
 * montados bate com os tipos do pacote (TDec_1110v e TDec_1302 em tiposBasico_v4.00.xsd).
 *
 *   tsx scripts/gates/check-rtc-valor-liquido.ts   (ou `npm run gates -- rtc-valor-liquido`)
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  calcularVProdLiq,
  camposValorLiquidoFocus,
  conferirValorLiquidoNota,
  formatarVUnComLiq,
  montarValorLiquidoItem,
  montarValorLiquidoNota,
  totalVProdLiqTot,
} from '../../src/lib/fiscal/rtcValorLiquido'

let falhas = 0
function ok(cond: boolean, msg: string): void {
  if (!cond) {
    falhas++
    console.error(`✘ ${msg}`)
  } else console.log(`✓ ${msg}`)
}
function lanca(fn: () => unknown): boolean {
  try {
    fn()
    return false
  } catch {
    return true
  }
}

// ── Padrões do XSD do pacote (fonte: tiposBasico_v4.00.xsd do PL_010i v1.02) ──
const tipos = readFileSync(
  join(__dirname, '../../docs/fiscal/xsd/nfe/PL_010i_v1.02/NFe/tiposBasico_v4.00.xsd'),
  'utf8',
)
function padrao(nome: string): RegExp {
  const m = tipos.match(new RegExp(`name="${nome}"[\\s\\S]*?<xs:pattern value="([^"]+)"`))
  if (!m) throw new Error(`tipo ${nome} não achado no XSD`)
  return new RegExp(`^(?:${m[1]})$`)
}
const TDec_1110v = padrao('TDec_1110v')
const TDec_1302 = padrao('TDec_1302')

// ── Formatação do vUnComLiq (TDec_1110v) ──
ok(formatarVUnComLiq('10.5000') === '10.5', 'vUnComLiq tira zeros à direita')
ok(formatarVUnComLiq('3.00') === '3', 'vUnComLiq inteiro sai sem ponto')
ok(formatarVUnComLiq('0') === '0', 'vUnComLiq zero')
ok(formatarVUnComLiq('0.0000000001') === '0.0000000001', 'vUnComLiq com 10 casas')
ok(formatarVUnComLiq(12.34) === '12.34', 'vUnComLiq de número')
ok(lanca(() => formatarVUnComLiq('1.00000000001')), 'vUnComLiq com 11 casas é recusado')
ok(lanca(() => formatarVUnComLiq('-1')), 'vUnComLiq negativo é recusado')
ok(lanca(() => formatarVUnComLiq('123456789012')), 'vUnComLiq com 12 inteiros é recusado')
for (const v of ['10.5', '3', '0', '0.0000000001', '12.34', '99999999999.9999999999']) {
  ok(TDec_1110v.test(formatarVUnComLiq(v)), `vUnComLiq "${v}" casa com TDec_1110v do XSD`)
}

// ── vProdLiq = vUnComLiq × qCom em 2 casas (TDec_1302), sem erro de ponto flutuante ──
ok(calcularVProdLiq('10.5', '3') === '31.50', '10,5 × 3 = 31,50')
ok(calcularVProdLiq('0.1', '3') === '0.30', '0,1 × 3 = 0,30 (sem 0,30000000000000004)')
ok(calcularVProdLiq('1.005', '1') === '1.01', 'arredonda meia-para-cima (1,005 → 1,01)')
ok(calcularVProdLiq('1.0049999999', '1') === '1.00', '1,0049999999 → 1,00')
ok(calcularVProdLiq('2.3333333333', '1.5') === '3.50', '2,3333333333 × 1,5 = 3,50')
ok(calcularVProdLiq('0', '5') === '0.00', 'zero × 5 = 0,00')
ok(lanca(() => calcularVProdLiq('1', '1.00001')), 'qCom com 5 casas é recusado')
for (const [v, q] of [['10.5', '3'], ['0', '5'], ['1234.5678', '10.25']]) {
  ok(TDec_1302.test(calcularVProdLiq(v, q)), `vProdLiq de ${v}×${q} casa com TDec_1302 do XSD`)
}

// ── Item: os dois juntos ou nenhum (sequência do XSD) ──
ok(montarValorLiquidoItem({ qCom: '2' }) === null, 'item sem vUnComLiq sai sem o grupo')
ok(montarValorLiquidoItem({ qCom: '2', vUnComLiq: null }) === null, 'vUnComLiq null → sem grupo')
{
  const it = montarValorLiquidoItem({ qCom: '2', vUnComLiq: '7.25' })
  ok(it?.vUnComLiq === '7.25' && it?.vProdLiq === '14.50', 'item com vUnComLiq leva vUnComLiq e vProdLiq')
}

// ── Total ──
ok(totalVProdLiqTot([null, null]) === null, 'nenhum item com valor líquido → sem vProdLiqTot')
{
  const n = montarValorLiquidoNota([
    { qCom: '3', vUnComLiq: '10.5' },
    { qCom: '1' },
    { qCom: '3', vUnComLiq: '0.1' },
  ])
  ok(n.vProdLiqTot === '31.80', 'vProdLiqTot soma só os itens com valor líquido (31,50 + 0,30)')
  ok(n.itens[1] === null, 'item sem vUnComLiq fica sem grupo dentro da nota')
  ok(conferirValorLiquidoNota({
    finNFe: 1,
    itens: [
      { qCom: '3', ...n.itens[0]! },
      { qCom: '1' },
      { qCom: '3', ...n.itens[2]! },
    ],
    vProdLiqTot: n.vProdLiqTot,
  }).length === 0, 'nota montada pelo módulo passa nas próprias regras')
}

// ── Regras de validação da NT ──
const regras = (f: ReturnType<typeof conferirValorLiquidoNota>) => f.map((x) => `${x.regra}:${x.codigo ?? '-'}`).join(',')
ok(conferirValorLiquidoNota({ finNFe: 1, itens: [{ qCom: '1' }] }).length === 0,
  'I11c-10 é implementação futura: nota sem vProdLiq passa')
ok(regras(conferirValorLiquidoNota({
  finNFe: 1, itens: [{ qCom: '3', vUnComLiq: '10.5', vProdLiq: '31.52' }], vProdLiqTot: '31.52',
})) === 'I11c-20:1279', 'I11c-20: diferença de 0,02 → rejeição 1279')
ok(conferirValorLiquidoNota({
  finNFe: 1, itens: [{ qCom: '3', vUnComLiq: '10.5', vProdLiq: '31.51' }], vProdLiqTot: '31.51',
}).length === 0, 'I11c-20: diferença de 0,01 está na tolerância')
ok(conferirValorLiquidoNota({
  finNFe: 1, itens: [{ qCom: '3', vUnComLiq: '10.5', vProdLiq: '31.49' }], vProdLiqTot: '31.49',
}).length === 0, 'I11c-20: tolerância vale para menos também')
ok(conferirValorLiquidoNota({
  finNFe: 4, itens: [{ qCom: '3', vUnComLiq: '10.5', vProdLiq: '40.00' }], vProdLiqTot: '40.00',
}).length === 0, 'I11c-20 só vale para finNFe=1 (devolução não é conferida)')
ok(regras(conferirValorLiquidoNota({
  finNFe: 1, itens: [{ qCom: '3', vUnComLiq: '10.5', vProdLiq: '31.50' }],
})) === 'W01a-10:1282', 'W01a-10: item com vProdLiq e sem vProdLiqTot → 1282')
ok(regras(conferirValorLiquidoNota({
  finNFe: 1,
  itens: [
    { qCom: '3', vUnComLiq: '10.5', vProdLiq: '31.50' },
    { qCom: '1', vUnComLiq: '2', vProdLiq: '2.00' },
  ],
  vProdLiqTot: '33.49',
})) === 'W01a-20:1283', 'W01a-20: total ≠ soma dos itens → 1283')
ok(regras(conferirValorLiquidoNota({
  finNFe: 1, itens: [{ qCom: '1' }], vProdLiqTot: '5.00',
})) === 'W01a-20:1283', 'W01a-20: total informado sem nenhum item líquido → 1283')
ok(regras(conferirValorLiquidoNota({
  finNFe: 1, itens: [{ qCom: '1', vUnComLiq: '5' }],
})) === 'XSD-sequencia:-', 'vUnComLiq sem vProdLiq quebra a sequência do XSD')

// ── Campos do provedor (nomes do CEO 08/12): só saem com o dado; nunca zero de enfeite ──
ok(Object.keys(camposValorLiquidoFocus({ quantidade: 2 })).length === 0, 'provedor: item sem valor líquido não manda nada')
ok(Object.keys(camposValorLiquidoFocus({ quantidade: 2, valorLiquidoUnitario: null })).length === 0, 'provedor: null não manda nada')
{
  const c = camposValorLiquidoFocus({ quantidade: 2, valorLiquidoUnitario: '7.25' })
  ok(c.valor_liquido_unitario === '7.25' && c.valor_liquido_produto === '14.50',
    'provedor: valor_liquido_unitario + valor_liquido_produto (= vUnComLiq × qCom)')
  ok(!('valor_liquido_produtos' in c), 'provedor: total não é enviado (o provedor soma)')
}
{
  const fonte = readFileSync(join(__dirname, '../../src/lib/fiscal/providers/focusnfe.ts'), 'utf8')
  ok((fonte.match(/\.\.\.camposValorLiquidoFocus\(item\)/g) ?? []).length === 2,
    'provedor: NF-e e NFC-e montam o valor líquido do item pelo módulo')
}

if (falhas) {
  console.error(`\n${falhas} falha(s) no valor líquido (NT 2026.008).`)
  process.exit(1)
}
console.log('\nValor líquido (NT 2026.008 · PL_010i v1.02): OK')
