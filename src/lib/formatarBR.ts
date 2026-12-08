// UP-C1 (RD-106 · Eng. Chefe 07/12): formatação pt-BR canônica para VALOR EXIBIDO.
// Centraliza o padrão "R$ 6,50" (nunca "6.50") e "1.234,56" para que telas e cartões
// não usem toFixed em texto exibido (que gera ponto decimal e some com o separador de milhar).
// Puro, sem React, testável pelo gate check-formatar-br.ts.
//
// Convenção de negativo (igual ao DRE, fmtMoedaDre): hífen na frente, "-R$ 1.234,56",
// sem parênteses; positivo sem sinal. NBSP do Intl é normalizado para espaço simples.

const NBSP = / /g

const moedaFmt = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

/** Número → "R$ 1.234,56". null/undefined/NaN → ''. Negativo com hífen na frente.
 *  `vazioSe0: true` devolve '' para zero (útil em coluna que não deve mostrar "R$ 0,00"). */
export function formatarMoedaBR(
  valor: number | null | undefined,
  opts?: { vazioSe0?: boolean },
): string {
  if (valor == null || !Number.isFinite(valor)) return ''
  const r = Math.round(valor * 100) / 100
  if (opts?.vazioSe0 && r === 0) return ''
  const txt = moedaFmt.format(Math.abs(r)).replace(NBSP, ' ')
  return r < 0 ? `-${txt}` : txt
}

/** Número → decimal pt-BR com `casas` casas fixas ("6,50"). null/NaN → ''. */
export function formatarDecimalBR(valor: number | null | undefined, casas = 2): string {
  if (valor == null || !Number.isFinite(valor)) return ''
  return new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: casas,
    maximumFractionDigits: casas,
  })
    .format(valor)
    .replace(NBSP, ' ')
}

/** Número → inteiro pt-BR com separador de milhar ("1.235"), arredondado. null/NaN → ''. */
export function formatarInteiroBR(valor: number | null | undefined): string {
  if (valor == null || !Number.isFinite(valor)) return ''
  return new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 })
    .format(Math.round(valor))
    .replace(NBSP, ' ')
}

/** Número → percentual pt-BR ("12,3%"). O valor já vem em pontos percentuais (12.3 → "12,3%"). */
export function formatarPercentBR(valor: number | null | undefined, casas = 1): string {
  if (valor == null || !Number.isFinite(valor)) return ''
  return `${formatarDecimalBR(valor, casas)}%`
}
