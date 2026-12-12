'use client'

// PS EHS · M2 (GRO/PGR, NR-1) — req 321af978: Matriz de classificação de risco (probabilidade × severidade),
// configurável por empresa. Casco do kit RD-106 (PaginaPremium) + tokens --ps-*; semáforo pelos tokens de cor.
// Code: aud8claudeps

import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FormularioLateral } from '@/components/comum/FormularioLateral'
import { Esqueleto, ErroAmigavel } from '@/components/comum/EstadosTela'

type Nivel = 'trivial' | 'toleravel' | 'moderado' | 'substancial' | 'intoleravel'
type Celula = {
  probabilidade: number
  severidade: number
  produto: number
  nivel: Nivel
  nivel_padrao: Nivel
  personalizado: boolean
  acao: string
}
type Resumo = {
  trivial: number; toleravel: number; moderado: number
  substancial: number; intoleravel: number; personalizadas: number
}

const NIVEIS: { v: Nivel; rotulo: string; token: string; tinta: number }[] = [
  { v: 'trivial', rotulo: 'Trivial', token: 'var(--ps-verde)', tinta: 16 },
  { v: 'toleravel', rotulo: 'Tolerável', token: 'var(--ps-verde)', tinta: 32 },
  { v: 'moderado', rotulo: 'Moderado', token: 'var(--ps-amarelo)', tinta: 34 },
  { v: 'substancial', rotulo: 'Substancial', token: 'var(--ps-vermelho)', tinta: 30 },
  { v: 'intoleravel', rotulo: 'Intolerável', token: 'var(--ps-vermelho)', tinta: 58 },
]
const metaNivel = (n: Nivel) => NIVEIS.find((x) => x.v === n) ?? NIVEIS[0]
const bgNivel = (n: Nivel) => `color-mix(in srgb, ${metaNivel(n).token} ${metaNivel(n).tinta}%, var(--ps-fundo))`

export default function MatrizClassificacaoRiscoPage() {
  const { companyIds } = useCompanyIds()
  const companyIdsKey = useMemo(() => [...(companyIds ?? [])].sort().join(','), [companyIds])
  const empresa = useMemo(() => (companyIds ?? [])[0] ?? '', [companyIdsKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [celulas, setCelulas] = useState<Celula[]>([])
  const [resumo, setResumo] = useState<Resumo | null>(null)

  const [editar, setEditar] = useState<Celula | null>(null)
  const [edNivel, setEdNivel] = useState<Nivel>('moderado')
  const [edAcao, setEdAcao] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [confirmarRestaurar, setConfirmarRestaurar] = useState(false)

  const carregar = useCallback(async () => {
    if (!empresa) { setLoading(false); setCelulas([]); return }
    setLoading(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_ehs_matriz_risco_listar', { p_company_id: empresa })
    if (error || !data?.ok) {
      setErro(error?.message || data?.erro || 'falhou')
      setCelulas([])
    } else {
      setCelulas((data.celulas ?? []) as Celula[])
      setResumo((data.resumo ?? null) as Resumo | null)
    }
    setLoading(false)
  }, [empresa])

  useEffect(() => { void carregar() }, [carregar])

  const abrirEdicao = (c: Celula) => {
    setEditar(c); setEdNivel(c.nivel); setEdAcao(c.personalizado ? c.acao : ''); setMsg(null)
  }
  const salvar = async () => {
    if (!editar || !empresa) return
    setSalvando(true); setMsg(null)
    const { data, error } = await supabase.rpc('fn_ehs_matriz_risco_salvar', {
      p_dados: {
        company_id: empresa, probabilidade: editar.probabilidade, severidade: editar.severidade,
        nivel: edNivel, acao: edAcao.trim() || null,
      },
    })
    setSalvando(false)
    if (error || !data?.ok) { setMsg(error?.message || data?.erro || 'Não salvou. Tente de novo.'); return }
    setEditar(null); await carregar()
  }
  const restaurar = async () => {
    if (!empresa) return
    setSalvando(true)
    const { data, error } = await supabase.rpc('fn_ehs_matriz_risco_restaurar', { p_company_id: empresa })
    setSalvando(false); setConfirmarRestaurar(false)
    if (error || !data?.ok) { setErro(error?.message || data?.erro || 'falhou'); return }
    await carregar()
  }

  // grade: linhas severidade 5→1, colunas probabilidade 1→5
  const matriz = useMemo(() => {
    const m: Record<string, Celula> = {}
    for (const c of celulas) m[`${c.probabilidade}x${c.severidade}`] = c
    return m
  }, [celulas])
  const linhasSev = [5, 4, 3, 2, 1]
  const colsProb = [1, 2, 3, 4, 5]

  const kpi = (rotulo: string, valor: number | undefined, n: Nivel | null) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto)' }}>
      <span aria-hidden style={{ width: 12, height: 12, borderRadius: 3, background: n ? bgNivel(n) : 'var(--ps-superficie)', border: `1px solid ${n ? metaNivel(n).token : 'var(--ps-borda)'}` }} />
      <strong style={{ fontSize: 'var(--ps-fs-md)' }}>{valor ?? 0}</strong> {rotulo}
    </div>
  )

  return (
    <PaginaPremium
      titulo="Matriz de classificação de risco"
      subtitulo="Probabilidade × severidade (5×5) — o nível de risco de cada combinação. Clique numa célula para ajustar."
      ajudaChave="ehs.matriz_risco.classificacao"
      acoesSecundarias={[
        { rotulo: 'Restaurar grade padrão', onClick: () => setConfirmarRestaurar(true), destrutiva: true },
      ]}
    >
      {loading ? (
        <Esqueleto linhas={6} />
      ) : erro ? (
        <ErroAmigavel descricao="Não foi possível carregar a matriz de risco agora. Tente novamente." aoTentar={() => void carregar()} />
      ) : !empresa ? (
        <ErroAmigavel titulo="Nenhuma empresa selecionada" descricao="Escolha uma empresa para ver e configurar a matriz de risco." />
      ) : (
        <div className="flex flex-col" style={{ gap: 'var(--ps-space-4, 20px)' }}>
          {/* resumo por nível */}
          <div className="flex flex-wrap" style={{ gap: 'var(--ps-space-4, 20px)', alignItems: 'center' }}>
            <span className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: 'var(--ps-texto)' }}>
              Distribuição<AjudaCampo chave="ehs.matriz_risco.nivel" />
            </span>
            {kpi('trivial', resumo?.trivial, 'trivial')}
            {kpi('tolerável', resumo?.toleravel, 'toleravel')}
            {kpi('moderado', resumo?.moderado, 'moderado')}
            {kpi('substancial', resumo?.substancial, 'substancial')}
            {kpi('intolerável', resumo?.intoleravel, 'intoleravel')}
            {kpi('personalizadas', resumo?.personalizadas, null)}
          </div>

          {/* a grade */}
          <div style={{ overflowX: 'auto' }}>
            <table style={{ borderCollapse: 'separate', borderSpacing: 6, minWidth: 560 }}>
              <thead>
                <tr>
                  <th style={{ width: 120 }} />
                  <th colSpan={5} style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 700, color: 'var(--ps-texto)', paddingBottom: 4 }}>
                    <span className="inline-flex items-center">Probabilidade →<AjudaCampo chave="ehs.matriz_risco.probabilidade" /></span>
                  </th>
                </tr>
                <tr>
                  <th style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 700, color: 'var(--ps-texto)', textAlign: 'right', paddingRight: 8 }}>
                    <span className="inline-flex items-center">Severidade ↓<AjudaCampo chave="ehs.matriz_risco.severidade" /></span>
                  </th>
                  {colsProb.map((p) => (
                    <th key={`h${p}`} style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 700, color: 'var(--ps-texto)', width: 96 }}>{p}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {linhasSev.map((s) => (
                  <tr key={`r${s}`}>
                    <td style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 700, color: 'var(--ps-texto)', textAlign: 'right', paddingRight: 8 }}>{s}</td>
                    {colsProb.map((p) => {
                      const c = matriz[`${p}x${s}`]
                      if (!c) return <td key={`c${p}x${s}`} />
                      const meta = metaNivel(c.nivel)
                      return (
                        <td key={`c${p}x${s}`}>
                          <button
                            type="button"
                            onClick={() => abrirEdicao(c)}
                            data-testid={`matriz-risco-celula-${p}x${s}`}
                            title={`Probabilidade ${p} × severidade ${s} — ${meta.rotulo}${c.personalizado ? ' (personalizada)' : ''}`}
                            style={{
                              width: '100%', minHeight: 64, cursor: 'pointer', textAlign: 'left',
                              background: bgNivel(c.nivel), color: 'var(--ps-texto)',
                              border: `1px solid ${meta.token}`,
                              outline: c.personalizado ? `2px dashed ${meta.token}` : 'none', outlineOffset: -4,
                              borderRadius: 'var(--ps-raio-campo, 10px)', padding: '8px 10px',
                              display: 'flex', flexDirection: 'column', gap: 2,
                            }}
                          >
                            <span style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 700 }}>{meta.rotulo}</span>
                            <span style={{ fontSize: 'var(--ps-fs-xs)', opacity: 0.85 }}>{c.produto} ({p}×{s})</span>
                          </button>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* editar uma célula */}
      <FormularioLateral
        aberto={!!editar}
        aoFechar={() => setEditar(null)}
        titulo={editar ? `Probabilidade ${editar.probabilidade} × severidade ${editar.severidade}` : 'Célula'}
        subtitulo={editar ? `Padrão calculado: ${metaNivel(editar.nivel_padrao).rotulo} (produto ${editar.produto})` : undefined}
        ajudaChave="ehs.matriz_risco.personalizar"
        rodape={
          <div className="flex items-center" style={{ gap: 'var(--ps-space-3, 12px)' }}>
            <button
              type="button" onClick={() => void salvar()} disabled={salvando} data-testid="matriz-risco-salvar"
              style={{ background: 'var(--ps-estrutura)', color: 'var(--ps-contraste, var(--ps-fundo))', border: 'none', borderRadius: 'var(--ps-raio-botao, 10px)', padding: '8px 16px', fontWeight: 700, fontSize: 'var(--ps-fs-sm)', cursor: salvando ? 'default' : 'pointer', opacity: salvando ? 0.6 : 1, minHeight: 40 }}>
              {salvando ? 'Salvando…' : 'Salvar classificação'}
            </button>
            <button
              type="button" onClick={() => setEditar(null)} data-testid="matriz-risco-fechar"
              style={{ border: '1px solid var(--ps-borda)', background: 'var(--ps-superficie)', color: 'var(--ps-texto)', borderRadius: 'var(--ps-raio-botao, 10px)', padding: '8px 16px', fontWeight: 700, fontSize: 'var(--ps-fs-sm)', cursor: 'pointer', minHeight: 40 }}>
              Cancelar
            </button>
            {msg && <span data-testid="matriz-risco-msg" style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 600, color: 'var(--ps-vermelho)' }}>{msg}</span>}
          </div>
        }
      >
        {editar && (
          <div className="flex flex-col" style={{ gap: 'var(--ps-space-4, 20px)' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: 'var(--ps-texto)' }}>
                Nível de risco<AjudaCampo chave="ehs.matriz_risco.nivel" />
              </span>
              <select
                data-testid="matriz-risco-nivel" value={edNivel} onChange={(e) => setEdNivel(e.target.value as Nivel)}
                style={{ minHeight: 40, border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo, 10px)', padding: '6px 10px', fontSize: 'var(--ps-fs-sm)', background: 'var(--ps-superficie)', color: 'var(--ps-texto)' }}>
                {NIVEIS.map((n) => <option key={n.v} value={n.v}>{n.rotulo}</option>)}
              </select>
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: 'var(--ps-texto)' }}>
                Ação recomendada<AjudaCampo chave="ehs.matriz_risco.acao" />
              </span>
              <textarea
                data-testid="matriz-risco-acao" value={edAcao} onChange={(e) => setEdAcao(e.target.value)} rows={3}
                placeholder="Em branco, usa o texto padrão do nível."
                style={{ border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo, 10px)', padding: '8px 10px', fontSize: 'var(--ps-fs-sm)', background: 'var(--ps-superficie)', color: 'var(--ps-texto)', resize: 'vertical' }} />
            </label>
            <p style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto)', opacity: 0.8 }}>
              Deixar no nível padrão e sem ação própria remove a personalização desta célula.
            </p>
          </div>
        )}
      </FormularioLateral>

      {/* confirmar restaurar */}
      <FormularioLateral
        aberto={confirmarRestaurar}
        aoFechar={() => setConfirmarRestaurar(false)}
        titulo="Restaurar grade padrão"
        ajudaChave="ehs.matriz_risco.restaurar"
        rodape={
          <div className="flex items-center" style={{ gap: 'var(--ps-space-3, 12px)' }}>
            <button
              type="button" onClick={() => void restaurar()} disabled={salvando} data-testid="matriz-risco-restaurar-confirmar"
              style={{ background: 'var(--ps-vermelho)', color: 'var(--ps-contraste, var(--ps-fundo))', border: 'none', borderRadius: 'var(--ps-raio-botao, 10px)', padding: '8px 16px', fontWeight: 700, fontSize: 'var(--ps-fs-sm)', cursor: salvando ? 'default' : 'pointer', opacity: salvando ? 0.6 : 1, minHeight: 40 }}>
              {salvando ? 'Restaurando…' : 'Restaurar tudo'}
            </button>
            <button
              type="button" onClick={() => setConfirmarRestaurar(false)} data-testid="matriz-risco-restaurar-cancelar"
              style={{ border: '1px solid var(--ps-borda)', background: 'var(--ps-superficie)', color: 'var(--ps-texto)', borderRadius: 'var(--ps-raio-botao, 10px)', padding: '8px 16px', fontWeight: 700, fontSize: 'var(--ps-fs-sm)', cursor: 'pointer', minHeight: 40 }}>
              Cancelar
            </button>
          </div>
        }
      >
        <p style={{ fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto)' }}>
          Isto desfaz todas as personalizações e volta a grade para o cálculo padrão (probabilidade × severidade). Não afeta nenhum risco já lançado.
        </p>
      </FormularioLateral>
    </PaginaPremium>
  )
}
