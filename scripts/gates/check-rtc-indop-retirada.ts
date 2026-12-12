/**
 * Gate (RD-107) — código indicador do local da operação de fornecimento (cIndOp, B25d) + local de retirada (F01) da
 * NT 2025.002 v1.60, pacote PL_010i v1.02. Prova src/lib/fiscal/rtcIndOp.ts contra B25d-10 (1099), B25d-20 (1102,
 * só 010104/010105 por decisão do CEO 08/12), B25d-30 (1110), o leiaute TLocal do XSD, as chaves do provedor (só
 * NF-e 55, só quando escolhido) e a fiação: rota confere antes de montar, card manda só com código, "?" em todo campo
 * e chaves de ajuda na migration (achada pelo sufixo — a fila pode renumerar a versão).
 *
 *   tsx scripts/gates/check-rtc-indop-retirada.ts   (ou `npm run gates -- rtc-indop`)
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import {
  camposIndOpFocus,
  conferirOperacaoFornecimento,
  normalizarCodigoIndOp,
  type LocalRetirada,
} from '../../src/lib/fiscal/rtcIndOp'

let falhas = 0
function ok(cond: boolean, msg: string): void {
  if (!cond) { falhas++; console.error(`✘ ${msg}`) } else console.log(`✓ ${msg}`)
}
const raiz = join(__dirname, '../..')
const ler = (p: string) => readFileSync(join(raiz, p), 'utf8')

// ── XSD ──
const leiaute = ler('docs/fiscal/xsd/nfe/PL_010i_v1.02/NFe/leiauteNFe_v4.00.xsd')
ok(/name="cIndOp" minOccurs="0">[\s\S]{0,400}?<xs:pattern value="\[0-9\]\{6\}"\/>/.test(leiaute), 'XSD: cIndOp opcional, 6 dígitos')
ok(/name="retirada" type="TLocal" minOccurs="0"/.test(leiaute), 'XSD: retirada = TLocal opcional')
const tlocal = leiaute.slice(leiaute.indexOf('name="TLocal"'), leiaute.indexOf('name="TLocal"') + 6000)
for (const el of ['xLgr', 'nro', 'xBairro', 'cMun', 'xMun', 'UF']) {
  const re = new RegExp(`<xs:element name="${el}"(?! minOccurs="0")[ >]`)
  ok(re.test(tlocal), `XSD: TLocal/${el} obrigatório`)
}

// ── Normalização ──
ok(normalizarCodigoIndOp('010104') === '010104', '010104 aceito')
ok(normalizarCodigoIndOp('10105') === '010105', '10105 vira 010105 (zero da frente)')
ok(normalizarCodigoIndOp('010101') === null, 'outro código da tabela não é escolha manual (tabela a confirmar)')
ok(normalizarCodigoIndOp('') === null && normalizarCodigoIndOp(null) === null, 'vazio → null')

const local: LocalRetirada = {
  cnpj: '11.222.333/0001-81', nome: 'Depósito Central', logradouro: 'Rua das Indústrias', numero: '1200',
  bairro: 'Distrito Industrial', codigoMunicipio: '4204202', municipio: 'Chapecó', uf: 'SC', cep: '89809-000',
}

// ── Regras ──
ok(conferirOperacaoFornecimento({ modelo: 55, codigo: '' }).length === 0, 'sem código: nada a conferir (nota como antes)')
ok(conferirOperacaoFornecimento({ modelo: 55, codigo: '010104', retirada: local }).length === 0, '010104 + local completo passa')
ok(conferirOperacaoFornecimento({ modelo: 55, codigo: '010105', retirada: { ...local, cnpj: null, cpf: '123.456.789-09', cep: '' } }).length === 0, '010105 com CPF e sem CEP passa')
const f65 = conferirOperacaoFornecimento({ modelo: 65, codigo: '010104', retirada: local })
ok(f65.length === 1 && f65[0].regra === 'B25d-10' && f65[0].codigo === 1099, 'B25d-10: NFC-e → 1099')
const fOutro = conferirOperacaoFornecimento({ modelo: 55, codigo: '010101', retirada: local })
ok(fOutro[0]?.regra === 'B25d-20' && fOutro[0]?.codigo === 1102, 'B25d-20: código fora dos dois → 1102')
for (const c of ['010104', '010105']) {
  const f = conferirOperacaoFornecimento({ modelo: 55, codigo: c, retirada: null })
  ok(f.length === 1 && f[0].regra === 'B25d-30' && f[0].codigo === 1110, `B25d-30: ${c} sem retirada → 1110`)
  const fv = conferirOperacaoFornecimento({ modelo: 55, codigo: c, retirada: { cep: '89809000', nome: 'x' } })
  ok(fv[0]?.regra === 'B25d-30', `B25d-30: ${c} só com CEP/nome conta como sem local`)
}
const tl = (r: Partial<LocalRetirada>) => conferirOperacaoFornecimento({ modelo: 55, codigo: '010104', retirada: { ...local, ...r } })
ok(tl({ cpf: '12345678909' }).some((x) => /não os dois/.test(x.mensagem)), 'TLocal: CNPJ e CPF juntos recusa (choice)')
ok(tl({ cnpj: '' }).some((x) => /CNPJ ou o CPF/.test(x.mensagem)), 'TLocal: sem documento recusa')
ok(tl({ cnpj: '1122233300018' }).length === 1, 'TLocal: CNPJ curto recusa')
ok(tl({ cnpj: '12ABC34501DE35' }).length === 0, 'TLocal: CNPJ alfanumérico passa no formato (NT 2026.004)')
ok(tl({ logradouro: 'R' }).length === 1, 'TLocal: xLgr mínimo 2')
ok(tl({ numero: '' }).length === 1, 'TLocal: nro obrigatório')
ok(tl({ bairro: '' }).length === 1, 'TLocal: xBairro obrigatório')
ok(tl({ codigoMunicipio: '420420' }).length === 1, 'TLocal: cMun 7 dígitos')
ok(tl({ municipio: '' }).length === 1, 'TLocal: xMun obrigatório')
ok(tl({ uf: 'XX' }).length === 1, 'TLocal: UF válida')
ok(tl({ cep: '8980900' }).length === 1, 'TLocal: CEP 8 dígitos quando informado')
ok(tl({ complemento: 'x'.repeat(61) }).length === 1, 'TLocal: xCpl até 60')

// ── Provedor ──
const p = camposIndOpFocus({ codigo: '010104', retirada: local })
ok(p.codigo_indicador_operacao_fornecimento === '010104', 'provedor: código com o zero da frente')
ok(p.cnpj_retirada === '11222333000181' && !('cpf_retirada' in p), 'provedor: cnpj_retirada só dígitos, sem CPF')
ok(p.logradouro_retirada === 'Rua das Indústrias' && p.numero_retirada === '1200' && p.bairro_retirada === 'Distrito Industrial', 'provedor: endereço')
ok(p.codigo_municipio_retirada === '4204202' && p.municipio_retirada === 'Chapecó' && p.uf_retirada === 'SC' && p.cep_retirada === '89809000', 'provedor: município/UF/CEP')
ok(!('complemento_retirada' in p), 'provedor: campo vazio não vai (nada de enfeite)')
ok(Object.keys(camposIndOpFocus(undefined)).length === 0, 'provedor: sem operação → nenhuma chave')
ok(Object.keys(camposIndOpFocus({ codigo: '010104', retirada: local }, 65)).length === 0, 'provedor: NFC-e → nenhuma chave')
ok(Object.keys(camposIndOpFocus({ codigo: '010101' as never, retirada: local })).length === 0, 'provedor: código não permitido → nenhuma chave')

// ── Fiação ──
const focus = ler('src/lib/fiscal/providers/focusnfe.ts')
ok((focus.match(/camposIndOpFocus\(/g) ?? []).length === 1, 'provedor: chamado uma vez (só NF-e 55, nunca NFC-e)')
const iNfce = focus.indexOf('presenca_comprador: 1,            // 1 = presencial (balcão)')
ok(iNfce > 0 && focus.indexOf('camposIndOpFocus(req.operacaoFornecimento, 55)') < iNfce, 'provedor: chamada fica no payload da NF-e, antes do da NFC-e')
const rota = ler('src/app/api/fiscal/nfe/emitir/route.ts')
ok(/conferirOperacaoFornecimento\(\{ modelo: 55/.test(rota) && /status: 400/.test(rota), 'rota: confere B25d antes de montar e devolve 400')
ok(rota.indexOf('conferirOperacaoFornecimento(') < rota.indexOf('buildNFeRequest('), 'rota: conferência antes da montagem')
const card = ler('src/components/comum/NFeCard.tsx')
ok(/if \(operacaoForn\.codigo\) payload\.operacaoFornecimento = operacaoForn/.test(card), 'card: só manda quando o usuário escolheu o código')
ok(/OPERACAO_FORNECIMENTO_VAZIA\)/.test(card), 'card: começa vazio (nada automático)')
const comp = ler('src/components/fiscal/OperacaoFornecimentoNFe.tsx')
const chavesTela = Array.from(new Set(Array.from(comp.matchAll(/chave="(otc\.nfe\.[a-z_.]+)"/g)).map((m) => m[1])))
ok(chavesTela.length === 11, `tela: 11 campos com "?" (${chavesTela.length})`)
ok(/<option value="">Não se aplica/.test(comp), 'tela: primeira opção é "Não se aplica"')
const mig = readdirSync(join(raiz, 'supabase/migrations')).find((f) => f.endsWith('_ajuda_nfe_cindop_retirada.sql'))
ok(!!mig, 'migration de ajuda existe (achada pelo sufixo)')
if (mig) {
  const sql = ler(`supabase/migrations/${mig}`)
  for (const c of chavesTela) ok(sql.includes(`'${c}'`), `ajuda: ${c} cadastrada`)
  ok(/ON CONFLICT \(chave\) DO NOTHING/.test(sql), 'ajuda: idempotente')
}

if (falhas) { console.error(`\n${falhas} falha(s) — cIndOp/retirada (RD-107)`); process.exit(1) }
console.log('\n✓ cIndOp (B25d) + local de retirada (F01) conforme NT 2025.002 v1.60')
