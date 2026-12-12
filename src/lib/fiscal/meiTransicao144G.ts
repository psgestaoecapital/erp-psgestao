/**
 * RTC · Transição do MEI para 2027 (art. 144-G do Anexo da Res. CGSN nº 198, de 16/11/2026).
 * RD-107 · trilha RES-CGSN-198/2026 (DOU extra 25/11/2026; efeitos 01/01/2027; aplica a LC 238/2026).
 * Fonte oficial: https://www.in.gov.br/web/dou/-/resolucao-cgsn-n-198-de-16-de-novembro-de-2026-746245817
 *
 * TRECHO OFICIAL (art. 144-G — receita bruta de 2026 acima do limite aplicável do MEI):
 *   I  — excesso até 20%: "continuará automaticamente enquadrado no SIMEI";
 *   II — acima de 20% e até R$ 110.000,00: "poderá apresentar novo pedido de opção pelo Simei
 *        em janeiro de 2027";
 *   III — acima de R$ 110.000,00: "não poderá optar pelo Simei em janeiro de 2027".
 *
 * ESTE MÓDULO É PURO (sem banco, sem rede): recebe a receita de 2026 e os limites JÁ LIDOS do
 * parâmetro legal por ano (fn_mei_limite_ano) e classifica a faixa do art. 144-G. Ele NUNCA crava
 * valor legal: os limites (R$ 81.000,00 em 2026, R$ 110.000,00 em 2027) e o percentual de excesso
 * (20%) vêm do chamador, que os obtém do parâmetro no banco. Quando o limite de 2027 ainda não está
 * confirmado (a_confirmar), as faixas que dependem do teto de 2027 (II e III) saem com
 * `aConfirmar: true` — RD-107 item 2: valor legal não confirmado nunca é aplicado sem ressalva.
 */

/** Faixa do art. 144-G. 'dentro' = receita dentro do limite do MEI de 2026 (sem transição). */
export type Faixa144G = 'dentro' | 'I' | 'II' | 'III'

export interface Entrada144G {
  /** Receita bruta total de 2026 da empresa (R$). */
  receita2026: number
  /** Limite anual do MEI vigente em 2026 (R$), lido do parâmetro — em 2026 = 81.000,00. */
  limite2026: number
  /** Novo limite anual do MEI de 2027 (R$), lido do parâmetro — = 110.000,00. */
  limite2027: number
  /** Percentual de excesso que mantém o SIMEI (art. 144-G, I). Padrão 20 (= 20%). */
  pctExcesso?: number
  /** O limite de 2027 ainda é "a confirmar" (não aplicado sem ressalva)? Padrão false. */
  limite2027AConfirmar?: boolean
}

export interface Resultado144G {
  faixa: Faixa144G
  /** O MEI pode apresentar/renovar a opção pelo SIMEI em janeiro de 2027? */
  podeOptar2027: boolean
  /** O enquadramento no SIMEI continua automaticamente (sem novo pedido)? */
  permaneceAutomatico: boolean
  /** Orientação em linguagem do usuário, citando o inciso do art. 144-G. */
  orientacao: string
  /** Resultado depende de valor legal ainda não confirmado (teto de 2027)? */
  aConfirmar: boolean
}

const cent = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100

/**
 * Classifica a receita de 2026 na transição do MEI para 2027 (art. 144-G).
 * Lança TypeError quando algum limite não é um número finito ≥ 0 (o chamador deve ter o parâmetro).
 */
export function classificar144G(e: Entrada144G): Resultado144G {
  const receita = Number(e.receita2026)
  const limite2026 = Number(e.limite2026)
  const limite2027 = Number(e.limite2027)
  const pct = e.pctExcesso ?? 20
  if (![receita, limite2026, limite2027, pct].every((n) => Number.isFinite(n) && n >= 0)) {
    throw new TypeError('classificar144G: receita e limites devem ser números finitos ≥ 0')
  }

  // Limiar do excesso de 20% sobre o limite de 2026 (ex.: 81.000 × 1,20 = 97.200).
  const tetoExcesso = cent(limite2026 * (1 + pct / 100))
  const confirmaDepende = e.limite2027AConfirmar === true

  // Dentro do limite de 2026: sem transição; o MEI segue como está.
  if (receita <= limite2026) {
    return {
      faixa: 'dentro',
      podeOptar2027: true,
      permaneceAutomatico: true,
      orientacao:
        `Receita de 2026 dentro do limite do MEI (${fmtBRL(limite2026)}). ` +
        `Sem ajuste pela transição; o enquadramento no SIMEI segue para 2027.`,
      aConfirmar: false,
    }
  }

  // Inciso I — excesso até 20%: permanece automaticamente no SIMEI.
  if (receita <= tetoExcesso) {
    return {
      faixa: 'I',
      podeOptar2027: true,
      permaneceAutomatico: true,
      orientacao:
        `Receita de 2026 acima do limite (${fmtBRL(limite2026)}), mas o excesso ficou dentro de ${pct}% ` +
        `(até ${fmtBRL(tetoExcesso)}): art. 144-G, I — continua automaticamente no SIMEI em 2027.`,
      aConfirmar: false,
    }
  }

  // Inciso II — acima de 20% e até o novo limite de 2027: pode pedir nova opção em janeiro/2027.
  if (receita <= limite2027) {
    return {
      faixa: 'II',
      podeOptar2027: true,
      permaneceAutomatico: false,
      orientacao:
        `Receita de 2026 acima de ${pct}% do limite (passou de ${fmtBRL(tetoExcesso)}) e até ` +
        `${fmtBRL(limite2027)}: art. 144-G, II — pode apresentar novo pedido de opção pelo SIMEI ` +
        `em janeiro de 2027.`,
      aConfirmar: confirmaDepende,
    }
  }

  // Inciso III — acima do novo limite de 2027: não pode optar pelo SIMEI em janeiro/2027.
  return {
    faixa: 'III',
    podeOptar2027: false,
    permaneceAutomatico: false,
    orientacao:
      `Receita de 2026 acima de ${fmtBRL(limite2027)}: art. 144-G, III — não poderá optar pelo ` +
      `SIMEI em janeiro de 2027.`,
    aConfirmar: confirmaDepende,
  }
}

function fmtBRL(n: number): string {
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}
