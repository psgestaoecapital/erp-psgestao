'use client'

// VincularLinhasDREModal · Bloco 6.3b · GE (ref. mercado)
// Espelho do VincularCategoriasModal: parte da categoria do plano de contas
// e seleciona N linhas DRE (linhas_negocio) para vincular.
// Chama fn_dre_vincular_categoria_linha(ldn_id, categoria_codigo, tipo) por linha.

import { useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import type { ContaPlano } from './PlanoContasForm'

const ROTA_AJUDA = '/dashboard/cadastros/plano-contas'

// RD-106: cor só por token PS (hex apenas como fallback dentro de var()); color-mix preserva o alfa exato.
const ESTRUTURA = 'var(--ps-estrutura, #3D2314)'
const DESTAQUE = 'var(--ps-destaque, #C8941A)'
const DESTAQUE_ESCURO = 'var(--ps-destaque-escuro, #854F0B)'
const VERDE = 'var(--ps-verde, #3B6D11)'
const VERMELHO = 'var(--ps-vermelho, #A32D2D)'
const VERMELHO_SUAVE = 'var(--ps-vermelho-suave, #FCEBEB)'
const AMARELO = 'var(--ps-amarelo, #BA7517)'
const SUPERFICIE = 'var(--ps-superficie, #FFFFFF)'
const FUNDO = 'var(--ps-fundo, #FAF7F2)'
const estruturaAlfa = (p: number) => `color-mix(in srgb, var(--ps-estrutura, #3D2314) ${p}%, transparent)`
const verdeAlfa = (p: number) => `color-mix(in srgb, var(--ps-verde, #3B6D11) ${p}%, transparent)`
const destaqueAlfa = (p: number) => `color-mix(in srgb, var(--ps-destaque, #C8941A) ${p}%, transparent)`
const vermelhoAlfa = (p: number) => `color-mix(in srgb, var(--ps-vermelho, #A32D2D) ${p}%, transparent)`
const amareloAlfa = (p: number) => `color-mix(in srgb, var(--ps-amarelo, #BA7517) ${p}%, transparent)`

interface Props {
  open: boolean
  onClose: () => void
  onSucesso: () => void
  companyId: string
  categoria: ContaPlano | null
}

interface LinhaNegocio {
  id: string
  nome: string
  ativo: boolean
}

interface VinculoExistente {
  divisao: string
  tipo: string
}

export default function VincularLinhasDREModal({ open, onClose, onSucesso, companyId, categoria }: Props) {
  const [linhas, setLinhas] = useState<LinhaNegocio[]>([])
  const [vinculos, setVinculos] = useState<VinculoExistente[]>([])
  const [selecionadas, setSelecionadas] = useState<Set<string>>(new Set())
  const [filtro, setFiltro] = useState('')
  const [loading, setLoading] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  useEffect(() => {
    if (!open || !companyId || !categoria) return
    let ignore = false
    setLoading(true)
    setErro(null)
    ;(async () => {
      const [{ data: lns }, { data: vncs }] = await Promise.all([
        supabase
          .from('linhas_negocio')
          .select('id, nome, ativo')
          .eq('empresa_id', companyId)
          .eq('ativo', true)
          .order('ordem', { ascending: true })
          .order('nome', { ascending: true }),
        supabase
          .from('erp_dre_divisoes')
          .select('divisao, tipo')
          .eq('company_id', companyId)
          .eq('categoria_codigo', categoria.codigo),
      ])
      if (ignore) return
      setLinhas((lns ?? []) as LinhaNegocio[])
      setVinculos((vncs ?? []) as VinculoExistente[])
      setSelecionadas(new Set())
      setLoading(false)
    })()
    return () => { ignore = true }
  }, [open, companyId, categoria])

  useEffect(() => {
    if (!open) { setFiltro(''); setErro(null) }
  }, [open])

  const jaVinculadas = useMemo(() => new Set(vinculos.map((v) => v.divisao)), [vinculos])

  const filtradas = useMemo(() => {
    const q = filtro.trim().toLowerCase()
    if (!q) return linhas
    return linhas.filter((l) => l.nome.toLowerCase().includes(q))
  }, [linhas, filtro])

  function toggle(id: string) {
    const ns = new Set(selecionadas)
    if (ns.has(id)) ns.delete(id); else ns.add(id)
    setSelecionadas(ns)
  }

  async function vincular() {
    if (!categoria) return
    if (selecionadas.size === 0) { setErro('Selecione ao menos 1 linha DRE'); return }
    setSalvando(true)
    setErro(null)
    let falhas = 0
    let ultimoErro: string | null = null
    for (const ldnId of selecionadas) {
      const { error } = await supabase.rpc('fn_dre_vincular_categoria_linha', {
        p_ldn_id: ldnId,
        p_categoria_codigo: categoria.codigo,
        p_tipo: categoria.tipo,
      })
      if (error) { falhas++; ultimoErro = erroAmigavel(error, 'Não foi possível vincular a linha do DRE. Tente de novo.') }
    }
    setSalvando(false)
    if (falhas === selecionadas.size) {
      setErro(ultimoErro ?? 'Não foi possível vincular as linhas do DRE. Tente de novo.')
      return
    }
    onSucesso()
    onClose()
  }

  if (!open || !categoria) return null

  return (
    <div onClick={onClose} style={overlay}>
      <div onClick={(e) => e.stopPropagation()} style={modal}>
        <h2 style={h2}>Vincular ao DRE</h2>
        <p style={{ fontSize: 12, color: estruturaAlfa(65), marginTop: 4, marginBottom: 14 }}>
          Categoria: <strong>{categoria.codigo} · {categoria.descricao}</strong>
        </p>

        {vinculos.length > 0 && (
          <div style={{ background: destaqueAlfa(8), border: `0.5px solid ${destaqueAlfa(30)}`, borderRadius: 6, padding: '10px 12px', marginBottom: 12 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: DESTAQUE_ESCURO, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 }}>
              Vínculos atuais ({vinculos.length})
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {vinculos.map((v) => {
                const ln = linhas.find((l) => l.id === v.divisao)
                return (
                  <span key={`${v.divisao}-${v.tipo}`} style={{ fontSize: 11, background: SUPERFICIE, border: `0.5px solid ${estruturaAlfa(15)}`, borderRadius: 4, padding: '3px 8px', color: ESTRUTURA }}>
                    {ln?.nome ?? v.divisao} <span style={{ color: estruturaAlfa(50) }}>({v.tipo})</span>
                  </span>
                )
              })}
            </div>
          </div>
        )}

        <label style={{ display: 'block', fontSize: 11, color: estruturaAlfa(55), textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 6 }}>
          Buscar linha DRE <AjudaCampo chave="plano_contas.buscar_linha_dre" rota={ROTA_AJUDA} />
        </label>
        <input
          value={filtro}
          onChange={(e) => setFiltro(e.target.value)}
          placeholder="Buscar linha DRE…"
          style={input}
        />

        <div style={{ border: `0.5px solid ${estruturaAlfa(12)}`, borderRadius: 6, maxHeight: 280, overflow: 'auto', margin: '10px 0' }}>
          {loading ? (
            <div style={{ padding: 20, textAlign: 'center', fontSize: 12, color: estruturaAlfa(55) }}>Carregando…</div>
          ) : filtradas.length === 0 ? (
            <div style={{ padding: 20, textAlign: 'center', fontSize: 12, color: estruturaAlfa(55) }}>
              Nenhuma linha DRE encontrada. Cadastre divisões / LDNs primeiro.
            </div>
          ) : (
            filtradas.map((l) => {
              const ja = jaVinculadas.has(l.id)
              return (
                <label
                  key={l.id}
                  style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 12px', cursor: ja ? 'default' : 'pointer', borderBottom: `0.5px solid ${estruturaAlfa(5)}`, background: selecionadas.has(l.id) ? destaqueAlfa(8) : ja ? estruturaAlfa(4) : 'transparent', opacity: ja ? 0.6 : 1 }}
                >
                  <input
                    type="checkbox"
                    checked={selecionadas.has(l.id)}
                    onChange={() => toggle(l.id)}
                    disabled={ja}
                  />
                  <span style={{ fontSize: 12, color: ESTRUTURA }}>
                    {l.nome}
                    {ja && <span style={{ fontSize: 10, color: DESTAQUE_ESCURO, marginLeft: 6 }}>(já vinculada)</span>}
                  </span>
                </label>
              )
            })
          )}
        </div>

        {erro && (
          <div style={{ background: VERMELHO_SUAVE, color: VERMELHO, padding: '8px 12px', borderRadius: 6, fontSize: 12, marginBottom: 10 }}>{erro}</div>
        )}

        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button type="button" onClick={onClose} disabled={salvando} style={btnSec}>Cancelar</button>
          <button type="button" onClick={vincular} disabled={salvando || loading || selecionadas.size === 0} style={btnPri(salvando || selecionadas.size === 0)}>
            {salvando ? 'Vinculando…' : `Vincular ${selecionadas.size > 0 ? selecionadas.size : ''}`}
          </button>
        </div>
      </div>
    </div>
  )
}

const overlay: React.CSSProperties = { position: 'fixed', inset: 0, background: estruturaAlfa(50), display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 20 }
const modal: React.CSSProperties = { background: FUNDO, borderRadius: 12, maxWidth: 520, width: '100%', maxHeight: '90vh', overflowY: 'auto', padding: 20 }
const h2: React.CSSProperties = { margin: 0, fontSize: 16, fontWeight: 600, color: ESTRUTURA }
const input: React.CSSProperties = { width: '100%', padding: '8px 12px', border: `0.5px solid ${estruturaAlfa(25)}`, borderRadius: 6, fontSize: 13, color: ESTRUTURA, background: SUPERFICIE, boxSizing: 'border-box' }
const btnSec: React.CSSProperties = { background: 'transparent', color: ESTRUTURA, border: `0.5px solid ${estruturaAlfa(25)}`, padding: '8px 18px', borderRadius: 6, fontSize: 12, cursor: 'pointer', fontWeight: 600 }
function btnPri(disabled: boolean): React.CSSProperties {
  return { background: disabled ? destaqueAlfa(50) : DESTAQUE, color: ESTRUTURA, border: 'none', padding: '8px 18px', borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: disabled ? 'not-allowed' : 'pointer' }
}
