/**
 * RD-107 · Qual pacote de schemas (XSD) valida o XML de uma NF-e/NFC-e.
 * Norma: NT 2025.002 v1.60 RTC · Pacote PL_010i v1.02 · Portal NF-e · trilha RADAR-8640f2dce6.
 *
 * - Nota NOVA (ainda não autorizada): valida no pacote atual, PL_010i v1.02 (docs/fiscal/xsd/nfe/PL_010i_v1.02/NFe).
 * - Nota JÁ AUTORIZADA (conferência histórica): tenta primeiro o PL_010b v1.30, com que as notas antigas foram
 *   emitidas, e depois o PL_010i. Não há data de corte cravada aqui: a data em que a SEFAZ passa a exigir o pacote
 *   novo vem da norma (RD-107 — regra legal é parâmetro com fonte, não número no código).
 *
 * Módulo puro (sem I/O). Quem valida de fato é `scripts/fiscal/validar-xml-nfe.sh` (xmllint), usado no gate
 * `scripts/gates/check-xml-nfe-pl010i.ts`. O ERP não gera o XML: monta o payload e o provedor de emissão gera.
 */

export type PacoteXsdNfe = 'PL_010i_v1.02' | 'PL_010b_NT2025_002_v1.30'

export const PACOTE_XSD_NFE_ATUAL: PacoteXsdNfe = 'PL_010i_v1.02'
export const PACOTE_XSD_NFE_HISTORICO: PacoteXsdNfe = 'PL_010b_NT2025_002_v1.30'

/** Pasta (a partir da raiz do repositório) onde está o `nfe_v4.00.xsd` de cada pacote. */
export const PASTA_XSD_NFE: Record<PacoteXsdNfe, string> = {
  'PL_010i_v1.02': 'docs/fiscal/xsd/nfe/PL_010i_v1.02/NFe',
  'PL_010b_NT2025_002_v1.30': 'docs/fiscal/xsd/nfe/PL_010b_NT2025_002_v1.30',
}

/** Pacotes em ordem de tentativa: o XML é válido se passar em qualquer um da lista. */
export function pacotesXsdNfe(nota: { autorizada: boolean }): PacoteXsdNfe[] {
  return nota.autorizada ? [PACOTE_XSD_NFE_HISTORICO, PACOTE_XSD_NFE_ATUAL] : [PACOTE_XSD_NFE_ATUAL]
}

/** Caminho do schema raiz (`nfe_v4.00.xsd`) do pacote. */
export function schemaRaizNfe(pacote: PacoteXsdNfe): string {
  return `${PASTA_XSD_NFE[pacote]}/nfe_v4.00.xsd`
}
