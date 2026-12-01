// IND 02 (CEO 30/11) — Kit BI PS: escopo do painel (período + filtros extras), com a escolha salva por usuário
// (localStorage, como o ModalAnalise do BI Comercial). Falha silenciosa sem storage: vale o padrão.
// Só cálculo de datas e persistência — sem rede, sem React.

export type PeriodoBI = '7d' | '30d' | 'mes' | 'mes_passado' | '90d' | '12m' | 'intervalo'

export const PERIODOS_BI: { k: PeriodoBI; rot: string }[] = [
  { k: '7d', rot: '7 dias' },
  { k: '30d', rot: '30 dias' },
  { k: 'mes', rot: 'Este mês' },
  { k: 'mes_passado', rot: 'Mês passado' },
  { k: '90d', rot: '90 dias' },
  { k: '12m', rot: '12 meses' },
  { k: 'intervalo', rot: 'De–até' },
]

/** data local (sem fuso) em yyyy-mm-dd */
export const isoDia = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Intervalo {de, ate} em ISO para o período escolhido. Para 'intervalo' usa de/ate informados (ordenados). */
export function intervaloDe(periodo: PeriodoBI, de?: string, ate?: string, hoje = new Date()): { de: string; ate: string } {
  const fim = isoDia(hoje)
  const menosDias = (n: number) => { const d = new Date(hoje); d.setDate(d.getDate() - n); return isoDia(d) }
  switch (periodo) {
    case '7d': return { de: menosDias(6), ate: fim }
    case '30d': return { de: menosDias(29), ate: fim }
    case '90d': return { de: menosDias(89), ate: fim }
    case 'mes': return { de: isoDia(new Date(hoje.getFullYear(), hoje.getMonth(), 1)), ate: fim }
    case 'mes_passado': {
      const ini = new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1)
      const f = new Date(hoje.getFullYear(), hoje.getMonth(), 0) // dia 0 do mês atual = último do anterior
      return { de: isoDia(ini), ate: isoDia(f) }
    }
    case '12m': { const d = new Date(hoje); d.setFullYear(d.getFullYear() - 1); d.setDate(d.getDate() + 1); return { de: isoDia(d), ate: fim } }
    case 'intervalo': {
      const a = de || fim
      const b = ate || fim
      return a <= b ? { de: a, ate: b } : { de: b, ate: a }
    }
  }
}

/** Escolha de escopo do usuário, persistida. `filtros`: valor por chave de filtro extra declarado pelo BI. */
export type EscopoEscolha = {
  periodo: PeriodoBI
  de?: string
  ate?: string
  filtros?: Record<string, string>
}

const chaveStore = (biId: string) => `bi-escopo:${biId}`

/** Lê a escolha salva deste BI (por navegador/usuário). Falha silenciosa → null (vale o padrão). */
export function lerEscopoSalvo(biId: string): EscopoEscolha | null {
  try {
    if (typeof window === 'undefined') return null
    const raw = window.localStorage.getItem(chaveStore(biId))
    return raw ? (JSON.parse(raw) as EscopoEscolha) : null
  } catch { return null }
}

/** Salva a escolha deste BI. Falha silenciosa (sem storage: segue só na sessão). */
export function salvarEscopo(biId: string, escolha: EscopoEscolha): void {
  try {
    if (typeof window === 'undefined') return
    window.localStorage.setItem(chaveStore(biId), JSON.stringify(escolha))
  } catch { /* sem storage */ }
}
