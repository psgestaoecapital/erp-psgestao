// Exportar Excel do Simulador de compra de gado (CEO 07/12): uma planilha com as entradas, o resultado e a tabela de
// sensibilidade (GMD × preço de venda). Os números saem da MESMA função da tela (calcular/sensibilidade).
import ExcelJS from 'exceljs'
import { calcular, sensibilidade, fraseVeredito, type EntradasSimulacao } from './simuladorCompra'

const COR_TITULO = 'FF3D2314'
const COR_CABECALHO = 'FFC8941A'
const COR_ATUAL = 'FFF3E6C4'

export async function exportarSimulacaoExcel(e: EntradasSimulacao, opts: { moeda: string; empresa?: string; fornecedor?: string; observacao?: string }) {
  const r = calcular(e)
  const s = sensibilidade(e)
  const fmtMoeda = '"' + (opts.moeda === 'BRL' ? 'R$' : opts.moeda) + '" #,##0.00'
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Simulação')
  ws.columns = [{ width: 38 }, { width: 18 }, { width: 18 }, { width: 18 }]

  const titulo = ws.addRow([`Simulador de compra de gado${opts.empresa ? ' · ' + opts.empresa : ''}`])
  titulo.font = { bold: true, size: 13, color: { argb: COR_TITULO } }
  ws.addRow([`Gerado em ${new Date().toLocaleString('pt-BR')}`])
  if (opts.fornecedor) ws.addRow(['Fornecedor', opts.fornecedor])
  if (opts.observacao) ws.addRow(['Observação', opts.observacao])
  ws.addRow([])

  const secao = (t: string) => {
    const l = ws.addRow([t])
    l.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    l.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COR_CABECALHO } }
  }
  const linha = (rot: string, v: number | string, fmt?: string) => {
    const l = ws.addRow([rot, v])
    if (fmt) l.getCell(2).numFmt = fmt
  }

  secao('Entradas')
  linha('Categoria', e.categoria)
  linha('Peso de compra (kg)', e.peso_compra, '#,##0.0')
  linha(`Preço pedido (${e.preco_unidade === 'kg' ? 'por kg' : 'por cabeça'})`, e.preco_pedido, fmtMoeda)
  linha('Frete por cabeça', e.frete, fmtMoeda)
  linha('Comissão', e.comissao_pct / 100, '0.00%')
  linha(`GMD (kg/dia) · ${e.gmd_origem === 'medido' ? 'medido' : 'estimado'}`, e.gmd, '0.000')
  linha(`Custo por cabeça por dia · ${e.custo_modo === 'direto' ? 'só direto' : e.custo_modo === 'total' ? 'direto + administrativo' : 'informado'}`, e.custo_dia, fmtMoeda)
  linha('Mortalidade', e.mortalidade_pct / 100, '0.00%')
  linha('Peso de venda (kg)', e.peso_venda, '#,##0.0')
  linha(`Preço de venda por kg · ${e.preco_venda_origem === 'referencia' ? 'referência das vendas' : 'informado'}`, e.preco_venda, fmtMoeda)
  linha('Margem desejada', e.margem_desejada_pct / 100, '0.00%')
  ws.addRow([])

  secao('Resultado (por cabeça)')
  linha('Preço máximo por kg', r.preco_max_kg, fmtMoeda)
  linha('Preço máximo por cabeça', r.preco_max_cabeca, fmtMoeda)
  linha('Preço pedido por kg', r.preco_pedido_kg, fmtMoeda)
  linha('Equilíbrio por kg', r.equilibrio_kg, fmtMoeda)
  linha('Dias até o peso de venda', r.dias, '#,##0')
  linha('Meses', r.meses, '#,##0.0')
  linha('Manutenção', r.manutencao, fmtMoeda)
  linha('Compra (com comissão e frete)', r.compra, fmtMoeda)
  linha('Investido', r.investido, fmtMoeda)
  linha('Receita (com mortalidade)', r.receita, fmtMoeda)
  linha('Resultado', r.resultado, fmtMoeda)
  linha('Margem sobre o investido', r.margem, '0.00%')
  linha('Veredito', fraseVeredito(r, (v) => v.toLocaleString('pt-BR', { style: 'currency', currency: opts.moeda || 'BRL' }) + '/kg'))
  ws.addRow([])

  secao('Sensibilidade: preço máximo por kg (linhas: GMD · colunas: preço de venda)')
  const cab = ws.addRow(['GMD \\ preço de venda', ...s[0].map((c) => c.preco_venda)])
  cab.font = { bold: true }
  for (let i = 2; i <= 4; i++) cab.getCell(i).numFmt = fmtMoeda
  for (const l of s) {
    const row = ws.addRow([`${(l[0].fator_gmd * 100).toFixed(0)}% · ${l[0].gmd.toFixed(3).replace('.', ',')} kg/dia`, ...l.map((c) => c.preco_max_kg)])
    l.forEach((c, i) => {
      const cell = row.getCell(i + 2)
      cell.numFmt = fmtMoeda
      if (c.atual) { cell.font = { bold: true }; cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COR_ATUAL } } }
    })
  }

  const buf = await wb.xlsx.writeBuffer()
  const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `simulacao-compra-${(e.categoria || 'gado').replace(/[^a-z0-9_-]/gi, '')}.xlsx`
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}
