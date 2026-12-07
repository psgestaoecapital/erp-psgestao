// IND 02 (CEO 30/11) — Kit BI PS, extraído do BI Comercial (/dashboard/comercial/meu-painel, padrão-ouro).
// Tipos compartilhados do kit. Todo BI da plataforma (Indústria, Comercial, GE…) nasce rico e uniforme
// compondo estes blocos: cabeçalho, filtro de escopo, faixa de KPIs, diagnóstico, abas, gráficos, ranking e metas.
// RD-106: só tokens --ps-*, sem cor cravada, sem emoji, sem serifa, no máximo 5 tamanhos de fonte.
import { type ReactNode } from 'react'

/** Comparativo de um indicador com o período anterior.
 *  - `semBase: true` quando o período anterior está incompleto/indisponível → mostra "sem base", nunca um % falso.
 *  - `variacao` em %; positivo sobe. `null` = sem variação a mostrar. */
export type ComparativoBI = {
  variacao: number | null
  /** período anterior incompleto/indisponível → "sem base" no lugar da seta */
  semBase?: boolean
}

/** Um indicador da FaixaKpiBI (até 10 por faixa). */
export type KpiBI = {
  /** rótulo curto (ex.: "Faturamento") */
  rotulo: string
  /** valor já formatado para exibição (ex.: "R$ 13.983.740", "67", "82%") */
  valor: ReactNode
  /** comparativo com o período anterior (seta/%/"sem base"). undefined = não comparar */
  comparativo?: ComparativoBI
  /** quando true, uma queda é BOA (ex.: custo, atraso, devolução): inverte a cor da variação */
  quedaEhBoa?: boolean
  /** linha fina de contexto abaixo do número (ex.: "412 notas") */
  apoio?: ReactNode
  /** chave do "?" (RD-95) — precisa existir em erp_ajuda_campo. Fica SÓ no rótulo. */
  ajudaChave?: string
}
