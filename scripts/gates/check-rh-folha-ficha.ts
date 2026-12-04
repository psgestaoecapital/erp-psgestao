// Gate (CEO 02/12) — SUGESTÃO dos componentes da ficha de custo a partir do recibo
// (passo 6 da spec docs/handoff/CODE_MANUAL_rh_folha_pdf_dominio.md). Prova, sem
// rede e sem banco, que o recibo vira salário base + adicionais + horas extras
// agregadas, sem contar o salário duas vezes e sem descontos. Dados SINTÉTICOS.
import {
  componentesDaFicha, somaComponentes,
} from '../../src/lib/folha/ficha-componentes'
import type { ReciboFuncionario, ReciboVerba } from '../../src/lib/folha/recibo-pdf'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }

const verba = (descricao: string, vencimento: number, over: Partial<ReciboVerba> = {}): ReciboVerba => ({
  codigo: '000', descricao, referencia: '', referencia_horas: null, vencimento, desconto: 0, ...over,
})

function recibo(verbas: ReciboVerba[], salario_base: number | null = 4042.13): ReciboFuncionario {
  return {
    matricula: '28', nome: 'FUNC 28', cbo: null, cargo: null, departamento_cod: null, filial_cod: null,
    admissao: null, tipo: null, salario_base,
    total_vencimentos: 0, total_descontos: 0, liquido: 0,
    base_inss: null, base_fgts: null, base_irrf: null, fgts_mes: null, verbas,
  }
}

// 1) Salário base sempre o primeiro componente, do campo do recibo.
{
  const c = componentesDaFicha(recibo([verba('HORAS NORMAIS', 4041.60, { referencia_horas: 227.30 })]))
  ok(c[0].tipo === 'salario_base' && c[0].valor === 4042.13, 'salário base é o 1º componente, do campo do recibo')
  ok(c.length === 1, 'verba de HORAS NORMAIS não vira componente à parte (não conta o salário 2x)')
}

// 2) Adicionais reconhecidos, cada um no seu tipo.
{
  const c = componentesDaFicha(recibo([
    verba('ADICIONAL DE INSALUBRIDADE', 404.21),
    verba('ADICIONAL NOTURNO', 120.00),
    verba('QUINQUENIO', 200.00),
    verba('ADICIONAL DE PERICULOSIDADE', 500.00),
  ]))
  const tipos = c.map((x) => x.tipo)
  ok(tipos.includes('insalubridade') && tipos.includes('adicional_noturno') && tipos.includes('quinquenio') && tipos.includes('periculosidade'), 'insalubridade, noturno, quinquênio e periculosidade reconhecidos')
  ok(c.every((x) => x.incidencia === 'a confirmar'), 'incidência de todo componente fica "a confirmar"')
}

// 3) Horas extras AGREGADAS num só componente (soma valor e horas).
{
  const c = componentesDaFicha(recibo([
    verba('HORAS EXTRAS 50%', 725.43, { referencia_horas: 17.37 }),
    verba('HORAS EXTRAS 100%', 300.00, { referencia_horas: 5.00 }),
  ]))
  const ex = c.find((x) => x.tipo === 'horas_extras')!
  ok(ex && ex.valor === 1025.43, 'horas extras somadas num componente (725,43 + 300,00 = 1.025,43)')
  ok(ex.referencia_horas === 22.37, 'horas extras somam as horas (17,37 + 5,00 = 22,37)')
}

// 4) Descontos NÃO entram (são do empregado, não do custo).
{
  const c = componentesDaFicha(recibo([
    verba('INSS', 0, { desconto: 447.63 }),
    verba('ADICIONAL NOTURNO', 120.00),
  ]))
  ok(c.filter((x) => x.tipo !== 'salario_base').length === 1, 'INSS (desconto) não vira componente; só o adicional provento')
}

// 5) Sem salário base no campo: cai na verba de HORAS NORMAIS.
{
  const c = componentesDaFicha(recibo([verba('HORAS NORMAIS', 4041.60)], null))
  ok(c[0].tipo === 'salario_base' && c[0].valor === 4041.60, 'sem campo salário base, usa a verba de HORAS NORMAIS')
}

// 6) Provento não reconhecido vira "outro_provento" (nada é descartado em silêncio).
{
  const c = componentesDaFicha(recibo([verba('GRATIFICACAO DE FUNCAO', 350.00)]))
  ok(c.some((x) => x.tipo === 'outro_provento' && x.valor === 350.00), 'provento desconhecido entra como outro_provento')
}

// 7) Soma dos componentes.
{
  const c = componentesDaFicha(recibo([verba('ADICIONAL NOTURNO', 120.00)], 4042.13))
  ok(somaComponentes(c) === 4162.13, 'somaComponentes = 4.042,13 + 120,00 = 4.162,13')
}

if (falhas) { console.error(`\ncheck-rh-folha-ficha: ${falhas} falha(s)`); process.exit(1) }
console.log('\nSugestão dos componentes da ficha de custo (RH folha PDF, passo 6): ok')
