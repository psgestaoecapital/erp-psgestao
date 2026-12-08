// RD-106 (CEO 28/11) — cores de gráfico a partir dos tokens do padrão de tela (--ps-grafico-1..8). Fonte única: as
// variáveis CSS publicadas pelo ThemeApplier (que vêm de fn_ui_padrao_vigente + cores do usuário). Qualquer gráfico da
// PS pega as séries aqui, nunca hex solto — assim a personalização do usuário recolore os gráficos automaticamente.
import { UI_PADRAO_DEFAULT } from './ui-padrao'

// Devolve as séries como referência ao token (`var(--ps-grafico-N, <seed>)`), nunca a cor já resolvida.
// Antes resolvíamos o token com getComputedStyle e devolvíamos o hex; o Recharts então gravava esse hex no
// `style` inline da legenda/tooltip e a tela aparecia com cor cravada no DOM (reauditoria 30/11, cores que
// "subiram" em produção). Mantendo `var(--ps-grafico-N)` o navegador resolve ao vivo (a personalização do
// usuário recolore sozinha), o SSR e o cliente devolvem o mesmo valor (sem mismatch de hidratação) e o DOM
// nunca mostra hex. O seed vai como fallback DENTRO do var(), caso a variável ainda não esteja publicada.
export function coresGrafico(): string[] {
  const fallback = UI_PADRAO_DEFAULT.cores.graficos
  return fallback.map((cor, i) => `var(--ps-grafico-${i + 1}, ${cor})`)
}

// Cor de uma série pelo índice (cicla se passar de 8).
export function corSerie(indice: number): string {
  const cores = coresGrafico()
  return cores[((indice % cores.length) + cores.length) % cores.length]
}
