// Gate UP-C1 (RD-106 · Eng. Chefe 07/12): prova o padrão pt-BR de VALOR EXIBIDO (src/lib/formatarBR.ts).
// "R$ 6,50" (nunca "6.50"), separador de milhar ".", decimal ",", negativo com hífen na frente.
// Sem rede, sem banco: só executa as funções puras e confere a saída.
import {
  formatarMoedaBR,
  formatarDecimalBR,
  formatarInteiroBR,
  formatarPercentBR,
} from '../../src/lib/formatarBR'

let falhas = 0
const eq = (got: string, want: string, msg: string) => {
  if (got !== want) { falhas++; console.error('✗', msg, `→ esperava "${want}", veio "${got}"`) }
  else console.log('✓', msg)
}

// moeda
eq(formatarMoedaBR(6.5), 'R$ 6,50', 'moeda: 6.5 → R$ 6,50 (nunca 6.50)')
eq(formatarMoedaBR(1234.56), 'R$ 1.234,56', 'moeda: 1234.56 → R$ 1.234,56 (milhar com ponto)')
eq(formatarMoedaBR(-1234.56), '-R$ 1.234,56', 'moeda: negativo com hífen na frente')
eq(formatarMoedaBR(0), 'R$ 0,00', 'moeda: zero → R$ 0,00')
eq(formatarMoedaBR(0, { vazioSe0: true }), '', 'moeda: vazioSe0 em zero → ""')
eq(formatarMoedaBR(null), '', 'moeda: null → ""')
eq(formatarMoedaBR(undefined), '', 'moeda: undefined → ""')
eq(formatarMoedaBR(Number.NaN), '', 'moeda: NaN → ""')
// sem NBSP (que quebra comparação/copiar-colar)
if (/ /.test(formatarMoedaBR(10))) { falhas++; console.error('✗ moeda não deve conter NBSP') }
else console.log('✓ moeda sem NBSP')

// decimal
eq(formatarDecimalBR(6.5), '6,50', 'decimal: 6.5 → 6,50')
eq(formatarDecimalBR(1234.5, 2), '1.234,50', 'decimal: milhar com ponto')
eq(formatarDecimalBR(3, 0), '3', 'decimal: 0 casas → 3')
eq(formatarDecimalBR(null), '', 'decimal: null → ""')

// inteiro
eq(formatarInteiroBR(1234.5), '1.235', 'inteiro: arredonda e põe milhar → 1.235')
eq(formatarInteiroBR(0), '0', 'inteiro: 0 → 0')
eq(formatarInteiroBR(null), '', 'inteiro: null → ""')

// percentual
eq(formatarPercentBR(12.3), '12,3%', 'percent: 12.3 → 12,3%')
eq(formatarPercentBR(100, 0), '100%', 'percent: 100 com 0 casas → 100%')
eq(formatarPercentBR(null), '', 'percent: null → ""')

if (falhas) { console.error(`\ncheck-formatar-br: ${falhas} falha(s)`); process.exit(1) }
console.log('\ncheck-formatar-br: ok')
