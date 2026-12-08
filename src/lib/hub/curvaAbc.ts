// Curva ABC do orçamento da obra (tela 315 · Hub de Obras).
// Classifica os itens do orçamento pelo peso que cada um tem no custo total, para o gestor
// focar o controle nos poucos itens que concentram a maior parte do dinheiro (princípio de Pareto):
//   • Classe A — os itens que, somados do maior para o menor, chegam a 80% do custo;
//   • Classe B — a faixa de 80% a 95%;
//   • Classe C — os 5% finais (muitos itens, pouco valor).
// Convenção: a classe de cada item vem do percentual ACUMULADO até ele (ordem decrescente de valor),
// a mesma leitura da planilha de obra. Função pura: a tela só exibe o que ela devolve.

export type ClasseAbc = 'A' | 'B' | 'C'
export type ItemAbc = { chave: string; rotulo: string; subtotal: number }
export type LinhaAbc = ItemAbc & { pct: number; pctAcum: number; classe: ClasseAbc }
export type ResumoClasse = { classe: ClasseAbc; itens: number; valor: number; pct: number }
export type CurvaAbc = { total: number; linhas: LinhaAbc[]; resumo: ResumoClasse[] }

const LIM_A = 80 // até 80% do custo acumulado = classe A
const LIM_B = 95 // de 80% a 95% = classe B; acima = classe C

// Monta a curva ABC a partir dos itens do orçamento (cada um com o seu subtotal em R$).
// Ignora itens sem valor positivo. Se o total for zero, devolve vazio (a tela não mostra o painel).
export function curvaAbc(itens: ItemAbc[], limA = LIM_A, limB = LIM_B): CurvaAbc {
  const validos = itens.filter((i) => Number.isFinite(i.subtotal) && i.subtotal > 0)
  const total = validos.reduce((s, i) => s + i.subtotal, 0)
  if (total <= 0) return { total: 0, linhas: [], resumo: [] }

  const ordenados = [...validos].sort((a, b) => b.subtotal - a.subtotal || a.rotulo.localeCompare(b.rotulo, 'pt-BR'))
  let acum = 0
  const linhas: LinhaAbc[] = ordenados.map((i) => {
    acum += i.subtotal
    const pctAcum = (acum / total) * 100
    const classe: ClasseAbc = pctAcum <= limA ? 'A' : pctAcum <= limB ? 'B' : 'C'
    return { ...i, pct: (i.subtotal / total) * 100, pctAcum, classe }
  })

  const resumo: ResumoClasse[] = (['A', 'B', 'C'] as ClasseAbc[])
    .map((c) => {
      const ls = linhas.filter((l) => l.classe === c)
      const valor = ls.reduce((s, l) => s + l.subtotal, 0)
      return { classe: c, itens: ls.length, valor, pct: total > 0 ? (valor / total) * 100 : 0 }
    })
    .filter((r) => r.itens > 0)

  return { total, linhas, resumo }
}
