// Gate (CEO 07/12, P0 · Simulador de compra de gado) — teste de aceitação do cálculo, sem rede nem banco.
// Cenário do CEO (fixado em 07/12): 200 kg a R$ 18,80/kg, GMD 0,45, custo R$ 1,31/cab/dia (custo direto real da
// Umuarama), mortalidade 2%, venda 450 kg a R$ 13,62/kg, margem 10% → preço máximo R$ 23,66/kg (R$ 4.732,60 por cabeça),
// 556 dias e equilíbrio R$ 26,39/kg (arredondamento ±0,01). O cenário original com custo R$ 1,57 (R$ 22,94/kg e
// R$ 25,67/kg) segue conferido. Também confere a troca R$/kg ↔ R$/cabeça, a sensibilidade e o veredito.
import {
  calcular, sensibilidade, validar, CENARIO_ACEITACAO, FATORES_GMD, FATORES_PRECO_VENDA,
  arrobaParaKg, kgParaArroba, precoVendaKg, referenciaVenda, fraseResumo, fraseVeredito, alavancas,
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

// ── 2ª entrega (CEO 07/12): memória de cálculo "Como chegamos a este preço" — os 5 passos ──
ok(perto(r2(r.receita_bruta), 6129, 0.001), `passo 1: 450 kg × R$ 13,62 = R$ 6.129,00 (deu ${r.receita_bruta.toFixed(2)})`)
ok(perto(r2(r.receita), 6006.42, 0.001), `passo 1: receita esperada R$ 6.006,42 (deu ${r.receita.toFixed(2)})`)
ok(perto(r2(r.receita_apos_margem), 5460.38, 0.001), `passo 2: R$ 6.006,42 ÷ 1,10 = R$ 5.460,38 (deu ${r.receita_apos_margem.toFixed(2)})`)
ok(Math.round(r.dias) === 556 && perto(r2(r.manutencao), 727.78, 0.001), `passo 3: 556 dias e manutenção R$ 727,78 (deu ${r.manutencao.toFixed(2)})`)
ok(perto(r2(r.sobra_animal), 4732.6, 0.001), `passo 4: sobra para o animal R$ 4.732,60 (deu ${r.sobra_animal.toFixed(2)})`)
ok(perto(r2(r.sobra_animal / 200 / 1), 23.66, 0.001) && perto(r.sobra_animal / (200 * 1), r.preco_max_kg, 1e-9), 'passo 5: R$ 4.732,60 ÷ 200 kg ÷ 1 = R$ 23,66/kg = preço máximo')
const fmtR = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const fmtP = (v: number) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`
const resumo = fraseResumo(CENARIO_ACEITACAO, r, fmtR, fmtP).replace(/\u00a0/g, ' ')
ok(resumo === 'Para ganhar 10%, você pode pagar até R$ 23,66/kg (R$ 4.732,60 por cabeça). Pagando R$ 18,80/kg, sobra R$ 1.518,64 por cabeça (33,8%). Acima de R$ 26,39/kg a compra dá prejuízo.', `frase-resumo do CEO (deu: ${resumo})`)
const alav = alavancas(CENARIO_ACEITACAO, 3.25)
ok(alav.gmd > r.preco_max_kg && alav.venda > r.preco_max_kg && alav.custo != null && alav.custo < r.preco_max_kg, '"o que mais mexe": +GMD e +R$ 1/kg na venda sobem o máximo; direto + administrativo baixa')
ok(fraseVeredito(calcular({ ...CENARIO_ACEITACAO, preco_pedido: 25 }), (v) => String(v)).startsWith('Se paga, mas não chega à margem'), 'legenda: "se paga, mas não chega à margem"')

// ── arroba: 3 convenções, tudo em R$/kg vivo ──
ok(perto(r2(arrobaParaKg(564, 'reposicao30')), 18.8, 0.001), 'R$ 564/@ reposição = R$ 18,80/kg vivo')
ok(perto(r2(arrobaParaKg(282, 'vivo15')), 18.8, 0.001), 'R$ 282/@ de 15 kg vivos = R$ 18,80/kg vivo')
ok(perto(r2(arrobaParaKg(392.88, 'carcaca', 52)), 13.62, 0.001), 'R$ 392,88/@ carcaça × 52% = R$ 13,62/kg vivo')
ok(perto(r2(precoVendaKg({ preco_venda: 392.88, preco_venda_unidade: 'arroba_carcaca', rendimento_venda_pct: 52 })), 13.62, 0.001), 'preço de venda em R$/@ de carcaça × 52% = R$ 13,62/kg')
const porArroba = calcular({ ...CENARIO_ACEITACAO, preco_unidade: 'arroba', arroba_convencao: 'reposicao30', preco_pedido: 564 })
ok(perto(porArroba.preco_pedido_kg, 18.8, 1e-9) && perto(porArroba.preco_max_kg, r.preco_max_kg, 1e-9), 'compra em R$/@ reposição dá o mesmo preço máximo que em R$/kg')
ok(perto(r2(porArroba.preco_max_arroba), r2(kgParaArroba(r.preco_max_kg, 'reposicao30')), 0.001) && perto(r2(r.preco_max_arroba), 709.89, 0.01), `resultado em R$/@ reposição: máximo R$ 709,89/@ (deu ${r.preco_max_arroba.toFixed(2)})`)
const vendaArroba = calcular({ ...CENARIO_ACEITACAO, preco_venda_unidade: 'arroba_carcaca', preco_venda: 392.88, rendimento_venda_pct: 52 })
ok(perto(r2(vendaArroba.preco_max_kg), 23.66, 0.01), `venda em R$/@ carcaça (392,88 × 52%) dá o mesmo máximo R$ 23,66/kg (deu ${vendaArroba.preco_max_kg.toFixed(4)})`)

// ── P0: preço de venda nunca herda a categoria de COMPRA ──
const vendasUmu = [{ categoria: 'bezerro', preco_kg: 18.8 }, { categoria: 'matriz', preco_kg: 13.62 }]
ok(referenciaVenda(vendasUmu, '') === null && referenciaVenda(vendasUmu, null) === null, 'compra Bezerro + categoria de venda vazia → sem referência (preço de venda vazio)')
ok(referenciaVenda(vendasUmu, 'boi')?.preco_kg == null, 'categoria de venda sem vendas → sem referência')
ok(referenciaVenda(vendasUmu, 'matriz')?.preco_kg === 13.62, 'categoria de venda com vendas → referência dela')
const semVenda = { ...CENARIO_ACEITACAO, categoria: 'bezerro', categoria_venda: '', preco_venda: NaN }
ok(validar(semVenda).some((e) => e.campo === 'preco_venda' && /terminado/.test(e.mensagem)), 'sem preço de venda: obrigatório ("informe o preço do animal terminado") e não calcula')

if (falhas) { console.error(`\n${falhas} falha(s) no simulador de compra de gado`); process.exit(1) }
console.log('✓ simulador de compra de gado: cenário do CEO e fórmulas conferidos')
