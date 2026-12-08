// Gate (Eng. Chefe 04/12 · FC Pisos e Tryo) — Orçamento: PDF sem atropelo e completo, prazo livre, "Para" editável e
// link da proposta que não falha. Estático + gera o PDF do orçamento-espelho em memória (sem rede, sem banco).
import { readFileSync } from 'node:fs'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { gerarPropostaPdf, quebrarPorLargura, contaProposta, fmtQtd } from '../../src/lib/orcamento/propostaPdf'
import { validarDestino } from '../../src/lib/orcamento/envioDestino'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }
const ler = (p: string) => readFileSync(p, 'utf8')

;(async () => {
  // 1) PDF sem atropelo: quebra pela LARGURA real, nunca por nº fixo de caracteres
  const lib = ler('src/lib/orcamento/propostaPdf.ts')
  const rota = ler('src/app/api/orcamento/[hash]/pdf/route.ts')
  ok(!/\.slice\(0,\s*58\)/.test(rota + lib), 'PDF: nada de cortar a descrição em 58 caracteres')
  ok(/widthOfTextAtSize/.test(lib), 'PDF: quebra usa a largura real da fonte (widthOfTextAtSize)')
  ok(/gerarPropostaPdf/.test(rota), 'rota do PDF usa o gerador único (src/lib/orcamento/propostaPdf.ts)')

  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.HelveticaBold)
  const longa = 'Porcelanato polido retificado 90x90 cm cor Calacata Gold, classe A, PEI 4, absorção inferior a 0,5%, com rejunte epóxi incluso'
  const linhas = quebrarPorLargura(longa, font, 8.5, 244)
  ok(linhas.length > 1, 'descrição longa vira várias linhas')
  ok(linhas.every((l) => font.widthOfTextAtSize(l, 8.5) <= 244), 'nenhuma linha passa da largura da coluna (não invade Qtd)')
  ok(linhas.join(' ') === longa, 'a quebra não perde nem corta texto')
  const palavrao = 'A'.repeat(300)
  ok(quebrarPorLargura(palavrao, font, 8.5, 244).every((l) => font.widthOfTextAtSize(l, 8.5) <= 244), 'palavra maior que a coluna é partida, sem estourar')
  ok(quebrarPorLargura('linha 1\nlinha 2', font, 9, 400).length === 2, 'quebra de parágrafo (\\n) é respeitada')
  ok(fmtQtd(1500) === '1.500', 'quantidade em pt-BR (1.500)')

  // 2) PDF completo: Apresentação, Observações (as DUAS), condições, desconto e a conta fechando
  ok(!/texto_proposta\s*\|\|\s*orc\.observacoes/.test(rota + lib), 'PDF: observações não somem quando há texto da proposta')
  for (const t of ['Apresentação', 'Observações', 'CONDIÇÕES COMERCIAIS', 'Desconto', 'Frete', 'Validade da proposta', 'Prazo de entrega', 'Forma de pagamento'])
    ok(lib.includes(t), `PDF: tem "${t}"`)
  const orc = { numero: 'ORC-TESTE', subtotal: 201330, desconto_percentual: 0, desconto_valor: 13.5, frete_valor: 0, total: 201316.5,
    texto_proposta: 'x'.repeat(57), observacoes: 'Linha um da observação.\n'.repeat(8), condicao_pagamento: '30/45 dias', forma_pagamento: 'Boleto',
    prazo_entrega_dias: 20, data_validade: '2027-01-03', frete_tipo: 'CIF · fornecedor' }
  const c = contaProposta(orc)
  ok(Math.abs(c.calculado - 201316.5) < 0.005 && Math.abs(c.total - c.calculado) < 0.005, 'conta fecha: 201.330,00 − 13,50 = 201.316,50')
  const itens = Array.from({ length: 60 }, (_, i) => ({ produto_nome: `${longa} (${i + 1})`, quantidade: 1500, unidade: 'm²', preco_unitario: 1, subtotal: 1500, observacoes: i % 3 ? null : 'Observação do item com emoji 🚚 e símbolo ≥' }))
  let bytes: Uint8Array | null = null
  try { bytes = await gerarPropostaPdf({ orc, itens, empresa: { nome_fantasia: 'Empresa' } }) } catch (e) { console.error(e) }
  ok(!!bytes && bytes.length > 1000, 'PDF de 60 itens longos (com emoji e símbolos) gera sem erro')
  if (bytes) ok((await PDFDocument.load(bytes)).getPageCount() >= 3, 'PDF quebra página por linha inteira (60 itens = várias páginas)')

  // RD-100: nada de nome de sistema de terceiro no gerador
  ok(!/\b(Omie|Sienge|Bling|Conta ?Azul|TOTVS|Protheus|QuickBooks|Nibo|Olist)\b/i.test(lib + rota), 'RD-100: nenhum nome de sistema de terceiro no PDF')

  // Link público: observações do orçamento e conta fechando
  const pub = ler('src/app/orcamento/[hash]/page.tsx')
  ok(/orc\.observacoes/.test(pub), 'link público mostra as Observações do orçamento')
  ok(/Desconto \(valor\)/.test(pub) && !/totalDescItens/.test(pub), 'link público: desconto geral por linha, sem somar de novo o desconto de item')

  // 3) Prazo livre
  const tela = ler('src/app/dashboard/orcamentos/page.tsx')
  ok(/list="orc-conds-pagamento"/.test(tela) && /<datalist id="orc-conds-pagamento">/.test(tela), 'prazo de pagamento: campo livre com sugestões (datalist)')
  ok(/maxLength=\{100\}[^>]*condicao_pagamento|condicao_pagamento[^>]*maxLength=\{100\}/.test(tela), 'prazo de pagamento: limite de 100 caracteres mantido')
  ok(/chave="orcamentos\.campo\.condicao_pagamento"/.test(tela), 'RD-95: "?" no prazo de pagamento')

  // 4) "Para" editável e validado
  const modal = ler('src/components/orcamento/FinalizarOrcamentoModal.tsx')
  for (const k of ['orcamentos.envio.para_email', 'orcamentos.envio.para_whatsapp', 'orcamentos.envio.salvar_contato'])
    ok(modal.includes(k), `RD-95: "?" ${k}`)
  ok(/const \[salvarContato, setSalvarContato\] = useState\(false\)/.test(modal), '"salvar contato" desmarcado por padrão')
  ok(/erp_orcamento_historico/.test(modal) && /para \$\{destino\}/.test(modal), 'destinatário usado fica no histórico')
  ok(validarDestino('email', 'compras@empresa.com.br') === null && validarDestino('email', 'compras@') !== null, 'valida o formato do e-mail')
  ok(validarDestino('whatsapp', '(11) 98888-7777') === null && validarDestino('whatsapp', '9888') !== null, 'valida o formato do celular')

  // 5) Link da proposta: hash cabe no varchar(32) e o painel usa o hash que o banco já gerou
  ok(!/slice\(0,\s*40\)/.test(modal + tela), 'hash_publico nunca com 40 caracteres (a coluna é varchar(32))')
  ok(/hashSalvo/.test(tela), 'salvar passa ao painel o hash que o banco gerou no INSERT')
  ok(/select\("hash_publico"\)/.test(modal), 'painel relê o hash do banco antes de gerar outro')

  if (falhas) { console.error(`\n${falhas} falha(s)`); process.exit(1) }
})()
