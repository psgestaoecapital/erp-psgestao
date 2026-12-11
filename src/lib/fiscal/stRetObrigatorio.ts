import type { NFeRequest, NFeProdutoItem } from './types'

// ST retido (NT 2018.005 v1.30) · quando os 4 campos do grupo são exigidos.
//
// CST 60 / CSOSN 500 (ICMS cobrado anteriormente por ST) têm o grupo de ST retido com vBCSTRet, pST,
// vICMSSubstituto e vICMSSTRet. Pela NT 2018.005 v1.30 (rejeição 938) esses campos só são EXIGIDOS quando
// a operação NÃO é a consumidor final (indFinal = 0), e com "implementação opcional a critério da UF".
// Para consumidor final (indFinal = 1) a SEFAZ não os exige (pede, opcionalmente e a critério da UF, o
// ICMS efetivo — outro grupo). Prova no dado (KGF/SC): as NF-e 744/746/749/751, consumidor_final = 1 e
// CST 500, foram autorizadas — e nenhuma enviou ICMS efetivo.
//
// Este módulo concentra as duas decisões (é consumidor final? o item está sem os campos?) para o validador
// (que barra a emissão) e a rota (que avisa na prévia) usarem EXATAMENTE a mesma regra, sem divergir.

// CSOSN 500 (Simples) e CST 60 (regime normal): ICMS já retido por ST.
export const CST_ST_RETIDO = new Set(['500', '60'])

// Espelha o builder (nfe-builder.ts): indFinal escolhido na venda; default derivado do indIEDest do
// destinatário (contribuinte com IE = revenda = NÃO consumidor final). Quando req.consumidorFinal já veio
// definido (o builder sempre define antes de validar/emitir), ele manda; o fallback existe só para não
// divergir se algum caminho chamar o validador sem passar pelo builder.
export function ehConsumidorFinalNFe(
  req: Pick<NFeRequest, 'consumidorFinal' | 'destinatario'>,
): boolean {
  if (typeof req.consumidorFinal === 'boolean') return req.consumidorFinal
  const indDest = req.destinatario?.indicadorIE ?? (req.destinatario?.inscricaoEstadual ? 1 : 9)
  return indDest !== 1
}

// Os rótulos dos 4 campos que faltam (na ordem do layout). Lista vazia = o item tem todos os campos (ou não
// é CST 60/500). Zero é valor válido, então testa == null (não falsy). Mesmo predicado do pré-voo do banco
// (fn_fiscal_previo · cst_st_incompleto) e do provedor (focusnfe.ts, que só envia a tag quando != null).
export function camposStRetFaltando(item: NFeProdutoItem): string[] {
  if (!item.icms || !CST_ST_RETIDO.has(String(item.icms.cst ?? ''))) return []
  const s = item.icms.stRet
  const faltando: string[] = []
  if (s?.vBcstRet == null) faltando.push('Base de cálculo do ICMS ST retido (vBCSTRet)')
  if (s?.pst == null) faltando.push('Alíquota suportada pelo consumidor final (pST)')
  if (s?.vIcmsSubstituto == null) faltando.push('ICMS próprio do substituto (vICMSSubstituto)')
  if (s?.vIcmsStRet == null) faltando.push('ICMS ST retido (vICMSSTRet)')
  return faltando
}

// O item é CST 60/500 e está sem ao menos um dos 4 campos de ST retido.
export function itemStRetIncompleto(item: NFeProdutoItem): boolean {
  return camposStRetFaltando(item).length > 0
}
