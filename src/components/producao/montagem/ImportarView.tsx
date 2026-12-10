'use client'

// Indústria › Metal-mecânica · Importar (apoio à ficha 202 e ao estoque).
// 1) Planilha (xlsx/csv) de materiais → ficha do modelo/opcional: lida no navegador, colunas mapeadas (com palpite pelo
//    título), prévia linha a linha no banco (fn_mm_importar_materiais com p_simular) e gravação só das linhas sem erro.
// 2) XML de NF-e de compra: reaproveita a entrada de XML que já existe (Documentos recebidos), que vincula os itens e dá
//    entrada no estoque, atualizando o custo médio que a ficha usa.
// 3) Folha e pessoas: atalhos para a importação da folha (custo/hora dos cargos).
// PaginaPremium, tokens, "?" em todo campo (RD-95).
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import * as XLSX from 'xlsx'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { UploadXmlLoteRecebidas } from '@/components/fiscal/UploadXmlLoteRecebidas'
import { type ModeloLista, ROTA_MM, num } from '@/lib/producao/montagem'
import { Aviso, Campo, FS, GAP, Selo, SUAVE, TXT, btn, campo, cartao, td, th } from './estilo'

const ROTA = `${ROTA_MM}/importar`
const Aj = ({ k }: { k: string }) => <AjudaCampo chave={k} rota={ROTA} />

type Alvo = 'codigo' | 'descricao' | 'unidade' | 'quantidade' | 'perda_pct' | 'custo' | 'conjunto' | 'kg_m'
const ALVOS: { k: Alvo; r: string; chave: string; obrig?: boolean; palpite: RegExp }[] = [
  { k: 'codigo', r: 'Código', chave: 'mm.importar.coluna_codigo', obrig: true, palpite: /^(c[oó]d|codigo|item|ref)/i },
  { k: 'descricao', r: 'Descrição', chave: 'mm.importar.coluna_descricao', palpite: /^(desc|nome|material|produto)/i },
  { k: 'unidade', r: 'Unidade', chave: 'mm.importar.coluna_unidade', palpite: /^(un|unid|unidade|um)\b/i },
  { k: 'quantidade', r: 'Quantidade', chave: 'mm.importar.coluna_quantidade', obrig: true, palpite: /^(qt|qtd|qtde|quant)/i },
  { k: 'perda_pct', r: 'Perda %', chave: 'mm.importar.coluna_perda', palpite: /perda|refugo|sucata/i },
  { k: 'custo', r: 'Custo', chave: 'mm.importar.coluna_custo', palpite: /custo|pre[cç]o|valor/i },
  { k: 'conjunto', r: 'Conjunto', chave: 'mm.importar.coluna_conjunto', palpite: /conjunto|grupo|parte|montagem/i },
  { k: 'kg_m', r: 'kg/m', chave: 'mm.importar.coluna_kg_m', palpite: /kg\s*\/\s*m|kg_m|peso.*m/i },
]

type Detalhe = { linha: number; codigo: string | null; descricao: string | null; quantidade: number | null; unidade: string; perda_pct: number; conjunto: string | null; status: 'ok' | 'criar_item' | 'erro'; motivo: string | null }
type Resultado = { simulado: boolean; linhas: number; importadas: number; itens_criados: number; conjuntos_criados: number; erros: number; detalhe: Detalhe[] }

export function ImportarView() {
  const { selInfo, sel } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && sel ? sel : null
  const [modelos, setModelos] = useState<ModeloLista[]>([])
  const [ficha, setFicha] = useState('')
  const [arquivo, setArquivo] = useState('')
  const [cab, setCab] = useState<string[]>([])
  const [linhas, setLinhas] = useState<Record<string, unknown>[]>([])
  const [mapa, setMapa] = useState<Record<Alvo, string>>({ codigo: '', descricao: '', unidade: '', quantidade: '', perda_pct: '', custo: '', conjunto: '', kg_m: '' })
  const [criar, setCriar] = useState(true)
  const [res, setRes] = useState<Resultado | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)

  useEffect(() => {
    if (!empresa) return
    void supabase.rpc('fn_mm_modelos', { p_company_id: empresa }).then(({ data, error }) => {
      if (error) { setErro(erroAmigavel(error)); return }
      const ms = (data as ModeloLista[] | null) ?? []
      setModelos(ms)
      if (ms.length) setFicha((f) => f || ms[0].id)
    })
  }, [empresa])

  const opcoesFicha = useMemo(() => modelos.flatMap((m) => [
    { id: m.id, rotulo: `${m.codigo ? `${m.codigo} · ` : ''}${m.nome}` },
    ...m.opcionais.map((o) => ({ id: o.id, rotulo: `   opcional de ${m.codigo ?? m.nome}: ${o.nome}` })),
  ]), [modelos])

  const ler = async (f: File | undefined) => {
    setRes(null); setErro(null); setAviso(null)
    if (!f) return
    try {
      const wb = f.name.toLowerCase().endsWith('.csv') ? XLSX.read(await f.text(), { type: 'string' }) : XLSX.read(await f.arrayBuffer(), { type: 'array' })
      const ws = wb.Sheets[wb.SheetNames[0]]
      const dados = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '', raw: false })
      if (!dados.length) { setErro('A planilha está vazia ou sem linha de títulos.'); return }
      const colunas = Object.keys(dados[0])
      setArquivo(f.name); setCab(colunas); setLinhas(dados.slice(0, 1000))
      if (dados.length > 1000) setAviso(`A planilha tem ${dados.length} linhas: só as 1.000 primeiras entram neste envio.`)
      const novo = { ...mapa }
      ALVOS.forEach((a) => { novo[a.k] = colunas.find((c) => a.palpite.test(c.trim())) ?? '' })
      setMapa(novo)
    } catch {
      setErro('Não consegui ler o arquivo. Use .xlsx ou .csv com uma linha de títulos.')
    }
  }

  const montar = () => linhas.map((l) => {
    const o: Record<string, string> = {}
    ALVOS.forEach((a) => { if (mapa[a.k]) o[a.k] = String(l[mapa[a.k]] ?? '').trim() })
    return o
  }).filter((o) => Object.values(o).some((v) => v !== ''))

  const enviar = async (simular: boolean) => {
    if (!empresa || !ficha) return
    if (!mapa.codigo || !mapa.quantidade) { setErro('Escolha ao menos as colunas de código e de quantidade.'); return }
    setOcupado(true); setErro(null); setAviso(null)
    const { data, error } = await supabase.rpc('fn_mm_importar_materiais', {
      p_company_id: empresa, p_ficha_id: ficha, p_linhas: montar(), p_criar_itens: criar, p_simular: simular,
    })
    setOcupado(false)
    if (error) { setErro(erroAmigavel(error)); return }
    const r = data as Resultado
    setRes(r)
    if (!simular) {
      setAviso(`Importação gravada: ${r.importadas} material(is) na ficha${r.itens_criados ? `, ${r.itens_criados} item(ns) criado(s) no estoque` : ''}${r.conjuntos_criados ? `, ${r.conjuntos_criados} conjunto(s) novo(s)` : ''}${r.erros ? `. ${r.erros} linha(s) com erro ficaram de fora` : ''}.`)
      setLinhas([]); setCab([]); setArquivo('')
    }
  }

  const baixarModelo = () => {
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ['Código', 'Descrição', 'Unidade', 'Quantidade', 'Perda %', 'Custo', 'Conjunto', 'kg/m'],
      ['MM-011', 'Viga I 8" longarina', 'KG', '270', '5', '8,90', 'Chassi', '15'],
    ]), 'Materiais')
    XLSX.writeFile(wb, 'modelo-materiais-ficha.xlsx')
  }

  if (!empresa) return <PaginaPremium titulo="Importar" ajudaChave="mm.importar.tela"><p style={{ color: SUAVE, fontSize: FS.sm }}>Escolha uma empresa no seletor.</p></PaginaPremium>

  return (
    <PaginaPremium
      titulo="Importar"
      subtitulo="Materiais de planilha para a ficha, notas de compra em XML para o estoque e a folha para o custo/hora."
      ajudaChave="mm.importar.tela"
      acaoPrincipal={<button type="button" style={btn()} onClick={baixarModelo}>Baixar planilha modelo<Aj k="mm.importar.modelo_planilha" /></button>}
    >
      {erro ? <Aviso texto={erro} /> : null}
      {aviso ? <Aviso texto={aviso} tom="ok" /> : null}

      <section style={{ ...cartao, marginBottom: GAP }}>
        <h2 style={{ fontSize: FS.base, color: TXT, margin: '0 0 12px' }}>1. Planilha de materiais para a ficha</h2>
        {modelos.length === 0 ? (
          <p style={{ fontSize: FS.sm, color: SUAVE }}>Cadastre um modelo antes de importar. <Link href={`${ROTA_MM}/modelos`}>Cadastrar modelo</Link></p>
        ) : (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: GAP, alignItems: 'flex-end' }}>
            <Campo rotulo="Ficha de destino" chave="mm.importar.ficha" rota={ROTA}>
              <select style={campo} value={ficha} onChange={(e) => { setFicha(e.target.value); setRes(null) }}>
                {opcoesFicha.map((o) => <option key={o.id} value={o.id}>{o.rotulo}</option>)}
              </select>
            </Campo>
            <Campo rotulo="Arquivo (.xlsx ou .csv)" chave="mm.importar.arquivo" rota={ROTA}>
              <input type="file" accept=".xlsx,.xls,.csv" style={{ ...campo, paddingTop: 8 }} onChange={(e) => void ler(e.target.files?.[0])} />
            </Campo>
          </div>
        )}

        {cab.length ? (
          <>
            <p style={{ fontSize: FS.sm, color: SUAVE, margin: '16px 0 8px' }}>{arquivo}: {linhas.length} linha(s). Confira qual coluna é cada informação.</p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: GAP }}>
              {ALVOS.map((a) => (
                <Campo key={a.k} rotulo={`${a.r}${a.obrig ? ' (obrigatório)' : ''}`} chave={a.chave} rota={ROTA} largura="180px">
                  <select style={campo} value={mapa[a.k]} onChange={(e) => { setMapa({ ...mapa, [a.k]: e.target.value }); setRes(null) }}>
                    <option value="">não usar</option>
                    {cab.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </Campo>
              ))}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: GAP, marginTop: GAP, alignItems: 'center' }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: FS.sm, color: TXT }}>
                <input type="checkbox" checked={criar} onChange={(e) => { setCriar(e.target.checked); setRes(null) }} />
                Criar no estoque os itens que faltam<AjudaCampo chave="mm.importar.criar_itens" rota={ROTA} />
              </label>
              <button type="button" style={btn(false, !ocupado)} disabled={ocupado} onClick={() => void enviar(true)}>Ver prévia<Aj k="mm.importar.previa" /></button>
              <button type="button" style={btn(true, !ocupado && !!res && res.simulado && res.importadas > 0)}
                disabled={ocupado || !res || !res.simulado || res.importadas === 0} onClick={() => void enviar(false)}>
                Importar {res?.simulado ? `${res.importadas} linha(s)` : ''}<Aj k="mm.importar.importar" />
              </button>
            </div>
          </>
        ) : null}

        {res ? (
          <div style={{ marginTop: GAP, overflowX: 'auto' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
              <Selo tom="ok">{res.importadas} {res.simulado ? 'vão entrar' : 'entraram'}</Selo>
              {res.itens_criados ? <Selo>{res.itens_criados} item(ns) novo(s) no estoque</Selo> : null}
              {res.erros ? <Selo tom="alerta">{res.erros} com erro</Selo> : null}
            </div>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 720 }}>
              <thead><tr><th style={th}>Linha</th><th style={th}>Código</th><th style={th}>Descrição</th><th style={{ ...th, textAlign: 'right' }}>Quantidade</th>
                <th style={{ ...th, textAlign: 'right' }}>Perda</th><th style={th}>Conjunto</th><th style={th}>Situação</th></tr></thead>
              <tbody>{res.detalhe.slice(0, 300).map((d) => (
                <tr key={d.linha}>
                  <td style={td}>{d.linha + 1}</td><td style={td}>{d.codigo}</td><td style={td}>{d.descricao}</td>
                  <td style={{ ...td, textAlign: 'right' }}>{d.quantidade == null ? '' : `${num(d.quantidade, 3)} ${d.unidade}`}</td>
                  <td style={{ ...td, textAlign: 'right' }}>{d.perda_pct ? `${num(d.perda_pct, 1)}%` : ''}</td>
                  <td style={td}>{d.conjunto ?? ''}</td>
                  <td style={td}>{d.status === 'erro' ? <Selo tom="alerta">{d.motivo}</Selo> : d.status === 'criar_item' ? <Selo>cria item no estoque</Selo> : <Selo tom="ok">entra</Selo>}</td>
                </tr>))}
              </tbody>
            </table>
            {res.detalhe.length > 300 ? <p style={{ fontSize: FS.xs, color: SUAVE }}>Mostrando 300 de {res.detalhe.length} linhas.</p> : null}
          </div>
        ) : null}
      </section>

      <section style={{ ...cartao, marginBottom: GAP }}>
        <h2 style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: FS.base, color: TXT, margin: '0 0 8px' }}>2. Notas de compra (XML)<Aj k="mm.importar.xml" /></h2>
        <p style={{ fontSize: FS.sm, color: SUAVE, margin: '0 0 12px' }}>
          Os XMLs entram em Documentos recebidos. Lá você vincula cada item da nota ao estoque (ou cria o item) e dá a entrada: o custo médio
          que a ficha usa é atualizado na hora.
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: GAP, alignItems: 'center' }}>
          <UploadXmlLoteRecebidas companyId={empresa} />
          <Link href="/dashboard/compras/documentos-recebidos" style={{ ...btn(), textDecoration: 'none' }}>Abrir Documentos recebidos<Aj k="mm.importar.documentos" /></Link>
        </div>
      </section>

      <section style={cartao}>
        <h2 style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: FS.base, color: TXT, margin: '0 0 8px' }}>3. Folha e pessoas<Aj k="mm.importar.folha" /></h2>
        <p style={{ fontSize: FS.sm, color: SUAVE, margin: '0 0 12px' }}>
          O custo/hora de cada cargo sai da folha do mês (média de 3 pessoas ou mais no cargo). Importe a folha e confira as pessoas.
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: GAP }}>
          <Link href="/dashboard/industrial/folha" style={{ ...btn(), textDecoration: 'none' }}>Importar folha</Link>
          <Link href="/dashboard/industrial/rh/pessoas" style={{ ...btn(), textDecoration: 'none' }}>Pessoas</Link>
          <Link href={ROTA_MM} style={{ ...btn(), textDecoration: 'none' }}>Setores e cargos do ramo</Link>
        </div>
      </section>
    </PaginaPremium>
  )
}
