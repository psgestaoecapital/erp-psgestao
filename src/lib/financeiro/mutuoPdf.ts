// Mútuo V2.2 — PDF do comunicado legal e do histórico para o contador (pdf-lib no navegador, mesmo motor do
// src/lib/odonto/documentoPdf.ts). Só monta o documento com o que veio do banco: nenhum cálculo aqui.
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib'

// StandardFonts é WinAnsi — troca o que não cabe (ex.: travessão longo) por equivalente simples
function winAnsi(s: string): string {
  let out = ''
  for (const ch of (s ?? '').replace(/[—–]/g, '-').replace(/[→]/g, '->')) {
    const cp = ch.codePointAt(0) ?? 0
    out += cp > 0xff ? '?' : ch
  }
  return out
}

function wrap(txt: string, font: PDFFont, size: number, maxW: number): string[] {
  const linhas: string[] = []
  for (const paragrafo of (txt ?? '').split('\n')) {
    if (paragrafo === '') { linhas.push(''); continue }
    let atual = ''
    for (const palavra of paragrafo.split(/\s+/)) {
      const tent = atual ? atual + ' ' + palavra : palavra
      if (font.widthOfTextAtSize(winAnsi(tent), size) > maxW && atual) { linhas.push(atual); atual = palavra }
      else atual = tent
    }
    if (atual) linhas.push(atual)
  }
  return linhas
}

export type MutuoPdfInput = {
  titulo: string
  subtitulo?: string
  texto?: string
  tabela?: { cabecalho: string[]; linhas: string[][]; larguras?: number[] }
  rodape?: string
}

export async function gerarMutuoPdf(input: MutuoPdfInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  const W = 595, H = 842, margem = 48, maxW = W - margem * 2
  const escuro = rgb(0.24, 0.14, 0.08), cinza = rgb(0.4, 0.4, 0.4)

  let page: PDFPage = doc.addPage([W, H])
  let y = H - margem
  const nova = () => { page = doc.addPage([W, H]); y = H - margem }
  const linha = (txt: string, f: PDFFont, size: number, color = escuro, gap = 14, x = margem) => {
    if (y < margem + 30) nova()
    page.drawText(winAnsi(txt), { x, y, size, font: f, color }); y -= gap
  }

  for (const l of wrap(input.titulo, bold, 13, maxW)) linha(l, bold, 13, escuro, 17)
  if (input.subtitulo) for (const l of wrap(input.subtitulo, font, 9, maxW)) linha(l, font, 9, cinza, 12)
  y -= 4
  page.drawLine({ start: { x: margem, y }, end: { x: W - margem, y }, thickness: 0.6, color: cinza }); y -= 18

  if (input.texto) for (const l of wrap(input.texto, font, 10, maxW)) linha(l, font, 10, escuro, 14)

  if (input.tabela && input.tabela.cabecalho.length) {
    y -= 8
    const n = input.tabela.cabecalho.length
    const larg = input.tabela.larguras ?? Array(n).fill(1)
    const soma = larg.reduce((a, b) => a + b, 0)
    const xs: number[] = []; let acc = margem
    for (const w of larg) { xs.push(acc); acc += (w / soma) * maxW }
    const desenhar = (cels: string[], f: PDFFont) => {
      if (y < margem + 30) nova()
      cels.forEach((c, i) => page.drawText(winAnsi(c), { x: xs[i], y, size: 8.5, font: f, color: escuro }))
      y -= 13
    }
    desenhar(input.tabela.cabecalho, bold)
    for (const r of input.tabela.linhas) desenhar(r, font)
  }

  if (input.rodape) {
    y -= 10
    for (const l of wrap(input.rodape, font, 8, maxW)) linha(l, font, 8, cinza, 11)
  }
  return doc.save()
}

export function baixarArquivo(bytes: Uint8Array | ArrayBuffer, nome: string, tipo: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: tipo }))
  const a = document.createElement('a')
  a.href = url; a.download = nome
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}
