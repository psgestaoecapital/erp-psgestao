/**
 * RTC · Composição do IBS/CBS do Simples Nacional (grupo gTribSN) na NF-e/NFC-e.
 * RD-107 · trilha RADAR-3ad33f4e2d (ATC 13/2026 + NT 2026.005 v1.01; produção SEFAZ 14/12/2026).
 * Fonte: docs/fiscal/nt/NT_2026.005_v1.01_RTC_SimplesNacional.pdf
 *   - item 2.3 (tabela "Orientação de preenchimento do grupo IBSCBS no fornecimento");
 *   - leiaute grupo UB115a gTribSN (gIBSSN: pIBSSN/vIBSSN; gCBSSN: pCBSSN/vCBSSN) e totais W59h
 *     (total/IBSCBSTot/gTribSN: vIBSSN W59i, vCBSSN W59j);
 *   - regras de validação W59h-10 (rej. 1275), W59h-20 (rej. 1276), W59i-10 (rej. 1277),
 *     W59j-10 (rej. 1284).
 *
 * ESTE MÓDULO É PURO (sem banco, sem rede): decide QUAIS componentes do gTribSN a nota informa por
 * regime (tabela 2.3) e consolida os TOTAIS do gTribSN a partir dos valores JÁ calculados por item,
 * barrando as inconsistências que a SEFAZ rejeita. Ele NÃO inventa alíquota efetiva do Simples
 * (pIBSSN/pCBSSN): a origem dessa alíquota e o contrato de campos do provedor (Focus) são a fatia
 * seguinte (wiring). Enquanto a alíquota efetiva não é conhecida, o item fica "a confirmar" e o
 * caller NÃO deve emitir valor cravado (RD-107 item 2: valor legal não confirmado nunca é aplicado).
 *
 * Nada aqui depende do provedor: a estrutura (gIBSSN/gCBSSN, somatórios, consistência) é a do
 * leiaute oficial da NF-e, válida monte-se o XML onde for.
 */
import type { CRT, GrupoIbsCbs } from './rtc-regime'

/** CST 620 = Tributação Monofásica de Combustíveis: usa gIBSCBSMono; gTribSN NÃO é preenchido (2.3). */
export const CST_IBSCBS_MONOFASICO = '620'

/** Quais subgrupos do gTribSN a nota informa, por regime (NT 2026.005, tabela 2.3). */
export interface ComponentesGTribSN {
  /** O item informa o grupo gTribSN (UB115a)? (false → não informa gTribSN). */
  informaGTribSN: boolean
  /** Dentro do gTribSN, informa gIBSSN (pIBSSN/vIBSSN)? */
  gIBSSN: boolean
  /** Dentro do gTribSN, informa gCBSSN (pCBSSN/vCBSSN)? Quando gTribSN é informado, gCBSSN é 1-1. */
  gCBSSN: boolean
  /** Motivo legível da decisão (para log/aviso de tela), citando a linha da tabela 2.3. */
  motivo: string
}

export interface DadosComponentesGTribSN {
  crt: CRT
  /** Simples (CRT 1/2) que optou por recolher IBS/CBS pelo regime regular (fora do DAS). */
  optouRegimeRegular?: boolean
  /** CRT 2 = Simples com excesso de sublimite de receita bruta (muda o que o gTribSN informa). */
  excedeuSublimite?: boolean
  /**
   * tpRegimeIBSCBS (C21a) declarado quando o emitente é Regime Normal (CRT 3) com opção pendente:
   *   2 = pendente p/ CRT 1 → gTribSN com gIBSSN + gCBSSN;
   *   3 = pendente p/ CRT 2 → gTribSN só com gCBSSN;
   *   4 = pendente com regime regular → NÃO informa gTribSN.
   */
  tpRegimeIBSCBS?: 1 | 2 | 3 | 4 | null
  /** CST do item: 620 (monofásico de combustível) não preenche gTribSN (2.3, nota de rodapé). */
  cstItem?: string | null
}

/**
 * Decide, para UM item, quais componentes do gTribSN devem ser informados (NT 2026.005, tabela 2.3).
 * Espelha `grupoIbsCbsDaNota` (rtc-regime) e detalha o conteúdo do gTribSN por regime.
 */
export function componentesGTribSN(d: DadosComponentesGTribSN): ComponentesGTribSN {
  const nao = (motivo: string): ComponentesGTribSN =>
    ({ informaGTribSN: false, gIBSSN: false, gCBSSN: false, motivo })

  // Exceção global da tabela 2.3: CST 620 (monofásico de combustível) usa gIBSCBSMono, nunca gTribSN.
  if (String(d.cstItem ?? '').trim() === CST_IBSCBS_MONOFASICO) {
    return nao('CST 620 (monofásico de combustível): informa gIBSCBSMono, não gTribSN')
  }

  // MEI (CRT 4): não informa grupo IBSCBS algum.
  if (d.crt === 4) return nao('MEI (CRT 4): não informa grupo IBSCBS')

  // Simples (CRT 1/2) que optou pelo regime regular → usa gIBSCBS, não gTribSN.
  if ((d.crt === 1 || d.crt === 2) && d.optouRegimeRegular) {
    return nao('Simples com regime regular do IBS/CBS: informa gIBSCBS, não gTribSN')
  }

  // Simples (CRT 1) sem regime regular → gTribSN com gIBSSN + gCBSSN.
  if (d.crt === 1) {
    return { informaGTribSN: true, gIBSSN: true, gCBSSN: true,
      motivo: 'Simples (CRT 1) sem regime regular: gTribSN com gIBSSN e gCBSSN' }
  }

  // Simples (CRT 2, excesso de sublimite) sem regime regular → gTribSN só com gCBSSN
  // (o IBS vai no gIBSCBS com alíquota zerada; a tabela 2.3 só lista gCBSSN no gTribSN).
  if (d.crt === 2) {
    return { informaGTribSN: true, gIBSSN: false, gCBSSN: true,
      motivo: 'Simples excesso de sublimite (CRT 2) sem regime regular: gTribSN só com gCBSSN' }
  }

  // Regime Normal (CRT 3) com opção pendente pelo Simples: depende do tpRegimeIBSCBS.
  if (d.crt === 3) {
    if (d.tpRegimeIBSCBS === 2) {
      return { informaGTribSN: true, gIBSSN: true, gCBSSN: true,
        motivo: 'Regime Normal pendente p/ CRT 1 (tpRegimeIBSCBS=2): gTribSN com gIBSSN e gCBSSN' }
    }
    if (d.tpRegimeIBSCBS === 3) {
      return { informaGTribSN: true, gIBSSN: false, gCBSSN: true,
        motivo: 'Regime Normal pendente p/ CRT 2 (tpRegimeIBSCBS=3): gTribSN só com gCBSSN' }
    }
    // tpRegimeIBSCBS = 1 (regime regular) ou 4 (pendente com regime regular) ou ausente → sem gTribSN.
    return nao('Regime Normal sem opção pendente que exija gTribSN (tpRegimeIBSCBS ≠ 2/3)')
  }

  return nao('regime sem gTribSN')
}

/** Valores do gTribSN de UM item (já calculados pelo emissor). Ausente = "a confirmar" (não emitir). */
export interface ItemGTribSN {
  /** Valor do IBS para o optante do Simples (UB115d vIBSSN). null = não informado/ a confirmar. */
  vIBSSN?: number | null
  /** Valor da CBS para o optante do Simples (UB115g vCBSSN). null = não informado/ a confirmar. */
  vCBSSN?: number | null
  /** Este item informa o grupo gTribSN? (resultado de componentesGTribSN). */
  informaGTribSN: boolean
}

export interface TotaisGTribSN {
  /** Pelo menos um item informa o grupo gTribSN (dispara a obrigação do grupo de totais · rej. 1275). */
  temItemComGTribSN: boolean
  /** Total do IBS do Simples (W59i) = soma dos vIBSSN dos itens. */
  vIBSSN: number
  /** Total da CBS do Simples (W59j) = soma dos vCBSSN dos itens. */
  vCBSSN: number
  /** Algum item do gTribSN está sem valor (a confirmar) → o caller NÃO deve emitir (RD-107 item 2). */
  temItemAConfirmar: boolean
}

const cent = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100

/**
 * Consolida os totais do gTribSN a partir dos itens (W59h / W59i / W59j). Soma só os itens que
 * informam o grupo; valor ausente num item que informa gTribSN marca "a confirmar".
 */
export function totaisGTribSN(itens: ItemGTribSN[]): TotaisGTribSN {
  let vIBSSN = 0
  let vCBSSN = 0
  let temItemComGTribSN = false
  let temItemAConfirmar = false
  for (const it of itens) {
    if (!it.informaGTribSN) continue
    temItemComGTribSN = true
    if (it.vIBSSN == null || it.vCBSSN == null) temItemAConfirmar = true
    vIBSSN += it.vIBSSN ?? 0
    vCBSSN += it.vCBSSN ?? 0
  }
  return { temItemComGTribSN, vIBSSN: cent(vIBSSN), vCBSSN: cent(vCBSSN), temItemAConfirmar }
}

/**
 * Valida a consistência item × totais do gTribSN contra as 4 rejeições da NT 2026.005 (seção 4).
 * `totaisInformados` é o grupo de totais que seria enviado (ou null se o XML não leva o grupo).
 * Devolve a lista de rejeições que a SEFAZ aplicaria — vazia = consistente.
 */
export interface RejeicaoGTribSN { codigo: '1275' | '1276' | '1277' | '1284'; descricao: string }

export function validarConsistenciaGTribSN(
  totaisDosItens: TotaisGTribSN,
  totaisInformados: { vIBSSN: number; vCBSSN: number } | null,
): RejeicaoGTribSN[] {
  const rej: RejeicaoGTribSN[] = []
  const temGrupoTotais = totaisInformados != null

  // W59h-10 (1275): item tem gTribSN mas o grupo de totais não foi informado.
  if (totaisDosItens.temItemComGTribSN && !temGrupoTotais) {
    rej.push({ codigo: '1275', descricao: 'Grupo de totais do IBS e da CBS para o Simples Nacional não informado' })
  }
  // W59h-20 (1276): grupo de totais informado, mas nenhum item tem gTribSN.
  if (!totaisDosItens.temItemComGTribSN && temGrupoTotais) {
    rej.push({ codigo: '1276', descricao: 'Grupo de totais do IBS e da CBS para o Simples Nacional informado indevidamente' })
  }
  if (temGrupoTotais) {
    // W59i-10 (1277): total vIBSSN deve ser a soma dos vIBSSN dos itens.
    if (cent(totaisInformados!.vIBSSN) !== totaisDosItens.vIBSSN) {
      rej.push({ codigo: '1277', descricao: 'Total do IBS para o Simples Nacional difere da soma dos itens' })
    }
    // W59j-10 (1284): total vCBSSN deve ser a soma dos vCBSSN dos itens.
    if (cent(totaisInformados!.vCBSSN) !== totaisDosItens.vCBSSN) {
      rej.push({ codigo: '1284', descricao: 'Total da CBS para o Simples Nacional difere da soma dos itens' })
    }
  }
  return rej
}

export type { CRT, GrupoIbsCbs }
