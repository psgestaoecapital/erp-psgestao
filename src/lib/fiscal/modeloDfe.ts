// PAF-NFC-e SC · F1 (Ato DIAT 54/2026, Req IV): o SISTEMA escolhe o modelo do DF-e — o usuário não troca.
//   - sem identificação, ou CPF comum (sem IE)            → NFC-e (65)
//   - CNPJ, ou CPF com IE (produtor primário/rural)       → NF-e (55), pelo fluxo de NF-e que já existe
// Decisão pura (sem rede/banco), testada no gate. Um valor de 14 dígitos no campo "cpf" é tratado como CNPJ
// (a tela de balcão às vezes recebe o documento num campo só).
export type ModeloDfe = '55' | '65'

export function escolherModeloDfe(dest: {
  cpf?: string | null
  cnpj?: string | null
  inscricaoEstadual?: string | null
}): ModeloDfe {
  const cnpj = (dest.cnpj ?? '').replace(/\D/g, '')
  const cpfBruto = (dest.cpf ?? '').replace(/\D/g, '')
  const ie = (dest.inscricaoEstadual ?? '').trim()
  const temIe = ie !== '' && !/^isento$/i.test(ie)

  // PJ (CNPJ em qualquer campo) → NF-e 55
  if (cnpj.length === 14 || cpfBruto.length === 14) return '55'
  // produtor primário: CPF com Inscrição Estadual → NF-e 55
  if (cpfBruto.length === 11 && temIe) return '55'
  // sem identificação ou CPF comum → NFC-e 65
  return '65'
}
