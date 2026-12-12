// src/app/dashboard/ehs/setores/page.tsx
// PR A1 — Gerenciamento de Setores
// Tabs: Globais (PS, read-only) | Meus Setores (CRUD com soft delete)
// Backend: tabela compliance_setores (RLS multi-tenant, ativo=false = soft delete)

'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

const ROTA_AJUDA = '/dashboard/ehs/setores'

const C = {
  espresso: '#3D2314',
  offwhite: '#FAF7F2',
  gold: '#C8941A',
  beigeLt: '#f5f0e8',
  borderLt: '#ece3d2',
  ink: '#1a1a1a',
  muted: 'rgba(61, 35, 20, 0.55)',
  green: '#16a34a',
  red: '#dc2626',
  redBg: '#fce8e8',
}

type Regime = 'normal' | 'frio_artificial' | 'calor' | 'externo'

type Setor = {
  id: string
  company_id: string | null
  nome: string
  slug: string
  descricao: string | null
  is_global: boolean
  ordem_exibicao: number | null
  ativo: boolean
  ambiente_temp_min: number | null
  ambiente_temp_max: number | null
  ambiente_regime: Regime | null
  created_at?: string
}

const REGIME_OPCOES: { v: Regime; label: string }[] = [
  { v: 'normal', label: 'Normal' },
  { v: 'frio_artificial', label: 'Frio artificial' },
  { v: 'calor', label: 'Calor' },
  { v: 'externo', label: 'Externo' },
]
const regimeLabel = (r: string | null) => REGIME_OPCOES.find((o) => o.v === r)?.label ?? null
const fmtTemp = (n: number | null) => (n === null || n === undefined ? null : `${Number(n)} °C`)
function fmtFaixa(min: number | null, max: number | null): string | null {
  if (min === null && max === null) return null
  if (min !== null && max !== null) return `${Number(min)} a ${Number(max)} °C`
  if (min !== null) return `≥ ${fmtTemp(min)}`
  return `≤ ${fmtTemp(max)}`
}

export default function SetoresPage() {
  const { companyIds, companies } = useCompanyIds()
  const companyIdsKey = useMemo(() => [...(companyIds ?? [])].sort().join(','), [companyIds])
  const multiEmpresa = (companyIds?.length ?? 0) > 1
  // Empresa-alvo do CRUD (quando grupo, escolher qual)
  const [companyAlvo, setCompanyAlvo] = useState<string>('')

  useEffect(() => {
    if (!companyAlvo && companyIds && companyIds.length > 0) {
      setCompanyAlvo(companyIds[0])
    }
  }, [companyIds, companyAlvo])

  const empresaPorId = useMemo(() => {
    const m = new Map<string, string>()
    for (const c of companies) m.set(c.id, c.nome_fantasia || c.razao_social || 'Empresa')
    return m
  }, [companies])

  const [aba, setAba] = useState<'globais' | 'meus'>('meus')
  const [setores, setSetores] = useState<Setor[]>([])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [showNovo, setShowNovo] = useState(false)
  const [editando, setEditando] = useState<Setor | null>(null)
  const [busca, setBusca] = useState('')

  const carregar = useCallback(async () => {
    setLoading(true)
    setErro(null)
    try {
      const ids = companyIdsKey ? companyIdsKey.split(',').filter(Boolean) : []
      let query = supabase
        .from('compliance_setores')
        .select('id, company_id, nome, slug, descricao, is_global, ordem_exibicao, ativo, ambiente_temp_min, ambiente_temp_max, ambiente_regime, created_at')
        .order('is_global', { ascending: false })
        .order('ordem_exibicao', { ascending: true, nullsFirst: false })
        .order('nome', { ascending: true })
      if (ids.length > 0) {
        query = query.or(`is_global.eq.true,company_id.in.(${ids.join(',')})`)
      } else {
        query = query.eq('is_global', true)
      }
      const { data, error } = await query
      if (error) throw error
      setSetores((data || []) as Setor[])
    } catch (e: any) {
      setErro(e?.message || 'Falha ao carregar setores')
    } finally {
      setLoading(false)
    }
  }, [companyIdsKey])

  useEffect(() => { carregar() }, [carregar])

  const setoresFiltrados = useMemo(() => {
    const q = busca.toLowerCase().trim()
    return setores.filter((s) => {
      if (aba === 'globais' && !s.is_global) return false
      if (aba === 'meus' && s.is_global) return false
      // Soft delete: meus setores so mostra ativos por default
      if (aba === 'meus' && !s.ativo) return false
      if (q) {
        const hay = `${s.nome} ${s.descricao || ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [setores, aba, busca])

  async function desativar(setor: Setor) {
    if (!confirm(`Desativar setor "${setor.nome}"? Funcionários ja vinculados continuam, mas ele nao aparece mais nas listas.`)) return
    try {
      const { error } = await supabase
        .from('compliance_setores')
        .update({ ativo: false })
        .eq('id', setor.id)
      if (error) throw error
      carregar()
    } catch (e: any) {
      alert(e?.message || 'Falha ao desativar')
    }
  }

  return (
    <div style={{ backgroundColor: C.offwhite, minHeight: '100vh', color: C.ink }}>
      <div style={{ maxWidth: 1200, margin: '0 auto', padding: '32px 24px' }}>
        <header style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', marginBottom: 24 }}>
          <div>
            <p style={{ fontSize: 11, fontWeight: 600, letterSpacing: 1.5, textTransform: 'uppercase', opacity: 0.5, margin: 0 }}>EHS</p>
            <h1 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 32, fontWeight: 400, margin: '4px 0 6px' }}>Setores</h1>
            <p style={{ margin: 0, fontSize: 14, color: C.muted }}>
              Setores globais PS Gestão + setores personalizados da empresa
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Link
              href="/dashboard/ehs"
              style={{ padding: '10px 14px', borderRadius: 8, border: `1px solid ${C.borderLt}`, backgroundColor: 'white', color: C.espresso, fontSize: 13, fontWeight: 600, textDecoration: 'none' }}
            >
              ← Voltar
            </Link>
            {aba === 'meus' && (
              <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                <button
                  onClick={() => setShowNovo(true)}
                  disabled={!companyAlvo}
                  style={{ padding: '10px 14px', borderRadius: 8, border: 'none', backgroundColor: C.espresso, color: 'white', fontSize: 13, fontWeight: 600, cursor: companyAlvo ? 'pointer' : 'not-allowed', opacity: companyAlvo ? 1 : 0.5 }}
                >
                  + Novo setor
                </button>
                <AjudaCampo chave="ehs.setores.novo" rota={ROTA_AJUDA} />
              </span>
            )}
          </div>
        </header>

        {erro && (
          <div style={{ backgroundColor: C.redBg, color: C.red, padding: '12px 16px', borderRadius: 8, marginBottom: 16, fontSize: 14 }}>
            {erro}
          </div>
        )}

        {/* Tabs */}
        <div style={{ display: 'flex', gap: 4, marginBottom: 16, borderBottom: `1px solid ${C.borderLt}` }}>
          <TabBtn ativa={aba === 'globais'} onClick={() => setAba('globais')}>
            🌐 Globais (PS)
          </TabBtn>
          <AjudaCampo chave="ehs.setores.tab_globais" rota={ROTA_AJUDA} />
          <TabBtn ativa={aba === 'meus'} onClick={() => setAba('meus')}>
            🏢 Meus setores
          </TabBtn>
          <AjudaCampo chave="ehs.setores.tab_meus" rota={ROTA_AJUDA} />
        </div>

        {/* Aviso aba Globais */}
        {aba === 'globais' && (
          <div style={{ backgroundColor: C.beigeLt, padding: '12px 16px', borderRadius: 8, marginBottom: 16, fontSize: 13, color: C.espresso, borderLeft: `3px solid ${C.gold}` }}>
            Setores padrão da PS Gestão (somente leitura). Disponíveis para todas as empresas.
            Se você precisa de um setor diferente, crie em <strong>Meus setores</strong>.
          </div>
        )}

        {/* Empresa alvo (quando grupo, no aba Meus) */}
        {aba === 'meus' && multiEmpresa && (
          <section data-ajuda="ehs.setores.empresa_alvo" style={{ backgroundColor: 'white', borderRadius: 12, padding: 16, marginBottom: 16, boxShadow: '0 1px 3px rgba(61, 35, 20, 0.06)' }}>
            <label style={{ display: 'flex', alignItems: 'center', fontSize: 11, fontWeight: 600, color: C.muted, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 }}>
              Empresa-alvo para criar setores
              <AjudaCampo chave="ehs.setores.empresa_alvo" rota={ROTA_AJUDA} />
            </label>
            <select
              value={companyAlvo}
              onChange={(e) => setCompanyAlvo(e.target.value)}
              style={{ padding: '8px 12px', borderRadius: 8, border: `1px solid ${C.borderLt}`, fontSize: 13, backgroundColor: 'white', minWidth: 240 }}
            >
              {(companyIds || []).map((id) => (
                <option key={id} value={id}>{empresaPorId.get(id) || id}</option>
              ))}
            </select>
          </section>
        )}

        {/* Busca */}
        <section style={{ backgroundColor: 'white', borderRadius: 12, padding: 16, boxShadow: '0 1px 3px rgba(61, 35, 20, 0.06)', marginBottom: 16 }}>
          <label style={{ display: 'flex', alignItems: 'center', fontSize: 11, fontWeight: 600, color: C.muted, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 }}>
            Buscar
            <AjudaCampo chave="ehs.setores.busca" rota={ROTA_AJUDA} />
            <input
              type="text"
              placeholder="Buscar setor por nome ou descrição…"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              style={{ width: '100%', padding: '10px 14px', borderRadius: 8, border: `1px solid ${C.borderLt}`, fontSize: 13, backgroundColor: C.offwhite, marginTop: 6, textTransform: 'none', letterSpacing: 'normal', fontWeight: 400 }}
            />
          </label>
        </section>

        {/* Lista */}
        <section style={{ backgroundColor: 'white', borderRadius: 12, overflow: 'hidden', boxShadow: '0 1px 3px rgba(61, 35, 20, 0.06)' }}>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ backgroundColor: C.beigeLt }}>
                  <Th><span style={thLabel}>Nome<AjudaCampo chave="ehs.setores.col_nome" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>Identificador<AjudaCampo chave="ehs.setores.col_slug" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>Descrição<AjudaCampo chave="ehs.setores.col_descricao" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>Ambiente<AjudaCampo chave="ehs.setores.col_ambiente" rota={ROTA_AJUDA} /></span></Th>
                  {aba === 'meus' && multiEmpresa && <Th><span style={thLabel}>Empresa<AjudaCampo chave="ehs.setores.col_empresa" rota={ROTA_AJUDA} /></span></Th>}
                  {aba === 'meus' && <Th><span style={thLabel}>Ações<AjudaCampo chave="ehs.setores.col_acoes" rota={ROTA_AJUDA} /></span></Th>}
                </tr>
              </thead>
              <tbody>
                {loading && (<tr><td colSpan={6} style={{ padding: 24, textAlign: 'center', color: C.muted }}>Carregando…</td></tr>)}
                {!loading && setoresFiltrados.length === 0 && (
                  <tr><td colSpan={6} style={{ padding: 24, textAlign: 'center', color: C.muted }}>
                    {aba === 'globais' ? 'Nenhum setor global ativo' : 'Você ainda não tem setores próprios. Crie um!'}
                  </td></tr>
                )}
                {setoresFiltrados.map((s, i) => (
                  <tr key={s.id} style={{ borderTop: i === 0 ? 'none' : `1px solid ${C.borderLt}` }}>
                    <Td>
                      <span style={{ fontWeight: 600, color: C.espresso }}>{s.nome}</span>
                      {s.is_global && (
                        <span style={{ marginLeft: 8, padding: '2px 8px', borderRadius: 4, fontSize: 10, fontWeight: 700, backgroundColor: C.gold + '22', color: C.gold }}>
                          GLOBAL
                        </span>
                      )}
                    </Td>
                    <Td mono>{s.slug}</Td>
                    <Td>
                      <span style={{ color: s.descricao ? C.ink : C.muted }}>{s.descricao || '—'}</span>
                    </Td>
                    <Td>
                      {(() => {
                        const faixa = fmtFaixa(s.ambiente_temp_min, s.ambiente_temp_max)
                        const reg = regimeLabel(s.ambiente_regime)
                        if (!faixa && !reg) return <span style={{ color: C.muted }}>—</span>
                        const corReg = s.ambiente_regime === 'frio_artificial' ? '#2563eb'
                          : s.ambiente_regime === 'calor' ? '#dc2626'
                          : s.ambiente_regime === 'externo' ? '#16a34a' : C.gold
                        return (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                            {reg && (
                              <span style={{ alignSelf: 'flex-start', padding: '2px 8px', borderRadius: 4, fontSize: 10, fontWeight: 700, backgroundColor: corReg + '22', color: corReg }}>
                                {reg}
                              </span>
                            )}
                            {faixa && <span style={{ fontSize: 12, color: C.espresso }}>{faixa}</span>}
                          </div>
                        )
                      })()}
                    </Td>
                    {aba === 'meus' && multiEmpresa && (
                      <Td>{empresaPorId.get(s.company_id || '') || '—'}</Td>
                    )}
                    {aba === 'meus' && (
                      <Td>
                        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                          <button
                            onClick={() => setEditando(s)}
                            style={{ padding: '4px 10px', borderRadius: 6, border: `1px solid ${C.borderLt}`, backgroundColor: 'white', color: C.espresso, fontSize: 11, fontWeight: 600, cursor: 'pointer' }}
                          >
                            Editar
                          </button>
                          {i === 0 && <AjudaCampo chave="ehs.setores.editar" rota={ROTA_AJUDA} />}
                          <button
                            onClick={() => desativar(s)}
                            style={{ padding: '4px 10px', borderRadius: 6, border: `1px solid ${C.red}30`, backgroundColor: 'white', color: C.red, fontSize: 11, fontWeight: 600, cursor: 'pointer' }}
                          >
                            Desativar
                          </button>
                          {i === 0 && <AjudaCampo chave="ehs.setores.desativar" rota={ROTA_AJUDA} />}
                        </div>
                      </Td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {showNovo && companyAlvo && (
        <SetorFormModal
          companyId={companyAlvo}
          onClose={() => setShowNovo(false)}
          onSaved={() => {
            setShowNovo(false)
            carregar()
          }}
        />
      )}

      {editando && (
        <SetorFormModal
          companyId={editando.company_id || companyAlvo}
          setor={editando}
          onClose={() => setEditando(null)}
          onSaved={() => {
            setEditando(null)
            carregar()
          }}
        />
      )}
    </div>
  )
}

function SetorFormModal({
  companyId, setor, onClose, onSaved,
}: {
  companyId: string
  setor?: Setor
  onClose: () => void
  onSaved: () => void
}) {
  const [nome, setNome] = useState(setor?.nome || '')
  const [descricao, setDescricao] = useState(setor?.descricao || '')
  const [tempMin, setTempMin] = useState(setor?.ambiente_temp_min != null ? String(setor.ambiente_temp_min) : '')
  const [tempMax, setTempMax] = useState(setor?.ambiente_temp_max != null ? String(setor.ambiente_temp_max) : '')
  const [regime, setRegime] = useState<string>(setor?.ambiente_regime || '')
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  const parseTemp = (s: string): number | null => {
    const t = s.trim().replace(',', '.')
    if (t === '') return null
    const n = Number(t)
    return Number.isFinite(n) ? n : NaN as any
  }

  function gerarSlug(s: string): string {
    return s.toLowerCase()
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 50)
  }

  async function salvar() {
    if (!nome.trim()) { setErro('Nome obrigatório'); return }
    const tMin = parseTemp(tempMin)
    const tMax = parseTemp(tempMax)
    if (Number.isNaN(tMin as any) || Number.isNaN(tMax as any)) { setErro('Temperatura inválida — use só números (ex.: -18).'); return }
    if (tMin !== null && tMax !== null && tMin > tMax) { setErro('A temperatura mínima não pode ser maior que a máxima.'); return }
    const ambiente = {
      ambiente_temp_min: tMin,
      ambiente_temp_max: tMax,
      ambiente_regime: regime || null,
    }
    setSalvando(true)
    setErro(null)
    try {
      if (setor?.id) {
        // UPDATE — slug nao muda
        const { error } = await supabase
          .from('compliance_setores')
          .update({ nome: nome.trim(), descricao: descricao.trim() || null, ...ambiente })
          .eq('id', setor.id)
        if (error) throw error
      } else {
        // INSERT
        const slug = gerarSlug(nome)
        const { error } = await supabase
          .from('compliance_setores')
          .insert({
            company_id: companyId,
            nome: nome.trim(),
            slug,
            descricao: descricao.trim() || null,
            is_global: false,
            ativo: true,
            ...ambiente,
          })
        if (error) throw error
      }
      onSaved()
    } catch (e: any) {
      setErro(e?.message || 'Falha ao salvar')
      setSalvando(false)
    }
  }

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100 }}>
      <div onClick={(e: any) => e.stopPropagation()} style={{ background: 'white', borderRadius: 12, padding: 22, width: 'min(420px, 92vw)' }}>
        <h3 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 20, fontWeight: 400, margin: '0 0 12px' }}>
          {setor?.id ? 'Editar setor' : 'Novo setor'}
        </h3>
        {erro && (
          <div style={{ backgroundColor: '#fce8e8', color: '#dc2626', padding: '8px 10px', borderRadius: 6, marginBottom: 10, fontSize: 12 }}>{erro}</div>
        )}
        <div style={{ marginBottom: 12 }} data-ajuda="ehs.setores.form_nome">
          <label style={{ ...labelStyle, display: 'flex', alignItems: 'center' }}>
            Nome *
            <AjudaCampo chave="ehs.setores.form_nome" rota={ROTA_AJUDA} />
          </label>
          <input value={nome} onChange={(e) => setNome(e.target.value)} style={inputStyle()} placeholder="Ex: Almoxarifado" autoFocus />
        </div>
        <div style={{ marginBottom: 12 }} data-ajuda="ehs.setores.form_descricao">
          <label style={{ ...labelStyle, display: 'flex', alignItems: 'center' }}>
            Descrição (opcional)
            <AjudaCampo chave="ehs.setores.form_descricao" rota={ROTA_AJUDA} />
          </label>
          <textarea value={descricao} onChange={(e) => setDescricao(e.target.value)} style={{ ...inputStyle(), minHeight: 60 }} />
        </div>

        <div style={{ marginBottom: 12 }}>
          <label style={{ ...labelStyle }}>
            <span style={{ display: 'inline-flex', alignItems: 'center' }}>
              Faixa de temperatura (°C) <span style={{ textTransform: 'none', fontWeight: 400, marginLeft: 6, color: C.muted }}>— opcional</span>
              <AjudaCampo chave="ehs.setores.form_temperatura" rota={ROTA_AJUDA} />
            </span>
            <span style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6, textTransform: 'none', letterSpacing: 'normal', fontWeight: 400 }}>
              <input value={tempMin} onChange={(e) => setTempMin(e.target.value)} inputMode="decimal" style={inputStyle()} placeholder="mínima (ex.: -18)" aria-label="Temperatura mínima em graus Celsius" />
              <span style={{ color: C.muted, fontSize: 13 }}>a</span>
              <input value={tempMax} onChange={(e) => setTempMax(e.target.value)} inputMode="decimal" style={inputStyle()} placeholder="máxima (ex.: -5)" aria-label="Temperatura máxima em graus Celsius" />
            </span>
          </label>
        </div>

        <div style={{ marginBottom: 12 }}>
          <label style={{ ...labelStyle }}>
            <span style={{ display: 'inline-flex', alignItems: 'center' }}>
              Regime do ambiente <span style={{ textTransform: 'none', fontWeight: 400, marginLeft: 6, color: C.muted }}>— opcional</span>
              <AjudaCampo chave="ehs.setores.form_regime" rota={ROTA_AJUDA} />
            </span>
            <select value={regime} onChange={(e) => setRegime(e.target.value)} style={{ ...inputStyle(), marginTop: 6, textTransform: 'none', letterSpacing: 'normal', fontWeight: 400 }} aria-label="Regime térmico do ambiente">
              <option value="">Não classificado</option>
              {REGIME_OPCOES.map((o) => (<option key={o.v} value={o.v}>{o.label}</option>))}
            </select>
          </label>
        </div>

        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
          <button onClick={onClose} disabled={salvando} style={{ padding: '8px 12px', borderRadius: 8, border: `1px solid ${C.borderLt}`, backgroundColor: 'white', color: C.espresso, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>Cancelar</button>
          <button onClick={salvar} disabled={salvando || !nome.trim()} style={{ padding: '8px 12px', borderRadius: 8, border: 'none', backgroundColor: C.espresso, color: 'white', fontSize: 12, fontWeight: 600, cursor: !salvando && nome.trim() ? 'pointer' : 'not-allowed', opacity: !salvando && nome.trim() ? 1 : 0.6 }}>
            {salvando ? 'Salvando…' : (setor?.id ? 'Salvar' : 'Criar setor')}
          </button>
        </div>
      </div>
    </div>
  )
}

function TabBtn({ ativa, onClick, children }: { ativa: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      style={{
        padding: '10px 16px',
        background: 'transparent',
        border: 'none',
        borderBottom: ativa ? `2px solid ${C.gold}` : '2px solid transparent',
        color: ativa ? C.espresso : C.muted,
        fontSize: 13,
        fontWeight: ativa ? 700 : 500,
        cursor: 'pointer',
      }}
    >
      {children}
    </button>
  )
}

const thLabel: React.CSSProperties = { display: 'inline-flex', alignItems: 'center' }

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: 11,
  fontWeight: 600,
  color: C.muted,
  textTransform: 'uppercase',
  letterSpacing: 0.5,
  marginBottom: 4,
}

function inputStyle() {
  return { width: '100%', padding: '8px 12px', borderRadius: 8, border: `1px solid ${C.borderLt}`, fontSize: 14, background: C.offwhite, color: C.ink, boxSizing: 'border-box' } as any
}

function Th({ children }: { children: any }) {
  return (<th style={{ padding: '10px 16px', textAlign: 'left', fontSize: 11, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', color: 'rgba(61, 35, 20, 0.65)' }}>{children}</th>)
}

function Td({ children, mono }: { children: any; mono?: boolean }) {
  return (<td style={{ padding: '10px 16px', verticalAlign: 'top', fontFamily: mono ? 'ui-monospace, SFMono-Regular, Menlo, monospace' : undefined }}>{children}</td>)
}
