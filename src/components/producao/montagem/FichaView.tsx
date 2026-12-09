'use client'

// Indústria › Metal-mecânica · TELA 202 — Ficha do produto no sentido MONTAGEM.
// Modelo → conjuntos → materiais do estoque da GE (busca; cria o item no estoque quando não existe), quantidade, perda,
// chapa kg = m² × mm × 7,85, perfil kg = m × kg/m, memória de cálculo; passos (setor, cargo, pessoas, tempo); serviços de
// terceiros. Opcional: itens que somam ou trocam um item do modelo. Copiar conjunto de outro modelo; trilha de alterações
// e publicar revisão. Toda conta e toda gravação no banco (fn_mm_*). PaginaPremium, tokens, "?" em tudo (RD-95).
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { Copy, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import {
  type Ficha, type FichaItem, type FichaPasso, type ItemEstoque, type Metodo, type ModeloLista,
  METODOS, ROTA_MM, TIPOS_PASSO, brl, dataHora, lerNum, num,
} from '@/lib/producao/montagem'
import { Aviso, Campo, FS, GAP, Selo, SUAVE, TXT, ZEBRA, btn, campo, cartao, td, th } from './estilo'

const ROTA = `${ROTA_MM}/ficha`
const Aj = ({ k }: { k: string }) => <AjudaCampo chave={k} rota={ROTA} />
const s = (v: number | null | undefined) => (v == null ? '' : String(v).replace('.', ','))

type EdMaterial = {
  kind: 'material'; conjunto_id: string | null; id?: string
  item: ItemEstoque | null; novo: { codigo: string; nome: string; unidade: string; custo: string; kg_m: string } | null
  metodo: Metodo; quantidade: string; m2: string; espessura: string; metros: string; kg_m: string; perda: string
  acao: 'soma' | 'troca'; substitui: string
}
type EdTerceiro = { kind: 'terceiro'; conjunto_id: string | null; id?: string; nome: string; valor: string; fornecedor: string; obs: string }
type EdPasso = { kind: 'passo'; conjunto_id: string | null; id?: string; nome: string; tipo: string; setor_id: string; cargo_id: string; pessoas: string; tempo: string; ch: string }
type Editor = EdMaterial | EdTerceiro | EdPasso

const custoLinha = (i: FichaItem) => (i.custo_unit == null ? null : i.tipo_item === 'terceiro' ? i.custo_unit * i.quantidade : i.quantidade * (1 + i.perda_pct / 100) * i.custo_unit)

export function FichaView() {
  const { selInfo, sel } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && sel ? sel : null
  const params = useSearchParams()
  const router = useRouter()
  const fichaId = params.get('id') ?? ''
  const [lista, setLista] = useState<ModeloLista[]>([])
  const [f, setF] = useState<Ficha | null>(null)
  const [modeloItens, setModeloItens] = useState<{ id: string; nome: string }[]>([])
  const [ed, setEd] = useState<Editor | null>(null)
  const [busca, setBusca] = useState('')
  const [achados, setAchados] = useState<ItemEstoque[]>([])
  const [outros, setOutros] = useState<{ id: string; nome: string; modelo: string; itens: number; passos: number }[] | null>(null)
  const [resumo, setResumo] = useState('')
  const [erro, setErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)

  useEffect(() => {
    if (!empresa) return
    void supabase.rpc('fn_mm_modelos', { p_company_id: empresa }).then(({ data }) => {
      const ms = (data as ModeloLista[] | null) ?? []
      setLista(ms)
      if (!fichaId && ms[0]) router.replace(`${ROTA}?id=${ms[0].id}`)
    })
  }, [empresa, fichaId, router])

  const carregar = useCallback(async () => {
    if (!empresa || !fichaId) return
    const { data, error } = await supabase.rpc('fn_mm_ficha_obter', { p_company_id: empresa, p_ficha_id: fichaId })
    if (error) { setErro(erroAmigavel(error, 'Não foi possível abrir a ficha.')); setF(null); return }
    const fx = data as Ficha
    setF(fx)
    if (fx.ficha.tipo === 'opcional' && fx.ficha.modelo_id) {
      const { data: dm } = await supabase.rpc('fn_mm_ficha_obter', { p_company_id: empresa, p_ficha_id: fx.ficha.modelo_id })
      const m = dm as Ficha | null
      const vistos = new Map<string, string>()
      m?.conjuntos.forEach((k) => k.itens.forEach((i) => { if (i.produto_id && !vistos.has(i.produto_id)) vistos.set(i.produto_id, `${i.codigo ?? ''} ${i.nome} (${k.nome})`) }))
      setModeloItens([...vistos.entries()].map(([id, nome]) => ({ id, nome })))
    } else setModeloItens([])
  }, [empresa, fichaId])
  useEffect(() => { setEd(null); setOutros(null); void carregar() }, [carregar])

  useEffect(() => {
    if (!empresa || !ed || ed.kind !== 'material') return
    const t = setTimeout(() => {
      void supabase.rpc('fn_mm_estoque_buscar', { p_company_id: empresa, p_termo: busca }).then(({ data }) => setAchados((data as ItemEstoque[] | null) ?? []))
    }, 250)
    return () => clearTimeout(t)
  }, [empresa, busca, ed])

  const rodar = async (fn: string, args: Record<string, unknown>, ok: string) => {
    if (!empresa) return false
    setOcupado(true); setErro(null); setAviso(null)
    const { error } = await supabase.rpc(fn, { p_company_id: empresa, ...args })
    setOcupado(false)
    if (error) { setErro(erroAmigavel(error, 'Não foi possível gravar.')); return false }
    setAviso(ok); await carregar(); return true
  }

  const salvarEditor = async () => {
    if (!ed || !f) return
    if (ed.kind === 'passo') {
      const ok = await rodar('fn_mm_passo_salvar', { p_ficha_id: f.ficha.id, p_dados: { id: ed.id ?? null, conjunto_id: ed.conjunto_id, nome: ed.nome, tipo: ed.tipo,
        setor_id: ed.setor_id || null, cargo_id: ed.cargo_id || null, pessoas: lerNum(ed.pessoas), tempo_min: lerNum(ed.tempo), custo_hora_manual: lerNum(ed.ch) } }, 'Passo salvo.')
      if (ok) setEd(null)
    } else if (ed.kind === 'terceiro') {
      const ok = await rodar('fn_mm_item_salvar', { p_ficha_id: f.ficha.id, p_dados: { id: ed.id ?? null, conjunto_id: ed.conjunto_id, tipo_item: 'terceiro', nome: ed.nome,
        valor: lerNum(ed.valor), fornecedor: ed.fornecedor, obs: ed.obs } }, 'Serviço salvo.')
      if (ok) setEd(null)
    } else {
      const p: Record<string, number | null> = ed.metodo === 'chapa_m2' ? { m2: lerNum(ed.m2), espessura_mm: lerNum(ed.espessura) }
        : ed.metodo === 'perfil_m' ? { metros: lerNum(ed.metros), kg_m: lerNum(ed.kg_m) } : { quantidade: lerNum(ed.quantidade) }
      const ok = await rodar('fn_mm_item_salvar', { p_ficha_id: f.ficha.id, p_dados: {
        id: ed.id ?? null, conjunto_id: ed.conjunto_id, tipo_item: 'material', produto_id: ed.item?.id ?? null,
        novo_item: ed.novo ? { codigo: ed.novo.codigo, nome: ed.novo.nome, unidade: ed.novo.unidade, custo: lerNum(ed.novo.custo), kg_m: lerNum(ed.novo.kg_m) } : null,
        metodo: ed.metodo, params: p, perda_pct: lerNum(ed.perda) ?? 0,
        acao_opcional: f.ficha.tipo === 'opcional' ? ed.acao : null, substitui_produto_id: f.ficha.tipo === 'opcional' && ed.acao === 'troca' ? ed.substitui || null : null } }, 'Material salvo.')
      if (ok) setEd(null)
    }
  }

  const novoMaterial = (conjunto_id: string | null): EdMaterial => ({ kind: 'material', conjunto_id, item: null, novo: null, metodo: 'direto', quantidade: '', m2: '', espessura: '', metros: '', kg_m: '', perda: '0', acao: 'soma', substitui: '' })
  const editarMaterial = (i: FichaItem, conjunto_id: string | null): EdMaterial => {
    const pr = i.params ?? {}
    return { kind: 'material', conjunto_id, id: i.id, item: i.produto_id ? { id: i.produto_id, codigo: i.codigo ?? '', nome: i.nome, unidade: i.unidade, custo: i.custo_unit, estimado: i.custo_estimado, kg_m: null, categoria: null } : null,
      novo: null, metodo: (i.metodo ?? 'direto') as Metodo, quantidade: s(i.quantidade), m2: s(pr.m2 as number), espessura: s(pr.espessura_mm as number),
      metros: s(pr.metros as number), kg_m: s(pr.kg_m as number), perda: s(i.perda_pct), acao: i.acao_opcional === 'troca' ? 'troca' : 'soma', substitui: i.substitui_produto_id ?? '' }
  }
  const editarPasso = (p: FichaPasso, conjunto_id: string | null): EdPasso => ({ kind: 'passo', conjunto_id, id: p.id, nome: p.nome, tipo: p.tipo, setor_id: p.setor_id ?? '', cargo_id: p.cargo_id ?? '', pessoas: s(p.pessoas), tempo: s(p.tempo_min), ch: s(p.custo_hora_manual) })

  const abrirOutros = async () => {
    if (!empresa || !f) return
    const { data } = await supabase.rpc('fn_mm_conjuntos_outros', { p_company_id: empresa, p_ficha_id: f.ficha.id })
    setOutros((data as typeof outros) ?? [])
  }

  const nomeSetor = useMemo(() => new Map(f?.setores.map((x) => [x.id, x.nome]) ?? []), [f])
  const nomeCargo = useMemo(() => new Map(f?.cargos.map((x) => [x.id, x.nome]) ?? []), [f])

  if (!empresa) return <PaginaPremium titulo="Ficha do produto" ajudaChave="mm.ficha.tela"><p style={{ color: SUAVE, fontSize: FS.sm }}>Escolha uma empresa no seletor.</p></PaginaPremium>

  const opcoesFicha = lista.flatMap((m) => [{ id: m.id, r: `${m.codigo ?? ''} ${m.nome}`.trim() }, ...m.opcionais.map((o) => ({ id: o.id, r: `   opcional · ${o.codigo ?? ''} ${o.nome}`.trim() }))])

  const EditorBloco = () => {
    if (!ed || !f) return null
    return (
      <div style={{ ...cartao, background: ZEBRA, marginTop: 8 }} data-testid="mm-editor">
        {ed.kind === 'material' ? (
          <>
            {!ed.id ? (
              <div style={{ marginBottom: GAP }}>
                <Campo rotulo="Item do estoque" chave="mm.ficha.item" rota={ROTA}>
                  <div style={{ position: 'relative' }}>
                    <Search size={14} aria-hidden style={{ position: 'absolute', left: 10, top: 13, color: SUAVE }} />
                    <input style={{ ...campo, paddingLeft: 30 }} placeholder="Código ou descrição" value={busca} onChange={(e) => setBusca(e.target.value)} data-testid="mm-busca-estoque" />
                  </div>
                </Campo>
                {ed.item ? <p style={{ fontSize: FS.sm, color: TXT, margin: '6px 0 0' }}>Escolhido: <b>{ed.item.codigo} {ed.item.nome}</b> · {ed.item.unidade} · {brl(ed.item.custo)}{ed.item.estimado ? ' (estimado)' : ''}</p> : null}
                {!ed.item && !ed.novo ? (
                  <div style={{ maxHeight: 220, overflowY: 'auto', marginTop: 6, border: `1px solid var(--ps-borda)`, borderRadius: 8 }}>
                    {achados.map((a) => (
                      <button key={a.id} type="button" onClick={() => setEd({ ...ed, item: a, kg_m: a.kg_m ? s(a.kg_m) : ed.kg_m, metodo: a.unidade?.toUpperCase() === 'KG' && a.kg_m ? 'perfil_m' : ed.metodo })}
                        style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 10px', border: 'none', borderBottom: `1px solid var(--ps-borda)`, background: 'var(--ps-superficie)', color: TXT, fontSize: FS.sm, cursor: 'pointer' }}>
                        {a.codigo} · {a.nome} · {a.unidade} · {brl(a.custo)}{a.estimado ? ' (estimado)' : ''}
                      </button>
                    ))}
                    <button type="button" onClick={() => setEd({ ...ed, novo: { codigo: '', nome: busca, unidade: 'UN', custo: '', kg_m: '' } })}
                      style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%', padding: '8px 10px', border: 'none', background: 'var(--ps-superficie)', color: TXT, fontSize: FS.sm, cursor: 'pointer', fontWeight: 600 }}>
                      <Plus size={14} aria-hidden /> Não achou? Criar item no estoque <Aj k="mm.ficha.novo_item" />
                    </button>
                  </div>
                ) : null}
                {ed.novo ? (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: GAP, marginTop: 8 }}>
                    <Campo rotulo="Código" chave="mm.ficha.novo_item" rota={ROTA} largura="130px"><input style={campo} value={ed.novo.codigo} onChange={(e) => setEd({ ...ed, novo: { ...ed.novo!, codigo: e.target.value } })} /></Campo>
                    <Campo rotulo="Descrição" chave="mm.ficha.novo_item" rota={ROTA}><input style={campo} value={ed.novo.nome} onChange={(e) => setEd({ ...ed, novo: { ...ed.novo!, nome: e.target.value } })} /></Campo>
                    <Campo rotulo="Unidade" chave="mm.ficha.novo_item" rota={ROTA} largura="100px">
                      <select style={campo} value={ed.novo.unidade} onChange={(e) => setEd({ ...ed, novo: { ...ed.novo!, unidade: e.target.value } })}>
                        {['UN', 'KG', 'M', 'M2', 'M3', 'L', 'PC', 'CJ'].map((u) => <option key={u} value={u}>{u}</option>)}
                      </select>
                    </Campo>
                    <Campo rotulo="Custo (R$)" chave="mm.ficha.custo_unit" rota={ROTA} largura="120px"><input style={campo} inputMode="decimal" value={ed.novo.custo} onChange={(e) => setEd({ ...ed, novo: { ...ed.novo!, custo: e.target.value } })} /></Campo>
                    <Campo rotulo="kg por metro" chave="mm.ficha.kg_m" rota={ROTA} largura="120px"><input style={campo} inputMode="decimal" value={ed.novo.kg_m} onChange={(e) => setEd({ ...ed, novo: { ...ed.novo!, kg_m: e.target.value } })} /></Campo>
                  </div>
                ) : null}
              </div>
            ) : <p style={{ fontSize: FS.sm, color: TXT, margin: '0 0 8px' }}>{ed.item?.codigo} {ed.item?.nome}</p>}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: GAP, alignItems: 'flex-end' }}>
              <Campo rotulo="Como calcular" chave="mm.ficha.metodo" rota={ROTA} largura="220px">
                <select style={campo} value={ed.metodo} onChange={(e) => setEd({ ...ed, metodo: e.target.value as Metodo })}>{METODOS.map((m) => <option key={m.v} value={m.v}>{m.r}</option>)}</select>
              </Campo>
              {ed.metodo === 'direto' ? <Campo rotulo="Quantidade" chave="mm.ficha.quantidade" rota={ROTA} largura="130px"><input style={campo} inputMode="decimal" value={ed.quantidade} onChange={(e) => setEd({ ...ed, quantidade: e.target.value })} data-testid="mm-qtd" /></Campo> : null}
              {ed.metodo === 'chapa_m2' ? <>
                <Campo rotulo="Área (m²)" chave="mm.ficha.m2" rota={ROTA} largura="120px"><input style={campo} inputMode="decimal" value={ed.m2} onChange={(e) => setEd({ ...ed, m2: e.target.value })} /></Campo>
                <Campo rotulo="Espessura (mm)" chave="mm.ficha.espessura" rota={ROTA} largura="130px"><input style={campo} inputMode="decimal" value={ed.espessura} onChange={(e) => setEd({ ...ed, espessura: e.target.value })} /></Campo>
              </> : null}
              {ed.metodo === 'perfil_m' ? <>
                <Campo rotulo="Metros" chave="mm.ficha.metros" rota={ROTA} largura="120px"><input style={campo} inputMode="decimal" value={ed.metros} onChange={(e) => setEd({ ...ed, metros: e.target.value })} /></Campo>
                <Campo rotulo="kg por metro" chave="mm.ficha.kg_m" rota={ROTA} largura="130px"><input style={campo} inputMode="decimal" value={ed.kg_m} onChange={(e) => setEd({ ...ed, kg_m: e.target.value })} /></Campo>
              </> : null}
              <Campo rotulo="Perda %" chave="mm.ficha.perda" rota={ROTA} largura="100px"><input style={campo} inputMode="decimal" value={ed.perda} onChange={(e) => setEd({ ...ed, perda: e.target.value })} /></Campo>
              {f.ficha.tipo === 'opcional' ? <>
                <Campo rotulo="Soma ou troca" chave="mm.ficha.acao_opcional" rota={ROTA} largura="140px">
                  <select style={campo} value={ed.acao} onChange={(e) => setEd({ ...ed, acao: e.target.value as 'soma' | 'troca' })}><option value="soma">Soma</option><option value="troca">Troca</option></select>
                </Campo>
                {ed.acao === 'troca' ? (
                  <Campo rotulo="Item trocado" chave="mm.ficha.substitui" rota={ROTA}>
                    <select style={campo} value={ed.substitui} onChange={(e) => setEd({ ...ed, substitui: e.target.value })}>
                      <option value="">Escolha o item do modelo</option>
                      {modeloItens.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
                    </select>
                  </Campo>
                ) : null}
              </> : null}
            </div>
          </>
        ) : null}
        {ed.kind === 'terceiro' ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: GAP, alignItems: 'flex-end' }}>
            <Campo rotulo="Serviço" chave="mm.ficha.terceiro_nome" rota={ROTA}><input style={campo} value={ed.nome} onChange={(e) => setEd({ ...ed, nome: e.target.value })} /></Campo>
            <Campo rotulo="Valor por reboque (R$)" chave="mm.ficha.terceiro_valor" rota={ROTA} largura="170px"><input style={campo} inputMode="decimal" value={ed.valor} onChange={(e) => setEd({ ...ed, valor: e.target.value })} /></Campo>
            <Campo rotulo="Fornecedor" chave="mm.ficha.fornecedor" rota={ROTA} largura="220px"><input style={campo} value={ed.fornecedor} onChange={(e) => setEd({ ...ed, fornecedor: e.target.value })} /></Campo>
          </div>
        ) : null}
        {ed.kind === 'passo' ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: GAP, alignItems: 'flex-end' }}>
            <Campo rotulo="Nome do passo" chave="mm.ficha.passo_nome" rota={ROTA}><input style={campo} value={ed.nome} onChange={(e) => setEd({ ...ed, nome: e.target.value })} data-testid="mm-passo-nome" /></Campo>
            <Campo rotulo="Tipo" chave="mm.ficha.passo_tipo" rota={ROTA} largura="140px">
              <select style={campo} value={ed.tipo} onChange={(e) => setEd({ ...ed, tipo: e.target.value })}>{TIPOS_PASSO.map((t) => <option key={t.v} value={t.v}>{t.r}</option>)}</select>
            </Campo>
            <Campo rotulo="Setor" chave="mm.ficha.setor" rota={ROTA} largura="180px">
              <select style={campo} value={ed.setor_id} onChange={(e) => setEd({ ...ed, setor_id: e.target.value })}><option value="">Sem setor</option>{f.setores.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}</select>
            </Campo>
            <Campo rotulo="Cargo" chave="mm.ficha.cargo" rota={ROTA} largura="200px">
              <select style={campo} value={ed.cargo_id} onChange={(e) => setEd({ ...ed, cargo_id: e.target.value })}><option value="">Sem cargo</option>{f.cargos.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}</select>
            </Campo>
            <Campo rotulo="Pessoas" chave="mm.ficha.pessoas" rota={ROTA} largura="90px"><input style={campo} inputMode="decimal" value={ed.pessoas} onChange={(e) => setEd({ ...ed, pessoas: e.target.value })} /></Campo>
            <Campo rotulo="Tempo (min)" chave="mm.ficha.tempo" rota={ROTA} largura="110px"><input style={campo} inputMode="decimal" value={ed.tempo} onChange={(e) => setEd({ ...ed, tempo: e.target.value })} /></Campo>
            <Campo rotulo="Custo/hora estimado" chave="mm.ficha.custo_hora_manual" rota={ROTA} largura="160px"><input style={campo} inputMode="decimal" value={ed.ch} onChange={(e) => setEd({ ...ed, ch: e.target.value })} /></Campo>
          </div>
        ) : null}
        <div style={{ display: 'flex', gap: 8, marginTop: GAP }}>
          <button type="button" style={btn(true, !ocupado)} disabled={ocupado} onClick={() => void salvarEditor()} data-testid="mm-editor-salvar">Salvar <Aj k="mm.ficha.salvar" /></button>
          <button type="button" style={btn()} onClick={() => setEd(null)}>Cancelar</button>
        </div>
      </div>
    )
  }

  const Tabelas = ({ itens, passos, conjunto_id }: { itens: FichaItem[]; passos: FichaPasso[]; conjunto_id: string | null }) => {
    const mats = itens.filter((i) => i.tipo_item === 'material')
    const ters = itens.filter((i) => i.tipo_item === 'terceiro')
    const aberto = ed && ed.conjunto_id === conjunto_id
    return (
      <>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, margin: '8px 0 4px', fontSize: FS.sm, fontWeight: 600, color: TXT }}>
          Materiais <Aj k="mm.ficha.materiais" />
          <button type="button" style={{ ...btn(), height: 30 }} onClick={() => { setBusca(''); setEd(novoMaterial(conjunto_id)) }} data-testid="mm-incluir-material"><Plus size={12} aria-hidden /> Material</button>
        </div>
        {mats.length ? (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr>
                <th style={th}>Item</th><th style={th}>Quantidade</th><th style={th}>Perda <Aj k="mm.ficha.perda" /></th><th style={th}>Memória <Aj k="mm.ficha.memoria" /></th>
                <th style={th}>Custo unit. <Aj k="mm.ficha.custo_unit" /></th>{f?.ficha.tipo === 'opcional' ? <th style={th}>Soma/troca <Aj k="mm.ficha.acao_opcional" /></th> : null}<th style={th}>Custo</th><th style={th}></th>
              </tr></thead>
              <tbody>{mats.map((i) => (
                <tr key={i.id}>
                  <td style={td}>{i.codigo} {i.nome}</td>
                  <td style={td}>{num(i.quantidade, 3)} {i.unidade}</td>
                  <td style={td}>{num(i.perda_pct, 1)}%</td>
                  <td style={{ ...td, color: SUAVE }}>{i.memoria ?? ''}</td>
                  <td style={td}>{brl(i.custo_unit)} {i.custo_estimado ? <Selo tom="alerta">estimado</Selo> : null}</td>
                  {f?.ficha.tipo === 'opcional' ? <td style={td}>{i.acao_opcional === 'troca' ? `troca ${i.substitui_nome ?? ''}` : 'soma'}</td> : null}
                  <td style={td}>{brl(custoLinha(i))}</td>
                  <td style={{ ...td, whiteSpace: 'nowrap' }}>
                    <button type="button" style={{ ...btn(), height: 30 }} aria-label="Editar" onClick={() => setEd(editarMaterial(i, conjunto_id))}><Pencil size={12} aria-hidden /></button>{' '}
                    <button type="button" style={{ ...btn(), height: 30 }} aria-label="Excluir" onClick={() => void rodar('fn_mm_item_excluir', { p_item_id: i.id }, 'Material excluído.')}><Trash2 size={12} aria-hidden /></button>
                  </td>
                </tr>))}</tbody>
            </table>
          </div>
        ) : <p style={{ fontSize: FS.sm, color: SUAVE, margin: 0 }}>Nenhum material. Toque em Material para buscar no estoque.</p>}

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, margin: '12px 0 4px', fontSize: FS.sm, fontWeight: 600, color: TXT }}>
          Passos <Aj k="mm.ficha.passos" />
          <button type="button" style={{ ...btn(), height: 30 }} onClick={() => setEd({ kind: 'passo', conjunto_id, nome: '', tipo: 'montagem', setor_id: '', cargo_id: '', pessoas: '1', tempo: '', ch: '' })} data-testid="mm-incluir-passo"><Plus size={12} aria-hidden /> Passo</button>
        </div>
        {passos.length ? (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr><th style={th}>Passo</th><th style={th}>Tipo</th><th style={th}>Setor</th><th style={th}>Cargo</th><th style={th}>Pessoas</th><th style={th}>Tempo</th><th style={th}>Horas</th><th style={th}></th></tr></thead>
              <tbody>{passos.map((p) => (
                <tr key={p.id}>
                  <td style={td}>{p.nome}</td>
                  <td style={td}>{TIPOS_PASSO.find((t) => t.v === p.tipo)?.r ?? p.tipo}</td>
                  <td style={td}>{p.setor_id ? nomeSetor.get(p.setor_id) : <Selo tom="alerta">sem setor</Selo>}</td>
                  <td style={td}>{p.cargo_id ? nomeCargo.get(p.cargo_id) : <Selo tom="alerta">sem cargo</Selo>}</td>
                  <td style={td}>{num(p.pessoas, 0)}</td>
                  <td style={td}>{p.tempo_min == null ? <Selo tom="alerta">a medir</Selo> : `${num(p.tempo_min, 0)} min`}</td>
                  <td style={td}>{p.tempo_min == null ? '' : num((p.tempo_min * p.pessoas) / 60, 1)}</td>
                  <td style={{ ...td, whiteSpace: 'nowrap' }}>
                    <button type="button" style={{ ...btn(), height: 30 }} aria-label="Editar" onClick={() => setEd(editarPasso(p, conjunto_id))}><Pencil size={12} aria-hidden /></button>{' '}
                    <button type="button" style={{ ...btn(), height: 30 }} aria-label="Excluir" onClick={() => void rodar('fn_mm_passo_excluir', { p_passo_id: p.id }, 'Passo excluído.')}><Trash2 size={12} aria-hidden /></button>
                  </td>
                </tr>))}</tbody>
            </table>
          </div>
        ) : <p style={{ fontSize: FS.sm, color: SUAVE, margin: 0 }}>Nenhum passo.</p>}

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, margin: '12px 0 4px', fontSize: FS.sm, fontWeight: 600, color: TXT }}>
          Serviços de terceiros <Aj k="mm.ficha.terceiros" />
          <button type="button" style={{ ...btn(), height: 30 }} onClick={() => setEd({ kind: 'terceiro', conjunto_id, nome: '', valor: '', fornecedor: '', obs: '' })}><Plus size={12} aria-hidden /> Serviço</button>
        </div>
        {ters.length ? (
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: FS.sm, color: TXT }}>
            {ters.map((t) => (
              <li key={t.id} style={{ marginBottom: 4 }}>{t.nome} · {brl(t.custo_unit)}{t.fornecedor ? ` · ${t.fornecedor}` : ''}{' '}
                <button type="button" style={{ ...btn(), height: 28 }} aria-label="Editar" onClick={() => setEd({ kind: 'terceiro', conjunto_id, id: t.id, nome: t.nome, valor: s(t.custo_unit), fornecedor: t.fornecedor ?? '', obs: t.obs ?? '' })}><Pencil size={12} aria-hidden /></button>{' '}
                <button type="button" style={{ ...btn(), height: 28 }} aria-label="Excluir" onClick={() => void rodar('fn_mm_item_excluir', { p_item_id: t.id }, 'Serviço excluído.')}><Trash2 size={12} aria-hidden /></button>
              </li>))}
          </ul>
        ) : <p style={{ fontSize: FS.sm, color: SUAVE, margin: 0 }}>Nenhum serviço de terceiro.</p>}
        {aberto ? <EditorBloco /> : null}
      </>
    )
  }

  const totalConj = (k: { itens: FichaItem[] }) => k.itens.reduce((a, i) => a + (custoLinha(i) ?? 0), 0)

  return (
    <PaginaPremium
      titulo="Ficha do produto"
      subtitulo="Conjuntos com materiais do estoque, passos e serviços de terceiros."
      ajudaChave="mm.ficha.tela"
      acaoPrincipal={f ? (
        <Link href={`${ROTA_MM}/custo?id=${f.ficha.modelo_id ?? f.ficha.id}`} style={{ ...btn(true), textDecoration: 'none' }}>Ver custo e preço</Link>
      ) : undefined}
    >
      {erro ? <Aviso texto={erro} /> : null}
      {aviso ? <Aviso texto={aviso} tom="ok" /> : null}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: GAP, alignItems: 'flex-end', marginBottom: GAP }}>
        <Campo rotulo="Ficha" chave="mm.ficha.escolher" rota={ROTA} largura="420px">
          <select style={campo} value={fichaId} onChange={(e) => router.replace(`${ROTA}?id=${e.target.value}`)} data-testid="mm-ficha-escolher">
            {!fichaId ? <option value="">Escolha</option> : null}
            {opcoesFicha.map((o) => <option key={o.id} value={o.id}>{o.r}</option>)}
          </select>
        </Campo>
        <Link href={`${ROTA_MM}/modelos`} style={{ ...btn(), textDecoration: 'none' }}>Modelos e opcionais</Link>
      </div>

      {lista.length === 0 ? <section style={cartao}><p style={{ fontSize: FS.sm, color: TXT, margin: 0 }}>Nenhum modelo cadastrado. <Link href={`${ROTA_MM}/modelos`} style={{ color: TXT }}>Criar o primeiro modelo</Link>.</p></section> : null}

      {f ? (
        <>
          <section style={{ ...cartao, marginBottom: GAP }}>
            <div style={{ fontSize: FS.lg, fontWeight: 700, color: TXT }}>
              {f.ficha.codigo ? `${f.ficha.codigo} · ` : ''}{f.ficha.nome} {f.ficha.tipo === 'opcional' ? <Selo>opcional de {f.ficha.modelo_nome}</Selo> : null} {f.ficha.dado_exemplo ? <Selo>Dado de exemplo</Selo> : null}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: GAP, marginTop: 8 }}>
              <span style={{ fontSize: FS.sm, color: SUAVE, display: 'flex', alignItems: 'center', gap: 4 }}>
                rev. {f.ficha.revisao} · {f.pendentes} alteração(ões) a publicar <Aj k="mm.ficha.revisao" />
              </span>
              <Campo rotulo="Resumo da revisão" chave="mm.ficha.resumo" rota={ROTA}><input style={campo} value={resumo} onChange={(e) => setResumo(e.target.value)} placeholder="O que mudou nesta versão" /></Campo>
              <button type="button" style={btn(true, f.pendentes > 0 && !ocupado)} disabled={f.pendentes === 0 || ocupado} data-testid="mm-publicar-revisao"
                onClick={() => void rodar('fn_mm_revisao_publicar', { p_ficha_id: f.ficha.id, p_resumo: resumo }, 'Revisão publicada.').then((ok) => { if (ok) setResumo('') })}>
                Publicar revisão <Aj k="mm.ficha.publicar" />
              </button>
            </div>
          </section>

          {f.ficha.tipo === 'modelo' ? (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: GAP }}>
                <button type="button" style={btn()} onClick={() => { const n = window.prompt('Nome do conjunto novo'); if (n) void rodar('fn_mm_conjunto_salvar', { p_ficha_id: f.ficha.id, p_id: null, p_nome: n }, 'Conjunto incluído.') }}>
                  <Plus size={14} aria-hidden /> Conjunto <Aj k="mm.ficha.conjunto_nome" />
                </button>
                <button type="button" style={btn()} onClick={() => void abrirOutros()} data-testid="mm-copiar-conjunto"><Copy size={14} aria-hidden /> Copiar conjunto de outro modelo <Aj k="mm.ficha.copiar_conjunto" /></button>
              </div>
              {outros ? (
                <section style={{ ...cartao, marginBottom: GAP }}>
                  {outros.length === 0 ? <p style={{ fontSize: FS.sm, color: SUAVE, margin: 0 }}>Não há outro modelo com conjuntos.</p> : (
                    <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}>
                      {outros.map((o) => (
                        <li key={o.id} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: FS.sm, color: TXT, flexWrap: 'wrap' }}>
                          <span>{o.modelo} › <b>{o.nome}</b> ({o.itens} itens, {o.passos} passos)</span>
                          <button type="button" style={{ ...btn(), height: 30 }} onClick={() => void rodar('fn_mm_conjunto_copiar', { p_conjunto_id: o.id, p_para_ficha_id: f.ficha.id }, `Conjunto ${o.nome} copiado.`).then((ok) => { if (ok) setOutros(null) })}>Copiar</button>
                        </li>))}
                    </ul>)}
                  <button type="button" style={{ ...btn(), marginTop: 8 }} onClick={() => setOutros(null)}>Fechar</button>
                </section>
              ) : null}
              <div style={{ display: 'grid', gap: GAP }}>
                {f.conjuntos.map((k) => (
                  <section key={k.id} style={cartao} data-testid="mm-conjunto">
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <h2 style={{ fontSize: FS.base, margin: 0, color: TXT, display: 'flex', alignItems: 'center', gap: 4 }}>{k.nome} <Aj k="mm.ficha.conjunto" /></h2>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: FS.sm, color: SUAVE }}>
                        materiais e terceiros {brl(totalConj(k))}
                        <button type="button" style={{ ...btn(), height: 30 }} aria-label="Renomear conjunto" onClick={() => { const n = window.prompt('Novo nome do conjunto', k.nome); if (n) void rodar('fn_mm_conjunto_salvar', { p_ficha_id: f.ficha.id, p_id: k.id, p_nome: n }, 'Conjunto renomeado.') }}><Pencil size={12} aria-hidden /></button>
                        <button type="button" style={{ ...btn(), height: 30 }} aria-label="Excluir conjunto" onClick={() => { if (window.confirm(`Excluir o conjunto ${k.nome} com os itens e passos dele?`)) void rodar('fn_mm_conjunto_excluir', { p_conjunto_id: k.id }, 'Conjunto excluído.') }}><Trash2 size={12} aria-hidden /></button>
                      </div>
                    </div>
                    <Tabelas itens={k.itens} passos={k.passos} conjunto_id={k.id} />
                  </section>
                ))}
              </div>
            </>
          ) : (
            <section style={cartao}><Tabelas itens={f.soltos.itens} passos={f.soltos.passos} conjunto_id={null} /></section>
          )}

          <section style={{ ...cartao, marginTop: GAP }}>
            <h2 style={{ fontSize: FS.base, margin: '0 0 8px', color: TXT, display: 'flex', alignItems: 'center', gap: 4 }}>Histórico <Aj k="mm.ficha.historico" /></h2>
            {f.revisoes.map((r) => <p key={r.versao} style={{ fontSize: FS.sm, color: TXT, margin: '0 0 4px' }}><b>rev. {r.versao}</b> · {dataHora(r.em)} · {r.por} · {r.resumo}</p>)}
            <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: FS.xs, color: SUAVE }}>
              {f.alteracoes.map((a, ix) => <li key={ix}>{dataHora(a.em)} · {a.por} · {a.o_que}{a.revisao ? ` (rev. ${a.revisao})` : ' (a publicar)'}</li>)}
            </ul>
          </section>
        </>
      ) : null}
    </PaginaPremium>
  )
}
