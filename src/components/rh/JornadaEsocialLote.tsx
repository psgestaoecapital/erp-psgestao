'use client'
// RD-107 · EC 141/2026 (fim da escala 6x1) — "Tipo de jornada (eSocial)" em LOTE + SUGESTÃO PELO PONTO.
// Uma fonte só (RD-52): o MESMO componente serve a lista de funcionários do EHS (/dashboard/ehs/funcionarios) e o
// Quadro de pessoal do RH (/dashboard/industrial/rh/pessoas?aba=quadro). Lê fn_rh_jornada_esocial_painel (vínculos
// diretos ativos, tipo atual, escala do ponto, quem falta até o prazo e a sugestão calculada pelas batidas) e grava por
// fn_rh_funcionario_jornada_definir_lote (guarda de empresa + RH, recusa código vencido, auditoria por pessoa).
// A sugestão NUNCA é gravada sozinha: o RH escolhe "Aceitar sugestões" ou um tipo e confirma.
// O prazo e os códigos válidos vêm do catálogo parametrizado (esocial_tp_jornada, com fonte_url) — nada cravado aqui.
// RD-95: "?" em todo filtro/ação/indicador (chaves `${prefixoAjuda}.*`, uma por tela). RD-106: só tokens var(--ps-*).
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

type Sugestao = { codigo: string; explicacao: string; semanas: number | null }
type Linha = {
  id: string; nome: string; cargo: string | null; setor: string | null; escala: string | null
  tp_jornada: string | null; tp_descricao: string | null; tp_valido: boolean; falta: boolean
  sugestao: Sugestao | null; sem_sugestao: string | null
}
type Codigo = { codigo: string; descricao: string; valido: boolean; vigencia_fim: string | null; observacao: string | null; fonte_url: string | null }
type Painel = {
  ok: boolean; erro?: string; prazo: string | null; data_referencia: string | null; pode_editar: boolean
  total: number; faltam: number; com_sugestao: number; terceirizados_fora: number
  catalogo: Codigo[]; funcionarios: Linha[]
}
type RespLote = { ok: boolean; erro?: string; mensagem?: string; alterados?: number; ja_estavam?: number; ignorados?: number; tp_jornada?: string }

const ESP = 'var(--ps-estrutura)'
const SUP = 'var(--ps-superficie)'
const FUNDO = 'var(--ps-fundo)'
const LINE = 'var(--ps-borda)'
const GOLD = 'var(--ps-destaque)'
const MUT = 'var(--ps-texto-suave)'
// semáforo (RD-106: verde/amarelo/vermelho só para status)
const AMARELO = 'color-mix(in srgb, var(--ps-amarelo) 70%, var(--ps-estrutura))'
const AMARELO_BG = 'color-mix(in srgb, var(--ps-amarelo) 14%, var(--ps-superficie))'
const VERDE = 'color-mix(in srgb, var(--ps-verde) 60%, var(--ps-estrutura))'
const VERDE_BG = 'color-mix(in srgb, var(--ps-verde) 12%, var(--ps-superficie))'
const VERMELHO = 'var(--ps-vermelho)'
const VERMELHO_BG = 'color-mix(in srgb, var(--ps-vermelho) 10%, var(--ps-superficie))'

const LIMITE_INICIAL = 150

const fmtData = (d: string | null | undefined) => {
  if (!d) return '—'
  const [y, m, dd] = d.slice(0, 10).split('-')
  return `${dd}/${m}/${y}`
}
const fmtCurta = (d: string | null | undefined) => (d ? fmtData(d).slice(0, 5) : '')

export function JornadaEsocialLote({
  empresas, rota, prefixoAjuda, onAlterou,
}: {
  empresas: { id: string; nome: string }[]
  rota: string
  prefixoAjuda: string
  onAlterou?: () => void
}) {
  const [empresa, setEmpresa] = useState<string>(empresas[0]?.id ?? '')
  const [painel, setPainel] = useState<Painel | null>(null)
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [aberto, setAberto] = useState(false)
  const [soFalta, setSoFalta] = useState(true)
  const [fSetor, setFSetor] = useState('')
  const [fCargo, setFCargo] = useState('')
  const [fEscala, setFEscala] = useState('')
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [tipo, setTipo] = useState('')
  const [gravando, setGravando] = useState(false)
  const [mostrarTodos, setMostrarTodos] = useState(false)

  // a lista de empresas em tela pode mudar (seletor do topo): mantém a escolhida se ainda está no escopo
  const idsKey = empresas.map((e) => e.id).join(',')
  useEffect(() => {
    if (!empresas.some((e) => e.id === empresa)) setEmpresa(empresas[0]?.id ?? '')
  }, [idsKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const carregar = useCallback(async () => {
    if (!empresa) { setPainel(null); return }
    setCarregando(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_rh_jornada_esocial_painel', { p_company_id: empresa })
    setCarregando(false)
    if (error) { setErro('Não foi possível carregar os tipos de jornada. Verifique a conexão e tente de novo.'); setPainel(null); return }
    const p = data as Painel
    if (!p?.ok) { setErro(p?.erro === 'sem_acesso' ? 'Sem acesso a esta empresa. Peça ao administrador para vincular seu usuário a ela.' : 'Não foi possível carregar os tipos de jornada.'); setPainel(null); return }
    setPainel(p)
  }, [empresa])
  useEffect(() => { setSel(new Set()); void carregar() }, [carregar])

  const lista = painel?.funcionarios ?? []
  const setores = useMemo(() => [...new Set(lista.map((l) => l.setor).filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b)), [lista])
  const cargos = useMemo(() => [...new Set(lista.filter((l) => !fSetor || l.setor === fSetor).map((l) => l.cargo).filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b)), [lista, fSetor])
  const escalas = useMemo(() => [...new Set(lista.map((l) => l.escala).filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b)), [lista])

  const filtrada = useMemo(() => lista.filter((l) =>
    (!soFalta || l.falta) && (!fSetor || l.setor === fSetor) && (!fCargo || l.cargo === fCargo) && (!fEscala || l.escala === fEscala),
  ), [lista, soFalta, fSetor, fCargo, fEscala])
  const visiveis = mostrarTodos ? filtrada : filtrada.slice(0, LIMITE_INICIAL)

  // seleção só vale para quem está na lista filtrada (trocar filtro não aplica em quem saiu da vista)
  const selecionados = useMemo(() => filtrada.filter((l) => sel.has(l.id)), [filtrada, sel])
  const comSugestaoSel = useMemo(() => selecionados.filter((l) => l.sugestao), [selecionados])
  const todosMarcados = filtrada.length > 0 && filtrada.every((l) => sel.has(l.id))

  const prazo = painel?.prazo ?? null
  const faltam = painel?.faltam ?? 0
  const pode = painel?.pode_editar === true
  const fonteUrl = painel?.catalogo.find((c) => c.fonte_url)?.fonte_url ?? null
  const vencidos = (painel?.catalogo ?? []).filter((c) => !c.valido && c.vigencia_fim).map((c) => c.codigo)
  const descricaoDe = (cod: string | null) => painel?.catalogo.find((c) => c.codigo === cod)?.descricao ?? ''

  function alternar(id: string) {
    setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  }
  function alternarTodos() {
    setSel((s) => {
      const n = new Set(s)
      if (todosMarcados) filtrada.forEach((l) => n.delete(l.id))
      else filtrada.forEach((l) => n.add(l.id))
      return n
    })
  }

  async function gravar(grupos: { codigo: string; ids: string[]; origem: 'manual' | 'sugestao_ponto' }[]) {
    setGravando(true); setErro(null); setMsg(null)
    let alterados = 0, jaEstavam = 0, ignorados = 0
    const partes: string[] = []
    for (const g of grupos) {
      const { data, error } = await supabase.rpc('fn_rh_funcionario_jornada_definir_lote', {
        p_company_id: empresa, p_ids: g.ids, p_tp: g.codigo, p_origem: g.origem,
      })
      const r = data as RespLote | null
      if (error || !r?.ok) {
        setErro(r?.mensagem || 'Não foi possível gravar o tipo de jornada. Verifique a conexão e tente de novo; nada foi alterado neste grupo.')
        break
      }
      alterados += r.alterados ?? 0; jaEstavam += r.ja_estavam ?? 0; ignorados += r.ignorados ?? 0
      if ((r.alterados ?? 0) > 0) partes.push(`${r.alterados} no tipo ${g.codigo}`)
    }
    setGravando(false)
    if (alterados > 0 || jaEstavam > 0) {
      setMsg(`ALTEROU ${alterados} funcionário(s)${partes.length ? ` (${partes.join(' · ')})` : ''}${jaEstavam ? ` · ${jaEstavam} já estavam nesse tipo` : ''}${ignorados ? ` · ${ignorados} fora do lote (terceirizado, inativo ou de outra empresa)` : ''}.`)
      setSel(new Set())
      await carregar()
      onAlterou?.()
    }
  }

  async function aplicarTipo() {
    if (!tipo || selecionados.length === 0) return
    const c = painel?.catalogo.find((x) => x.codigo === tipo)
    if (!c?.valido) { setErro(`O tipo ${tipo} não é aceito depois do prazo. Escolha um dos tipos válidos.`); return }
    if (!window.confirm(`Aplicar o tipo ${tipo} — ${c.descricao}\n\na ${selecionados.length} funcionário(s) selecionado(s)?\n\nFica registrado quem alterou, quando, o tipo anterior e o novo.`)) return
    await gravar([{ codigo: tipo, ids: selecionados.map((l) => l.id), origem: 'manual' }])
  }

  async function aceitarSugestoes() {
    if (comSugestaoSel.length === 0) return
    const porCodigo = new Map<string, string[]>()
    for (const l of comSugestaoSel) {
      const k = l.sugestao!.codigo
      porCodigo.set(k, [...(porCodigo.get(k) ?? []), l.id])
    }
    const resumo = [...porCodigo.entries()].map(([k, ids]) => `• tipo ${k}: ${ids.length} pessoa(s)`).join('\n')
    const semSug = selecionados.length - comSugestaoSel.length
    if (!window.confirm(`Aceitar a sugestão do ponto para ${comSugestaoSel.length} funcionário(s)?\n\n${resumo}${semSug ? `\n\n${semSug} selecionado(s) sem sugestão ficam como estão — defina manualmente.` : ''}\n\nFica registrado quem alterou, quando, o tipo anterior e o novo.`)) return
    await gravar([...porCodigo.entries()].map(([codigo, ids]) => ({ codigo, ids, origem: 'sugestao_ponto' as const })))
  }

  if (empresas.length === 0) return null

  const corContador = faltam === 0 ? VERDE : AMARELO
  const fundoContador = faltam === 0 ? VERDE_BG : AMARELO_BG

  return (
    <section style={card} data-testid="jornada-esocial-lote">
      {/* Topo: contador + abrir */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 260px', minWidth: 0 }}>
          <div style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', color: GOLD }}>
            Tipo de jornada (eSocial) · EC 141/2026
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
            <span data-testid="jornada-faltam" style={{ display: 'inline-block', padding: '4px 10px', borderRadius: 999, background: fundoContador, color: corContador, fontWeight: 700, fontSize: 'var(--ps-fs-sm)' }}>
              {carregando && !painel ? 'Calculando…' : faltam === 0
                ? 'Todos com tipo de jornada válido'
                : `Faltam ${faltam} funcionário(s)${prazo ? ` até ${fmtCurta(prazo)}` : ''}`}
            </span>
            <AjudaCampo chave={`${prefixoAjuda}.contador`} rota={rota} />
            {painel && painel.com_sugestao > 0 && faltam > 0 && (
              <span style={{ fontSize: 'var(--ps-fs-xs)', color: MUT }}>{painel.com_sugestao} com sugestão pelo ponto</span>
            )}
          </div>
          {painel && painel.terceirizados_fora > 0 && (
            <div style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, marginTop: 4 }}>
              {painel.terceirizados_fora} terceirizado(s) fora da conta — o tipo de jornada deles é informado pela empresa prestadora.
            </div>
          )}
        </div>
        {empresas.length > 1 && (
          <label style={lbl}>
            <span style={cap}>Empresa <AjudaCampo chave={`${prefixoAjuda}.empresa`} rota={rota} /></span>
            <select value={empresa} onChange={(e) => setEmpresa(e.target.value)} style={inp} aria-label="Empresa">
              {empresas.map((e) => <option key={e.id} value={e.id}>{e.nome}</option>)}
            </select>
          </label>
        )}
        <button onClick={() => setAberto((v) => !v)} style={btnOut} data-testid="jornada-abrir">
          {aberto ? 'Fechar' : faltam > 0 ? 'Definir em lote' : 'Ver tipos definidos'}
        </button>
      </div>

      {erro && <div role="alert" style={{ marginTop: 10, background: VERMELHO_BG, color: VERMELHO, padding: '9px 12px', borderRadius: 8, fontSize: 'var(--ps-fs-sm)' }}>{erro}</div>}
      {msg && <div role="status" style={{ marginTop: 10, background: VERDE_BG, color: VERDE, padding: '9px 12px', borderRadius: 8, fontSize: 'var(--ps-fs-sm)' }}>{msg}</div>}

      {aberto && painel && (
        <div style={{ marginTop: 14, display: 'grid', gap: 12 }}>
          {/* Filtros */}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <label style={{ ...lbl, flex: '1 1 150px' }}>
              <span style={cap}>Setor <AjudaCampo chave={`${prefixoAjuda}.filtro_setor`} rota={rota} /></span>
              <select value={fSetor} onChange={(e) => { setFSetor(e.target.value); setFCargo('') }} style={inp}>
                <option value="">Todos os setores</option>
                {setores.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
            <label style={{ ...lbl, flex: '1 1 150px' }}>
              <span style={cap}>Cargo <AjudaCampo chave={`${prefixoAjuda}.filtro_cargo`} rota={rota} /></span>
              <select value={fCargo} onChange={(e) => setFCargo(e.target.value)} style={inp}>
                <option value="">Todos os cargos</option>
                {cargos.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
            <label style={{ ...lbl, flex: '1 1 150px' }}>
              <span style={cap}>Escala (ponto) <AjudaCampo chave={`${prefixoAjuda}.filtro_escala`} rota={rota} /></span>
              <select value={fEscala} onChange={(e) => setFEscala(e.target.value)} style={inp}>
                <option value="">Todas as escalas</option>
                {escalas.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 'var(--ps-fs-sm)', color: ESP, minHeight: 36 }}>
              <input type="checkbox" checked={soFalta} onChange={(e) => setSoFalta(e.target.checked)} data-testid="jornada-so-falta" />
              Só quem falta
              <AjudaCampo chave={`${prefixoAjuda}.so_falta`} rota={rota} />
            </label>
          </div>

          {/* Barra de ação */}
          {pode ? (
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', background: FUNDO, border: `1px solid ${LINE}`, borderRadius: 10, padding: 10 }}>
              <label style={{ ...lbl, flex: '2 1 240px' }}>
                <span style={cap}>Tipo de jornada a aplicar <AjudaCampo chave={`${prefixoAjuda}.tipo`} rota={rota} /></span>
                <select value={tipo} onChange={(e) => setTipo(e.target.value)} style={inp} data-testid="jornada-tipo">
                  <option value="">Escolha o tipo…</option>
                  {painel.catalogo.map((c) => (
                    <option key={c.codigo} value={c.codigo} disabled={!c.valido}>
                      {c.codigo} — {c.descricao}{!c.valido ? ` (não aceito depois de ${fmtData(c.vigencia_fim)})` : ''}
                    </option>
                  ))}
                </select>
              </label>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <button onClick={() => void aplicarTipo()} disabled={gravando || !tipo || selecionados.length === 0} style={btnPri(gravando || !tipo || selecionados.length === 0)} data-testid="jornada-aplicar">
                  {gravando ? 'Gravando…' : `Aplicar aos ${selecionados.length} selecionado(s)`}
                </button>
                <AjudaCampo chave={`${prefixoAjuda}.aplicar`} rota={rota} />
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <button onClick={() => void aceitarSugestoes()} disabled={gravando || comSugestaoSel.length === 0} style={btnOutAt(gravando || comSugestaoSel.length === 0)} data-testid="jornada-aceitar-sugestoes">
                  Aceitar sugestões ({comSugestaoSel.length})
                </button>
                <AjudaCampo chave={`${prefixoAjuda}.aceitar_sugestoes`} rota={rota} />
              </span>
              {tipo && <div style={{ flexBasis: '100%', fontSize: 'var(--ps-fs-xs)', color: MUT }}>{descricaoDe(tipo)}</div>}
            </div>
          ) : (
            <div style={{ fontSize: 'var(--ps-fs-xs)', color: MUT }}>
              Só o perfil de RH, sócio, diretoria ou administrador aplica o tipo de jornada. Você vê a lista e as sugestões; peça a quem tem esse perfil para aplicar.
            </div>
          )}

          {/* Lista */}
          <div data-ajuda="selecionar" style={{ border: `1px solid ${LINE}`, borderRadius: 10, overflow: 'hidden' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', background: FUNDO, borderBottom: `1px solid ${LINE}`, flexWrap: 'wrap' }}>
              {pode && (
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: ESP }}>
                  <input type="checkbox" checked={todosMarcados} onChange={alternarTodos} aria-label="Marcar todos da lista" data-testid="jornada-marcar-todos" />
                  Marcar todos ({filtrada.length})
                  <AjudaCampo chave={`${prefixoAjuda}.selecionar`} rota={rota} />
                </label>
              )}
              <div style={{ flex: 1 }} />
              <span style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                Sugerido pelo ponto (últimos 60 dias) <AjudaCampo chave={`${prefixoAjuda}.sugestao`} rota={rota} />
              </span>
            </div>
            {filtrada.length === 0 ? (
              <div style={{ padding: '22px 14px', textAlign: 'center', display: 'grid', gap: 8, justifyItems: 'center' }}>
                <div style={{ fontWeight: 600, color: ESP, fontSize: 'var(--ps-fs-sm)' }}>
                  {soFalta && lista.some((l) => !l.falta) && !fSetor && !fCargo && !fEscala ? 'Ninguém faltando — todos com tipo de jornada válido.' : 'Ninguém com esses filtros.'}
                </div>
                {(fSetor || fCargo || fEscala || soFalta) && (
                  <button onClick={() => { setFSetor(''); setFCargo(''); setFEscala(''); setSoFalta(false) }} style={btnOut}>Ver todos os funcionários</button>
                )}
              </div>
            ) : (
              <div>
                {visiveis.map((l) => (
                  <div key={l.id} style={{ display: 'flex', gap: 10, padding: '10px 12px', borderTop: `1px solid ${LINE}`, alignItems: 'flex-start' }}>
                    {pode && (
                      <input type="checkbox" checked={sel.has(l.id)} onChange={() => alternar(l.id)} aria-label={`Selecionar ${l.nome}`} style={{ marginTop: 3, width: 18, height: 18, flexShrink: 0 }} />
                    )}
                    <div style={{ flex: 1, minWidth: 0, display: 'flex', flexWrap: 'wrap', gap: '4px 16px' }}>
                      <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                        <div style={{ fontWeight: 600, color: ESP, fontSize: 'var(--ps-fs-sm)' }}>{l.nome}</div>
                        <div style={{ fontSize: 'var(--ps-fs-xs)', color: MUT }}>
                          {[l.setor, l.cargo].filter(Boolean).join(' · ') || 'sem setor/cargo'}{l.escala ? ` · escala ${l.escala}` : ''}
                        </div>
                      </div>
                      <div style={{ flex: '0 1 170px', fontSize: 'var(--ps-fs-xs)' }}>
                        <div style={{ color: MUT }}>Atual</div>
                        {l.tp_jornada ? (
                          <span style={{ fontWeight: 700, color: l.tp_valido ? VERDE : VERMELHO }} title={l.tp_descricao ?? ''}>
                            {l.tp_jornada}{l.tp_valido ? '' : ' — não aceito depois do prazo'}
                          </span>
                        ) : (
                          <span style={{ fontWeight: 700, color: AMARELO }}>não definido</span>
                        )}
                      </div>
                      <div style={{ flex: '2 1 240px', fontSize: 'var(--ps-fs-xs)', minWidth: 0 }}>
                        <div style={{ color: MUT }}>Sugerido pelo ponto</div>
                        {l.sugestao ? (
                          <div>
                            <span style={{ fontWeight: 700, color: ESP }} title={descricaoDe(l.sugestao.codigo)}>{l.sugestao.codigo}</span>
                            <span style={{ color: ESP }}> — {l.sugestao.explicacao}</span>
                          </div>
                        ) : (
                          <div style={{ color: MUT }}>{(l.sem_sugestao ?? 'sem sugestão: defina manualmente').replace(/^sem sugestão: /, 'Sem sugestão: ')}</div>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
                {!mostrarTodos && filtrada.length > LIMITE_INICIAL && (
                  <div style={{ padding: 10, borderTop: `1px solid ${LINE}`, textAlign: 'center' }}>
                    <button onClick={() => setMostrarTodos(true)} style={btnOut}>Mostrar os {filtrada.length - LIMITE_INICIAL} restantes</button>
                  </div>
                )}
              </div>
            )}
          </div>

          <div style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, lineHeight: 1.5 }}>
            Tipos e prazo pelo catálogo do eSocial cadastrado no sistema{prazo && vencidos.length > 0 ? ` (código${vencidos.length > 1 ? 's' : ''} ${vencidos.join(', ')} aceito${vencidos.length > 1 ? 's' : ''} só até ${fmtData(prazo)})` : ''}.
            {fonteUrl && <> <a href={fonteUrl} target="_blank" rel="noreferrer" style={{ color: GOLD, fontWeight: 600 }}>Ver a norma</a>.</>}
            {' '}A sugestão lê as folgas semana a semana nas batidas; confira antes de aceitar.
          </div>
        </div>
      )}
      {aberto && !painel && carregando && <div style={{ marginTop: 12, color: MUT, fontSize: 'var(--ps-fs-sm)' }}>Carregando…</div>}
    </section>
  )
}

const card: CSSProperties = { background: SUP, border: `1px solid ${LINE}`, borderRadius: 12, padding: 16 }
const lbl: CSSProperties = { display: 'inline-flex', flexDirection: 'column', gap: 3, minWidth: 0 }
const cap: CSSProperties = { fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: MUT, textTransform: 'uppercase', letterSpacing: 0.6, display: 'inline-flex', alignItems: 'center', gap: 3 }
const inp: CSSProperties = { padding: '8px 10px', borderRadius: 8, border: `1px solid ${LINE}`, fontSize: 'var(--ps-fs-sm)', background: SUP, color: ESP, width: '100%', boxSizing: 'border-box', minHeight: 36 }
const btnOut: CSSProperties = { padding: '9px 14px', borderRadius: 8, border: `1px solid ${LINE}`, background: SUP, color: ESP, fontSize: 'var(--ps-fs-sm)', fontWeight: 600, cursor: 'pointer', minHeight: 36 }
const btnOutAt = (off: boolean): CSSProperties => ({ ...btnOut, borderColor: GOLD, color: ESP, opacity: off ? 0.5 : 1, cursor: off ? 'not-allowed' : 'pointer' })
const btnPri = (off: boolean): CSSProperties => ({ padding: '9px 16px', borderRadius: 8, border: 'none', background: ESP, color: SUP, fontSize: 'var(--ps-fs-sm)', fontWeight: 700, cursor: off ? 'not-allowed' : 'pointer', opacity: off ? 0.5 : 1, minHeight: 36 })
