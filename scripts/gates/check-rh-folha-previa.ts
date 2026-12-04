// Gate (CEO 02/12) — PRÉVIA DE MUDANÇAS do leitor de folha do Domínio (passo 4 da
// spec docs/handoff/CODE_MANUAL_rh_folha_pdf_dominio.md). Prova, sem rede e sem
// banco, que a comparação dos recibos do mês com a base devolve os grupos certos
// e que "sem folha" NUNCA desativa sozinho (só sinaliza). Dados SINTÉTICOS.
import {
  compararFolha, contarMudancas, type BaseFuncionario, type HistoricoHoras,
} from '../../src/lib/folha/recibo-previa'
import type { ReciboFuncionario } from '../../src/lib/folha/recibo-pdf'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }

function recibo(mat: string, over: Partial<ReciboFuncionario> = {}): ReciboFuncionario {
  return {
    matricula: mat, nome: `FUNC ${mat}`, cbo: '7842-05',
    cargo: 'OPERADOR DE MAQUINAS E EQUIPAMENTOS(DESOSSA)',
    departamento_cod: '2', filial_cod: '1', admissao: '2019-03-01', tipo: 'Mensalista',
    salario_base: 4042.13,
    total_vencimentos: 4767.03, total_descontos: 447.63, liquido: 4319.40,
    base_inss: 4767.03, base_fgts: 4767.03, base_irrf: 4319.40, fgts_mes: 369.01,
    verbas: [],
    ...over,
  }
}

function base(mat: string, over: Partial<BaseFuncionario> = {}): BaseFuncionario {
  return { matricula: mat, nome: `FUNC ${mat}`, cargo: 'OPERADOR DE MAQUINAS E EQUIPAMENTOS(DESOSSA)', departamento_cod: '2', salario_base: 4042.13, ...over }
}

// 1) Admitido: matrícula no recibo que não existe na base.
{
  const p = compararFolha({ recibos: [recibo('100')], base: [] })
  ok(p.admitidos.length === 1 && p.admitidos[0].matricula === '100', 'matrícula nova entra em admitidos')
  ok(p.mudou_cargo.length === 0, 'admitido não gera "mudou de cargo"')
}

// 2) Sem folha: está na base mas não veio recibo — sinaliza, NÃO desativa.
{
  const p = compararFolha({ recibos: [recibo('28')], base: [base('28'), base('29', { nome: 'ANTIGO' })] })
  ok(p.sem_folha.length === 1 && p.sem_folha[0].matricula === '29', 'quem não veio no mês entra em sem_folha')
  ok(p.admitidos.length === 0, 'quem está na base não é admitido')
  // a função só devolve a lista; não há campo de desativação (nunca desativa sozinho)
  ok(!('desativar' in (p.sem_folha[0] as object)), 'sem_folha só sinaliza, não desativa')
}

// 3) Mudou de cargo / departamento / salário base, cada um no seu grupo.
{
  const r = recibo('28', { cargo: 'ENCARREGADO DE PRODUCAO', departamento_cod: '3', salario_base: 5200.00 })
  const p = compararFolha({ recibos: [r], base: [base('28')] })
  ok(p.mudou_cargo.length === 1 && p.mudou_cargo[0].para === 'ENCARREGADO DE PRODUCAO', 'mudança de cargo detectada com de→para')
  ok(p.mudou_departamento.length === 1 && p.mudou_departamento[0].de === '2' && p.mudou_departamento[0].para === '3', 'mudança de departamento detectada')
  ok(p.mudou_salario_base.length === 1 && p.mudou_salario_base[0].para === 5200.00, 'mudança de salário base detectada')
}

// 4) Sem mudança: cargo igual com caixa/espaço diferente não conta; 1 centavo não conta.
{
  const r = recibo('28', { cargo: '  operador de maquinas e equipamentos(desossa) ', salario_base: 4042.14 })
  const p = compararFolha({ recibos: [r], base: [base('28')] })
  ok(p.mudou_cargo.length === 0, 'cargo igual (só caixa/espaço) não vira mudança')
  ok(p.mudou_salario_base.length === 0, 'diferença de 1 centavo no salário não vira mudança')
}

// 5) Horas extras fora do normal: acima de 2× a média dos 3 meses.
{
  const r = recibo('28', { verbas: [
    { codigo: '050', descricao: 'HORAS EXTRAS 50%', referencia: '40:00', referencia_horas: 40, vencimento: 1000, desconto: 0 },
  ] })
  const hist: HistoricoHoras[] = [{ matricula: '28', media_extras_horas: 15, media_faltas_horas: 0 }]
  const p = compararFolha({ recibos: [r], base: [base('28')], historico: hist })
  ok(p.horas_fora.some((h) => h.tipo === 'extras' && h.horas === 40), '40h extras > 2×15 sinaliza horas_fora')
}

// 5b) Extras dentro do normal não sinaliza; sem histórico não sinaliza (sem alarme falso).
{
  const r = recibo('28', { verbas: [
    { codigo: '050', descricao: 'HORAS EXTRAS 50%', referencia: '20:00', referencia_horas: 20, vencimento: 500, desconto: 0 },
  ] })
  const dentro = compararFolha({ recibos: [r], base: [base('28')], historico: [{ matricula: '28', media_extras_horas: 15, media_faltas_horas: 0 }] })
  ok(dentro.horas_fora.length === 0, '20h extras < 2×15 não sinaliza')
  const semHist = compararFolha({ recibos: [r], base: [base('28')] })
  ok(semHist.horas_fora.length === 0, 'sem histórico de 3 meses não há sinal de horas fora do normal')
}

// 6) Faltas fora do normal, pelo padrão da descrição.
{
  const r = recibo('28', { verbas: [
    { codigo: '920', descricao: 'FALTAS', referencia: '16:00', referencia_horas: 16, vencimento: 0, desconto: 300 },
  ] })
  const p = compararFolha({ recibos: [r], base: [base('28')], historico: [{ matricula: '28', media_extras_horas: 0, media_faltas_horas: 2 }] })
  ok(p.horas_fora.some((h) => h.tipo === 'faltas' && h.horas === 16), '16h de falta > 2×2 sinaliza falta fora do normal')
}

// 7) Contagem total de mudanças para o cabeçalho.
{
  const r = recibo('28', { cargo: 'OUTRO CARGO' })
  const p = compararFolha({ recibos: [r, recibo('100')], base: [base('28'), base('29')] })
  // 100 admitido + 29 sem folha + 28 mudou cargo = 3
  ok(contarMudancas(p) === 3, 'contarMudancas soma todos os grupos (3)')
}

if (falhas) { console.error(`\ncheck-rh-folha-previa: ${falhas} falha(s)`); process.exit(1) }
console.log('\nPrévia de mudanças da folha (RH folha PDF, passo 4): ok')
