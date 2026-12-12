// Produção · MEDIR (épico do CEO 07/12, P2): tipos e contas puras da tela de medição no celular.
// O tempo padrão é calculado no banco (fn__prod_passo_padrao): média aparada × (1 + folga da sala). Aqui só formatação.

export type Calculo = {
  n: number; media?: number; media_aparada?: number; aparadas_por_ponta?: number; folga_pct: number; padrao?: number
  situacao: 'sem_medicao' | 'provisorio' | 'pronto_para_aprovar'
}
export type Medicao = { id: string; segundos: number; pecas: number; pessoas: number | null; seg_por_peca: number; medido_em: string; minha: boolean }
export type PassoMedir = {
  id: string; nome: string; comum: boolean; ordem: number; pessoas: number; origem_produto_id: string; origem_codigo: string; origem_nome: string
  seg_por_peca: number | null; padrao_status: 'provisorio' | 'aprovado' | null; padrao_aprovado_em: string | null
  calculo: Calculo; ultimas: Medicao[]
}
export type Sala = { id: string; nome: string; folga_pct: number; padrao: boolean }

export const MINIMO_APROVAR = 5

/** Cronômetro: milissegundos → "m:ss.d" (abaixo de 1 h) ou "h:mm:ss". */
export function fmtCronometro(ms: number): string {
  const t = Math.max(0, Math.floor(ms / 100))
  const dec = t % 10, s = Math.floor(t / 10) % 60, m = Math.floor(t / 600) % 60, h = Math.floor(t / 36000)
  const p2 = (x: number) => String(x).padStart(2, '0')
  return h > 0 ? `${h}:${p2(m)}:${p2(s)}` : `${m}:${p2(s)}.${dec}`
}

/** Segundos por peça com 1 casa, vírgula decimal. */
export const fmtSeg = (v: number | null | undefined) => (v == null ? 'sem tempo' : `${v.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`)

/** Texto curto da situação do passo, na língua do chão de fábrica. */
export function situacaoTexto(p: Pick<PassoMedir, 'padrao_status' | 'calculo'>): { texto: string; tom: 'neutro' | 'atencao' | 'pronto' | 'ok' } {
  const n = p.calculo?.n ?? 0
  if (p.padrao_status === 'aprovado') return { texto: 'Padrão aprovado', tom: 'ok' }
  if (n === 0) return { texto: 'Sem medição', tom: 'neutro' }
  if (n < MINIMO_APROVAR) return { texto: `Provisório · ${n} de ${MINIMO_APROVAR}`, tom: 'atencao' }
  return { texto: `Pronto para aprovar · ${n} medições`, tom: 'pronto' }
}

/** Lê número digitado no celular ("2,5" ou "2.5"); devolve null se vazio ou inválido. */
export function lerNumero(txt: string): number | null {
  const t = txt.trim().replace(',', '.')
  if (t === '') return null
  const v = Number(t)
  return Number.isFinite(v) ? v : null
}

/** Segundos por peça da medição em curso (antes de salvar), para o operador conferir. */
export function previa(ms: number, pecas: number | null): number | null {
  if (!pecas || pecas <= 0 || ms <= 0) return null
  return Math.round((ms / 1000 / pecas) * 10) / 10
}
