// Exportar Excel do Simulador de compra de gado (CEO 07/12): uma planilha com as entradas, o resultado e a tabela de
// sensibilidade (GMD × preço de venda). Os números saem da MESMA função da tela (calcular/sensibilidade).
import ExcelJS from 'exceljs'
import { calcular, sensibilidade, fraseVeredito, fraseResumo, CONVENCOES_ARROBA, type EntradasSimulacao } from './simuladorCompra'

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
  const conv = CONVENCOES_ARROBA.find((c) => c.id === (e.arroba_convencao ?? 'reposicao30'))
  linha('Categoria de compra', e.categoria)
  linha('Categoria de venda', e.categoria_venda || 'não informada')
  linha('Convenção da arroba', conv?.rotulo ?? '')
  linha('Peso de compra (kg)', e.peso_compra, '#,##0.0')
  linha(`Preço pedido (${e.preco_unidade === 'kg' ? 'por kg vivo' : e.preco_unidade === 'cabeca' ? 'por cabeça' : 'por @'})`, e.preco_pedido, fmtMoeda)
  linha('Preço pedido convertido (por kg vivo)', r.preco_pedido_kg, fmtMoeda)
  linha('Frete por cabeça', e.frete, fmtMoeda)
  linha('Comissão', e.comissao_pct / 100, '0.00%')
  linha(`GMD (kg/dia) · ${e.gmd_origem === 'medido' ? 'medido' : 'estimado'}`, e.gmd, '0.000')
  linha(`Custo por cabeça por dia · ${e.custo_modo === 'direto' ? 'só direto' : e.custo_modo === 'total' ? 'direto + administrativo' : 'informado'}`, e.custo_dia, fmtMoeda)
  linha('Mortalidade', e.mortalidade_pct / 100, '0.00%')
  linha('Peso de venda (kg)', e.peso_venda, '#,##0.0')
  linha(`Preço de venda ${e.preco_venda_unidade === 'arroba_carcaca' ? `por @ de carcaça (rendimento ${e.rendimento_venda_pct ?? 52}%)` : 'por kg vivo'} · ${e.preco_venda_origem === 'referencia' ? 'referência das vendas' : 'informado'}`, e.preco_venda, fmtMoeda)
  linha('Preço de venda convertido (por kg vivo)', r.preco_venda_kg, fmtMoeda)
  linha('Margem desejada', e.margem_desejada_pct / 100, '0.00%')
  ws.addRow([])

  secao('Resultado (por cabeça)')
  linha('Preço máximo por kg', r.preco_max_kg, fmtMoeda)
  linha('Preço máximo por cabeça', r.preco_max_cabeca, fmtMoeda)
  linha('Preço pedido por kg', r.preco_pedido_kg, fmtMoeda)
  linha('Equilíbrio por kg', r.equilibrio_kg, fmtMoeda)
  linha(`Preço máximo por @ (${conv?.rotulo ?? ''})`, r.preco_max_arroba, fmtMoeda)
  linha(`Equilíbrio por @ (${conv?.rotulo ?? ''})`, r.equilibrio_arroba, fmtMoeda)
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

  secao('Como chegamos a este preço (por cabeça)')
  linha('1. Receita esperada (com mortalidade)', r.receita, fmtMoeda)
  linha('2. Depois de reservar a margem', r.receita_apos_margem, fmtMoeda)
  linha('3. Manutenção até a venda', r.manutencao, fmtMoeda)
  linha('4. Sobra para pagar o animal (menos frete)', r.sobra_animal, fmtMoeda)
  linha('5. Preço justo máximo por kg', r.preco_max_kg, fmtMoeda)
  const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: opts.moeda || 'BRL' })
  linha('Resumo', fraseResumo(e, r, brl, (v) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`))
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
