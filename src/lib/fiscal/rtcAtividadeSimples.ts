/**
 * RTC · Código de atividade do Simples Nacional por item (cAtivSN, I17d) na NF-e/NFC-e.
 * RD-107 · trilha RADAR-8640f2dce6 · PR D, fatia 2. Fontes:
 *   - NT 2026.005 v1.01 (docs/fiscal/nt/NT_2026.005_v1.01_RTC_SimplesNacional.pdf), item 2.2 e leiaute I17d;
 *   - XSD oficial do pacote PL_010i v1.02 (docs/fiscal/xsd/nfe/PL_010i_v1.02/NFe/leiauteNFe_v4.00.xsd),
 *     que fecha o DOMÍNIO do campo (enumeração 01, 02, 03, 04, 90) — antes "a confirmar" no catálogo.
 *
 * QUEM INFORMA (NT 2026.005, 2.2): "Os contribuintes optantes pelo Simples Nacional (CRT = 1 ou 2), bem como
 * os contribuintes do Regime Normal com solicitação pendente de opção pelo Simples Nacional (CRT = 3 e
 * tpRegimeIBSCBS = 2, 3 ou 4), devem informar, para cada item da NF-e/NFC-e, o código de atividade".
 * Observação do XSD: "informar somente quando o emitente for optante do Simples Nacional ou estiver com
 * opção pendente". Fora disso o campo NÃO vai.
 *
 * O CÓDIGO DE CADA ITEM vem do cadastro do produto (erp_produtos.codigo_atividade_simples). O ERP NÃO
 * deduz o código (ex.: "revenda = 01"): a escolha entre Anexo I/II, incidência de ICMS e Zona Franca é
 * enquadramento da empresa, e chute induziria o cliente a erro (RD-107 item 2).
 *
 * A CONFIRMAR (não aplicado):
 *   - MEI (CRT 4): a NT fala só em CRT 1 ou 2; o ERP não distingue MEI pelo regime (rtc-regime.ts) — um
 *     MEI que preencher o código no produto o enviará. Sem regra de rejeição na NT para isso.
 *   - Item sem código quando a empresa deve informar: a NT v1.01 não traz regra de rejeição própria; o
 *     ERP lista a pendência (pendenciasAtividadeSimples) e não inventa código.
 *
 * Módulo PURO (sem I/O).
 */
import type { CRT } from './rtc-regime'

export const NORMA_ATIVIDADE_SIMPLES = 'NT 2026.005 v1.01 (RTC) · PL_010i v1.02'

/** Domínio do cAtivSN, com o texto do XSD oficial. */
export const CODIGOS_ATIVIDADE_SIMPLES = {
  '01': 'Revenda de mercadorias, venda de mercadorias industrializadas pelo contribuinte - Anexo I',
  '02': 'Operações com os demais bens materiais, sem incidência de ICMS - Anexo I',
  '03': 'Venda de mercadorias industrializadas pelo contribuinte, com industrialização incentivada na Zona Franca de Manaus - Anexo II',
  '04': 'Operações com os demais bens materiais, com industrialização incentivada na Zona Franca de Manaus, sem incidência de ICMS - Anexo II',
  '90': 'Operações não tributáveis',
} as const

export type CodigoAtividadeSimples = keyof typeof CODIGOS_ATIVIDADE_SIMPLES

export function ehCodigoAtividadeSimples(v: unknown): v is CodigoAtividadeSimples {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(CODIGOS_ATIVIDADE_SIMPLES, v)
}

/** Normaliza o que veio do cadastro: "1" → "01"; vazio/inválido → null. */
export function normalizarCodigoAtividadeSimples(v: unknown): CodigoAtividadeSimples | null {
  if (v === null || v === undefined) return null
  const s = String(v).trim()
  if (!/^\d{1,2}$/.test(s)) return null
  const c = s.padStart(2, '0')
  return ehCodigoAtividadeSimples(c) ? c : null
}

/**
 * A nota leva cAtivSN nos itens? (NT 2026.005, 2.2)
 * CRT 1 ou 2 → sim; CRT 3 com tpRegimeIBSCBS 2, 3 ou 4 (opção pendente) → sim; demais → não.
 */
export function deveInformarAtividadeSimples(p: { crt: CRT; tpRegimeIBSCBS?: number | null }): boolean {
  if (p.crt === 1 || p.crt === 2) return true
  if (p.crt === 3) return p.tpRegimeIBSCBS === 2 || p.tpRegimeIBSCBS === 3 || p.tpRegimeIBSCBS === 4
  return false
}

/** Código do item para a nota: só quando a nota deve informar e o cadastro tem código válido. */
export function atividadeSimplesDoItem(p: {
  deveInformar: boolean
  codigoCadastro: unknown
}): CodigoAtividadeSimples | undefined {
  if (!p.deveInformar) return undefined
  return normalizarCodigoAtividadeSimples(p.codigoCadastro) ?? undefined
}

/** Produtos que a nota deveria classificar e estão sem código válido no cadastro. */
export function pendenciasAtividadeSimples(p: {
  deveInformar: boolean
  itens: ReadonlyArray<{ produto: string; codigoCadastro: unknown }>
}): string[] {
  if (!p.deveInformar) return []
  const faltam = p.itens.filter((i) => !normalizarCodigoAtividadeSimples(i.codigoCadastro)).map((i) => i.produto)
  return Array.from(new Set(faltam))
}

/** Campo do item no provedor de emissão (nome enviado pelo CEO em 08/12). Sem código → nada. */
export function campoAtividadeSimplesFocus(item: {
  codigoAtividadeSimples?: string | null
}): { codigo_atividade_simples_nacional?: CodigoAtividadeSimples } {
  const c = normalizarCodigoAtividadeSimples(item.codigoAtividadeSimples)
  return c ? { codigo_atividade_simples_nacional: c } : {}
}
