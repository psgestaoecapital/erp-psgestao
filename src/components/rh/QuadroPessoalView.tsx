'use client'
// Quadro de pessoal (CEO 11/11, Frioeste) — cadastra o quadro (pessoa por CPF, cargo, setor, supervisor, salário)
// e mostra o custo da folha POR CARGO / SETOR / SUPERVISOR, base do custo/hora do cargo (regra do CEO).
// LGPD: salário/custo/CPF só para RH/diretoria/admin (flag pode_custo que vem do backend); grupo < 3 pessoas agrega.
// Casa com o padrão das telas industriais (mao-obra / produtividade): paleta plana, useCompanyIds, RPC {ok,erro}, RD-95.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { Lock } from 'lucide-react'
import { JornadaEsocialLote } from '@/components/rh/JornadaEsocialLote'
import { AvisoPontoEC141 } from '@/components/ponto/AvisoPontoEC141'

const ROTA = '/dashboard/industrial/rh/quadro'
const ESP = 'var(--ps-estrutura)', BG = 'var(--ps-fundo)', GOLD = 'var(--ps-destaque)', LINE = 'var(--ps-borda)', MUT = 'color-mix(in srgb, var(--ps-estrutura) 55%, transparent)'
const GREEN = 'color-mix(in srgb, var(--ps-verde) 55%, var(--ps-estrutura))', GREENBG = 'color-mix(in srgb, var(--ps-verde) 14%, var(--ps-superficie))', RED = 'var(--ps-vermelho)', REDBG = 'color-mix(in srgb, var(--ps-vermelho) 12%, var(--ps-superficie))'

const brl = (n: number | null | undefined) => n == null ? '—' : n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const num = (n: number | null | undefined) => n == null ? '—' : n.toLocaleString('pt-BR')
const fmtComp = (d: string | null) => { if (!d) return '—'; const [y, m] = d.slice(0, 7).split('-'); return `${m}/${y}` }

type Pessoa = {
  cpf: string; matricula: string | null; nome: string | null; funcao: string | null
  cargo_id: string | null; cargo: string | null; setor_id: string | null; setor: string | null
  supervisor: string | null; salario: number | null; custo_mensal: number | null; custo_hora: number | null; origem: string
}
type Quadro = { ok: boolean; erro?: string; pode_custo?: boolean; competencia?: string; pessoas?: Pessoa[] }
type Opcao = { id: string; nome: string }
type Grupo = { grupo: string; pessoas: number; custo_total: number; custo_medio: number; custo_hora_medio: number }
type CustoPor = { ok: boolean; pode_detalhe?: boolean; horas_mes?: number; grupos?: Grupo[] }
type Param = { encargos_pct: number; horas_mes: number; fonte_custo: string; competencia_ref: string | null }
type Aba = 'quadro' | 'cargo' | 'setor' | 'supervisor'
type Jornada = {
  id: string | null; cpf: string | null; matricula: string | null
  escala_nome: string | null; tipo_escala: string | null
  horas_semana: number | null; horas_mes: number | null
  hora_entrada: string | null; hora_saida: string | null; intervalo_min: number | null
  vigencia_inicio: string | null; vigencia_fim: string | null
  fonte: string | null; sincronizado_em: string | null
}
// A jornada casa com a pessoa por CPF ou por matrícula. O CPF pode vir MASCARADO
// (123*****45) quando o usuário não tem permissão de custo — nesse caso o "c:" nunca
// bateria com a jornada (que traz o CPF real), então a matrícula (nunca mascarada) é a
// chave confiável. Indexamos a jornada por TODAS as chaves e procuramos por matrícula primeiro.
const chavesJornada = (cpf?: string | null, mat?: string | null): string[] => {
  const ks: string[] = []
  const m = (mat && mat.trim()) ? `m:${mat.trim().toLowerCase()}` : ''
  const c = (cpf && cpf.trim() && !cpf.includes('*')) ? `c:${cpf.trim().toLowerCase()}` : ''
  if (m) ks.push(m)
  if (c) ks.push(c)
  return ks
}
const acharJornada = (map: Record<string, Jornada>, cpf?: string | null, mat?: string | null): Jornada | null => {
  for (const k of chavesJornada(cpf, mat)) if (map[k]) return map[k]
  return null
}
const hhmm = (t: string | null | undefined) => (t ? t.slice(0, 5) : '')

const inp: React.CSSProperties = { padding: '7px 9px', fontSize: 'var(--ps-fs-sm)', border: `1px solid ${LINE}`, borderRadius: 7, background: 'var(--ps-superficie)', color: ESP, width: '100%', boxSizing: 'border-box' }
const th: React.CSSProperties = { padding: '9px 10px', textAlign: 'left', fontSize: 'var(--ps-fs-xs)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: MUT, whiteSpace: 'nowrap' }
const td: React.CSSProperties = { padding: '7px 10px', fontSize: 'var(--ps-fs-sm)', color: ESP, borderTop: `0.5px solid ${LINE}`, verticalAlign: 'middle' }
const card: React.CSSProperties = { background: 'var(--ps-superficie)', border: `0.5px solid ${LINE}`, borderRadius: 12, padding: 16 }
const btnGold: React.CSSProperties = { padding: '9px 16px', borderRadius: 8, border: 'none', background: GOLD, color: 'var(--ps-superficie)', fontSize: 'var(--ps-fs-sm)', fontWeight: 700, cursor: 'pointer' }
const btnOut: React.CSSProperties = { padding: '8px 14px', borderRadius: 8, border: `1px solid ${LINE}`, background: 'var(--ps-superficie)', color: ESP, fontSize: 'var(--ps-fs-xs)', fontWeight: 600, cursor: 'pointer' }

export function QuadroPessoalView() {
  const { selInfo, sel } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && sel ? sel : null

  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [quadro, setQuadro] = useState<Quadro | null>(null)
  const [competencias, setCompetencias] = useState<string[]>([])
  const [competencia, setCompetencia] = useState<string>('')
  const [param, setParam] = useState<Param>({ encargos_pct: 38.35, horas_mes: 220, fonte_custo: 'folha_total', competencia_ref: null })
  const [cargos, setCargos] = useState<Opcao[]>([])
  const [setores, setSetores] = useState<Opcao[]>([])
  const [busca, setBusca] = useState('')
  const [pagina, setPagina] = useState(1)
  const [aba, setAba] = useState<Aba>('quadro')
  const [custoPor, setCustoPor] = useState<CustoPor | null>(null)
  const [loteAberto, setLoteAberto] = useState(false)
  const [jornadas, setJornadas] = useState<Record<string, Jornada>>({})
  const [jornadaEdit, setJornadaEdit] = useState<Pessoa | null>(null)
  const reqSeq = useRef(0) // descarta resposta obsoleta: load antigo não sobrescreve a competência atual (seletor × grade)

  const flash = (m: string) => { setMsg(m); setErro(null); window.setTimeout(() => setMsg(null), 3500) }
  const flashErr = (m: string) => { setErro(m); window.setTimeout(() => setErro(null), 6000) }

  const carregar = useCallback(async () => {
    if (!empresa) { setLoading(false); return }
    const seq = ++reqSeq.current
    setLoading(true); setErro(null)
    const [q, comps, par, cg, st, jr] = await Promise.all([
      supabase.rpc('fn_rh_quadro_pessoas', { p_company_id: empresa, p_competencia: competencia || null }),
      supabase.rpc('fn_folha_competencias_resumo', { p_company_id: empresa }), // agregado no banco (sem corte de 1.000 linhas)
      supabase.from('rh_parametro_custo').select('encargos_pct, horas_mes, fonte_custo, competencia_ref').eq('company_id', empresa).maybeSingle(),
      supabase.from('prod_cargo').select('id, nome').eq('company_id', empresa).eq('ativo', true).order('nome'),
      supabase.from('prod_setor').select('id, nome').eq('company_id', empresa).eq('ativo', true).order('nome'),
      supabase.rpc('fn_ind_ponto_jornada_listar', { p_company_id: empresa }),
    ])
    if (seq !== reqSeq.current) return // resposta obsoleta: descarta — seletor e grade ficam na MESMA competência
    if (q.error) { setErro(q.error.message); setLoading(false); return }
    const r = q.data as Quadro
    if (r && !r.ok) { setErro(r.erro === 'sem_acesso' ? 'Sem acesso a esta empresa.' : 'Falha ao carregar o quadro.'); setLoading(false); return }
    setQuadro(r)
    const cs = [...new Set(((comps.data ?? []) as { competencia: string }[]).map((x) => x.competencia))].sort().reverse()
    setCompetencias(cs)
    if (!competencia && r?.competencia) setCompetencia(r.competencia)
    if (par.data) setParam(par.data as Param)
    setCargos((cg.data ?? []) as Opcao[])
    setSetores((st.data ?? []) as Opcao[])
    const jrr = jr.data as { ok?: boolean; jornadas?: Jornada[] } | null
    const jmap: Record<string, Jornada> = {}
    for (const j of (jrr?.jornadas ?? [])) {
      for (const k of chavesJornada(j.cpf, j.matricula)) jmap[k] = j
    }
    setJornadas(jmap)
    setLoading(false)
  }, [empresa, competencia])
  useEffect(() => { void carregar() }, [carregar])

  const carregarAba = useCallback(async (a: Aba) => {
    if (!empresa || a === 'quadro') return
    const { data, error } = await supabase.rpc('fn_rh_custo_por', { p_company_id: empresa, p_agrupar: a, p_competencia: competencia || null })
    if (error) { flashErr(error.message); return }
    setCustoPor(data as CustoPor)
  }, [empresa, competencia])
  useEffect(() => { if (aba !== 'quadro') void carregarAba(aba) }, [aba, carregarAba])

  const pode = quadro?.pode_custo === true
  const pessoasFiltradas = useMemo(() => {
    const t = busca.trim().toLowerCase()
    const list = quadro?.pessoas ?? []
    if (!t) return list
    return list.filter((p) => (p.nome ?? '').toLowerCase().includes(t) || (p.cpf ?? '').includes(t.replace(/\D/g, '')) || (p.funcao ?? '').toLowerCase().includes(t))
  }, [quadro, busca])
  const POR_PAGINA = 50
  const totalPaginas = Math.max(1, Math.ceil(pessoasFiltradas.length / POR_PAGINA))
  // Mantém a página dentro do intervalo quando a busca/competência encolhe a lista.
  useEffect(() => { setPagina(1) }, [busca, competencia])
  const paginaAtual = Math.min(pagina, totalPaginas)
  const pessoasPagina = useMemo(
    () => pessoasFiltradas.slice((paginaAtual - 1) * POR_PAGINA, paginaAtual * POR_PAGINA),
    [pessoasFiltradas, paginaAtual],
  )

  async function salvarParam() {
    if (!empresa) return
    const { data, error } = await supabase.rpc('fn_rh_parametro_custo_salvar', { p_company_id: empresa, p_dados: param })
    if (error || (data as { ok?: boolean })?.ok === false) { flashErr(error?.message || 'Sem permissão para alterar os parâmetros (só RH/diretoria/admin).'); return }
    flash('Parâmetros salvos.'); void carregar()
  }

  async function salvarPessoa(cpf: string, patch: Record<string, string>) {
    if (!empresa) return
    const { data, error } = await supabase.rpc('fn_rh_pessoa_complemento_salvar', { p_company_id: empresa, p_cpf: cpf, p_dados: patch })
    const r = data as { ok?: boolean; erro?: string }
    if (error || r?.ok === false) {
      const map: Record<string, string> = { sem_permissao_rh: 'Só RH/diretoria/admin editam o quadro.', cpf_invalido: 'CPF inválido.', sem_acesso: 'Sem acesso.' }
      flashErr(error?.message || map[r?.erro ?? ''] || 'Não consegui salvar.'); return
    }
    flash('Salvo.'); void carregar()
  }

  async function removerPessoa(p: Pessoa) {
    if (!empresa) return
    const quem = p.nome || p.cpf || (p.matricula ? `mat. ${p.matricula}` : 'esta pessoa')
    if (!window.confirm(`Remover ${quem} do quadro desta competência? O ponto e a folha não são afetados; fica registrado quem removeu e quando.`)) return
    const { data, error } = await supabase.rpc('fn_rh_pessoa_complemento_excluir', { p_company_id: empresa, p_cpf: p.cpf || null, p_matricula: p.matricula || null })
    const r = data as { ok?: boolean; erro?: string }
    if (error || r?.ok === false) {
      const map: Record<string, string> = { sem_permissao_rh: 'Só RH/diretoria/admin alteram o quadro.', sem_acesso: 'Sem acesso.', nao_encontrado: 'Essa pessoa não tem complemento lançado para remover.' }
      flashErr(error?.message || map[r?.erro ?? ''] || 'Não consegui remover.'); return
    }
    flash('Removido do quadro.'); void carregar()
  }

  async function salvarJornada(payload: Record<string, unknown>) {
    if (!empresa) return false
    const { data, error } = await supabase.rpc('fn_ind_ponto_jornada_salvar', { p_company_id: empresa, ...payload, p_fonte: 'manual' })
    const r = data as { ok?: boolean; erro?: string }
    if (error || r?.ok === false) { flashErr(error?.message || r?.erro || 'Não consegui salvar a jornada.'); return false }
    flash('Jornada salva.'); void carregar(); return true
  }

  if (!empresa) return <Casca><div style={card}>Selecione uma empresa específica para ver o quadro de pessoal.</div></Casca>
  if (loading) return <Casca><div style={{ ...card, color: MUT }}>Carregando…</div></Casca>

  return (
    <Casca>
      {/* RD-107 (Portaria MTE 2.041/2026, vig. 16/12): aqui se edita a jornada/escala; o sistema
          ainda não aplica as regras novas (42h média, 2 repousos, 12x36, banco de horas) no cálculo.
          Aviso visível para o cliente conferir com o RH/contador — nunca em silêncio. */}
      <AvisoPontoEC141 />
      {msg && <div style={{ background: GREENBG, color: GREEN, padding: '9px 13px', borderRadius: 8, fontSize: 'var(--ps-fs-sm)' }}>{msg}</div>}
      {erro && <div style={{ background: REDBG, color: RED, padding: '9px 13px', borderRadius: 8, fontSize: 'var(--ps-fs-sm)' }}>{erro}</div>}

      {/* Parâmetros de custo */}
      <div style={card}>
        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <label style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, minWidth: 140, flex: '1 1 150px' }}>
            Competência <AjudaCampo chave="rh.quadro.competencia" rota={ROTA} />
            <select style={inp} value={competencia} onChange={(e) => setCompetencia(e.target.value)}>
              {competencias.length === 0 && <option value="">— sem folha —</option>}
              {competencias.map((c) => <option key={c} value={c}>{fmtComp(c)}</option>)}
            </select>
          </label>
          <label style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, flex: '1 1 110px' }}>
            Encargos (%) <AjudaCampo chave="rh.quadro.encargos" rota={ROTA} />
            <input style={inp} inputMode="decimal" value={String(param.encargos_pct)} onChange={(e) => setParam({ ...param, encargos_pct: Number(e.target.value.replace(',', '.')) || 0 })} />
          </label>
          <label style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, flex: '1 1 100px' }}>
            Horas/mês <AjudaCampo chave="rh.quadro.horas_mes" rota={ROTA} />
            <input style={inp} inputMode="numeric" value={String(param.horas_mes)} onChange={(e) => setParam({ ...param, horas_mes: Number(e.target.value.replace(',', '.')) || 0 })} />
          </label>
          <label style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, flex: '1 1 170px' }}>
            Fonte do custo <AjudaCampo chave="rh.quadro.fonte_custo" rota={ROTA} />
            <select style={inp} value={param.fonte_custo} onChange={(e) => setParam({ ...param, fonte_custo: e.target.value })}>
              <option value="folha_total">Folha (total com encargos)</option>
              <option value="salario_mais_encargos">Salário + encargos</option>
            </select>
          </label>
          {pode && <button style={btnGold} onClick={() => void salvarParam()}>Salvar parâmetros</button>}
        </div>
        {!pode && <div style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, marginTop: 10, display: 'flex', alignItems: 'center', gap: 6 }}><Lock size={13} aria-hidden style={{ flexShrink: 0 }} />Salário, custo e CPF ocultos — visíveis só para o perfil de RH, diretoria ou admin (LGPD).</div>}
      </div>

      {/* RD-107 · EC 141/2026: tipo de jornada (eSocial) em lote + sugestão pelo ponto — mesmo componente da lista do EHS */}
      {aba === 'quadro' && (
        <JornadaEsocialLote empresas={[{ id: empresa, nome: selInfo.nome || 'Empresa' }]} rota={ROTA} prefixoAjuda="rh.quadro.jornada_lote" />
      )}

      {/* Abas */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {([['quadro', 'Quadro'], ['cargo', 'Por cargo'], ['setor', 'Por setor'], ['supervisor', 'Por supervisor']] as [Aba, string][]).map(([k, label]) => (
          <button key={k} onClick={() => setAba(k)} style={{ ...btnOut, background: aba === k ? 'color-mix(in srgb, var(--ps-destaque) 14%, var(--ps-superficie))' : 'var(--ps-superficie)', borderColor: aba === k ? GOLD : LINE, fontWeight: aba === k ? 700 : 600 }}>
            {label}{k !== 'quadro' && <AjudaCampo chave={`rh.quadro.aba_${k}`} rota={ROTA} />}
          </button>
        ))}
      </div>

      {aba === 'quadro' ? (
        <div style={card}>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
            <input style={{ ...inp, maxWidth: 280 }} placeholder="Buscar por nome, CPF ou função…" value={busca} onChange={(e) => setBusca(e.target.value)} />
            <AjudaCampo chave="rh.quadro.cpf" rota={ROTA} />
            <span style={{ fontSize: 'var(--ps-fs-xs)', color: MUT }}>{pessoasFiltradas.length} pessoa(s) · competência {fmtComp(quadro?.competencia ?? null)}</span>
            <div style={{ flex: 1 }} />
            {pode && <button style={btnOut} onClick={() => setLoteAberto(true)}>Colar da planilha <AjudaCampo chave="rh.quadro.colar" rota={ROTA} /></button>}
            <Link href="/dashboard/produtividade" style={{ ...btnOut, textDecoration: 'none' }}>Ligar funções aos cargos <AjudaCampo chave="rh.quadro.ligar_cargos" rota={ROTA} /></Link>
          </div>
          <div style={{ overflowX: 'auto', border: `0.5px solid ${LINE}`, borderRadius: 10 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 1040 }}>
              <thead style={{ background: BG }}>
                <tr>
                  <th style={th}>Nome</th>
                  <th style={th}>CPF <AjudaCampo chave="rh.quadro.cpf" rota={ROTA} /></th>
                  <th style={th}>Função (ponto)</th>
                  <th style={th}>Cargo <AjudaCampo chave="rh.quadro.cargo" rota={ROTA} /></th>
                  <th style={th}>Setor <AjudaCampo chave="rh.quadro.setor" rota={ROTA} /></th>
                  <th style={th}>Supervisor <AjudaCampo chave="rh.quadro.supervisor" rota={ROTA} /></th>
                  <th style={th}>Escala <AjudaCampo chave="rh.quadro.escala" rota={ROTA} /></th>
                  <th style={th}>Carga horária <AjudaCampo chave="rh.quadro.carga_horaria" rota={ROTA} /></th>
                  <th style={th}>Salário <AjudaCampo chave="rh.quadro.salario" rota={ROTA} /></th>
                  <th style={{ ...th, textAlign: 'right' }}>Custo mês <AjudaCampo chave="rh.quadro.custo_mensal" rota={ROTA} /></th>
                  <th style={{ ...th, textAlign: 'right' }}>R$/h <AjudaCampo chave="rh.quadro.custo_hora" rota={ROTA} /></th>
                  {pode && <th style={{ ...th, textAlign: 'right' }}>Ações <AjudaCampo chave="rh.quadro.remover" rota={ROTA} /></th>}
                </tr>
              </thead>
              <tbody>
                {pessoasPagina.map((p) => (
                  <LinhaPessoa key={p.cpf || p.matricula || (p.nome ?? '')} p={p} pode={pode} cargos={cargos} setores={setores} onSalvar={salvarPessoa} onRemover={removerPessoa}
                    jornada={acharJornada(jornadas, p.cpf, p.matricula)} onEditarJornada={() => setJornadaEdit(p)} />
                ))}
                {pessoasFiltradas.length === 0 && <tr><td style={{ ...td, color: MUT }} colSpan={pode ? 12 : 11}>Nenhuma pessoa nesta competência.</td></tr>}
              </tbody>
            </table>
          </div>
          {totalPaginas > 1 && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 12, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 'var(--ps-fs-xs)', color: MUT }}>
                {(paginaAtual - 1) * POR_PAGINA + 1}–{Math.min(paginaAtual * POR_PAGINA, pessoasFiltradas.length)} de {pessoasFiltradas.length}
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button style={{ ...btnOut, opacity: paginaAtual <= 1 ? 0.5 : 1, cursor: paginaAtual <= 1 ? 'default' : 'pointer' }} disabled={paginaAtual <= 1} onClick={() => setPagina((n) => Math.max(1, n - 1))}>Anterior</button>
                <span style={{ fontSize: 'var(--ps-fs-xs)', color: ESP, fontWeight: 600 }}>Página {paginaAtual} de {totalPaginas}</span>
                <button style={{ ...btnOut, opacity: paginaAtual >= totalPaginas ? 0.5 : 1, cursor: paginaAtual >= totalPaginas ? 'default' : 'pointer' }} disabled={paginaAtual >= totalPaginas} onClick={() => setPagina((n) => Math.min(totalPaginas, n + 1))}>Próxima</button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div style={card}>
          {!custoPor?.pode_detalhe && <div style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}><Lock size={13} aria-hidden style={{ flexShrink: 0 }} />Grupos com menos de 3 pessoas aparecem somados em “Apoio (menos de 3 pessoas)” (LGPD).</div>}
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 520 }}>
              <thead style={{ background: BG }}>
                <tr>
                  <th style={th}>{aba === 'cargo' ? 'Cargo' : aba === 'setor' ? 'Setor' : 'Supervisor'}</th>
                  <th style={{ ...th, textAlign: 'right' }}>Pessoas</th>
                  <th style={{ ...th, textAlign: 'right' }}>Custo total</th>
                  <th style={{ ...th, textAlign: 'right' }}>Custo médio</th>
                  <th style={{ ...th, textAlign: 'right' }}>R$/h médio</th>
                </tr>
              </thead>
              <tbody>
                {(custoPor?.grupos ?? []).map((g) => (
                  <tr key={g.grupo}>
                    <td style={{ ...td, fontWeight: 600 }}>{g.grupo}</td>
                    <td style={{ ...td, textAlign: 'right' }}>{num(g.pessoas)}</td>
                    <td style={{ ...td, textAlign: 'right' }}>{brl(g.custo_total)}</td>
                    <td style={{ ...td, textAlign: 'right' }}>{brl(g.custo_medio)}</td>
                    <td style={{ ...td, textAlign: 'right', fontWeight: 700, color: GOLD }}>{brl(g.custo_hora_medio)}</td>
                  </tr>
                ))}
                {(custoPor?.grupos ?? []).length === 0 && <tr><td style={{ ...td, color: MUT }} colSpan={5}>Sem dados para esta competência.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {loteAberto && empresa && <LoteModal empresa={empresa} onClose={() => setLoteAberto(false)} onGravou={() => { setLoteAberto(false); flash('Lote gravado.'); void carregar() }} />}
      {jornadaEdit && <JornadaModal pessoa={jornadaEdit} jornada={acharJornada(jornadas, jornadaEdit.cpf, jornadaEdit.matricula)} onClose={() => setJornadaEdit(null)} onSalvar={salvarJornada} />}
    </Casca>
  )
}

function LinhaPessoa({ p, pode, cargos, setores, onSalvar, onRemover, jornada, onEditarJornada }: { p: Pessoa; pode: boolean; cargos: Opcao[]; setores: Opcao[]; onSalvar: (cpf: string, patch: Record<string, string>) => void; onRemover: (p: Pessoa) => void; jornada: Jornada | null; onEditarJornada: () => void }) {
  const [cargo, setCargo] = useState(p.cargo_id ?? '')
  const [setor, setSetor] = useState(p.setor_id ?? '')
  const [sup, setSup] = useState(p.supervisor ?? '')
  const [sal, setSal] = useState(p.salario != null ? String(p.salario) : '')
  const mudou = cargo !== (p.cargo_id ?? '') || setor !== (p.setor_id ?? '') || sup !== (p.supervisor ?? '') || sal !== (p.salario != null ? String(p.salario) : '')
  // Só há o que remover quando a pessoa tem complemento lançado (cargo/setor/supervisor/salário).
  const temComplemento = !!(p.cargo_id || p.setor_id || p.supervisor || p.salario != null)
  return (
    // data-ajuda: os campos editáveis da linha são documentados pelo "?" de cada coluna no cabeçalho (RD-95).
    <tr data-ajuda="rh.quadro.cargo">
      <td style={{ ...td, fontWeight: 600 }}>{p.nome ?? '—'}{p.origem !== 'ponto_folha' && <span style={{ fontSize: 'var(--ps-fs-xs)', color: GOLD, marginLeft: 6 }}>{p.origem === 'so_folha' ? 'só folha' : 'só ponto'}</span>}</td>
      <td style={{ ...td, fontFamily: 'ui-monospace, monospace', color: MUT }}>{p.cpf || (p.matricula ? `mat. ${p.matricula}` : '—')}</td>
      <td style={{ ...td, color: MUT }}>{p.funcao ?? '—'}</td>
      <td style={td}>
        {pode ? (
          <select style={{ ...inp, minWidth: 140 }} value={cargo} onChange={(e) => setCargo(e.target.value)}>
            <option value="">—</option>
            {cargos.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        ) : (p.cargo ?? '—')}
      </td>
      <td style={td}>
        {pode ? (
          <select style={{ ...inp, minWidth: 130 }} value={setor} onChange={(e) => setSetor(e.target.value)}>
            <option value="">—</option>
            {setores.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
          </select>
        ) : (p.setor ?? '—')}
      </td>
      <td style={td}>{pode ? <input style={{ ...inp, minWidth: 120 }} value={sup} onChange={(e) => setSup(e.target.value)} /> : (p.supervisor ?? '—')}</td>
      <td style={td}>
        {jornada?.escala_nome || jornada?.tipo_escala ? (
          <span>{jornada.escala_nome || jornada.tipo_escala}
            {jornada.escala_nome && jornada.tipo_escala && <span style={{ color: MUT }}> · {jornada.tipo_escala}</span>}
            {jornada.fonte === 'sync' && <span title={`sincronizado do ponto${jornada.sincronizado_em ? ' em ' + new Date(jornada.sincronizado_em).toLocaleDateString('pt-BR') : ''}`} style={{ fontSize: 'var(--ps-fs-xs)', color: GREEN, marginLeft: 6 }}>do ponto</span>}
          </span>
        ) : <span style={{ color: MUT }}>Sem jornada{pode ? ' — defina ao lado' : ''}</span>}
      </td>
      <td style={td}>
        <span style={{ whiteSpace: 'nowrap' }}>
          {jornada?.horas_semana != null ? `${num(jornada.horas_semana)}h/sem` : jornada?.horas_mes != null ? `${num(jornada.horas_mes)}h/mês` : <span style={{ color: MUT }}>—</span>}
          {(jornada?.hora_entrada || jornada?.hora_saida) && <span style={{ color: MUT, fontSize: 'var(--ps-fs-xs)', display: 'block' }}>{hhmm(jornada.hora_entrada)}–{hhmm(jornada.hora_saida)}</span>}
        </span>
        {pode && <button style={{ ...btnOut, padding: '3px 8px', fontSize: 'var(--ps-fs-xs)', marginLeft: 6 }} onClick={onEditarJornada}>{jornada ? 'Editar' : 'Definir'}</button>}
      </td>
      <td style={td}>{pode ? <input style={{ ...inp, minWidth: 90 }} inputMode="decimal" value={sal} onChange={(e) => setSal(e.target.value)} /> : brl(p.salario)}</td>
      <td style={{ ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{pode ? brl(p.custo_mensal) : <Lock size={13} aria-label="Restrito (LGPD)" style={{ color: MUT }} />}</td>
      <td style={{ ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: GOLD, fontWeight: 700 }}>
        {pode ? brl(p.custo_hora) : <Lock size={13} aria-label="Restrito (LGPD)" style={{ color: MUT }} />}
        {pode && mudou && <button style={{ ...btnGold, padding: '4px 8px', fontSize: 'var(--ps-fs-xs)', marginLeft: 6 }} onClick={() => onSalvar(p.cpf ?? '', { cargo_id: cargo, setor_id: setor, supervisor_nome: sup, salario_base: sal, matricula: p.matricula ?? '' })}>Salvar</button>}
      </td>
      {pode && (
        <td style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap' }}>
          <Link href="/dashboard/industrial/rh/pessoas" title="Cadastro de pessoas com custo completo — criar ou editar a ficha de custo" data-testid="rh-quadro-ficha-custo" style={{ ...btnOut, padding: '3px 8px', fontSize: 'var(--ps-fs-xs)', marginRight: 6, textDecoration: 'none' }}>Ficha de custo</Link>
          {temComplemento ? (
            <button data-testid="rh-quadro-remover" style={{ padding: '4px 10px', borderRadius: 7, border: `1px solid ${LINE}`, background: 'var(--ps-superficie)', color: RED, fontSize: 'var(--ps-fs-xs)', fontWeight: 600, cursor: 'pointer' }} onClick={() => onRemover(p)}>Remover</button>
          ) : <span style={{ fontSize: 'var(--ps-fs-xs)', color: MUT }}>—</span>}
        </td>
      )}
    </tr>
  )
}

function LoteModal({ empresa, onClose, onGravou }: { empresa: string; onClose: () => void; onGravou: () => void }) {
  const [texto, setTexto] = useState('')
  const [busy, setBusy] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [rej, setRej] = useState<{ linha: unknown; motivo: string }[] | null>(null)

  async function gravar() {
    setBusy(true); setErro(null)
    const linhas = texto.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
      const [cpf, cargo, setor, supervisor, salario] = l.split(';').map((x) => (x ?? '').trim())
      return { cpf, cargo_nome: cargo, setor_nome: setor, supervisor_nome: supervisor, salario_base: salario }
    })
    const { data, error } = await supabase.rpc('fn_rh_pessoa_complemento_lote', { p_company_id: empresa, p_linhas: linhas })
    setBusy(false)
    const r = data as { ok?: boolean; erro?: string; gravadas?: number; rejeitadas?: { linha: unknown; motivo: string }[] }
    if (error || r?.ok === false) { setErro(error?.message || (r?.erro === 'sem_permissao_rh' ? 'Só RH/diretoria/admin.' : 'Falha ao gravar.')); return }
    if ((r?.rejeitadas ?? []).length > 0) { setRej(r!.rejeitadas!); setErro(`${r!.gravadas} gravada(s); ${r!.rejeitadas!.length} rejeitada(s) — veja abaixo.`); return }
    onGravou()
  }

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'color-mix(in srgb, var(--ps-estrutura) 50%, transparent)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, zIndex: 1000 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: 'var(--ps-superficie)', borderRadius: 14, width: '100%', maxWidth: 560, padding: 20, maxHeight: '92vh', overflowY: 'auto' }}>
        <div style={{ fontSize: 'var(--ps-fs-base)', fontWeight: 800, color: ESP }}>Colar da planilha</div>
        <label style={{ display: 'block' }}>
          <span style={{ display: 'block', fontSize: 'var(--ps-fs-xs)', color: MUT, margin: '4px 0 10px' }}>
            Uma pessoa por linha, colunas separadas por <code>;</code> na ordem: <b>CPF;cargo;setor;supervisor;salário</b>. O nome vem do ponto. <AjudaCampo chave="rh.quadro.colar" rota={ROTA} />
          </span>
          <textarea data-testid="rh-colar-texto" value={texto} onChange={(e) => { setTexto(e.target.value); setRej(null) }} rows={8}
            placeholder={'12345678900;Eviscerador;Abate;João da Silva;2500'}
            style={{ ...inp, fontFamily: 'ui-monospace, monospace', fontSize: 'var(--ps-fs-xs)', resize: 'vertical' }} />
        </label>
        {erro && <div style={{ marginTop: 10, fontSize: 'var(--ps-fs-xs)', color: RED }}>{erro}</div>}
        {(rej ?? []).length > 0 && (
          <div style={{ marginTop: 8, maxHeight: 160, overflowY: 'auto', border: `1px solid ${LINE}`, borderRadius: 8 }}>
            {rej!.map((n, i) => <div key={i} style={{ padding: '6px 10px', fontSize: 'var(--ps-fs-xs)', borderTop: i ? `0.5px solid ${LINE}` : 'none' }}><b>{JSON.stringify(n.linha)}</b> — <span style={{ color: RED }}>{n.motivo}</span></div>)}
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, marginTop: 16, justifyContent: 'flex-end' }}>
          <button style={btnOut} onClick={onClose}>Cancelar</button>
          <button style={btnGold} onClick={() => void gravar()} disabled={busy}>{busy ? 'Gravando…' : 'Gravar'}</button>
        </div>
      </div>
    </div>
  )
}

function JornadaModal({ pessoa, jornada, onClose, onSalvar }: { pessoa: Pessoa; jornada: Jornada | null; onClose: () => void; onSalvar: (payload: Record<string, unknown>) => Promise<boolean> }) {
  const [f, setF] = useState({
    escala_nome: jornada?.escala_nome ?? '', tipo_escala: jornada?.tipo_escala ?? '',
    horas_semana: jornada?.horas_semana != null ? String(jornada.horas_semana) : '',
    horas_mes: jornada?.horas_mes != null ? String(jornada.horas_mes) : '',
    hora_entrada: hhmm(jornada?.hora_entrada), hora_saida: hhmm(jornada?.hora_saida),
    intervalo_min: jornada?.intervalo_min != null ? String(jornada.intervalo_min) : '',
    vigencia_inicio: jornada?.vigencia_inicio ?? '', vigencia_fim: jornada?.vigencia_fim ?? '',
  })
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f, v: string) => setF((o) => ({ ...o, [k]: v }))
  const nn = (s: string) => { const v = Number((s || '').replace(',', '.')); return s.trim() === '' || !isFinite(v) ? null : v }
  const tn = (s: string) => (s && s.trim() ? s : null)

  async function gravar() {
    setBusy(true)
    const ok = await onSalvar({
      p_cpf: pessoa.cpf || null, p_registration_number: pessoa.matricula || null,
      p_escala_nome: tn(f.escala_nome), p_tipo_escala: tn(f.tipo_escala),
      p_horas_semana: nn(f.horas_semana), p_horas_mes: nn(f.horas_mes),
      p_hora_entrada: tn(f.hora_entrada), p_hora_saida: tn(f.hora_saida), p_intervalo_min: nn(f.intervalo_min),
      p_vigencia_inicio: tn(f.vigencia_inicio), p_vigencia_fim: tn(f.vigencia_fim),
    })
    setBusy(false)
    if (ok) onClose()
  }
  const lbl: React.CSSProperties = { fontSize: 'var(--ps-fs-xs)', color: MUT, display: 'block' }

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'color-mix(in srgb, var(--ps-estrutura) 50%, transparent)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, zIndex: 1000 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: 'var(--ps-superficie)', borderRadius: 14, width: '100%', maxWidth: 520, padding: 20, maxHeight: '92vh', overflowY: 'auto' }}>
        <div style={{ fontSize: 'var(--ps-fs-base)', fontWeight: 800, color: ESP }}>Jornada e escala</div>
        <div style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, margin: '2px 0 14px' }}>{pessoa.nome ?? pessoa.cpf ?? pessoa.matricula ?? '—'} — carga horária e escala de trabalho. Quando vem do ponto é atualizada no sync; aqui o RH ajusta ou preenche quando não há integração.</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
          <label style={{ ...lbl, gridColumn: '1 / -1' }}>Escala (nome) <AjudaCampo chave="rh.quadro.escala" rota={ROTA} />
            <input style={inp} value={f.escala_nome} onChange={(e) => set('escala_nome', e.target.value)} placeholder="ex.: Comercial 44h" /></label>
          <label style={lbl}>Tipo de escala <AjudaCampo chave="rh.quadro.tipo_escala" rota={ROTA} />
            <input style={inp} list="jornada-tipos" value={f.tipo_escala} onChange={(e) => set('tipo_escala', e.target.value)} placeholder="ex.: 5x2" />
            <datalist id="jornada-tipos"><option value="5x2" /><option value="6x1" /><option value="12x36" /><option value="Administrativo" /><option value="Turno" /><option value="Parcial" /></datalist></label>
          <label style={lbl}>Horas/semana <AjudaCampo chave="rh.quadro.carga_horaria" rota={ROTA} />
            <input style={inp} inputMode="decimal" value={f.horas_semana} onChange={(e) => set('horas_semana', e.target.value)} placeholder="44" /></label>
          <label style={lbl}>Horas/mês <AjudaCampo chave="rh.quadro.carga_horaria" rota={ROTA} />
            <input style={inp} inputMode="decimal" value={f.horas_mes} onChange={(e) => set('horas_mes', e.target.value)} placeholder="220" /></label>
          <label style={lbl}>Entrada <AjudaCampo chave="rh.quadro.jornada_horario" rota={ROTA} />
            <input style={inp} type="time" value={f.hora_entrada} onChange={(e) => set('hora_entrada', e.target.value)} /></label>
          <label style={lbl}>Saída <AjudaCampo chave="rh.quadro.jornada_horario" rota={ROTA} />
            <input style={inp} type="time" value={f.hora_saida} onChange={(e) => set('hora_saida', e.target.value)} /></label>
          <label style={lbl}>Intervalo (min) <AjudaCampo chave="rh.quadro.jornada_horario" rota={ROTA} />
            <input style={inp} inputMode="numeric" value={f.intervalo_min} onChange={(e) => set('intervalo_min', e.target.value)} placeholder="60" /></label>
          <label style={lbl}>Vigência início <AjudaCampo chave="rh.quadro.jornada_vigencia" rota={ROTA} />
            <input style={inp} type="date" value={f.vigencia_inicio} onChange={(e) => set('vigencia_inicio', e.target.value)} /></label>
          <label style={lbl}>Vigência fim <AjudaCampo chave="rh.quadro.jornada_vigencia" rota={ROTA} />
            <input style={inp} type="date" value={f.vigencia_fim} onChange={(e) => set('vigencia_fim', e.target.value)} /></label>
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 18, justifyContent: 'flex-end' }}>
          <button style={btnOut} onClick={onClose}>Cancelar</button>
          <button style={btnGold} onClick={() => void gravar()} disabled={busy}>{busy ? 'Salvando…' : 'Salvar jornada'}</button>
        </div>
      </div>
    </div>
  )
}

function Casca({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ background: BG, minHeight: '100vh', padding: '24px clamp(14px, 4vw, 40px)', fontFamily: 'var(--ps-font-body, "Plus Jakarta Sans"), system-ui, sans-serif' }}>
      <div style={{ maxWidth: 1180, margin: '0 auto', display: 'grid', gap: 14 }}>
        <header>
          <p style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', color: GOLD, margin: 0 }}>Indústria · Recursos Humanos</p>
          <h1 style={{ fontFamily: 'var(--ps-font-title, "Plus Jakarta Sans"), system-ui, sans-serif', fontSize: 'var(--ps-fs-xl)', fontWeight: 400, color: ESP, margin: '4px 0 0' }}>Quadro de pessoal</h1>
          <p style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, margin: '6px 0 0', lineHeight: 1.5 }}>Pessoa por CPF, cargo, setor, supervisor e salário — e o custo da folha por cargo, setor e supervisor. Base do custo/hora do cargo.</p>
        </header>
        {children}
      </div>
    </div>
  )
}
