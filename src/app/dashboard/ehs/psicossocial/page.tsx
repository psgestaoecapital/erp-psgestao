'use client'

// PS EHS · M5 Fatores psicossociais (NR-1 cap. 1.5) · RD-107 · EHS-L1
// Tela da avaliação psicossocial: monta o questionário validado (config por empresa) e lê o resultado
// SÓ por grupo (setor/GHE) com piso de anonimato (mínimo de respostas). Nenhuma leitura individual.
// Backend: #8961 (config) + #8965 (coleta anônima + resultado por grupo). Casco RD-106 (PaginaPremium) + tokens --ps-*.
// Atende: req 42027c90 (questionário validado e anônimo: resultado só por grupo) e req 42cd59ac (NR-1 cap. 1.5).
// Code: aud8claudeps

import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FormularioLateral } from '@/components/comum/FormularioLateral'
import { Esqueleto, ErroAmigavel, EstadoVazio } from '@/components/comum/EstadosTela'

type Pergunta = { id: string; ordem: number; texto: string; fator: string | null; base_legal: string | null }
type EscalaItem = { valor: number; rotulo: string }
type Questionario = {
  id: string
  titulo: string
  descricao: string | null
  escala: EscalaItem[] | null
  base_legal: string | null
  minimo_respostas_grupo: number
  ativo: boolean
  perguntas: Pergunta[]
}
type FatorMedia = { fator: string; media: number }
type GrupoResultado = {
  grupo: string
  n_respostas: number
  exibivel: boolean
  minimo: number
  fatores: FatorMedia[] | null
  mensagem: string | null
}
type Resultado = { minimo_respostas_grupo: number; grupos: GrupoResultado[] }

// Sinais de alerta (req 8f9bff68): horas extras, absenteísmo e rotatividade por grupo/mês.
type SinalLimite = {
  he_limite_pct: number | null; abs_limite_pct: number | null; rot_limite_pct: number | null
  he_a_confirmar: boolean; abs_a_confirmar: boolean; rot_a_confirmar: boolean
}
type SinalItem = {
  id: string; grupo: string; referencia_mes: string
  horas_extras_pct: number | null; absenteismo_pct: number | null; rotatividade_pct: number | null
  observacao: string | null; alerta_he: boolean; alerta_abs: boolean; alerta_rot: boolean
}
type SinaisResp = { limite: SinalLimite; sinais: SinalItem[] }

const campo: React.CSSProperties = {
  minHeight: 40,
  border: '1px solid var(--ps-borda)',
  borderRadius: 'var(--ps-raio-campo, 10px)',
  padding: '6px 10px',
  fontSize: 'var(--ps-fs-sm)',
  background: 'var(--ps-superficie)',
  color: 'var(--ps-texto)',
}
const btnPrimario: React.CSSProperties = {
  background: 'var(--ps-estrutura)',
  color: 'var(--ps-contraste, var(--ps-fundo))',
  border: 'none',
  borderRadius: 'var(--ps-raio-botao, 10px)',
  padding: '8px 16px',
  fontWeight: 700,
  fontSize: 'var(--ps-fs-sm)',
  cursor: 'pointer',
  minHeight: 40,
}
const btnSecundario: React.CSSProperties = {
  border: '1px solid var(--ps-borda)',
  background: 'var(--ps-superficie)',
  color: 'var(--ps-texto)',
  borderRadius: 'var(--ps-raio-botao, 10px)',
  padding: '8px 16px',
  fontWeight: 700,
  fontSize: 'var(--ps-fs-sm)',
  cursor: 'pointer',
  minHeight: 40,
}
const rotuloCampo: React.CSSProperties = {
  fontSize: 'var(--ps-fs-sm)',
  fontWeight: 600,
  color: 'var(--ps-texto)',
}

export default function PsicossocialPage() {
  const { companyIds } = useCompanyIds()
  const companyIdsKey = useMemo(() => [...(companyIds ?? [])].sort().join(','), [companyIds])
  const empresa = useMemo(() => (companyIds ?? [])[0] ?? '', [companyIdsKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [questionarios, setQuestionarios] = useState<Questionario[]>([])
  const [selId, setSelId] = useState<string | null>(null)

  // resultado por grupo do questionário selecionado
  const [resultado, setResultado] = useState<Resultado | null>(null)
  const [carregandoResultado, setCarregandoResultado] = useState(false)

  // editor do questionário (config)
  const [editarQ, setEditarQ] = useState<Questionario | 'novo' | null>(null)
  const [qTitulo, setQTitulo] = useState('')
  const [qDescricao, setQDescricao] = useState('')
  const [qBase, setQBase] = useState('')
  const [qMinimo, setQMinimo] = useState(5)
  const [salvandoQ, setSalvandoQ] = useState(false)
  const [msgQ, setMsgQ] = useState<string | null>(null)

  // editor de perguntas
  const [gerirPerguntasDe, setGerirPerguntasDe] = useState<Questionario | null>(null)
  const [pEditar, setPEditar] = useState<Pergunta | 'nova' | null>(null)
  const [pTexto, setPTexto] = useState('')
  const [pFator, setPFator] = useState('')
  const [pOrdem, setPOrdem] = useState(0)
  const [salvandoP, setSalvandoP] = useState(false)
  const [msgP, setMsgP] = useState<string | null>(null)

  // ---- sinais de alerta (req 8f9bff68) ----
  const [sinais, setSinais] = useState<SinalItem[]>([])
  const [limite, setLimite] = useState<SinalLimite | null>(null)
  const [carregandoSinais, setCarregandoSinais] = useState(false)
  // editor do limite (parâmetro de gestão)
  const [editLimite, setEditLimite] = useState(false)
  const [limHe, setLimHe] = useState('')
  const [limAbs, setLimAbs] = useState('')
  const [limRot, setLimRot] = useState('')
  const [salvandoLim, setSalvandoLim] = useState(false)
  // editor de um sinal
  const [editSinal, setEditSinal] = useState<SinalItem | 'novo' | null>(null)
  const [sGrupo, setSGrupo] = useState('')
  const [sMes, setSMes] = useState('')
  const [sHe, setSHe] = useState('')
  const [sAbs, setSAbs] = useState('')
  const [sRot, setSRot] = useState('')
  const [sObs, setSObs] = useState('')
  const [salvandoSinal, setSalvandoSinal] = useState(false)
  const [msgSinal, setMsgSinal] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    if (!empresa) { setLoading(false); setQuestionarios([]); return }
    setLoading(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_ehs_psicossocial_questionario_listar', { p_company_id: empresa })
    if (error) {
      setErro(error.message || 'Não foi possível carregar os questionários agora.')
      setQuestionarios([])
    } else {
      const lista = (data ?? []) as Questionario[]
      setQuestionarios(lista)
      setSelId((atual) => atual && lista.some((q) => q.id === atual) ? atual : (lista[0]?.id ?? null))
    }
    setLoading(false)
  }, [empresa])

  useEffect(() => { void carregar() }, [carregar])

  const carregarResultado = useCallback(async (questionarioId: string) => {
    if (!empresa || !questionarioId) { setResultado(null); return }
    setCarregandoResultado(true)
    const { data, error } = await supabase.rpc('fn_ehs_psicossocial_resultado_por_grupo', {
      p_company_id: empresa, p_questionario_id: questionarioId,
    })
    setCarregandoResultado(false)
    if (error) { setResultado(null); return }
    setResultado((data ?? null) as Resultado | null)
  }, [empresa])

  useEffect(() => { if (selId) void carregarResultado(selId); else setResultado(null) }, [selId, carregarResultado])

  const selecionado = useMemo(() => questionarios.find((q) => q.id === selId) ?? null, [questionarios, selId])

  // ---- questionário (config) ----
  const abrirNovoQ = () => { setEditarQ('novo'); setQTitulo(''); setQDescricao(''); setQBase(''); setQMinimo(5); setMsgQ(null) }
  const abrirEditarQ = (q: Questionario) => {
    setEditarQ(q); setQTitulo(q.titulo); setQDescricao(q.descricao ?? ''); setQBase(q.base_legal ?? '')
    setQMinimo(q.minimo_respostas_grupo); setMsgQ(null)
  }
  const salvarQ = async () => {
    if (!empresa) return
    setSalvandoQ(true); setMsgQ(null)
    const { data, error } = await supabase.rpc('fn_ehs_psicossocial_questionario_salvar', {
      p_company_id: empresa,
      p_id: editarQ === 'novo' ? null : (editarQ?.id ?? null),
      p_titulo: qTitulo,
      p_descricao: qDescricao.trim() || null,
      p_base_legal: qBase.trim() || null,
      p_minimo_respostas_grupo: qMinimo,
    })
    setSalvandoQ(false)
    if (error) { setMsgQ(error.message || 'Não salvou. Reveja os campos e tente de novo.'); return }
    const novoId = (data as string) ?? null
    setEditarQ(null)
    await carregar()
    if (novoId) setSelId(novoId)
  }
  const inativarQ = async (q: Questionario) => {
    if (!empresa) return
    const { error } = await supabase.rpc('fn_ehs_psicossocial_questionario_inativar', { p_company_id: empresa, p_id: q.id })
    if (error) { setErro(error.message); return }
    if (selId === q.id) setSelId(null)
    await carregar()
  }

  // ---- perguntas ----
  const abrirNovaP = () => {
    const base = gerirPerguntasDe
    setPEditar('nova'); setPTexto(''); setPFator('')
    setPOrdem((base?.perguntas?.length ?? 0) + 1); setMsgP(null)
  }
  const abrirEditarP = (p: Pergunta) => { setPEditar(p); setPTexto(p.texto); setPFator(p.fator ?? ''); setPOrdem(p.ordem); setMsgP(null) }
  const salvarP = async () => {
    if (!empresa || !gerirPerguntasDe) return
    setSalvandoP(true); setMsgP(null)
    const { error } = await supabase.rpc('fn_ehs_psicossocial_pergunta_salvar', {
      p_company_id: empresa,
      p_id: pEditar === 'nova' ? null : (pEditar?.id ?? null),
      p_questionario_id: gerirPerguntasDe.id,
      p_texto: pTexto,
      p_ordem: pOrdem,
      p_fator: pFator.trim() || null,
      p_base_legal: gerirPerguntasDe.base_legal ?? null,
    })
    setSalvandoP(false)
    if (error) { setMsgP(error.message || 'Não salvou a pergunta. Reveja o texto e tente de novo.'); return }
    setPEditar(null)
    await carregar() // o painel de perguntas segue aberto; a lista viva vem de `questionarios` no render
  }
  const inativarP = async (p: Pergunta) => {
    if (!empresa) return
    const { error } = await supabase.rpc('fn_ehs_psicossocial_pergunta_inativar', { p_company_id: empresa, p_id: p.id })
    if (error) { setMsgP(error.message); return }
    await carregar()
  }

  // lista viva de perguntas do questionário em gestão (pega de `questionarios` após recarregar)
  const perguntasEmGestao = useMemo(() => {
    if (!gerirPerguntasDe) return []
    return questionarios.find((q) => q.id === gerirPerguntasDe.id)?.perguntas ?? gerirPerguntasDe.perguntas
  }, [gerirPerguntasDe, questionarios])

  // ---- sinais de alerta ----
  const carregarSinais = useCallback(async () => {
    if (!empresa) { setSinais([]); setLimite(null); return }
    setCarregandoSinais(true)
    const { data, error } = await supabase.rpc('fn_ehs_psicossocial_sinal_listar', { p_company_id: empresa })
    setCarregandoSinais(false)
    if (error) { setSinais([]); setLimite(null); return }
    const r = (data ?? null) as SinaisResp | null
    setSinais(r?.sinais ?? [])
    setLimite(r?.limite ?? null)
  }, [empresa])

  useEffect(() => { void carregarSinais() }, [carregarSinais])

  const numeroBR = (v: string): number | null => {
    const t = v.trim().replace(',', '.')
    if (t === '') return null
    const n = Number(t)
    return Number.isFinite(n) ? n : null
  }

  const abrirNovoSinal = () => {
    setEditSinal('novo'); setSGrupo(''); setSMes(''); setSHe(''); setSAbs(''); setSRot(''); setSObs(''); setMsgSinal(null)
  }
  const abrirEditarSinal = (s: SinalItem) => {
    setEditSinal(s); setSGrupo(s.grupo); setSMes((s.referencia_mes ?? '').slice(0, 7))
    setSHe(s.horas_extras_pct == null ? '' : String(s.horas_extras_pct))
    setSAbs(s.absenteismo_pct == null ? '' : String(s.absenteismo_pct))
    setSRot(s.rotatividade_pct == null ? '' : String(s.rotatividade_pct))
    setSObs(s.observacao ?? ''); setMsgSinal(null)
  }
  const salvarSinal = async () => {
    if (!empresa) return
    if (sGrupo.trim() === '' || sMes.trim() === '') { setMsgSinal('Informe o grupo e o mês de referência.'); return }
    setSalvandoSinal(true); setMsgSinal(null)
    const { error } = await supabase.rpc('fn_ehs_psicossocial_sinal_salvar', {
      p_company_id: empresa,
      p_id: editSinal === 'novo' ? null : (editSinal?.id ?? null),
      p_grupo: sGrupo.trim(),
      p_referencia_mes: `${sMes}-01`,
      p_horas_extras_pct: numeroBR(sHe),
      p_absenteismo_pct: numeroBR(sAbs),
      p_rotatividade_pct: numeroBR(sRot),
      p_observacao: sObs.trim() || null,
    })
    setSalvandoSinal(false)
    if (error) { setMsgSinal(error.message || 'Não salvou o sinal. Reveja os campos e tente de novo.'); return }
    setEditSinal(null)
    await carregarSinais()
  }
  const removerSinal = async (s: SinalItem) => {
    if (!empresa) return
    const { error } = await supabase.rpc('fn_ehs_psicossocial_sinal_remover', { p_company_id: empresa, p_id: s.id })
    if (error) return
    await carregarSinais()
  }

  const abrirEditarLimite = () => {
    setEditLimite(true)
    setLimHe(limite?.he_limite_pct == null ? '' : String(limite.he_limite_pct))
    setLimAbs(limite?.abs_limite_pct == null ? '' : String(limite.abs_limite_pct))
    setLimRot(limite?.rot_limite_pct == null ? '' : String(limite.rot_limite_pct))
  }
  const salvarLimite = async () => {
    if (!empresa) return
    setSalvandoLim(true)
    const { error } = await supabase.rpc('fn_ehs_psicossocial_sinal_limite_salvar', {
      p_company_id: empresa, p_he: numeroBR(limHe), p_abs: numeroBR(limAbs), p_rot: numeroBR(limRot),
    })
    setSalvandoLim(false)
    if (error) return
    setEditLimite(false)
    await carregarSinais()
  }

  const mesRotulo = (iso: string) => {
    const s = (iso ?? '').slice(0, 7)
    const [a, m] = s.split('-')
    return a && m ? `${m}/${a}` : s
  }

  return (
    <PaginaPremium
      titulo="Fatores psicossociais (NR-1)"
      subtitulo="Questionário psicossocial validado e anônimo. O resultado aparece só por grupo (setor/GHE), nunca por pessoa."
      ajudaChave="ehs.psicossocial.pagina"
      acaoPrincipal={
        <button type="button" onClick={abrirNovoQ} data-testid="psico-novo-questionario" style={btnPrimario}>
          Novo questionário
        </button>
      }
    >
      {loading ? (
        <Esqueleto linhas={6} />
      ) : erro ? (
        <ErroAmigavel descricao="Não foi possível carregar os questionários psicossociais agora. Tente novamente." aoTentar={() => void carregar()} />
      ) : !empresa ? (
        <ErroAmigavel titulo="Nenhuma empresa selecionada" descricao="Escolha uma empresa para montar e ler a avaliação psicossocial." />
      ) : questionarios.length === 0 ? (
        <EstadoVazio
          titulo="Nenhum questionário psicossocial ainda"
          descricao="Crie o primeiro questionário de fatores psicossociais (NR-1 cap. 1.5). Depois monte as perguntas por fator e compartilhe o link para a equipe responder sem login."
          acao={<button type="button" onClick={abrirNovoQ} data-testid="psico-vazio-novo" style={btnPrimario}>Novo questionário</button>}
        />
      ) : (
        <div className="flex flex-col" style={{ gap: 'var(--ps-space-5, 24px)' }}>
          {/* lista de questionários */}
          <div className="flex flex-col" style={{ gap: 'var(--ps-space-3, 12px)' }}>
            {questionarios.map((q) => {
              const ativo = q.id === selId
              return (
                <div
                  key={q.id}
                  data-testid={`psico-questionario-${q.id}`}
                  style={{
                    border: `1px solid ${ativo ? 'var(--ps-estrutura)' : 'var(--ps-borda)'}`,
                    borderRadius: 'var(--ps-raio-campo, 10px)',
                    padding: 'var(--ps-space-4, 16px)',
                    background: ativo ? 'color-mix(in srgb, var(--ps-estrutura) 6%, var(--ps-fundo))' : 'var(--ps-superficie)',
                    display: 'flex', flexDirection: 'column', gap: 8,
                  }}
                >
                  <div className="flex flex-wrap items-center" style={{ gap: 'var(--ps-space-3, 12px)', justifyContent: 'space-between' }}>
                    <div className="flex flex-col" style={{ gap: 2, minWidth: 0 }}>
                      <strong style={{ fontSize: 'var(--ps-fs-md)', color: 'var(--ps-texto)' }}>{q.titulo}</strong>
                      {q.descricao && <span style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto)', opacity: 0.8 }}>{q.descricao}</span>}
                      <span style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto)', opacity: 0.8 }}>
                        {q.perguntas.length} pergunta(s) · mínimo de {q.minimo_respostas_grupo} respostas por grupo
                        {q.base_legal ? ` · ${q.base_legal}` : ''}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center" style={{ gap: 8 }}>
                      <button type="button" onClick={() => setSelId(q.id)} data-testid={`psico-ver-resultado-${q.id}`} style={btnSecundario}>
                        Ver resultado
                      </button>
                      <button type="button" onClick={() => setGerirPerguntasDe(q)} data-testid={`psico-perguntas-${q.id}`} style={btnSecundario}>
                        Perguntas
                      </button>
                      <button type="button" onClick={() => abrirEditarQ(q)} data-testid={`psico-editar-${q.id}`} style={btnSecundario}>
                        Editar
                      </button>
                      <button type="button" onClick={() => void inativarQ(q)} data-testid={`psico-inativar-${q.id}`}
                        style={{ ...btnSecundario, color: 'var(--ps-vermelho)' }}>
                        Inativar
                      </button>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>

          {/* resultado por grupo do questionário selecionado */}
          {selecionado && (
            <section
              aria-label="Resultado por grupo"
              style={{ border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo, 10px)', padding: 'var(--ps-space-4, 16px)' }}
            >
              <div className="flex items-center" style={{ gap: 6, marginBottom: 'var(--ps-space-3, 12px)' }}>
                <span style={{ ...rotuloCampo, fontWeight: 700 }}>Resultado por grupo — {selecionado.titulo}</span>
                <AjudaCampo chave="ehs.psicossocial.grupo_resultado" />
              </div>

              {carregandoResultado ? (
                <Esqueleto linhas={3} />
              ) : !resultado || resultado.grupos.length === 0 ? (
                <EstadoVazio
                  titulo="Ainda sem respostas"
                  descricao="Quando a equipe começar a responder, os grupos (setor/GHE) aparecem aqui. Cada grupo só mostra o resultado ao atingir o mínimo de respostas."
                />
              ) : (
                <div className="flex flex-col" style={{ gap: 'var(--ps-space-3, 12px)' }}>
                  <span style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto)', opacity: 0.8 }}>
                    Para proteger o anonimato (LGPD), grupos com menos de {resultado.minimo_respostas_grupo} respostas ficam ocultos.
                  </span>
                  {resultado.grupos.map((g) => (
                    <div
                      key={g.grupo}
                      data-testid={`psico-grupo-${g.grupo}`}
                      style={{
                        border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo, 10px)',
                        padding: 'var(--ps-space-3, 12px)', background: 'var(--ps-superficie)',
                      }}
                    >
                      <div className="flex flex-wrap items-center" style={{ gap: 'var(--ps-space-3, 12px)', justifyContent: 'space-between' }}>
                        <strong style={{ fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto)' }}>{g.grupo}</strong>
                        <span style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto)', opacity: 0.8 }}>{g.n_respostas} resposta(s)</span>
                      </div>
                      {g.exibivel && g.fatores ? (
                        <div className="flex flex-wrap" style={{ gap: 'var(--ps-space-4, 20px)', marginTop: 8 }}>
                          {g.fatores.map((f) => (
                            <div key={f.fator} className="flex items-baseline" style={{ gap: 6 }}>
                              <strong style={{ fontSize: 'var(--ps-fs-md)', color: 'var(--ps-texto)' }}>{f.media.toFixed(2)}</strong>
                              <span style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto)', opacity: 0.85 }}>{f.fator}</span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <span data-testid={`psico-grupo-mascarado-${g.grupo}`} style={{ fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto)', opacity: 0.9 }}>
                          {g.mensagem ?? `Aguardando respostas — mínimo de ${g.minimo} para proteger o anonimato.`}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* sinais de alerta (horas extras, absenteísmo, rotatividade) — req 8f9bff68 */}
          <section
            aria-label="Sinais de alerta"
            style={{ border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo, 10px)', padding: 'var(--ps-space-4, 16px)' }}
          >
            <div className="flex flex-wrap items-center" style={{ gap: 'var(--ps-space-3, 12px)', justifyContent: 'space-between', marginBottom: 'var(--ps-space-3, 12px)' }}>
              <span className="inline-flex items-center" style={{ ...rotuloCampo, fontWeight: 700 }}>
                Sinais de alerta<AjudaCampo chave="ehs.psicossocial.sinais" />
              </span>
              <div className="flex flex-wrap items-center" style={{ gap: 8 }}>
                <button type="button" onClick={abrirEditarLimite} data-testid="psico-sinal-limite-editar" style={btnSecundario}>Definir limite</button>
                <button type="button" onClick={abrirNovoSinal} data-testid="psico-sinal-novo" style={btnPrimario}>Novo sinal</button>
              </div>
            </div>

            <span style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto)', opacity: 0.8 }}>
              Horas extras, absenteísmo e rotatividade por grupo (setor/GHE) — sinais indiretos de risco psicossocial (NR-1 cap. 1.5). O alerta acende quando o valor passa do limite definido pela empresa.
            </span>

            {/* limite de gestão: mostra o que está definido e o que está "a confirmar" */}
            <div className="flex flex-wrap items-center" style={{ gap: 'var(--ps-space-4, 20px)', margin: 'var(--ps-space-3, 12px) 0' }}>
              <span className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto)', opacity: 0.85 }}>
                Limite de alerta<AjudaCampo chave="ehs.psicossocial.sinal_limite" />
              </span>
              <span style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto)' }}>
                Horas extras: {limite?.he_limite_pct != null ? `${limite.he_limite_pct}%` : 'a confirmar'}
              </span>
              <span style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto)' }}>
                Absenteísmo: {limite?.abs_limite_pct != null ? `${limite.abs_limite_pct}%` : 'a confirmar'}
              </span>
              <span style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto)' }}>
                Rotatividade: {limite?.rot_limite_pct != null ? `${limite.rot_limite_pct}%` : 'a confirmar'}
              </span>
            </div>

            {carregandoSinais ? (
              <Esqueleto linhas={3} />
            ) : sinais.length === 0 ? (
              <EstadoVazio
                titulo="Nenhum sinal registrado ainda"
                descricao="Registre horas extras, absenteísmo e rotatividade por grupo e mês. Depois defina o limite de alerta para destacar os grupos que passam do seu parâmetro."
                acao={<button type="button" onClick={abrirNovoSinal} data-testid="psico-sinal-vazio-novo" style={btnPrimario}>Novo sinal</button>}
              />
            ) : (
              <div className="flex flex-col" style={{ gap: 'var(--ps-space-3, 12px)' }}>
                {sinais.map((s) => (
                  <div
                    key={s.id}
                    data-testid={`psico-sinal-${s.id}`}
                    style={{ border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo, 10px)', padding: 'var(--ps-space-3, 12px)', background: 'var(--ps-superficie)', display: 'flex', flexDirection: 'column', gap: 6 }}
                  >
                    <div className="flex flex-wrap items-center" style={{ gap: 'var(--ps-space-3, 12px)', justifyContent: 'space-between' }}>
                      <strong style={{ fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto)' }}>{s.grupo} · {mesRotulo(s.referencia_mes)}</strong>
                      <div className="flex items-center" style={{ gap: 8 }}>
                        <button type="button" onClick={() => abrirEditarSinal(s)} data-testid={`psico-sinal-editar-${s.id}`} style={btnSecundario}>Editar</button>
                        <button type="button" onClick={() => void removerSinal(s)} data-testid={`psico-sinal-remover-${s.id}`} style={{ ...btnSecundario, color: 'var(--ps-vermelho)' }}>Remover</button>
                      </div>
                    </div>
                    <div className="flex flex-wrap" style={{ gap: 'var(--ps-space-4, 20px)' }}>
                      {([
                        { rotulo: 'Horas extras', valor: s.horas_extras_pct, alerta: s.alerta_he },
                        { rotulo: 'Absenteísmo', valor: s.absenteismo_pct, alerta: s.alerta_abs },
                        { rotulo: 'Rotatividade', valor: s.rotatividade_pct, alerta: s.alerta_rot },
                      ] as const).map((c) => (
                        <div key={c.rotulo} className="flex items-baseline" style={{ gap: 6 }}>
                          <strong style={{ fontSize: 'var(--ps-fs-md)', color: c.alerta ? 'var(--ps-vermelho)' : 'var(--ps-texto)' }}>
                            {c.valor == null ? '—' : `${c.valor}%`}
                          </strong>
                          <span style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto)', opacity: 0.85 }}>{c.rotulo}</span>
                          {c.alerta && (
                            <span data-testid={`psico-sinal-alerta-${s.id}`} style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: 'var(--ps-vermelho)' }}>acima do limite</span>
                          )}
                        </div>
                      ))}
                    </div>
                    {s.observacao && <span style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto)', opacity: 0.8 }}>{s.observacao}</span>}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* editor do questionário (config) */}
      <FormularioLateral
        aberto={editarQ !== null}
        aoFechar={() => setEditarQ(null)}
        titulo={editarQ === 'novo' ? 'Novo questionário psicossocial' : 'Editar questionário'}
        subtitulo="A resposta do trabalhador é anônima: só guardamos o grupo (setor/GHE), nunca a pessoa."
        ajudaChave="ehs.psicossocial.pagina"
        rodape={
          <div className="flex items-center" style={{ gap: 'var(--ps-space-3, 12px)' }}>
            <button type="button" onClick={() => void salvarQ()} disabled={salvandoQ} data-testid="psico-questionario-salvar" style={{ ...btnPrimario, opacity: salvandoQ ? 0.6 : 1 }}>
              {salvandoQ ? 'Salvando…' : 'Salvar questionário'}
            </button>
            <button type="button" onClick={() => setEditarQ(null)} data-testid="psico-questionario-cancelar" style={btnSecundario}>Cancelar</button>
            {msgQ && <span data-testid="psico-questionario-msg" style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 600, color: 'var(--ps-vermelho)' }}>{msgQ}</span>}
          </div>
        }
      >
        <div className="flex flex-col" style={{ gap: 'var(--ps-space-4, 20px)' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span className="inline-flex items-center" style={rotuloCampo}>Título do questionário<AjudaCampo chave="ehs.psicossocial.titulo" /></span>
            <input data-testid="psico-q-titulo" value={qTitulo} onChange={(e) => setQTitulo(e.target.value)} style={campo} placeholder="Ex.: Avaliação de fatores psicossociais — 2027.1" />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span className="inline-flex items-center" style={rotuloCampo}>Descrição<AjudaCampo chave="ehs.psicossocial.descricao" /></span>
            <textarea data-testid="psico-q-descricao" value={qDescricao} onChange={(e) => setQDescricao(e.target.value)} rows={2} style={{ ...campo, resize: 'vertical' }} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span className="inline-flex items-center" style={rotuloCampo}>Base legal<AjudaCampo chave="ehs.psicossocial.base_legal" /></span>
            <input data-testid="psico-q-base" value={qBase} onChange={(e) => setQBase(e.target.value)} style={campo} placeholder="NR-1 cap. 1.5 (fatores psicossociais) · STF ADPF 1316" />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span className="inline-flex items-center" style={rotuloCampo}>Mínimo de respostas por grupo<AjudaCampo chave="ehs.psicossocial.minimo_respostas_grupo" /></span>
            <input data-testid="psico-q-minimo" type="number" min={5} value={qMinimo}
              onChange={(e) => setQMinimo(Math.max(5, Number(e.target.value) || 5))} style={campo} />
            <span style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto)', opacity: 0.8 }}>Nunca menor que 5 — protege o anonimato por grupo (LGPD).</span>
          </label>
        </div>
      </FormularioLateral>

      {/* gestão de perguntas */}
      <FormularioLateral
        aberto={gerirPerguntasDe !== null}
        aoFechar={() => { setGerirPerguntasDe(null); setPEditar(null) }}
        titulo={gerirPerguntasDe ? `Perguntas — ${gerirPerguntasDe.titulo}` : 'Perguntas'}
        subtitulo="Monte as perguntas por fator psicossocial (organização do trabalho, sobrecarga/metas, relações/assédio, jornada)."
        ajudaChave="ehs.psicossocial.pergunta_texto"
        rodape={
          <button type="button" onClick={abrirNovaP} data-testid="psico-nova-pergunta" style={btnPrimario}>Nova pergunta</button>
        }
      >
        <div className="flex flex-col" style={{ gap: 'var(--ps-space-4, 20px)' }}>
          {perguntasEmGestao.length === 0 ? (
            <EstadoVazio titulo="Sem perguntas ainda" descricao="Adicione a primeira pergunta. Use linguagem simples e evite perguntas que induzam a resposta." />
          ) : (
            <div className="flex flex-col" style={{ gap: 'var(--ps-space-3, 12px)' }}>
              {perguntasEmGestao.map((p) => (
                <div key={p.id} data-testid={`psico-pergunta-${p.id}`}
                  style={{ border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo, 10px)', padding: 'var(--ps-space-3, 12px)', background: 'var(--ps-superficie)', display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div className="flex items-center" style={{ gap: 'var(--ps-space-3, 12px)', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto)' }}>{p.ordem}. {p.texto}</span>
                    <div className="flex items-center" style={{ gap: 8 }}>
                      <button type="button" onClick={() => abrirEditarP(p)} data-testid={`psico-pergunta-editar-${p.id}`} style={btnSecundario}>Editar</button>
                      <button type="button" onClick={() => void inativarP(p)} data-testid={`psico-pergunta-inativar-${p.id}`} style={{ ...btnSecundario, color: 'var(--ps-vermelho)' }}>Remover</button>
                    </div>
                  </div>
                  {p.fator && <span style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto)', opacity: 0.8 }}>Fator: {p.fator}</span>}
                </div>
              ))}
            </div>
          )}

          {pEditar !== null && (
            <div className="flex flex-col" style={{ gap: 'var(--ps-space-3, 12px)', borderTop: '1px solid var(--ps-borda)', paddingTop: 'var(--ps-space-3, 12px)' }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span className="inline-flex items-center" style={rotuloCampo}>Pergunta<AjudaCampo chave="ehs.psicossocial.pergunta_texto" /></span>
                <textarea data-testid="psico-p-texto" value={pTexto} onChange={(e) => setPTexto(e.target.value)} rows={2} style={{ ...campo, resize: 'vertical' }} />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span className="inline-flex items-center" style={rotuloCampo}>Fator psicossocial<AjudaCampo chave="ehs.psicossocial.pergunta_fator" /></span>
                <input data-testid="psico-p-fator" value={pFator} onChange={(e) => setPFator(e.target.value)} style={campo} placeholder="Sobrecarga e metas" />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span className="inline-flex items-center" style={rotuloCampo}>Ordem<AjudaCampo chave="ehs.psicossocial.pergunta_ordem" /></span>
                <input data-testid="psico-p-ordem" type="number" min={1} value={pOrdem} onChange={(e) => setPOrdem(Number(e.target.value) || 1)} style={campo} />
              </label>
              <div className="flex items-center" style={{ gap: 'var(--ps-space-3, 12px)' }}>
                <button type="button" onClick={() => void salvarP()} disabled={salvandoP} data-testid="psico-pergunta-salvar" style={{ ...btnPrimario, opacity: salvandoP ? 0.6 : 1 }}>
                  {salvandoP ? 'Salvando…' : 'Salvar pergunta'}
                </button>
                <button type="button" onClick={() => setPEditar(null)} data-testid="psico-pergunta-cancelar" style={btnSecundario}>Cancelar</button>
                {msgP && <span data-testid="psico-pergunta-msg" style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 600, color: 'var(--ps-vermelho)' }}>{msgP}</span>}
              </div>
            </div>
          )}
        </div>
      </FormularioLateral>

      {/* editor de um sinal de alerta */}
      <FormularioLateral
        aberto={editSinal !== null}
        aoFechar={() => setEditSinal(null)}
        titulo={editSinal === 'novo' ? 'Novo sinal de alerta' : 'Editar sinal de alerta'}
        subtitulo="Dados do GRUPO (setor/GHE) no mês — nunca de uma pessoa."
        ajudaChave="ehs.psicossocial.sinais"
        rodape={
          <div className="flex items-center" style={{ gap: 'var(--ps-space-3, 12px)' }}>
            <button type="button" onClick={() => void salvarSinal()} disabled={salvandoSinal} data-testid="psico-sinal-salvar" style={{ ...btnPrimario, opacity: salvandoSinal ? 0.6 : 1 }}>
              {salvandoSinal ? 'Salvando…' : 'Salvar sinal'}
            </button>
            <button type="button" onClick={() => setEditSinal(null)} data-testid="psico-sinal-cancelar" style={btnSecundario}>Cancelar</button>
            {msgSinal && <span data-testid="psico-sinal-msg" style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 600, color: 'var(--ps-vermelho)' }}>{msgSinal}</span>}
          </div>
        }
      >
        <div className="flex flex-col" style={{ gap: 'var(--ps-space-4, 20px)' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span className="inline-flex items-center" style={rotuloCampo}>Grupo (setor/GHE)<AjudaCampo chave="ehs.psicossocial.sinal_grupo" /></span>
            <input data-testid="psico-sinal-grupo" value={sGrupo} onChange={(e) => setSGrupo(e.target.value)} style={campo} placeholder="Ex.: Produção" />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span className="inline-flex items-center" style={rotuloCampo}>Mês de referência<AjudaCampo chave="ehs.psicossocial.sinal_mes" /></span>
            <input data-testid="psico-sinal-mes" type="month" value={sMes} onChange={(e) => setSMes(e.target.value)} style={campo} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span className="inline-flex items-center" style={rotuloCampo}>Horas extras (%)<AjudaCampo chave="ehs.psicossocial.sinal_he" /></span>
            <input data-testid="psico-sinal-he" inputMode="decimal" value={sHe} onChange={(e) => setSHe(e.target.value)} style={campo} placeholder="Ex.: 22" />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span className="inline-flex items-center" style={rotuloCampo}>Absenteísmo (%)<AjudaCampo chave="ehs.psicossocial.sinal_abs" /></span>
            <input data-testid="psico-sinal-abs" inputMode="decimal" value={sAbs} onChange={(e) => setSAbs(e.target.value)} style={campo} placeholder="Ex.: 7" />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span className="inline-flex items-center" style={rotuloCampo}>Rotatividade (%)<AjudaCampo chave="ehs.psicossocial.sinal_rot" /></span>
            <input data-testid="psico-sinal-rot" inputMode="decimal" value={sRot} onChange={(e) => setSRot(e.target.value)} style={campo} placeholder="Ex.: 4" />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span className="inline-flex items-center" style={rotuloCampo}>Observação<AjudaCampo chave="ehs.psicossocial.sinal_obs" /></span>
            <textarea data-testid="psico-sinal-obs" value={sObs} onChange={(e) => setSObs(e.target.value)} rows={2} style={{ ...campo, resize: 'vertical' }} />
          </label>
        </div>
      </FormularioLateral>

      {/* editor do limite de alerta (parâmetro de gestão da empresa) */}
      <FormularioLateral
        aberto={editLimite}
        aoFechar={() => setEditLimite(false)}
        titulo="Limite de alerta"
        subtitulo="Parâmetro de gestão da empresa — a NR-1 não fixa número. Em branco = a confirmar (sem alerta)."
        ajudaChave="ehs.psicossocial.sinal_limite"
        rodape={
          <div className="flex items-center" style={{ gap: 'var(--ps-space-3, 12px)' }}>
            <button type="button" onClick={() => void salvarLimite()} disabled={salvandoLim} data-testid="psico-sinal-limite-salvar" style={{ ...btnPrimario, opacity: salvandoLim ? 0.6 : 1 }}>
              {salvandoLim ? 'Salvando…' : 'Salvar limite'}
            </button>
            <button type="button" onClick={() => setEditLimite(false)} data-testid="psico-sinal-limite-cancelar" style={btnSecundario}>Cancelar</button>
          </div>
        }
      >
        <div className="flex flex-col" style={{ gap: 'var(--ps-space-4, 20px)' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span className="inline-flex items-center" style={rotuloCampo}>Limite de horas extras (%)<AjudaCampo chave="ehs.psicossocial.sinal_limite" /></span>
            <input data-testid="psico-lim-he" inputMode="decimal" value={limHe} onChange={(e) => setLimHe(e.target.value)} style={campo} placeholder="Ex.: 20" />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span className="inline-flex items-center" style={rotuloCampo}>Limite de absenteísmo (%)<AjudaCampo chave="ehs.psicossocial.sinal_limite" /></span>
            <input data-testid="psico-lim-abs" inputMode="decimal" value={limAbs} onChange={(e) => setLimAbs(e.target.value)} style={campo} placeholder="Ex.: 5" />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span className="inline-flex items-center" style={rotuloCampo}>Limite de rotatividade (%)<AjudaCampo chave="ehs.psicossocial.sinal_limite" /></span>
            <input data-testid="psico-lim-rot" inputMode="decimal" value={limRot} onChange={(e) => setLimRot(e.target.value)} style={campo} placeholder="Ex.: 3" />
          </label>
        </div>
      </FormularioLateral>
    </PaginaPremium>
  )
}
