/**
 * RTC · Código indicador do local da operação de fornecimento (cIndOp, B25d) + Local de Retirada (grupo retirada, F01).
 * RD-107 · trilha RADAR-8640f2dce6. Fontes:
 *   - NT 2025.002 v1.60 (docs/fiscal/nt/NT_2025.002_v1.60_RTC_NF-e_IBS_CBS_IS.pdf): campo B25d (item 29.6 do leiaute)
 *     "Preenchimento obrigatório no caso de: Leilão judicial ou Licitação promovida pelo poder público (cIndOp=010104);
 *     Constatação de irregularidade pela falta de documentação fiscal ou pelo acobertamento por documentação inidônea
 *     (cIndOp=010105)"; regras B25d-10 (NFC-e → 1099), B25d-20 (indNFe=0 → 1102), B25d-30 (010104/010105 sem
 *     retirada → 1110).
 *   - XSD PL_010i v1.02: cIndOp = [0-9]{6}, 0-1, no ide; retirada = TLocal (CNPJ|CPF, xNome 0-1 2..60, xLgr 2..60,
 *     nro 1..60, xCpl 0-1 1..60, xBairro 2..60, cMun TCodMunIBGE, xMun 2..60, UF, CEP 0-1 [0-9]{8}).
 *
 * DECISÃO DO CEO (08/12): só a OPÇÃO MANUAL desses 2 códigos, na NF-e modelo 55, com o local de retirada obrigatório.
 * Nada automático: o sistema nunca escolhe o código nem preenche o local sozinho. Sem código escolhido = a nota sai
 * exatamente como antes (nenhuma chave nova no payload).
 *
 * A CONFIRMAR (não aplicado):
 *   - Os demais códigos da tabela "Código Indicador de Local da Operação" (B25d-20 consulta o indNFe dela): a tabela
 *     não está no pacote recebido. Por isso só 010104 e 010105, que a própria NT manda usar na NF-e.
 *   - Dígito verificador de CNPJ alfanumérico (NT 2026.004): CNPJ com letra só passa pela conferência de formato.
 *
 * PROVEDOR (referência oficial de campos da NF-e): codigo_indicador_operacao_fornecimento (Integer 6) e as chaves
 * *_retirada (cnpj/cpf, nome, logradouro, numero, complemento, bairro, codigo_municipio, municipio, uf, cep).
 *
 * Módulo PURO (sem I/O).
 */

export const NORMA_INDOP = 'NT 2025.002 v1.60 RTC · B25d cIndOp + F01 retirada · PL_010i v1.02'

export const CODIGOS_INDOP_MANUAIS = {
  '010104': 'Leilão judicial ou licitação promovida pelo poder público',
  '010105': 'Irregularidade constatada: falta de documento fiscal ou documento inidôneo',
} as const
export type CodigoIndOpManual = keyof typeof CODIGOS_INDOP_MANUAIS

export const UFS = [
  'AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ',
  'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO',
] as const

export interface LocalRetirada {
  cnpj?: string | null
  cpf?: string | null
  nome?: string | null
  logradouro?: string | null
  numero?: string | null
  complemento?: string | null
  bairro?: string | null
  codigoMunicipio?: string | null
  municipio?: string | null
  uf?: string | null
  cep?: string | null
}

export interface OperacaoFornecimento {
  codigo: CodigoIndOpManual
  retirada: LocalRetirada
}

export interface FalhaIndOp {
  regra: string
  codigo: number | null
  mensagem: string
}

const so = (v: unknown) => String(v ?? '').trim()
const digitos = (v: unknown) => so(v).replace(/[^0-9A-Za-z]/g, '').toUpperCase()

/** '10104', '010104', ' 010104 ' → '010104'. Fora dos dois códigos manuais → null. */
export function normalizarCodigoIndOp(v: unknown): CodigoIndOpManual | null {
  const d = so(v).replace(/\D/g, '')
  if (!d || d.length > 6) return null
  const c = d.padStart(6, '0')
  return (c in CODIGOS_INDOP_MANUAIS) ? (c as CodigoIndOpManual) : null
}

function tam(v: string, min: number, max: number) { return v.length >= min && v.length <= max }

/**
 * Confere a escolha manual. modelo = 55 ou 65. Código vazio → [] (nada a conferir, nota sai como antes).
 * Regras: B25d-10 (65 → 1099), código fora dos dois permitidos (B25d-20 → 1102, tabela a confirmar),
 * B25d-30 (retirada ausente → 1110) e o leiaute do TLocal (XSD).
 */
export function conferirOperacaoFornecimento(p: { modelo: 55 | 65; codigo: unknown; retirada?: LocalRetirada | null }): FalhaIndOp[] {
  const bruto = so(p.codigo)
  if (!bruto) return []
  const f: FalhaIndOp[] = []
  if (p.modelo === 65) {
    f.push({ regra: 'B25d-10', codigo: 1099, mensagem: 'O código do local da operação não pode ir na NFC-e (cupom). Use a NF-e modelo 55.' })
    return f
  }
  const codigo = normalizarCodigoIndOp(bruto)
  if (!codigo) {
    f.push({ regra: 'B25d-20', codigo: 1102, mensagem: 'Só os códigos 010104 (leilão judicial ou licitação pública) e 010105 (irregularidade constatada) podem ser escolhidos aqui.' })
    return f
  }
  const r = p.retirada
  const vazio = !r || [r.cnpj, r.cpf, r.logradouro, r.numero, r.bairro, r.codigoMunicipio, r.municipio, r.uf].every((x) => !so(x))
  if (vazio) {
    f.push({ regra: 'B25d-30', codigo: 1110, mensagem: 'Com o código 010104 ou 010105 o local de retirada da mercadoria é obrigatório.' })
    return f
  }
  const cnpj = digitos(r!.cnpj)
  const cpf = so(r!.cpf).replace(/\D/g, '')
  if (cnpj && cpf) f.push({ regra: 'XSD-TLocal', codigo: null, mensagem: 'Local de retirada: informe CNPJ ou CPF, não os dois.' })
  else if (!cnpj && !cpf) f.push({ regra: 'XSD-TLocal', codigo: null, mensagem: 'Local de retirada: informe o CNPJ ou o CPF de quem entrega a mercadoria.' })
  else if (cnpj && !/^[0-9A-Z]{12}[0-9]{2}$/.test(cnpj)) f.push({ regra: 'XSD-TLocal', codigo: null, mensagem: 'Local de retirada: CNPJ precisa ter 14 posições.' })
  else if (cpf && cpf.length !== 11) f.push({ regra: 'XSD-TLocal', codigo: null, mensagem: 'Local de retirada: CPF precisa ter 11 dígitos.' })
  const nome = so(r!.nome)
  if (nome && !tam(nome, 2, 60)) f.push({ regra: 'XSD-TLocal', codigo: null, mensagem: 'Local de retirada: nome com 2 a 60 letras.' })
  if (!tam(so(r!.logradouro), 2, 60)) f.push({ regra: 'XSD-TLocal', codigo: null, mensagem: 'Local de retirada: informe a rua (2 a 60 letras).' })
  if (!tam(so(r!.numero), 1, 60)) f.push({ regra: 'XSD-TLocal', codigo: null, mensagem: 'Local de retirada: informe o número (use S/N se não houver).' })
  const cpl = so(r!.complemento)
  if (cpl.length > 60) f.push({ regra: 'XSD-TLocal', codigo: null, mensagem: 'Local de retirada: complemento com até 60 letras.' })
  if (!tam(so(r!.bairro), 2, 60)) f.push({ regra: 'XSD-TLocal', codigo: null, mensagem: 'Local de retirada: informe o bairro (2 a 60 letras).' })
  if (!/^[0-9]{7}$/.test(so(r!.codigoMunicipio).replace(/\D/g, ''))) f.push({ regra: 'XSD-TLocal', codigo: null, mensagem: 'Local de retirada: código do município do IBGE com 7 dígitos.' })
  if (!tam(so(r!.municipio), 2, 60)) f.push({ regra: 'XSD-TLocal', codigo: null, mensagem: 'Local de retirada: informe o município.' })
  if (!(UFS as readonly string[]).includes(so(r!.uf).toUpperCase())) f.push({ regra: 'XSD-TLocal', codigo: null, mensagem: 'Local de retirada: escolha a UF.' })
  const cep = so(r!.cep).replace(/\D/g, '')
  if (cep && cep.length !== 8) f.push({ regra: 'XSD-TLocal', codigo: null, mensagem: 'Local de retirada: CEP com 8 dígitos.' })
  return f
}

/**
 * Chaves do provedor (raiz da NF-e modelo 55). Sem operação, código inválido ou modelo 65 → {} (nota sai como antes).
 * Só vão os campos preenchidos (nunca vazio de enfeite).
 */
export function camposIndOpFocus(op: OperacaoFornecimento | null | undefined, modelo: 55 | 65 = 55): Record<string, string | number> {
  if (!op || modelo !== 55) return {}
  const codigo = normalizarCodigoIndOp(op.codigo)
  if (!codigo) return {}
  const r = op.retirada ?? {}
  const out: Record<string, string | number> = { codigo_indicador_operacao_fornecimento: codigo }
  const cnpj = digitos(r.cnpj)
  const cpf = so(r.cpf).replace(/\D/g, '')
  if (cnpj) out.cnpj_retirada = cnpj
  else if (cpf) out.cpf_retirada = cpf
  const txt: Array<[keyof LocalRetirada, string]> = [
    ['nome', 'nome_retirada'], ['logradouro', 'logradouro_retirada'], ['numero', 'numero_retirada'],
    ['complemento', 'complemento_retirada'], ['bairro', 'bairro_retirada'], ['municipio', 'municipio_retirada'],
  ]
  for (const [k, chave] of txt) { const v = so(r[k]); if (v) out[chave] = v.slice(0, 60) }
  const cMun = so(r.codigoMunicipio).replace(/\D/g, '')
  if (cMun) out.codigo_municipio_retirada = cMun
  const uf = so(r.uf).toUpperCase()
  if (uf) out.uf_retirada = uf
  const cep = so(r.cep).replace(/\D/g, '')
  if (cep) out.cep_retirada = cep
  return out
}
