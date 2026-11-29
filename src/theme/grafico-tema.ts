// RD-106 (CEO 28/11) — cores de gráfico a partir dos tokens do padrão de tela (--ps-grafico-1..8). Fonte única: as
// variáveis CSS publicadas pelo ThemeApplier (que vêm de fn_ui_padrao_vigente + cores do usuário). Qualquer gráfico da
// PS pega as séries aqui, nunca hex solto — assim a personalização do usuário recolore os gráficos automaticamente.
import { UI_PADRAO_DEFAULT } from './ui-padrao'

// Lê --ps-grafico-N do <html>; fora do browser (SSR) ou sem a variável, cai no default (= seed).
export function coresGrafico(): string[] {
  const fallback = UI_PADRAO_DEFAULT.cores.graficos
  if (typeof document === 'undefined' || typeof window === 'undefined') return fallback
  const cs = window.getComputedStyle(document.documentElement)
  return fallback.map((cor, i) => {
    const v = cs.getPropertyValue(`--ps-grafico-${i + 1}`).trim()
    return v || cor
  })
}

// Cor de uma série pelo índice (cicla se passar de 8).
export function corSerie(indice: number): string {
  const cores = coresGrafico()
  return cores[((indice % cores.length) + cores.length) % cores.length]
}
