// HB3 (tela 317 · blueprint essencial 433de1c1) · Curva física-financeira MENSAL do cronograma:
// o custo previsto de cada tarefa é distribuído linearmente por dia no período da tarefa (início→fim)
// e somado por mês-calendário. Alimenta o fluxo de caixa previsto da obra (tela 318).
// Tarefa sem custo previsto (> 0) ou sem datas válidas não entra. Cálculo puro, sem rede.

export type TarefaFF = { inicio: string; fim: string; custo_previsto?: number | string | null }
export type MesFF = { mes: string; valor: number; acumulado: number }
export type CurvaMensal = { meses: MesFF[]; total: number; picoMes: string | null; picoValor: number }

const DIA = 86400000
const num = (v: number | string | null | undefined) => (v == null ? 0 : Number(v) || 0)
const chaveMes = (ms: number) => {
  const d = new Date(ms)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

export function curvaFisicoFinanceiroMensal(tarefas: TarefaFF[]): CurvaMensal {
  const acc = new Map<string, number>()
  for (const t of tarefas) {
    const c = num(t.custo_previsto)
    if (c <= 0 || !t.inicio || !t.fim) continue
    const ini = new Date(t.inicio + 'T00:00:00Z').getTime()
    const fim = new Date(t.fim + 'T00:00:00Z').getTime()
    if (!Number.isFinite(ini) || !Number.isFinite(fim) || fim < ini) continue
    const nDias = Math.round((fim - ini) / DIA) + 1
    const porDia = c / nDias
    for (let i = 0; i < nDias; i++) {
      const k = chaveMes(ini + i * DIA)
      acc.set(k, (acc.get(k) ?? 0) + porDia)
    }
  }
  let acumulado = 0, total = 0, picoMes: string | null = null, picoValor = 0
  const meses: MesFF[] = [...acc.keys()].sort().map((mes) => {
    const valor = acc.get(mes) ?? 0
    acumulado += valor
    total += valor
    if (valor > picoValor) { picoValor = valor; picoMes = mes }
    return { mes, valor, acumulado }
  })
  return { meses, total, picoMes, picoValor }
}
