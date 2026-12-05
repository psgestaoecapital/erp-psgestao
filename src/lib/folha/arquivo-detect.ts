// RH · Folha do Domínio — PASSO 1 da spec (docs/handoff/CODE_MANUAL_rh_folha_pdf_dominio.md):
// o RH sobe os DOIS arquivos juntos (planilha de encargos .xls/.xlsx + PDF dos
// recibos) e o sistema descobre sozinho qual é qual, lê a competência e o CNPJ do
// PRÓPRIO arquivo e recusa, com motivo, se o CNPJ não for o da empresa selecionada.
//
// Parte PURA e testável: sem rede, sem banco, sem segredo. A extração de texto do
// PDF (pdfjs-dist, server-side) e a leitura da planilha (`dominio.ts`) entregam aqui
// os bytes iniciais e o texto; este módulo só CLASSIFICA e CONFERE a empresa.

export type TipoArquivoFolha = 'pdf' | 'planilha' | 'desconhecido'

/** Começa com a sequência de bytes `assinatura`? (comparação de prefixo). */
function comecaCom(bytes: Uint8Array, assinatura: number[]): boolean {
  if (bytes.length < assinatura.length) return false
  for (let i = 0; i < assinatura.length; i++) {
    if (bytes[i] !== assinatura[i]) return false
  }
  return true
}

// Assinaturas (magic bytes) dos formatos que o Domínio entrega.
const MAGIC_PDF = [0x25, 0x50, 0x44, 0x46, 0x2d] //  "%PDF-"
const MAGIC_ZIP = [0x50, 0x4b, 0x03, 0x04] //        "PK\x03\x04"  → .xlsx (OOXML é um zip)
const MAGIC_OLE2 = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] // .xls legado (OLE2)

/**
 * Detecta o tipo do arquivo pelo CONTEÚDO, nunca pelo nome (spec, passo 1): assim
 * `FOLHA_OUTUBRO.pdf` renomeado ou a planilha com extensão trocada ainda são lidos
 * certo. Basta o início do arquivo.
 *   - `%PDF-`                         → 'pdf'   (recibos de pagamento)
 *   - `PK\x03\x04` (zip/OOXML) ou OLE2 → 'planilha' (.xlsx / .xls de encargos)
 *   - qualquer outra coisa            → 'desconhecido'
 */
export function detectarTipoArquivo(bytes: Uint8Array): TipoArquivoFolha {
  if (comecaCom(bytes, MAGIC_PDF)) return 'pdf'
  if (comecaCom(bytes, MAGIC_ZIP) || comecaCom(bytes, MAGIC_OLE2)) return 'planilha'
  return 'desconhecido'
}

/** Só os 14 dígitos do CNPJ (descarta pontuação); '' quando não há 14 dígitos. */
export function normalizarCnpj(valor: string | null | undefined): string {
  const d = String(valor ?? '').replace(/\D/g, '')
  return d.length === 14 ? d : ''
}

/** 14 dígitos → "08.099.759/0001-85" para as mensagens ao RH. Entrada inválida volta como veio. */
export function formatarCnpj(digitos: string | null | undefined): string {
  const d = normalizarCnpj(digitos)
  if (!d) return String(digitos ?? '')
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`
}

// Nome do mês do Domínio → número (o PDF traz "OUTUBRO/2026"; a planilha, "10/2026").
const MESES: Record<string, string> = {
  janeiro: '01', fevereiro: '02', marco: '03', abril: '04', maio: '05', junho: '06',
  julho: '07', agosto: '08', setembro: '09', outubro: '10', novembro: '11', dezembro: '12',
}

function semAcento(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
}

export type CabecalhoFolhaPdf = {
  /** competência em ISO (YYYY-MM-01) quando reconhecida, senão null. */
  competencia: string | null
  /** CNPJ com 14 dígitos (sem pontuação) quando reconhecido, senão null. */
  cnpj: string | null
}

/**
 * Lê a competência e o CNPJ do CABEÇALHO do PDF da Folha Mensal do Domínio, a partir
 * do texto já extraído (primeiras linhas). Aceita a competência numérica ("10/2026")
 * e por extenso ("OUTUBRO/2026", "Outubro de 2026"). CNPJ = primeira sequência com 14
 * dígitos. Mesmo critério do leitor da planilha (`parseFolhaDominio`), para os dois
 * arquivos casarem por competência.
 */
export function lerCabecalhoFolhaPdf(texto: string | null | undefined): CabecalhoFolhaPdf {
  const t = String(texto ?? '')
  let competencia: string | null = null
  let cnpj: string | null = null

  // 1) competência numérica MM/YYYY
  const mNum = t.match(/\b(0[1-9]|1[0-2])\/(\d{4})\b/)
  if (mNum) competencia = `${mNum[2]}-${mNum[1]}-01`

  // 2) competência por extenso (vence a numérica se ambas aparecerem, é a do título)
  const mExt = semAcento(t).match(/\b(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\b(?:\s+de)?\s*\/?\s*(\d{4})/)
  if (mExt) competencia = `${mExt[2]}-${MESES[mExt[1]]}-01`

  // 3) CNPJ: primeira sequência de 14 dígitos (com ou sem pontuação)
  const mCnpj = t.match(/(\d{2}[.\s]?\d{3}[.\s]?\d{3}[\/\s]?\d{4}[-\s]?\d{2})/)
  if (mCnpj) cnpj = normalizarCnpj(mCnpj[1]) || null

  return { competencia, cnpj }
}

export type ConferenciaEmpresa = { ok: boolean; erro: string | null }

/**
 * Confere que o PDF é da empresa SELECIONADA (spec, passo 1): compara o CNPJ do
 * arquivo com o da empresa. Toda mensagem diz POR QUÊ e o que fazer, na língua do RH.
 *   - CNPJ bate                 → { ok: true }
 *   - CNPJ não bate             → recusa citando o CNPJ encontrado
 *   - CNPJ ausente no arquivo   → recusa pedindo o arquivo certo
 */
export function conferirEmpresaPdf(
  cnpjArquivo: string | null | undefined,
  cnpjEmpresa: string | null | undefined,
): ConferenciaEmpresa {
  const arq = normalizarCnpj(cnpjArquivo)
  const emp = normalizarCnpj(cnpjEmpresa)
  if (!arq) {
    return { ok: false, erro: 'Não encontrei o CNPJ neste PDF. Confirme que é a Folha Mensal do Domínio desta empresa.' }
  }
  if (!emp) {
    return { ok: false, erro: 'Selecione a empresa antes de subir a folha.' }
  }
  if (arq !== emp) {
    return {
      ok: false,
      erro: `Este PDF é de outra empresa: CNPJ ${formatarCnpj(arq)}. Selecione a empresa certa ou confira o arquivo.`,
    }
  }
  return { ok: true, erro: null }
}
