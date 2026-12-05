// Estilo comum dos gráficos do modo TV: só tokens (RD-106), claro e escuro pelo próprio tema.
import { COR } from '@/lib/dev/centralTv'

export const EIXO = { fontSize: 11, fill: COR.suave } as const
export const GRADE = { stroke: COR.borda, strokeDasharray: '3 3' } as const
export const DICA = {
  contentStyle: {
    background: COR.superficie,
    border: `1px solid ${COR.borda}`,
    borderRadius: 'var(--ps-raio-campo)',
    color: COR.texto,
    fontSize: 'var(--ps-fs-sm)',
  },
  labelStyle: { color: COR.texto, fontWeight: 600 },
  itemStyle: { color: COR.texto },
} as const
export const LEGENDA = { wrapperStyle: { fontSize: 12, color: COR.suave } } as const
