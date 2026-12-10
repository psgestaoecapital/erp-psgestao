/**
 * RTC · Tipo de regime de apuração do IBS/CBS do emitente (tpRegimeIBSCBS, C21a) na NF-e/NFC-e.
 * RD-107 · trilha RADAR-8640f2dce6 · PR D, fatia 3. Fontes:
 *   - NT 2026.005 v1.01 (docs/fiscal/nt/NT_2026.005_v1.01_RTC_SimplesNacional.pdf), item 2.1, tabela 2.3 e leiaute C21a;
 *   - XSD oficial PL_010i v1.02 (leiauteNFe_v4.00.xsd): tpRegimeIBSCBS 0-1, enumeração 1..4.
 *
 * REGRA (NT 2026.005, 2.1 — texto da norma):
 *   1 = Simples Nacional (CRT 1 ou 2) que OPTOU pelo regime regular do IBS/CBS;
 *   2 = Regime Normal (CRT 3) com opção PENDENTE pelo CRT 1, sem regime regular do IBS/CBS;
 *   3 = Regime Normal (CRT 3) com opção PENDENTE pelo CRT 2 (excesso de sublimite), sem regime regular;
 *   4 = Regime Normal (CRT 3) com opção PENDENTE pelo Simples (CRT 1 ou 2), COM regime regular.
 *   "A tag não deve ser informada para situações diversas das mencionadas acima." → undefined.
 *   "Opção pendente" = pedido de opção pelo Simples indeferido e em discussão administrativa ou judicial.
 *
 * Os dois fatos (optou pelo regime regular; opção pendente e para qual CRT) são DECLARADOS pela empresa
 * (Configuração fiscal, tabela erp_fiscal_regime_ibscbs). O ERP não deduz: sem a declaração, a tag não vai.
 * MEI (CRT 4) nunca informa.
 *
 * Módulo PURO (sem I/O).
 */
import type { CRT } from './rtc-regime'

export type TpRegimeIbsCbs = 1 | 2 | 3 | 4

/** Opção pelo Simples pendente (pedido indeferido em discussão): para qual CRT. */
export type OpcaoPendenteSimples = 'crt1' | 'crt2'

export function normalizarOpcaoPendenteSimples(v: unknown): OpcaoPendenteSimples | null {
  return v === 'crt1' || v === 'crt2' ? v : null
}

export function tpRegimeIbsCbs(p: {
  crt: CRT
  regimeRegularIbsCbs?: boolean | null
  opcaoPendenteSimples?: OpcaoPendenteSimples | null
}): TpRegimeIbsCbs | undefined {
  const regular = p.regimeRegularIbsCbs === true
  if (p.crt === 1 || p.crt === 2) return regular ? 1 : undefined
  if (p.crt === 3 && p.opcaoPendenteSimples) {
    if (regular) return 4
    return p.opcaoPendenteSimples === 'crt1' ? 2 : 3
  }
  return undefined
}

/** Campo da nota no provedor de emissão (nome enviado pelo CEO em 08/12). Sem tipo → nada. */
export function campoTpRegimeIbsCbsFocus(tp: TpRegimeIbsCbs | null | undefined): {
  regime_apuracao_ibs_cbs_emitente?: TpRegimeIbsCbs
} {
  return tp === 1 || tp === 2 || tp === 3 || tp === 4 ? { regime_apuracao_ibs_cbs_emitente: tp } : {}
}
