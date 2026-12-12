// Exportar Excel do modelo Cria (CEO 07/12): entradas, indicadores, fluxo ano a ano, "quantos bezerros pagam" e a
// sensibilidade. Os números saem da MESMA função da tela (calcularCria / sensibilidadeCria / bezerrosPagam).
import ExcelJS from 'exceljs'
import { sensibilidadeCria, fraseCria, SITUACOES_CRIA, type EntradasCria, type ResultadoCria, type BezerrosPagam } from './simuladorCria'

const COR_TITULO = 'FF3D2314'
const COR_CABECALHO = 'FFC8941A'

export async function exportarCriaExcel(e: EntradasCria, r: ResultadoCria, opts: { moeda: string; fornecedor?: string; observacao?: string; bezerros?: BezerrosPagam | null }) {
  const fmtMoeda = '"' + (opts.moeda === 'BRL' ? 'R$' : opts.moeda) + '" #,##0.00'
  const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: opts.moeda || 'BRL' })
  const pct = (v: number) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Cria')
  ws.columns = [{ width: 40 }, { width: 18 }, { width: 18 }, { width: 20 }, { width: 18 }, { width: 18 }, { width: 18 }, { width: 18 }]
  const t = ws.addRow(['Simulador de compra · modelo Cria'])
  t.font = { bold: true, size: 13, color: { argb: COR_TITULO } }
  ws.addRow([`Gerado em ${new Date().toLocaleString('pt-BR')}`])
  if (opts.fornecedor) ws.addRow(['Fornecedor', opts.fornecedor])
  if (opts.observacao) ws.addRow(['Observação', opts.observacao])
  ws.addRow([])
  const secao = (s: string) => {
    const l = ws.addRow([s])
    l.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    l.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COR_CABECALHO } }
  }
  const linha = (rot: string, v: number | string | null, fmt?: string) => {
    const l = ws.addRow([rot, v ?? ''])
    if (fmt && typeof v === 'number') l.getCell(2).numFmt = fmt
  }

  secao('Entradas')
  linha('Situação', SITUACOES_CRIA.find((s) => s.id === e.situacao)?.rotulo ?? e.situacao)
  linha('Idade (meses)', e.idade_meses, '0')
  linha('Peso (kg)', e.peso_kg, '#,##0.0')
  linha('Preço pedido por kg vivo', r.preco_kg, fmtMoeda)
  linha('Preço pedido por cabeça', r.preco_cabeca, fmtMoeda)
  linha('Frete por cabeça', e.frete, fmtMoeda)
  linha('Comissão', e.comissao_pct / 100, '0.00%')
  linha('Meses até o 1º parto', e.meses_ate_1o_parto, '0')
  linha('Taxa de prenhez', e.taxa_prenhez_pct / 100, '0.0%')
  linha('Intervalo entre partos (meses)', e.iep_meses, '0.0')
  linha('Partos na vida útil', e.n_partos, '0')
  linha('Mortalidade da matriz (ao ano)', e.mort_matriz_pct_ano / 100, '0.0%')
  linha('Mortalidade dos bezerros até a desmama', e.mort_bezerro_pct / 100, '0.0%')
  linha('Machos', e.pct_machos / 100, '0%')
  linha('Desmama (meses)', e.desmama_meses, '0')
  linha('Peso na desmama · machos (kg)', e.peso_desmama_macho, '#,##0')
  linha('Peso na desmama · fêmeas (kg)', e.peso_desmama_femea, '#,##0')
  linha('Preço dos machos (R$/kg)', e.preco_macho_kg, fmtMoeda)
  linha(e.destino_femeas === 'reter' ? 'Fêmeas retidas · valor de transferência' : 'Preço das fêmeas (R$/kg)', e.destino_femeas === 'reter' ? e.valor_transferencia_femea : e.preco_femea_kg, fmtMoeda)
  linha('Custo por UA por dia', e.custo_ua_dia, fmtMoeda)
  linha('UA matriz · novilha · bezerro', `${e.ua_matriz} · ${e.ua_novilha} · ${e.ua_bezerro}`)
  linha('Reprodução e sanidade (R$/matriz/ano)', e.repro_sanidade_ano, fmtMoeda)
  linha('Descarte · peso (kg)', e.peso_descarte, '#,##0')
  linha('Descarte · preço (R$/kg)', e.preco_descarte_kg, fmtMoeda)
  linha('Taxa mínima de atratividade (ao ano)', e.tma_pct_ano / 100, '0.0%')
  ws.addRow([])

  secao('Resultado (por matriz)')
  linha('Preço máximo por cabeça', r.preco_max_cabeca, fmtMoeda)
  linha('Preço máximo por kg', r.preco_max_kg, fmtMoeda)
  linha('Preço máximo por @', r.preco_max_arroba, fmtMoeda)
  linha('VPL ao preço pedido', r.vpl, fmtMoeda)
  linha('TIR (ao ano)', r.tir_ano, '0.0%')
  linha('Payback (meses)', r.payback_mes, '0')
  linha('Bezerros desmamados esperados', r.bezerros_esperados, '0.00')
  linha('Receita total', r.receita_total, fmtMoeda)
  linha('Custo total', r.custo_total, fmtMoeda)
  linha('Custo por bezerro desmamado', r.custo_por_bezerro, fmtMoeda)
  linha('Custo por kg desmamado', r.custo_por_kg_desmamado, fmtMoeda)
  linha('Resumo', fraseCria(e, r, brl, pct))
  ws.addRow([])

  secao('Fluxo de caixa ano a ano')
  const cab = ws.addRow(['Ano', 'Partos', 'Bezerros', 'Receita de bezerros', 'Descarte', 'Custos', 'Saldo', 'Acumulado'])
  cab.font = { bold: true }
  for (const a of r.anos) {
    const l = ws.addRow([a.ano === 0 ? 'Compra' : a.ano, a.partos, a.bezerros, a.receita_bezerros, a.descarte, a.custos, a.saldo, a.acumulado])
    l.getCell(2).numFmt = '0.00'
    l.getCell(3).numFmt = '0.00'
    for (let i = 4; i <= 8; i++) l.getCell(i).numFmt = fmtMoeda
  }
  ws.addRow([])

  const b = opts.bezerros
  if (b) {
    secao('Quantos bezerros pagam esta matriz')
    linha('Receita por bezerro', b.receita_bezerro, fmtMoeda)
    linha('Custo ao pé até a desmama', b.custo_pe, fmtMoeda)
    linha('Margem por bezerro', b.margem, fmtMoeda)
    linha('Custo anual da matriz', b.custo_anual, fmtMoeda)
    linha('Bezerros por ano para a manutenção', b.bezerros_ano_manutencao, '0.00')
    linha('Custo da novilha própria no 1º parto', b.custo_novilha_propria, fmtMoeda)
    for (const [rot, c] of [['Comprada', b.comprada], ['Criada em casa', b.propria]] as const) {
      linha(`${rot} · bezerros necessários`, c.necessarios, '0.00')
      linha(`${rot} · necessários com a taxa mínima`, c.necessarios_com_taxa, '0.00')
      linha(`${rot} · bezerros esperados`, c.esperados, '0.00')
      linha(`${rot} · custo por bezerro`, c.custo_por_bezerro, fmtMoeda)
    }
    ws.addRow([])
  }

  secao('Sensibilidade: preço máximo por cabeça (linhas: prenhez · colunas: preço do bezerro)')
  const s = sensibilidadeCria(e)
  const c2 = ws.addRow(['Prenhez', '−10%', 'atual', '+10%'])
  c2.font = { bold: true }
  for (const l of s) {
    const row = ws.addRow([`${l[0].prenhez}%`, ...l.map((c) => c.preco_max_cabeca)])
    for (let i = 2; i <= 4; i++) row.getCell(i).numFmt = fmtMoeda
  }

  const buf = await wb.xlsx.writeBuffer()
  const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `simulacao-cria-${e.situacao}.xlsx`
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}
