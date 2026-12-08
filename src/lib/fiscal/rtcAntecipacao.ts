/**
 * RTC · Notas de antecipação de pagamento referenciadas na nota de entrega (grupo VD, NF-e modelo 55).
 * RD-107 · trilha RADAR-8640f2dce6. Fontes:
 *   - NT 2025.002 v1.60 (docs/fiscal/nt/NT_2025.002_v1.60_RTC_NF-e_IBS_CBS_IS.pdf): leiaute VD01/VD02/VD03 (pág. 35),
 *     regras VD01-10, VD01-20, VD03-05, VD03-10, VD03-20, VD03-30 (pág. 87-88) e 11VD03-10/20 (pág. 95);
 *     cronograma (pág. 6-7): schema em produção 14/12/2026, regras VD em 22/03/2027, BC01-10 em 26/04/2027.
 *   - XSD PL_010i v1.02: refNFe é TChNFe, padrão [0-9]{6}[0-9A-Z]{12}[0-9]{26} (CNPJ alfanumérico, NT 2026.004).
 *
 * O grupo existe "para abater as parcelas de antecipação de pagamento, conforme Art. 10 § 4º": a nota de entrega
 * referencia as chaves das NF-e de antecipação (débito, tpNFDebito=06) já emitidas.
 *
 * PROVEDOR: a referência oficial de campos traz chaves_nfe_antecipacao_pagamento[].chave_nfe na RAIZ da nota
 * (grupo do cabeçalho, BC). Não há campo no item. O schema PL_010i aceita os dois lugares e a rejeição do cabeçalho
 * (BC01-10) só entra em produção em 26/04/2027; por isso as chaves vão na raiz até o provedor publicar o campo do item.
 *
 * A CONFIRMAR (não aplicado):
 *   - Dígito verificador de chave com CNPJ alfanumérico (letras nas posições 7-18): a NT 2026.004 do repositório não
 *     traz o cálculo. Chave com letra só passa pela conferência de formato; a numérica confere o DV (módulo 11).
 *   - VD03-30 (chave igual à da própria nota): a chave da nota de entrega só existe depois que o provedor numera;
 *     a conferência roda quando a chave própria é conhecida.
 *
 * Módulo PURO (sem I/O).
 */

export const NORMA_ANTECIPACAO = 'NT 2025.002 v1.60 RTC · grupo VD · PL_010i v1.02'
export const MAX_CHAVES_ANTECIPACAO = 99

const UFS_IBGE = new Set([
  '11', '12', '13', '14', '15', '16', '17', '21', '22', '23', '24', '25', '26', '27', '28', '29',
  '31', '32', '33', '35', '41', '42', '43', '50', '51', '52', '53',
])
const RE_TCHNFE = /^[0-9]{6}[0-9A-Z]{12}[0-9]{26}$/

/** Tira espaços, pontos e traços (chave colada do DANFE) e põe em maiúsculas. */
export function normalizarChaveAcesso(v: unknown): string {
  return String(v ?? '').replace(/[\s.\-/]/g, '').toUpperCase()
}

/** DV da chave (módulo 11, pesos 2..9 da direita para a esquerda). Só para chave toda numérica. */
export function dvChaveNumerica(chave43: string): number {
  let soma = 0
  let peso = 2
  for (let i = chave43.length - 1; i >= 0; i--) {
    soma += Number(chave43[i]) * peso
    peso = peso === 9 ? 2 : peso + 1
  }
  const resto = soma % 11
  return resto < 2 ? 0 : 11 - resto
}

export type FalhaAntecipacao = {
  regra: 'VD01-10' | 'VD03-05' | 'VD03-10' | 'VD03-20' | 'VD03-30' | 'XSD-maximo'
  /** Código de rejeição citado na NT (null para o limite do schema). */
  codigo: 1146 | 1339 | 1340 | 1341 | 1342 | null
  chave?: string
  mensagem: string
}

/** Confere uma chave referenciada (VD03-10 estrutura/UF/mês/DV, VD03-20 modelo 55, VD03-30 chave própria). */
export function conferirChaveAntecipacao(chaveBruta: unknown, chavePropria?: string | null): FalhaAntecipacao[] {
  const chave = normalizarChaveAcesso(chaveBruta)
  const falhas: FalhaAntecipacao[] = []
  const invalida = (motivo: string) =>
    falhas.push({ regra: 'VD03-10', codigo: 1340, chave, mensagem: `Chave de antecipação inválida (${motivo}): ${chave || '(vazia)'}.` })
  if (!RE_TCHNFE.test(chave)) {
    invalida('precisa ter 44 posições no formato da chave de acesso')
    return falhas
  }
  if (!UFS_IBGE.has(chave.slice(0, 2))) invalida('código da UF')
  const mes = Number(chave.slice(4, 6))
  if (mes < 1 || mes > 12) invalida('ano/mês de emissão')
  if (/^\d{44}$/.test(chave) && dvChaveNumerica(chave.slice(0, 43)) !== Number(chave[43])) invalida('dígito verificador')
  if (chave.slice(20, 22) !== '55') {
    falhas.push({ regra: 'VD03-20', codigo: 1341, chave, mensagem: `A nota de antecipação precisa ser NF-e modelo 55 (a chave ${chave} é do modelo ${chave.slice(20, 22)}).` })
  }
  if (chavePropria && normalizarChaveAcesso(chavePropria) === chave) {
    falhas.push({ regra: 'VD03-30', codigo: 1342, chave, mensagem: 'A nota não pode referenciar a própria chave como antecipação.' })
  }
  return falhas
}

/** Confere o conjunto de chaves de uma nota (VD01-10 NFC-e, VD03-05 repetida, limite 99 do schema + cada chave). */
export function conferirAntecipacaoNota(p: {
  modelo: 55 | 65 | '55' | '65'
  chaves: ReadonlyArray<unknown>
  chavePropria?: string | null
}): FalhaAntecipacao[] {
  const chaves = p.chaves.map(normalizarChaveAcesso).filter(Boolean)
  if (!chaves.length) return []
  if (String(p.modelo) === '65') {
    return [{ regra: 'VD01-10', codigo: 1146, mensagem: 'NFC-e não pode referenciar nota de antecipação de pagamento.' }]
  }
  const falhas: FalhaAntecipacao[] = []
  if (chaves.length > MAX_CHAVES_ANTECIPACAO) {
    falhas.push({ regra: 'XSD-maximo', codigo: null, mensagem: `No máximo ${MAX_CHAVES_ANTECIPACAO} notas de antecipação por item.` })
  }
  const vistas = new Set<string>()
  for (const c of chaves) {
    if (vistas.has(c)) {
      falhas.push({ regra: 'VD03-05', codigo: 1339, chave: c, mensagem: `Chave de antecipação informada mais de uma vez: ${c}.` })
      continue
    }
    vistas.add(c)
    falhas.push(...conferirChaveAntecipacao(c, p.chavePropria))
  }
  return falhas
}

/** Chaves únicas, na ordem em que vieram (normalizadas). */
export function chavesAntecipacaoUnicas(chaves: ReadonlyArray<unknown>): string[] {
  return Array.from(new Set(chaves.map(normalizarChaveAcesso).filter(Boolean)))
}

/**
 * Campo do provedor (raiz da nota): chaves_nfe_antecipacao_pagamento[].chave_nfe. Sem chave → nada.
 * NFC-e nunca leva (VD01-10).
 */
export function camposAntecipacaoFocus(p: { modelo: 55 | 65; chaves?: ReadonlyArray<unknown> | null }): {
  chaves_nfe_antecipacao_pagamento?: Array<{ chave_nfe: string }>
} {
  if (p.modelo === 65) return {}
  const chaves = chavesAntecipacaoUnicas(p.chaves ?? [])
  return chaves.length ? { chaves_nfe_antecipacao_pagamento: chaves.map((chave_nfe) => ({ chave_nfe })) } : {}
}
