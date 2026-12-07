// Gate (CEO 07/12, P0 · Simulador de compra de gado) — teste de aceitação do cálculo, sem rede nem banco.
// Cenário do CEO (fixado em 07/12): 200 kg a R$ 18,80/kg, GMD 0,45, custo R$ 1,31/cab/dia (custo direto real da
// Umuarama), mortalidade 2%, venda 450 kg a R$ 13,62/kg, margem 10% → preço máximo R$ 23,66/kg (R$ 4.732,60 por cabeça),
// 556 dias e equilíbrio R$ 26,39/kg (arredondamento ±0,01). O cenário original com custo R$ 1,57 (R$ 22,94/kg e
// R$ 25,67/kg) segue conferido. Também confere a troca R$/kg ↔ R$/cabeça, a sensibilidade e o veredito.
import {
  calcular, sensibilidade, validar, CENARIO_ACEITACAO, FATORES_GMD, FATORES_PRECO_VENDA,
} from '../../src/lib/agro/simuladorCompra'

let falhas = 0
const ok = (cond: boolean, msg: string) => {
  if (cond) console.log(`✓ ${msg}`)
  else { falhas++; console.error(`✗ ${msg}`) }
}
const perto = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol + 1e-9
const r2 = (v: number) => Math.round(v * 100) / 100

const r = calcular(CENARIO_ACEITACAO)
ok(validar(CENARIO_ACEITACAO).length === 0, 'cenário do CEO é válido')
ok(perto(r2(r.preco_max_kg), 23.66, 0.01), `preço máximo R$ 23,66/kg (deu ${r.preco_max_kg.toFixed(4)})`)
ok(perto(r2(r.preco_max_cabeca), 4732.6, 0.01), `preço máximo R$ 4.732,60/cabeça (deu ${r.preco_max_cabeca.toFixed(2)})`)
ok(Math.round(r.dias) === 556, `556 dias (deu ${r.dias.toFixed(2)})`)
ok(perto(r2(r.equilibrio_kg), 26.39, 0.01), `equilíbrio R$ 26,39/kg (deu ${r.equilibrio_kg.toFixed(4)})`)
const r157 = calcular({ ...CENARIO_ACEITACAO, custo_dia: 1.57 })
ok(perto(r2(r157.preco_max_kg), 22.94, 0.01) && perto(r2(r157.equilibrio_kg), 25.67, 0.01), `com custo R$ 1,57: máximo R$ 22,94/kg e equilíbrio R$ 25,67/kg (deu ${r157.preco_max_kg.toFixed(2)} e ${r157.equilibrio_kg.toFixed(2)})`)
ok(perto(r.receita, 450 * 13.62 * 0.98, 1e-6), 'receita = peso_venda × preço_venda × (1 − mortalidade)')
ok(perto(r.investido, r.compra + r.manutencao, 1e-9) && perto(r.resultado, r.receita - r.investido, 1e-9), 'investido = compra + manutenção; resultado = receita − investido')
ok(r.veredito === 'atinge', 'R$ 18,80 pedido < R$ 23,66 máximo → "atinge a margem"')

// R$/cabeça → R$/kg: 3.760 por cabeça de 200 kg = 18,80/kg (mesmo resultado)
const porCabeca = calcular({ ...CENARIO_ACEITACAO, preco_unidade: 'cabeca', preco_pedido: 3760 })
ok(perto(porCabeca.preco_pedido_kg, 18.8, 1e-9) && perto(porCabeca.preco_max_kg, r.preco_max_kg, 1e-9), 'troca R$/cabeça ↔ R$/kg dá o mesmo resultado')

// comissão e frete entram nas fórmulas exatas
const cf = calcular({ ...CENARIO_ACEITACAO, comissao_pct: 3, frete: 50 })
const esperado = (cf.receita / 1.1 - cf.manutencao - 50) / (200 * 1.03)
ok(perto(cf.preco_max_kg, esperado, 1e-9), 'preço máximo com comissão 3% e frete R$ 50/cab segue a fórmula exata')
ok(perto(cf.compra, 200 * 18.8 * 1.03 + 50, 1e-9), 'compra = peso × preço × (1 + comissão) + frete')

// vereditos
ok(calcular({ ...CENARIO_ACEITACAO, preco_pedido: 25 }).veredito === 'empata', 'entre o máximo e o equilíbrio → "só se paga"')
ok(calcular({ ...CENARIO_ACEITACAO, preco_pedido: 27 }).veredito === 'prejuizo', 'acima do equilíbrio → "dá prejuízo"')

// sensibilidade 5 × 3, célula central = cenário atual
const s = sensibilidade(CENARIO_ACEITACAO)
ok(s.length === FATORES_GMD.length && s.every((l) => l.length === FATORES_PRECO_VENDA.length), 'sensibilidade 5 linhas (GMD) × 3 colunas (preço de venda)')
ok(s[2][1].atual && perto(s[2][1].preco_max_kg, r.preco_max_kg, 1e-9) && s.flat().filter((c) => c.atual).length === 1, 'só a célula central é a atual e bate com o preço máximo')
ok(s[0][1].preco_max_kg < s[4][1].preco_max_kg && s[2][0].preco_max_kg < s[2][2].preco_max_kg, 'mais GMD e mais preço de venda → preço máximo maior')

// validação
ok(validar({ ...CENARIO_ACEITACAO, gmd: 0 }).some((e) => e.campo === 'gmd'), 'GMD zero é recusado (campo obrigatório sem medição)')
ok(validar({ ...CENARIO_ACEITACAO, peso_venda: 180 }).some((e) => e.campo === 'peso_venda'), 'peso de venda menor que o de compra é recusado')

if (falhas) { console.error(`\n${falhas} falha(s) no simulador de compra de gado`); process.exit(1) }
console.log('✓ simulador de compra de gado: cenário do CEO e fórmulas conferidos')
