'use client'

// Indústria › Metal-mecânica · TELA 201 — Modelos e opcionais. Lista os modelos de reboque com os opcionais (soma/troca),
// revisão e alterações pendentes; criar, editar, duplicar e excluir (rastreável). A ficha de cada um abre na tela 202.
// Regra no banco (fn_mm_modelos, fn_mm_ficha_salvar, fn_mm_ficha_excluir, fn_mm_modelo_duplicar). "?" em tudo (RD-95).
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Copy, Pencil, Plus, Trash2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { type ModeloLista, ROTA_MM, brl, lerNum } from '@/lib/producao/montagem'
import { Aviso, Campo, FS, GAP, Selo, SUAVE, TXT, btn, campo, cartao } from './estilo'

const ROTA = `${ROTA_MM}/modelos`
const Aj = ({ k }: { k: string }) => <AjudaCampo chave={k} rota={ROTA} />

type Form = { id?: string; tipo: 'modelo' | 'opcional'; modelo_id?: string; codigo: string; nome: string; descricao: string; preco: string }
type Dup = { id: string; codigo: string; nome: string }

export function ModelosView() {
  const { selInfo, sel } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && sel ? sel : null
  const [modelos, setModelos] = useState<ModeloLista[] | null>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [dup, setDup] = useState<Dup | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)

  const carregar = useCallback(async () => {
    if (!empresa) return
    const { data, error } = await supabase.rpc('fn_mm_modelos', { p_company_id: empresa })
    if (error) { setErro(erroAmigavel(error, 'Não foi possível ler os modelos.')); return }
    setModelos((data as ModeloLista[] | null) ?? [])
  }, [empresa])
  useEffect(() => { void carregar() }, [carregar])

  const salvar = async () => {
    if (!empresa || !form) return
    setOcupado(true); setErro(null)
    const { error } = await supabase.rpc('fn_mm_ficha_salvar', { p_company_id: empresa, p_dados: {
      id: form.id ?? null, tipo: form.tipo, modelo_id: form.modelo_id ?? null, codigo: form.codigo, nome: form.nome, descricao: form.descricao,
      preco_praticado: lerNum(form.preco) } })
    setOcupado(false)
    if (error) { setErro(erroAmigavel(error, 'Não foi possível salvar.')); return }
    setAviso(form.id ? 'Alterações salvas.' : form.tipo === 'modelo' ? 'Modelo criado com os 6 conjuntos do ramo. Abra a ficha para lançar materiais e passos.' : 'Opcional criado. Abra a ficha para dizer o que ele soma ou troca.')
    setForm(null); await carregar()
  }

  const duplicar = async () => {
    if (!empresa || !dup) return
    setOcupado(true); setErro(null)
    const { error } = await supabase.rpc('fn_mm_modelo_duplicar', { p_company_id: empresa, p_ficha_id: dup.id, p_codigo: dup.codigo, p_nome: dup.nome })
    setOcupado(false)
    if (error) { setErro(erroAmigavel(error, 'Não foi possível duplicar.')); return }
    setAviso(`Modelo "${dup.nome}" criado a partir da cópia.`); setDup(null); await carregar()
  }

  const excluir = async (id: string, nome: string) => {
    if (!empresa) return
    if (typeof window !== 'undefined' && !window.confirm(`Excluir "${nome}"? Fica registrado quem excluiu e quando.`)) return
    const { error } = await supabase.rpc('fn_mm_ficha_excluir', { p_company_id: empresa, p_ficha_id: id })
    if (error) { setErro(erroAmigavel(error, 'Não foi possível excluir.')); return }
    setAviso(`"${nome}" excluído.`); await carregar()
  }

  if (!empresa) {
    return <PaginaPremium titulo="Modelos e opcionais" ajudaChave="mm.modelos.tela"><p style={{ color: SUAVE, fontSize: FS.sm }}>Escolha uma empresa no seletor.</p></PaginaPremium>
  }

  return (
    <PaginaPremium
      titulo="Modelos e opcionais"
      subtitulo="Cada modelo de reboque e os opcionais que o cliente escolhe."
      ajudaChave="mm.modelos.tela"
      acaoPrincipal={
        <button type="button" style={btn(true)} onClick={() => setForm({ tipo: 'modelo', codigo: '', nome: '', descricao: '', preco: '' })} data-testid="mm-novo-modelo">
          <Plus size={16} aria-hidden /> Novo modelo <Aj k="mm.modelos.novo" />
        </button>
      }
    >
      {erro ? <Aviso texto={erro} /> : null}
      {aviso ? <Aviso texto={aviso} tom="ok" /> : null}

      {form ? (
        <section style={{ ...cartao, marginBottom: GAP }}>
          <h2 style={{ fontSize: FS.base, margin: '0 0 8px', color: TXT }}>{form.id ? 'Editar' : 'Novo'} {form.tipo === 'opcional' ? 'opcional' : 'modelo'}</h2>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: GAP, alignItems: 'flex-end' }}>
            <Campo rotulo="Código" chave="mm.modelos.codigo" rota={ROTA} largura="140px"><input style={campo} value={form.codigo} onChange={(e) => setForm({ ...form, codigo: e.target.value })} /></Campo>
            <Campo rotulo="Nome" chave="mm.modelos.nome" rota={ROTA}><input style={campo} value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} data-testid="mm-modelo-nome" /></Campo>
            <Campo rotulo="Preço praticado (R$)" chave="mm.modelos.preco_praticado" rota={ROTA} largura="180px"><input style={campo} inputMode="decimal" value={form.preco} onChange={(e) => setForm({ ...form, preco: e.target.value })} /></Campo>
          </div>
          <div style={{ marginTop: GAP }}>
            <Campo rotulo="Descrição" chave="mm.modelos.descricao" rota={ROTA}><textarea style={{ ...campo, height: 64, paddingTop: 8 }} value={form.descricao} onChange={(e) => setForm({ ...form, descricao: e.target.value })} /></Campo>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: GAP }}>
            <button type="button" style={btn(true, !ocupado && !!form.nome.trim())} disabled={ocupado || !form.nome.trim()} onClick={() => void salvar()} data-testid="mm-modelo-salvar">Salvar</button>
            <button type="button" style={btn()} onClick={() => setForm(null)}>Cancelar</button>
          </div>
        </section>
      ) : null}

      {dup ? (
        <section style={{ ...cartao, marginBottom: GAP }}>
          <h2 style={{ fontSize: FS.base, margin: '0 0 8px', color: TXT, display: 'flex', alignItems: 'center', gap: 4 }}>Duplicar modelo <Aj k="mm.modelos.duplicar" /></h2>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: GAP, alignItems: 'flex-end' }}>
            <Campo rotulo="Código do novo" chave="mm.modelos.codigo" rota={ROTA} largura="160px"><input style={campo} value={dup.codigo} onChange={(e) => setDup({ ...dup, codigo: e.target.value })} /></Campo>
            <Campo rotulo="Nome do novo" chave="mm.modelos.nome" rota={ROTA}><input style={campo} value={dup.nome} onChange={(e) => setDup({ ...dup, nome: e.target.value })} /></Campo>
            <button type="button" style={btn(true, !ocupado && !!dup.nome.trim())} disabled={ocupado || !dup.nome.trim()} onClick={() => void duplicar()}>Duplicar</button>
            <button type="button" style={btn()} onClick={() => setDup(null)}>Cancelar</button>
          </div>
        </section>
      ) : null}

      {modelos && modelos.length === 0 ? (
        <section style={cartao}>
          <p style={{ fontSize: FS.sm, color: TXT, margin: 0 }}>Nenhum modelo ainda. Toque em Novo modelo: ele já nasce com os 6 conjuntos do ramo.</p>
        </section>
      ) : null}

      <div style={{ display: 'grid', gap: GAP }}>
        {modelos?.map((m) => (
          <section key={m.id} style={cartao} data-testid="mm-modelo-card">
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: GAP, alignItems: 'flex-start', justifyContent: 'space-between' }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: FS.lg, fontWeight: 700, color: TXT }}>{m.codigo ? `${m.codigo} · ` : ''}{m.nome} {m.dado_exemplo ? <Selo>Dado de exemplo</Selo> : null}</div>
                <div style={{ fontSize: FS.sm, color: SUAVE, marginTop: 4, display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                  rev. {m.revisao}{m.pendentes > 0 ? ` · ${m.pendentes} alteração(ões) a publicar` : ''} <Aj k="mm.modelos.revisao" />
                  · {m.conjuntos} conjuntos · {m.itens} itens · {m.passos} passos · praticado {brl(m.preco_praticado)}
                </div>
                {m.descricao ? <div style={{ fontSize: FS.sm, color: SUAVE, marginTop: 4 }}>{m.descricao}</div> : null}
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <Link href={`${ROTA_MM}/ficha?id=${m.id}`} style={{ ...btn(true), textDecoration: 'none' }}>Abrir ficha <Aj k="mm.modelos.abrir_ficha" /></Link>
                <button type="button" style={btn()} onClick={() => setForm({ id: m.id, tipo: 'modelo', codigo: m.codigo ?? '', nome: m.nome, descricao: m.descricao ?? '', preco: m.preco_praticado?.toString().replace('.', ',') ?? '' })}><Pencil size={14} aria-hidden /> Editar</button>
                <button type="button" style={btn()} onClick={() => setDup({ id: m.id, codigo: m.codigo ? `${m.codigo}-B` : '', nome: `${m.nome} (cópia)` })}><Copy size={14} aria-hidden /> Duplicar <Aj k="mm.modelos.duplicar" /></button>
                <button type="button" style={btn()} onClick={() => void excluir(m.id, m.nome)} aria-label={`Excluir ${m.nome}`}><Trash2 size={14} aria-hidden /> <Aj k="mm.modelos.excluir" /></button>
              </div>
            </div>
            <div style={{ marginTop: GAP }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: FS.sm, fontWeight: 600, color: TXT, marginBottom: 6 }}>
                Opcionais <Aj k="mm.modelos.opcionais" />
                <button type="button" style={{ ...btn(), height: 32, marginLeft: 8 }} onClick={() => setForm({ tipo: 'opcional', modelo_id: m.id, codigo: m.codigo ? `${m.codigo}-OP${m.opcionais.length + 1}` : '', nome: '', descricao: '', preco: '' })}>
                  <Plus size={14} aria-hidden /> Novo opcional <Aj k="mm.modelos.novo_opcional" />
                </button>
              </div>
              {m.opcionais.length === 0 ? <p style={{ fontSize: FS.sm, color: SUAVE, margin: 0 }}>Sem opcionais.</p> : (
                <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}>
                  {m.opcionais.map((o) => (
                    <li key={o.id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, fontSize: FS.sm, color: TXT }}>
                      <span style={{ fontWeight: 600 }}>{o.codigo ? `${o.codigo} · ` : ''}{o.nome}</span>
                      {o.acoes.map((a) => <Selo key={a}>{a === 'troca' ? 'troca item' : 'soma itens'}</Selo>)}
                      <span style={{ color: SUAVE }}>praticado {brl(o.preco_praticado)}</span>
                      <Link href={`${ROTA_MM}/ficha?id=${o.id}`} style={{ color: TXT }}>Abrir ficha</Link>
                      <button type="button" style={{ ...btn(), height: 30 }} onClick={() => setForm({ id: o.id, tipo: 'opcional', modelo_id: m.id, codigo: o.codigo ?? '', nome: o.nome, descricao: o.descricao ?? '', preco: o.preco_praticado?.toString().replace('.', ',') ?? '' })} aria-label={`Editar ${o.nome}`}><Pencil size={12} aria-hidden /></button>
                      <button type="button" style={{ ...btn(), height: 30 }} onClick={() => void excluir(o.id, o.nome)} aria-label={`Excluir ${o.nome}`}><Trash2 size={12} aria-hidden /></button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        ))}
      </div>
    </PaginaPremium>
  )
}
