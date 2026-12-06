/**
 * Gate — NFS-e Nacional: grupo `obra` é ESCOLHA (cObra | inscImobFisc | endereço).
 *
 * Bug R.R (LC 07.02, construção): com a obra identificada por CNO (cObra), o builder mandava TAMBÉM o
 * endereço da obra e o schema do ADN rejeitava a DPS:
 *   "45:0 ERROR: Element 'end': This element is not expected. -- xpath: /DPS/infDPS/serv/obra/end".
 * Prova RD-38: a R.R autorizava com SÓ endereço (notas 59/62/63); ao ganhar CNO, passou a enviar
 * cObra + endereço e começou a falhar. Regra: o endereço (end) só vai quando NÃO há cObra nem inscImobFisc.
 *
 * Este gate é estático (sem rede/banco): chama buildNacionalNFSePayload e confere a montagem do grupo obra.
 */
import { buildNacionalNFSePayload } from '../../src/lib/fiscal/providers/focusnfe'

type AnyReq = Parameters<typeof buildNacionalNFSePayload>[0]

// Fixture mínimo e válido (opção SN = 3 ME/EPP, como a R.R: não cai no ramo que exige tributos aproximados).
function reqBase(obra: Record<string, unknown>): AnyReq {
  return {
    prestador: { cnpj: '11222333000181', razaoSocial: 'R.R SERVICOS', codigoMunicipio: '4204202', inscricaoMunicipal: null },
    tomador: { razaoSocial: 'CLIENTE TESTE', cnpj: '51858456000128', endereco: null },
    codigoServico: '070202',
    descricaoServico: 'Mao de obra de gessos',
    valorServicos: 1000,
    serie: '1',
    opcaoSimplesNacional: 3,
    percentualTribSN: 6,
    obra,
  } as unknown as AnyReq
}

const falhas: string[] = []
const ok = (c: boolean, msg: string) => { if (c) console.log('✓', msg); else { falhas.push(msg); console.error('✗', msg) } }

// A — CNO (cObra) presente + endereço: NÃO envia o endereço (end), só o identificador. (bug R.R)
const a = buildNacionalNFSePayload(reqBase({
  cno: '900114129278', cep: '88000000', logradouro: 'AVENIDA TABELIAO NOMI JACO CRUZ', numero: '100', bairro: 'CENTRO', codigoMunicipio: '4204202',
}))
ok(a.codigo_obra != null, 'A) cObra enviado quando há CNO')
ok(a.logradouro_obra === undefined && a.cep_obra === undefined && a.numero_obra === undefined && a.bairro_obra === undefined,
   'A) endereço da obra (end) OMITIDO quando há CNO — não quebra o schema (45:0 obra/end)')

// B — sem CNO e sem inscrição, só endereço: ENVIA o endereço (caso que autorizava — notas 59/62/63).
const b = buildNacionalNFSePayload(reqBase({
  cep: '88000000', logradouro: 'RUA COLUNA PRESTES', numero: '50', bairro: 'CENTRO', codigoMunicipio: '4204202',
}))
ok(b.logradouro_obra === 'RUA COLUNA PRESTES' && b.cep_obra != null, 'B) endereço da obra enviado quando NÃO há identificador (sem regressão)')
ok(b.codigo_obra === undefined, 'B) sem CNO → sem cObra')

// C — inscrição imobiliária presente: identificador, sem endereço.
const c = buildNacionalNFSePayload(reqBase({
  inscricaoImobiliaria: '1234567', logradouro: 'RUA LA SALLE', cep: '88000000',
}))
ok(c.inscricao_imobiliaria != null, 'C) inscImobFisc enviado quando há inscrição imobiliária')
ok(c.logradouro_obra === undefined && c.cep_obra === undefined, 'C) endereço (end) OMITIDO quando há inscImobFisc')

if (falhas.length) {
  console.error(`\n[check-nfse-obra-end-nacional] ${falhas.length} falha(s).`)
  process.exit(1)
}
console.log('\n[check-nfse-obra-end-nacional] grupo obra do nacional conferido (end só sem identificador).')
