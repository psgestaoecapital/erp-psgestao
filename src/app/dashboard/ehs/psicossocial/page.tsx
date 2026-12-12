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
    </PaginaPremium>
  )
}
