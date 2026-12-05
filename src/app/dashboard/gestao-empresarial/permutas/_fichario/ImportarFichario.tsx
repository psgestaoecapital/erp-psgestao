'use client'
// Permutas 2.0 · fatia 3d (CEO 03/12) — IMPORTAR FICHÁRIO. O usuário baixa o modelo .xlsx, preenche com o fichário que já
// tem e envia. A planilha é lida no navegador e vai ao banco em DOIS passos (fn_permuta_importar_fichario):
//   1) prévia obrigatória (nada é gravado): Σ pago + saldo = contrato (0,0001) e cotação × série do índice, por unidade;
//   2) "Importar" só fica ativo sem erro, e o banco confere de novo antes de gravar (tudo ou nada).
// Os itens entram "aguardando o financeiro". Dado de cliente entra só por aqui, pelo usuário (nunca por migration).
import { Fragment, useState } from 'react'
import { AlertTriangle, ArrowLeft, CircleCheck, Download, FileSpreadsheet, Upload, XCircle } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { parseDataBR, parseNumBR } from '@/lib/num'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { ErroAmigavel, EstadoVazio } from '@/components/comum/EstadosTela'
import { ROTA, T, botao, brl, dataBr, num3, selo, textoErro, un6 } from './comum'

// ── modelo: abas e colunas (cabeçalho → chave enviada ao banco) ─────────────────────────────────────────────────────
type Col = { titulo: string; chave: string; tipo?: 'num' | 'data' | 'bool' | 'int'; largura?: number }
const ABAS: Record<'unidades' | 'pagamentos' | 'aditivos' | 'parcelas', { nome: string; cols: Col[] }> = {
  unidades: { nome: 'Unidades', cols: [
    { titulo: 'Unidade*', chave: 'ref', largura: 12 }, { titulo: 'Edifício', chave: 'edificio', largura: 20 }, { titulo: 'Tipo', chave: 'tipo', largura: 14 },
    { titulo: 'Box', chave: 'box', largura: 8 }, { titulo: 'Proprietário', chave: 'proprietario', largura: 26 }, { titulo: 'CPF/CNPJ', chave: 'documento', largura: 18 },
    { titulo: 'Contato', chave: 'contato', largura: 18 }, { titulo: 'Índice', chave: 'indice', largura: 10 }, { titulo: 'Data-base*', chave: 'data_base', tipo: 'data', largura: 12 },
    { titulo: 'Valor do contrato R$*', chave: 'valor_contrato', tipo: 'num', largura: 18 }, { titulo: 'Unidades do contrato', chave: 'unidades_contrato', tipo: 'num', largura: 18 },
    { titulo: 'Saldo em unidades', chave: 'saldo_unidades', tipo: 'num', largura: 16 }, { titulo: 'Data das chaves', chave: 'data_chaves', tipo: 'data', largura: 14 },
    { titulo: 'Cotação do mês', chave: 'regra_cotacao', largura: 16 },
  ] },
  pagamentos: { nome: 'Pagamentos', cols: [
    { titulo: 'Unidade*', chave: 'ref', largura: 12 }, { titulo: 'Data*', chave: 'data', tipo: 'data', largura: 12 }, { titulo: 'Histórico', chave: 'historico', largura: 22 },
    { titulo: 'Nota', chave: 'nota', largura: 12 }, { titulo: 'Forma', chave: 'forma', largura: 12 }, { titulo: 'Valor R$*', chave: 'valor', tipo: 'num', largura: 14 },
    { titulo: 'Cotação usada', chave: 'cotacao', tipo: 'num', largura: 14 }, { titulo: 'Unidades abatidas', chave: 'unidades', tipo: 'num', largura: 16 },
    { titulo: 'Pago por', chave: 'pago_por', largura: 22 }, { titulo: 'Acréscimo/desconto R$', chave: 'acrescimo', tipo: 'num', largura: 18 },
    { titulo: 'Aditivo nº', chave: 'aditivo', tipo: 'int', largura: 10 },
  ] },
  aditivos: { nome: 'Aditivos', cols: [
    { titulo: 'Unidade*', chave: 'ref', largura: 12 }, { titulo: 'Nº*', chave: 'ordem', tipo: 'int', largura: 6 }, { titulo: 'Descrição', chave: 'descricao', largura: 26 },
    { titulo: 'Tipo', chave: 'tipo', largura: 10 }, { titulo: 'Data', chave: 'data', tipo: 'data', largura: 12 }, { titulo: 'Valor R$*', chave: 'valor', tipo: 'num', largura: 14 },
    { titulo: 'Pago por', chave: 'pago_por', largura: 22 },
    { titulo: 'Unidades do aditivo', chave: 'unidades', tipo: 'num', largura: 18 }, { titulo: 'Saldo em unidades', chave: 'saldo_unidades', tipo: 'num', largura: 16 },
  ] },
  parcelas: { nome: 'Parcelas', cols: [
    { titulo: 'Unidade*', chave: 'ref', largura: 12 }, { titulo: 'Aditivo nº', chave: 'aditivo', tipo: 'int', largura: 10 }, { titulo: 'Parcela nº', chave: 'numero', tipo: 'int', largura: 10 },
    { titulo: 'Total de parcelas', chave: 'total', tipo: 'int', largura: 14 }, { titulo: 'Vencimento*', chave: 'vencimento', tipo: 'data', largura: 12 },
    { titulo: 'Valor R$*', chave: 'valor', tipo: 'num', largura: 14 }, { titulo: 'Paga', chave: 'paga', tipo: 'bool', largura: 8 },
  ] },
}

const COMO_PREENCHER = [
  'Uma linha por unidade na aba Unidades. A coluna "Unidade" liga as abas: use o mesmo número em todas.',
  'Índice: o nome igual ao da série em "Índices" (ex.: INCC-M). Sem índice, o contrato fica em R$.',
  'Saldo em unidades: o saldo do fichário. O sistema confere se pago + saldo = contrato (tolerância 0,0001).',
  'Cotação do mês: "do pagamento" (padrão) ou "anterior", conforme o contrato.',
  'Pagamentos: uma linha por nota/pagamento. "Aditivo nº" vazio = pagamento do contrato; preenchido = quita aquele aditivo.',
  'Forma: serviço, material, dinheiro ou imóvel (vazio = serviço se tiver nota, senão dinheiro).',
  'Aditivos: tipo fixo (em R$) ou indexado (vira unidades do índice). Parcelas: "Paga" = sim/não.',
  'Aditivo indexado fecha sozinho: os pagamentos com "Aditivo nº" dele abatem as unidades do aditivo, não as do contrato. "Unidades do aditivo" e "Saldo em unidades" (aba Aditivos) são opcionais e, se preenchidos, também são conferidos.',
  'Datas no formato dd/mm/aaaa. Valores com vírgula decimal (1.234,56) ou como número do Excel.',
]

async function baixarModelo() {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  for (const a of Object.values(ABAS)) {
    const ws = wb.addWorksheet(a.nome)
    ws.columns = a.cols.map(c => ({ header: c.titulo, key: c.chave, width: c.largura ?? 14 }))
    ws.getRow(1).font = { bold: true }
    ws.views = [{ state: 'frozen', ySplit: 1 }]
  }
  const ajuda = wb.addWorksheet('Como preencher')
  ajuda.columns = [{ header: 'Como preencher o modelo do fichário', key: 't', width: 120 }]
  ajuda.getRow(1).font = { bold: true }
  COMO_PREENCHER.forEach(t => ajuda.addRow({ t }))
  const buf = await wb.xlsx.writeBuffer()
  const url = URL.createObjectURL(new Blob([buf as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
  const a = document.createElement('a'); a.href = url; a.download = 'modelo-fichario-permutas.xlsx'; a.click(); URL.revokeObjectURL(url)
}

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\*/g, '').trim().toLowerCase()

function valorCelula(v: unknown): string | number | Date | boolean | null {
  if (v == null) return null
  if (v instanceof Date || typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') return v
  const o = v as { result?: unknown; richText?: { text: string }[]; text?: string }
  if (o.result !== undefined) return valorCelula(o.result)
  if (o.richText) return o.richText.map(r => r.text).join('')
  if (o.text !== undefined) return o.text
  return String(v)
}

function converter(v: ReturnType<typeof valorCelula>, tipo?: Col['tipo']): string | number | boolean | null {
  if (v == null || v === '') return null
  if (tipo === 'data') {
    if (v instanceof Date) return `${v.getUTCFullYear()}-${String(v.getUTCMonth() + 1).padStart(2, '0')}-${String(v.getUTCDate()).padStart(2, '0')}`
    return parseDataBR(String(v)) ?? String(v)
  }
  if (tipo === 'num' || tipo === 'int') {
    const n = typeof v === 'number' ? v : parseNumBR(String(v))
    return n == null ? null : tipo === 'int' ? Math.round(n) : n
  }
  if (tipo === 'bool') return typeof v === 'boolean' ? v : /^(s|sim|x|1|true|paga|pago)$/i.test(String(v).trim())
  return v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim()
}

type Lida = Record<keyof typeof ABAS, Record<string, unknown>[]>

async function lerPlanilha(arquivo: File): Promise<{ dados: Lida; faltando: string[] }> {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await arquivo.arrayBuffer())
  const dados = { unidades: [], pagamentos: [], aditivos: [], parcelas: [] } as Lida
  const faltando: string[] = []
  for (const [k, a] of Object.entries(ABAS) as [keyof typeof ABAS, (typeof ABAS)[keyof typeof ABAS]][]) {
    const ws = wb.worksheets.find(w => norm(w.name) === norm(a.nome))
    if (!ws) { if (k === 'unidades') faltando.push(a.nome); continue }
    const mapa: Record<number, Col> = {}
    ws.getRow(1).eachCell((c, col) => { const h = norm(String(valorCelula(c.value) ?? '')); const def = a.cols.find(x => norm(x.titulo) === h); if (def) mapa[col] = def })
    ws.eachRow((row, n) => {
      if (n === 1) return
      const o: Record<string, unknown> = {}
      let algum = false
      row.eachCell({ includeEmpty: false }, (c, col) => { const def = mapa[col]; if (!def) return; const v = converter(valorCelula(c.value), def.tipo); if (v != null && v !== '') { o[def.chave] = v; algum = true } })
      if (algum) { if (o.ref != null) o.ref = String(o.ref).trim(); dados[k].push(o) }
    })
  }
  return { dados, faltando }
}

// ── resposta do banco ────────────────────────────────────────────────────────────────────────────────────────────────
type AditivoPrevia = { ordem: number; descricao: string | null; unidades_planilha: number | null; unidades_calc: number | null; pago_unidades_planilha: number | null; pago_unidades_calc: number | null; saldo_unidades_planilha: number | null; saldo_unidades_calc: number | null; fecha: boolean | null }
type PagPrevia = { data: string; historico: string | null; nota: string | null; valor: number; aditivo: number | null; cotacao_planilha: number | null; cotacao_serie: number | null; unidades_planilha: number | null; unidades_calc: number | null }
type UnPrevia = {
  ref: string; rotulo: string; proprietario: string | null; indice: string | null; data_base: string | null; valor_contrato: number | null
  indice_base: number | null; cotacao_hoje: number | null; contrato_unidades_calc: number | null; contrato_unidades_planilha: number | null
  pago_unidades_planilha: number | null; pago_unidades_calc: number | null; saldo_unidades_planilha: number | null; saldo_unidades_calc: number | null
  saldo_rs_hoje: number | null; fecha: boolean; aditivos_indexados?: AditivoPrevia[]; pagamentos: PagPrevia[]; erros: string[]; avisos: string[]
}
type Resposta = {
  ok: boolean; previa?: boolean; gravado?: boolean; pode_importar?: boolean; erro?: string; porque?: string; o_que_fazer?: string
  resumo?: { unidades: number; pagamentos: number; aditivos: number; parcelas: number; erros?: number; avisos?: number }; unidades?: UnPrevia[]
}

export function ImportarFichario({ empresas, empresaInicial, aoVoltar, aoImportou }: {
  empresas: { id: string; nome: string }[]; empresaInicial: string; aoVoltar: () => void; aoImportou: () => void
}) {
  const [empresa, setEmpresa] = useState(empresaInicial || empresas[0]?.id || '')
  const [arquivo, setArquivo] = useState<string | null>(null)
  const [dados, setDados] = useState<Lida | null>(null)
  const [previa, setPrevia] = useState<Resposta | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [trabalhando, setTrabalhando] = useState<null | 'lendo' | 'conferindo' | 'gravando'>(null)
  const [feito, setFeito] = useState<Resposta | null>(null)

  const conferir = async (d: Lida, emp: string) => {
    setTrabalhando('conferindo'); setErro(null)
    const { data, error } = await supabase.rpc('fn_permuta_importar_fichario', { p_company_id: emp, p_dados: d, p_confirmar: false })
    setTrabalhando(null)
    if (error) { setErro(erroAmigavel(error)); return }
    const r = data as Resposta
    if (!r?.ok) { setErro(textoErro(r, 'Não consegui conferir a planilha.')); setPrevia(null); return }
    setPrevia(r)
  }

  const escolher = async (f: File | undefined) => {
    if (!f) return
    setArquivo(f.name); setPrevia(null); setFeito(null); setErro(null); setTrabalhando('lendo')
    try {
      const { dados: d, faltando } = await lerPlanilha(f)
      if (faltando.length) { setErro(`A planilha não tem a aba "${faltando.join('", "')}". Use o modelo (botão "Baixar modelo").`); setTrabalhando(null); return }
      setDados(d)
      await conferir(d, empresa)
    } catch {
      setTrabalhando(null)
      setErro('Não consegui ler o arquivo. Confira se é um .xlsx salvo a partir do modelo.')
    }
  }

  const importar = async () => {
    if (!dados || !previa?.pode_importar) return
    setTrabalhando('gravando'); setErro(null)
    const { data, error } = await supabase.rpc('fn_permuta_importar_fichario', { p_company_id: empresa, p_dados: dados, p_confirmar: true })
    setTrabalhando(null)
    if (error) { setErro(erroAmigavel(error)); return }
    const r = data as Resposta
    if (!r?.ok || !r.gravado) { setErro(textoErro(r, 'Nada foi gravado.')); if (r?.unidades) setPrevia(r); return }
    setFeito(r); setPrevia(null); setDados(null); aoImportou()
  }

  const r = previa?.resumo
  return (
    <div data-testid="permutas-importar">
      <div style={{ display: 'flex', alignItems: 'center', gap: T.s2, marginBottom: T.s4, flexWrap: 'wrap' }}>
        <button type="button" onClick={aoVoltar} style={botao()}><ArrowLeft size={16} aria-hidden />Unidades</button>
        <h2 style={{ fontFamily: T.titulo, fontSize: T.fsLg, fontWeight: 600, margin: 0, color: T.texto }}>Importar fichário</h2>
        <AjudaCampo chave="ge.permutas.importar.abrir" rota={ROTA} />
      </div>

      {/* passo 1: modelo + empresa + arquivo */}
      <section style={{ display: 'flex', flexWrap: 'wrap', gap: T.s3, alignItems: 'flex-end', padding: T.s4, border: `1px solid ${T.borda}`, borderRadius: T.raioCartao, background: T.superficie, marginBottom: T.s5 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center' }}>
          <button type="button" onClick={() => void baixarModelo()} style={botao()} data-testid="permutas-importar-modelo"><Download size={16} aria-hidden />Baixar modelo (.xlsx)</button>
          <AjudaCampo chave="ge.permutas.importar.modelo" rota={ROTA} />
        </span>
        {empresas.length > 1 && (
          <label style={{ display: 'flex', flexDirection: 'column', gap: T.s1, fontSize: T.fsSm, fontWeight: 600, color: T.texto }}>
            <span style={{ display: 'inline-flex', alignItems: 'center' }}>Empresa<AjudaCampo chave="hub.permutas.empresa" rota={ROTA} testid="importar-empresa" /></span>
            <select value={empresa} onChange={e => { setEmpresa(e.target.value); if (dados) void conferir(dados, e.target.value) }} style={campo}>
              {empresas.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
            </select>
          </label>
        )}
        <label style={{ display: 'flex', flexDirection: 'column', gap: T.s1, fontSize: T.fsSm, fontWeight: 600, color: T.texto }}>
          <span style={{ display: 'inline-flex', alignItems: 'center' }}>Planilha preenchida<AjudaCampo chave="ge.permutas.importar.arquivo" rota={ROTA} /></span>
          <span style={{ ...botao('principal'), position: 'relative' }}>
            <Upload size={16} aria-hidden />{arquivo ? 'Trocar arquivo' : 'Escolher arquivo'}
            <input type="file" accept=".xlsx" data-testid="permutas-importar-arquivo" onChange={e => { void escolher(e.target.files?.[0]); e.target.value = '' }}
              style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }} />
          </span>
        </label>
        {arquivo && <span style={{ display: 'inline-flex', alignItems: 'center', gap: T.s1, fontSize: T.fsSm, color: T.suave }}><FileSpreadsheet size={16} aria-hidden />{arquivo}</span>}
        {trabalhando && <span role="status" style={{ fontSize: T.fsSm, color: T.suave }}>{trabalhando === 'lendo' ? 'Lendo a planilha…' : trabalhando === 'conferindo' ? 'Conferindo com a série do índice…' : 'Gravando…'}</span>}
      </section>

      {erro && <div style={{ marginBottom: T.s4 }}><ErroAmigavel titulo="Não deu para seguir" descricao={erro} /></div>}

      {feito && (
        <div role="status" data-testid="permutas-importar-feito" style={{ border: `1px solid ${T.verde}`, borderRadius: T.raioCartao, padding: T.s4, marginBottom: T.s4, background: T.superficie }}>
          <div style={{ ...selo(T.verde), fontSize: T.fsSm }}><CircleCheck size={16} aria-hidden />Importado</div>
          <p style={{ fontSize: T.fsSm, color: T.texto, margin: `${T.s2} 0` }}>
            {feito.resumo?.unidades} unidade(s), {feito.resumo?.pagamentos} pagamento(s), {feito.resumo?.aditivos} aditivo(s) e {feito.resumo?.parcelas} parcela(s).
            Todos os itens estão <strong>aguardando o financeiro</strong>: nada foi lançado no financeiro.
          </p>
          <button type="button" onClick={aoVoltar} style={botao('principal')}>Ver as unidades</button>
        </div>
      )}

      {!previa && !feito && !erro && !trabalhando && (
        <EstadoVazio titulo="Traga o fichário que você já tem" icone={<FileSpreadsheet size={28} strokeWidth={1.5} aria-hidden />}
          descricao="Baixe o modelo, copie as unidades, pagamentos, aditivos e parcelas do seu fichário e envie. Antes de gravar, o sistema mostra a prévia e confere se pago + saldo fecha com o contrato e se as cotações batem com a série do índice." />
      )}

      {/* passo 2: prévia obrigatória */}
      {previa && r && (
        <section aria-label="Prévia da importação" data-testid="permutas-importar-previa">
          <div style={{ display: 'flex', alignItems: 'center', gap: T.s1, marginBottom: T.s3 }}>
            <h3 style={{ fontFamily: T.titulo, fontSize: T.fsBase, fontWeight: 600, margin: 0, color: T.texto }}>Prévia: nada foi gravado ainda</h3>
            <AjudaCampo chave="ge.permutas.importar.previa" rota={ROTA} />
          </div>
          <FaixaKpi itens={[
            { rotulo: 'Unidades', valor: String(r.unidades), apoio: `${r.pagamentos} pagamentos · ${r.aditivos} aditivos · ${r.parcelas} parcelas` },
            { rotulo: 'Erros', ajudaChave: 'ge.permutas.importar.divergencia', valor: String(r.erros ?? 0), apoio: (r.erros ?? 0) ? 'corrija antes de importar' : 'nenhum' },
            { rotulo: 'Avisos', ajudaChave: 'ge.permutas.importar.conferencia', valor: String(r.avisos ?? 0), apoio: (r.avisos ?? 0) ? 'confira antes de importar' : 'nenhum' },
          ]} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: T.s3 }}>
            {(previa.unidades ?? []).map(u => <CartaoPrevia key={u.ref} u={u} />)}
          </div>
          <div style={{ position: 'sticky', bottom: 0, display: 'flex', flexWrap: 'wrap', gap: T.s2, alignItems: 'center', justifyContent: 'flex-end', padding: `${T.s3} 0`, background: T.fundo, marginTop: T.s4 }}>
            {!previa.pode_importar && <span style={{ fontSize: T.fsSm, color: T.vermelho }}>Há erros: corrija a planilha e envie de novo.</span>}
            <span style={{ display: 'inline-flex', alignItems: 'center' }}>
              <button type="button" onClick={() => void importar()} disabled={!previa.pode_importar || !!trabalhando} data-testid="permutas-importar-confirmar"
                style={{ ...botao('principal'), opacity: !previa.pode_importar || trabalhando ? 0.5 : 1, cursor: previa.pode_importar ? 'pointer' : 'not-allowed' }}>
                Importar {r.unidades} unidade{r.unidades === 1 ? '' : 's'}
              </button>
              <AjudaCampo chave="ge.permutas.importar.gravar" rota={ROTA} />
            </span>
          </div>
        </section>
      )}
    </div>
  )
}

function CartaoPrevia({ u }: { u: UnPrevia }) {
  const temErro = u.erros.length > 0
  const conferida = u.saldo_unidades_planilha != null && u.indice != null
  const situacao = temErro ? { t: 'Com erro', c: T.vermelho, I: XCircle } : u.avisos.length ? { t: conferida && u.fecha ? 'Fecha, com avisos' : 'Com avisos', c: T.amarelo, I: AlertTriangle } : { t: u.indice ? 'Fecha' : 'Em R$ (sem índice)', c: T.verde, I: CircleCheck }
  const linha = (rot: string, plan: number | null, calc: number | null) => (
    <tr><td style={td}>{rot}</td><td style={tdN}>{un6(plan)}</td><td style={tdN}>{un6(calc)}</td></tr>
  )
  return (
    <article data-testid="permutas-importar-unidade" style={{ border: `1px solid ${temErro ? T.vermelho : T.borda}`, borderRadius: T.raioCartao, background: T.superficie, padding: T.s4 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: T.s2 }}>
        <strong style={{ fontSize: T.fsBase, color: T.texto }}>{u.rotulo || u.ref}</strong>
        {u.proprietario && <span style={{ fontSize: T.fsSm, color: T.suave }}>{u.proprietario}</span>}
        <span style={{ flex: 1 }} />
        <span style={selo(situacao.c)}><situacao.I size={14} aria-hidden />{situacao.t}</span>
      </div>
      <div style={{ fontSize: T.fsSm, color: T.suave, margin: `${T.s1} 0 ${T.s3}` }}>
        Contrato {brl(u.valor_contrato)} · {u.indice ? `${u.indice} base ${num3(u.indice_base)} em ${dataBr(u.data_base)}` : 'sem índice'}
        {u.saldo_rs_hoje != null ? <> · saldo hoje <strong style={{ color: T.texto }}>{brl(u.saldo_rs_hoje)}</strong></> : null}
      </div>
      {u.indice && (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ borderCollapse: 'collapse', fontSize: T.fsSm, minWidth: 320 }}>
            <thead><tr><th style={th}>Unidades do índice</th><th style={thN}>Planilha</th><th style={thN}>Pela série</th></tr></thead>
            <tbody>
              {linha('Contrato', u.contrato_unidades_planilha, u.contrato_unidades_calc)}
              {linha('Pago', u.pago_unidades_planilha, u.pago_unidades_calc)}
              {linha('Saldo', u.saldo_unidades_planilha, u.saldo_unidades_calc)}
              {(u.aditivos_indexados ?? []).map(a => (
                <Fragment key={a.ordem}>
                  <tr><td colSpan={3} style={{ ...td, paddingTop: T.s2, color: T.suave, fontWeight: 600 }}>{a.descricao || `${a.ordem}º aditivo`} · indexado, fecha à parte</td></tr>
                  {linha('Aditivo', a.unidades_planilha, a.unidades_calc)}
                  {linha('Pago do aditivo', a.pago_unidades_planilha, a.pago_unidades_calc)}
                  {linha('Saldo do aditivo', a.saldo_unidades_planilha, a.saldo_unidades_calc)}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {u.erros.length > 0 && <ul style={{ margin: `${T.s3} 0 0`, paddingLeft: T.s4, color: T.vermelho, fontSize: T.fsSm }}>{u.erros.map((e, i) => <li key={i}>{e}</li>)}</ul>}
      {u.avisos.length > 0 && <ul style={{ margin: `${T.s3} 0 0`, paddingLeft: T.s4, color: T.texto, fontSize: T.fsSm }}>{u.avisos.map((e, i) => <li key={i} style={{ listStyle: 'none', display: 'flex', gap: T.s1 }}><AlertTriangle size={14} color={T.amarelo} aria-hidden style={{ flexShrink: 0, marginTop: 3 }} />{e}</li>)}</ul>}
      {u.pagamentos.length > 0 && (
        <details style={{ marginTop: T.s3 }}>
          <summary style={{ cursor: 'pointer', fontSize: T.fsSm, color: T.suave }}>{u.pagamentos.length} pagamento(s)</summary>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ borderCollapse: 'collapse', fontSize: T.fsXs, width: '100%', minWidth: 520 }}>
              <thead><tr><th style={th}>Data</th><th style={th}>Histórico</th><th style={thN}>Valor</th><th style={thN}>Cotação planilha</th><th style={thN}>Cotação série</th><th style={thN}>Unidades</th></tr></thead>
              <tbody>{u.pagamentos.map((p, i) => {
                const diverge = p.cotacao_planilha != null && p.cotacao_serie != null && Math.abs(p.cotacao_planilha - p.cotacao_serie) > 0.0005
                return (
                  <tr key={i}>
                    <td style={td}>{dataBr(p.data)}</td><td style={td}>{[p.historico, p.nota, p.aditivo ? `${p.aditivo}º aditivo` : null].filter(Boolean).join(' · ')}</td>
                    <td style={tdN}>{brl(p.valor)}</td>
                    <td style={{ ...tdN, color: diverge ? T.vermelho : T.texto }}>{num3(p.cotacao_planilha)}</td>
                    <td style={tdN}>{num3(p.cotacao_serie)}</td><td style={tdN}>{un6(p.unidades_planilha ?? p.unidades_calc)}</td>
                  </tr>
                )
              })}</tbody>
            </table>
          </div>
        </details>
      )}
    </article>
  )
}

const th = { textAlign: 'left' as const, padding: `${T.s1} ${T.s2}`, fontSize: T.fsXs, color: T.suave, fontWeight: 600, borderBottom: `1px solid ${T.borda}`, whiteSpace: 'nowrap' as const }
const thN = { ...th, textAlign: 'right' as const }
const td = { padding: `${T.s1} ${T.s2}`, color: T.texto, borderBottom: `1px solid ${T.borda}`, verticalAlign: 'top' as const }
const tdN = { ...td, textAlign: 'right' as const, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' as const }
const campo = {
  minHeight: T.campo, borderRadius: T.raioBotao, border: `1px solid ${T.borda}`, background: T.superficie,
  color: T.texto, fontSize: T.fsSm, paddingInline: T.s3, fontFamily: 'inherit',
} as const
