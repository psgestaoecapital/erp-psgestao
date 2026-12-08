// Linha de balanço do cronograma (tela 317 · blueprint essencial 4ad088a0).
// Serviços nas linhas, meses nas colunas e uma barra colorida no período de cada serviço.
// É a leitura clássica de obra repetitiva: ver, de relance, quando cada serviço acontece ao
// longo dos meses e como as atividades se encavalam no tempo. A cor indica a situação do serviço
// (não iniciado · em andamento · concluído) pelo % de avanço já lançado.
// Função pura: distribui cada tarefa pelos meses-calendário que ela cobre (início→fim). A tela só
// exibe o que esta função devolve; sem rede, sem efeito colateral.

export type TarefaLB = { id: string; nome: string; inicio: string; fim: string; percentual?: number | string | null; ordem?: number | null }
export type StatusLB = 'nao_iniciada' | 'em_andamento' | 'concluida'
// Por serviço: um array `meses` booleano alinhado ao eixo `meses` do resultado (true = o serviço
// está ativo naquele mês). `de`/`ate` guardam o 1º e o último mês ativo para destacar as pontas da barra.
export type LinhaLB = { id: string; nome: string; inicio: string; fim: string; pct: number; status: StatusLB; meses: boolean[]; de: number; ate: number }
export type LinhaBalanco = { meses: string[]; linhas: LinhaLB[] }

const num = (v: number | string | null | undefined) => (v == null ? 0 : Number(v) || 0)

// "AAAA-MM" do timestamp em UTC (mesma convenção da curva mensal, para os meses baterem entre os painéis).
const chaveMes = (ms: number) => {
  const d = new Date(ms)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}
// índice contínuo do mês (ano*12+mês) para varrer de um mês ao outro sem pular nem repetir.
const idxMes = (chave: string) => {
  const [a, m] = chave.split('-').map(Number)
  return a * 12 + (m - 1)
}
const chaveDeIdx = (idx: number) => `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`

const statusDe = (pct: number): StatusLB => (pct >= 100 ? 'concluida' : pct > 0 ? 'em_andamento' : 'nao_iniciada')

// Monta a linha de balanço a partir das tarefas do cronograma (cada uma com início, fim e % de avanço).
// Ignora tarefa sem datas válidas (ou com fim antes do início). Sem tarefa válida devolve vazio
// (a tela não mostra o painel).
export function linhaBalanco(tarefas: TarefaLB[]): LinhaBalanco {
  const validas = tarefas.filter((t) => {
    if (!t.inicio || !t.fim) return false
    const ini = new Date(t.inicio + 'T00:00:00Z').getTime()
    const fim = new Date(t.fim + 'T00:00:00Z').getTime()
    return Number.isFinite(ini) && Number.isFinite(fim) && fim >= ini
  })
  if (validas.length === 0) return { meses: [], linhas: [] }

  // Eixo de meses contínuo: do primeiro início ao último fim, sem buracos.
  let minIdx = Infinity, maxIdx = -Infinity
  for (const t of validas) {
    minIdx = Math.min(minIdx, idxMes(chaveMes(new Date(t.inicio + 'T00:00:00Z').getTime())))
    maxIdx = Math.max(maxIdx, idxMes(chaveMes(new Date(t.fim + 'T00:00:00Z').getTime())))
  }
  const meses: string[] = []
  for (let i = minIdx; i <= maxIdx; i++) meses.push(chaveDeIdx(i))

  const ordenadas = [...validas].sort(
    (a, b) => num(a.ordem) - num(b.ordem) || a.inicio.localeCompare(b.inicio) || a.nome.localeCompare(b.nome, 'pt-BR'),
  )

  const linhas: LinhaLB[] = ordenadas.map((t) => {
    const iniIdx = idxMes(chaveMes(new Date(t.inicio + 'T00:00:00Z').getTime()))
    const fimIdx = idxMes(chaveMes(new Date(t.fim + 'T00:00:00Z').getTime()))
    const de = iniIdx - minIdx
    const ate = fimIdx - minIdx
    const flags = meses.map((_, i) => i >= de && i <= ate)
    const pct = Math.max(0, Math.min(100, num(t.percentual)))
    return { id: t.id, nome: t.nome, inicio: t.inicio, fim: t.fim, pct, status: statusDe(pct), meses: flags, de, ate }
  })

  return { meses, linhas }
}
