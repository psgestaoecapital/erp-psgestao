// Gera o CONTRATO SINTÉTICO da DEMO (tests/fixtures/permuta-demo-contrato.pdf) — determinístico (datas fixas),
// para o sha256 bater com SHA256_CONTRATO_DEMO (src/lib/permutas/leituraDemo.ts). Dados 100% fictícios (RD-69/LGPD).
// Rodar: npx tsx scripts/permutas/gerar-contrato-demo.ts
import { writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'

export const TEXTO_CONTRATO_DEMO: string[] = [
  '#CONTRATO DE EMPREITADA COM PAGAMENTO EM PERMUTA E DINHEIRO Nº DEMO-001/2026',
  '',
  'CONTRATANTE: INCORPORADORA EXEMPLO SPE LTDA, CNPJ 11.222.333/0001-81,',
  'representada por Ana Exemplo (diretora).',
  'CONTRATADA: CONSTRUTORA MODELO - DEMO, CNPJ 22.333.444/0001-05,',
  'representada por Bruno Modelo (sócio).',
  '',
  '#CLÁUSULA 1 - OBJETO',
  '1.1 Execução de forro e paredes em gesso acartonado no Residencial Jardim Exemplo, Rua Fictícia, 100, Centro,',
  'Cidade Exemplo/SC, conforme projeto executivo (Anexo I).',
  '',
  '#CLÁUSULA 2 - PREÇO E FORMA DE PAGAMENTO',
  '2.1 O preço global é de R$ 1.000.000,00 (um milhão de reais).',
  '2.2 40% (quarenta por cento), R$ 400.000,00, serão pagos em PERMUTA com o Apartamento 801 da Torre A do',
  'Residencial Jardim Exemplo, com 1 (uma) vaga de garagem e 72,50 m² de área privativa, avaliado em R$ 400.000,00.',
  '2.3 60% (sessenta por cento), R$ 600.000,00, serão pagos em DINHEIRO em 10 (dez) parcelas mensais de',
  'R$ 60.000,00, vencendo a primeira em 10/02/2027 e as demais no dia 10 dos meses seguintes, até 10/11/2027.',
  '2.4 A CONTRATADA emitirá a nota fiscal de cada parcela até 5 (cinco) dias antes do respectivo vencimento.',
  '',
  '#CLÁUSULA 3 - REAJUSTE',
  '3.1 As parcelas em dinheiro serão reajustadas pelo INCC-M (FGV), com base no índice de novembro/2026,',
  'aplicando-se somente a variação positiva do índice.',
  '',
  '#CLÁUSULA 4 - MEDIÇÕES',
  '4.1 A CONTRATADA apresentará a medição dos serviços executados até o dia 25 de cada mês.',
  '4.2 A CONTRATANTE aprovará ou contestará a medição em até 5 (cinco) dias do recebimento.',
  '',
  '#CLÁUSULA 5 - PRAZOS',
  '5.1 Os serviços serão executados de 04/01/2027 a 20/12/2027.',
  '5.2 O Apartamento 801 será entregue à CONTRATADA até 30/06/2029, com tolerância de 180 (cento e oitenta) dias.',
  '5.3 A escritura do imóvel será outorgada em até 60 (sessenta) dias após a entrega das chaves.',
  '',
  '#CLÁUSULA 6 - PENALIDADES',
  '6.1 O atraso no pagamento sujeita a CONTRATANTE a multa de 2% (dois por cento) e juros de 1% (um por cento) ao mês.',
  '6.2 A rescisão imotivada sujeita a parte que lhe der causa a multa de 10% (dez por cento) do valor do contrato.',
  '',
  '#CLÁUSULA 7 - RETENÇÕES',
  '7.1 A CONTRATANTE reterá 11% de INSS sobre a mão de obra destacada em cada nota fiscal, quando devido.',
  '',
  '#CLÁUSULA 8 - CESSÃO E GARANTIA',
  '8.1 A CONTRATADA poderá ceder o Apartamento 801 a terceiros mediante anuência prévia e escrita da CONTRATANTE.',
  '8.2 A CONTRATADA garante os serviços por 5 (cinco) anos, nos termos do art. 618 do Código Civil.',
  '',
  '#CLÁUSULA 9 - FORO',
  '9.1 Fica eleito o foro da Comarca de Cidade Exemplo/SC.',
  '',
  'Cidade Exemplo/SC, 01 de dezembro de 2026.',
  '',
  '______________________________          ______________________________',
  'INCORPORADORA EXEMPLO SPE LTDA                CONSTRUTORA MODELO - DEMO',
  '',
  'DOCUMENTO FICTÍCIO PARA DEMONSTRAÇÃO - SEM VALOR JURÍDICO',
]

export async function gerarContratoDemo(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  const fixa = new Date('2026-12-01T12:00:00Z')
  pdf.setTitle('Contrato DEMO-001/2026 (fictício)'); pdf.setAuthor('PS Gestão - DEMO'); pdf.setProducer('PS Gestão')
  pdf.setCreator('PS Gestão'); pdf.setCreationDate(fixa); pdf.setModificationDate(fixa)
  const normal = await pdf.embedFont(StandardFonts.Helvetica)
  const negrito = await pdf.embedFont(StandardFonts.HelveticaBold)
  let page = pdf.addPage([595, 842]); let y = 800
  for (const linha of TEXTO_CONTRATO_DEMO) {
    if (y < 50) { page = pdf.addPage([595, 842]); y = 800 }
    const titulo = linha.startsWith('#')
    page.drawText(titulo ? linha.slice(1) : linha, { x: 40, y, size: titulo ? 10.5 : 9, font: titulo ? negrito : normal, color: rgb(0.1, 0.1, 0.1) })
    y -= titulo ? 16 : 13
  }
  return pdf.save({ useObjectStreams: false })
}

if (process.argv[1]?.endsWith('gerar-contrato-demo.ts')) {
  gerarContratoDemo().then((b) => {
    writeFileSync('tests/fixtures/permuta-demo-contrato.pdf', b)
    console.log('sha256', createHash('sha256').update(b).digest('hex'), b.length, 'bytes')
  })
}
