'use client'
// Habilidades da equipe + sugestão de alocação (tela 121, P&M). Cada pessoa tem habilidades
// com nível; a sugestão aponta quem tem a habilidade e está mais livre no período (capacidade
// × horas já alocadas no apontamento). Banco aditivo #7347: agency_equipe_habilidade +
// fn_agency_habilidade_listar/salvar/excluir e fn_agency_alocacao_sugerir (guarda por company_id).
// RD-106: tokens --ps-*, lucide, sem hex/emoji, exclusão por modal. RD-95: "?" por campo
// (chaves pm.equipe.habilidade_* / alocacao_* no banco). Erro-porque (CEO 01/12).
import { useEffect, useState, type CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { EstadoVazio } from '@/components/comum/EstadosTela'
import { Plus, Trash2, Sparkles, Wand2 } from 'lucide-react'

const TEXTO = 'var(--ps-texto)'
const TEXTM = 'var(--ps-texto-suave)'
const BORDA = 'var(--ps-borda)'
const SUPERF = 'var(--ps-superficie)'
const FUNDO = 'var(--ps-fundo)'
const DESTAQUE = 'var(--ps-destaque)'
const VERMELHO = 'var(--ps-vermelho)'
const VERDE = 'var(--ps-verde)'

const NIVEIS = [
  { v: 1, l: 'Básico' },
  { v: 2, l: 'Intermediário' },
  { v: 3, l: 'Avançado' },
] as const
const nivelLabel = (n: number) => NIVEIS.find((x) => x.v === n)?.l ?? `Nível ${n}`

type Habil = { id: string; equipe_id: string; nome: string; cargo: string | null; habilidade: string; nivel: number }
type MembroOpt = { id: string; nome: string }
type Sugestao = { equipe_id: string; nome: string; cargo: string | null; nivel: number; horas_alocadas: number; capacidade_horas: number; ocupacao_pct: number | null }

const hojeSP = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
const fmtDia = (d: string | null | undefined) => (d && /^\d{4}-\d{2}-\d{2}/.test(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '—')

export function HabilidadesEquipe({ empresa }: { empresa: string }) {
  const [lista, setLista] = useState<Habil[]>([])
  const [membros, setMembros] = useState<MembroOpt[]>([])
  const [loading, setLoading] = useState(true)
  const [edit, setEdit] = useState<Partial<Habil> | null>(null)
  const [erro, setErro] = useState('')
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [excluir, setExcluir] = useState<Habil | null>(null)
  // sugestão de alocação
  const [sugHab, setSugHab] = useState('')
  const [sugDe, setSugDe] = useState(hojeSP())
  const [sugAte, setSugAte] = useState('')
  const [sugBusy, setSugBusy] = useState(false)
  const [sug, setSug] = useState<{ habilidade: string; de: string; ate: string; dias_uteis: number; sugestoes: Sugestao[] } | null>(null)
  const [sugErro, setSugErro] = useState('')

  const carregar = async () => {
    setLoading(true)
    const [hab, eq] = await Promise.all([
      supabase.rpc('fn_agency_habilidade_listar', { p_company_id: empresa, p_equipe_id: null }),
      supabase.from('agency_equipe').select('id,nome').eq('company_id', empresa).is('excluido_em', null).eq('ativo', true).order('nome'),
    ])
    const r = hab.data as { ok?: boolean; habilidades?: Habil[] } | null
    setLista((r?.habilidades ?? []) as Habil[])
    setMembros(((eq.data ?? []) as MembroOpt[]))
    setLoading(false)
  }
  useEffect(() => { if (empresa) void carregar() }, [empresa]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3000); return () => clearTimeout(t) }, [toast])

  async function salvar() {
    if (!edit) return
    if (!edit.equipe_id) { setErro('Escolha a pessoa da equipe.'); return }
    if (!edit.habilidade?.trim()) { setErro('Informe a habilidade.'); return }
    if (edit.habilidade.trim().length > 60) { setErro('A habilidade passou de 60 caracteres. Encurte.'); return }
    setErro(''); setBusy(true)
    const { data, error } = await supabase.rpc('fn_agency_habilidade_salvar', {
      p_company_id: empresa, p_equipe_id: edit.equipe_id, p_habilidade: edit.habilidade.trim(),
      p_nivel: edit.nivel ?? 2, p_id: edit.id ?? null,
    })
    setBusy(false)
    const r = data as { ok?: boolean; erro?: string; limite?: number } | null
    if (error || !r?.ok) {
      const amigavel = r?.erro === 'equipe_obrigatoria' || r?.erro === 'equipe_invalida' ? 'Escolha uma pessoa válida da equipe desta empresa.'
        : r?.erro === 'habilidade_obrigatoria' ? 'Informe a habilidade.'
        : r?.erro === 'habilidade_muito_longa' ? `A habilidade passou de ${r?.limite ?? 60} caracteres. Encurte.`
        : r?.erro === 'nivel_invalido' ? 'O nível é inválido. Escolha Básico, Intermediário ou Avançado.'
        : r?.erro === 'habilidade_duplicada' ? 'Essa pessoa já tem essa habilidade cadastrada.'
        : 'Não foi possível salvar a habilidade. Tente de novo.'
      setErro(erroAmigavel(error, amigavel)); return
    }
    setToast(edit.id ? 'Habilidade ALTERADA.' : 'Habilidade ADICIONADA.'); setEdit(null); void carregar()
  }

  async function confirmarExcluir() {
    if (!excluir) return
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_agency_habilidade_excluir', { p_id: excluir.id, p_motivo: null })
    setBusy(false)
    const r = data as { ok?: boolean } | null
    if (error || !r?.ok) { setToast(erroAmigavel(error, 'Não foi possível excluir a habilidade. Tente de novo.')); return }
    setToast('Habilidade EXCLUÍDA.'); setExcluir(null); void carregar()
  }

  async function sugerir() {
    if (!sugHab.trim()) { setSugErro('Informe a habilidade para sugerir quem alocar.'); return }
    if (sugAte && sugDe && sugAte < sugDe) { setSugErro('A data final é anterior à inicial. Ajuste o período.'); return }
    setSugErro(''); setSugBusy(true)
    const { data, error } = await supabase.rpc('fn_agency_alocacao_sugerir', {
      p_company_id: empresa, p_habilidade: sugHab.trim(), p_de: sugDe || null, p_ate: sugAte || null,
    })
    setSugBusy(false)
    const r = data as { ok?: boolean; erro?: string } & NonNullable<typeof sug> | null
    if (error || !r?.ok) {
      const amigavel = r?.erro === 'habilidade_obrigatoria' ? 'Informe a habilidade.'
        : r?.erro === 'periodo_invalido' ? 'A data final é anterior à inicial. Ajuste o período.'
        : 'Não foi possível calcular a sugestão. Tente de novo.'
      setSugErro(erroAmigavel(error, amigavel)); setSug(null); return
    }
    setSug({ habilidade: r.habilidade, de: r.de, ate: r.ate, dias_uteis: r.dias_uteis, sugestoes: r.sugestoes ?? [] })
  }

  return (
    <section style={{ marginTop: 'var(--ps-space-6)' }}>
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 'var(--ps-space-3)', flexWrap: 'wrap', marginBottom: 'var(--ps-space-3)' }}>
        <div>
          <h2 style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, margin: 0, color: TEXTO, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Sparkles size={18} strokeWidth={2} aria-hidden /> Habilidades e alocação<AjudaCampo chave="pm.equipe.habilidade_lista" />
          </h2>
          <p style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, margin: '2px 0 0' }}>
            Cadastre as habilidades de cada pessoa e deixe o sistema sugerir quem alocar num trabalho — pela habilidade e por quem está mais livre no período.
          </p>
        </div>
        <button onClick={() => { setErro(''); setEdit({ nivel: 2 }) }} style={btnPri}><Plus size={16} strokeWidth={2} aria-hidden /> Nova habilidade</button>
      </div>

      {/* Sugestão de alocação por habilidade */}
      <div style={{ background: FUNDO, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: 'var(--ps-space-4)', marginBottom: 'var(--ps-space-3)' }}>
        <div style={{ display: 'flex', gap: 'var(--ps-space-3)', flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <label style={{ ...lbl, flex: 1, minWidth: 180, marginTop: 0 }}><span style={rot}>Habilidade<AjudaCampo chave="pm.equipe.alocacao_sugerir" /></span>
            <input style={inp} value={sugHab} maxLength={60} onChange={(e) => setSugHab(e.target.value)} placeholder="ex.: Social Media" /></label>
          <label style={{ ...lbl, marginTop: 0 }}><span style={rot}>De<AjudaCampo chave="pm.equipe.alocacao_periodo" /></span>
            <input type="date" style={inp} value={sugDe} onChange={(e) => setSugDe(e.target.value)} /></label>
          <label style={{ ...lbl, marginTop: 0 }}><span style={rot}>Até<AjudaCampo chave="pm.equipe.alocacao_periodo" /></span>
            <input type="date" style={inp} value={sugAte} onChange={(e) => setSugAte(e.target.value)} /></label>
          <button disabled={sugBusy} onClick={() => void sugerir()} style={btnPri}><Wand2 size={16} strokeWidth={2} aria-hidden /> {sugBusy ? 'Calculando…' : 'Sugerir'}</button>
        </div>
        {sugErro && <p role="alert" style={{ color: VERMELHO, fontSize: 'var(--ps-fs-xs)', margin: '10px 0 0' }}>{sugErro}</p>}
        {sug && (
          <div style={{ marginTop: 'var(--ps-space-3)' }}>
            <p style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, margin: '0 0 8px' }}>
              {sug.sugestoes.length === 0
                ? `Ninguém com a habilidade “${sug.habilidade}” foi encontrado. Cadastre a habilidade na equipe.`
                : `${sug.sugestoes.length} pessoa(s) com “${sug.habilidade}” · ${fmtDia(sug.de)}–${fmtDia(sug.ate)} · ${sug.dias_uteis} dia(s) útil(eis). Quem está mais livre aparece primeiro.`}
            </p>
            {sug.sugestoes.map((s, i) => {
              const oc = s.ocupacao_pct
              const cor = oc == null ? TEXTM : oc >= 90 ? VERMELHO : oc >= 70 ? DESTAQUE : VERDE
              return (
                <div key={s.equipe_id} style={{ display: 'flex', alignItems: 'center', gap: 'var(--ps-space-3)', padding: '8px 10px', borderTop: i === 0 ? 'none' : `1px solid ${BORDA}`, flexWrap: 'wrap' }}>
                  <div style={{ flex: 1, minWidth: 160 }}>
                    <span style={{ fontWeight: 700, color: TEXTO }}>{s.nome}</span>
                    <span style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}> · {nivelLabel(s.nivel)}{s.cargo ? ` · ${s.cargo}` : ''}</span>
                  </div>
                  <div style={{ textAlign: 'right', minWidth: 150 }}>
                    <div style={{ fontWeight: 700, color: cor }}>{oc == null ? 'sem jornada' : `${oc}% ocupado`}</div>
                    <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>{s.horas_alocadas}h de {s.capacidade_horas}h</div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {loading ? <div style={{ padding: 'var(--ps-space-5)', textAlign: 'center', color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>Carregando…</div>
        : lista.length === 0 ? (
          <EstadoVazio titulo="Nenhuma habilidade cadastrada"
            descricao="Cadastre as habilidades de cada pessoa (ex.: Social Media, Edição de vídeo) para a sugestão de alocação funcionar."
            acao={<button onClick={() => { setErro(''); setEdit({ nivel: 2 }) }} style={btnPri}><Plus size={16} strokeWidth={2} aria-hidden /> Nova habilidade</button>} />
        ) : (
          <div style={{ display: 'grid', gap: 'var(--ps-space-2)' }}>
            {lista.map((h) => (
              <div key={h.id} style={{ background: SUPERF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: '12px 14px', display: 'flex', gap: 'var(--ps-space-3)', alignItems: 'center', flexWrap: 'wrap' }}>
                <div style={{ flex: 1, minWidth: 160 }}>
                  <div style={{ fontWeight: 700, color: TEXTO }}>{h.nome}</div>
                  <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 2 }}>{h.habilidade} · {nivelLabel(h.nivel)}{h.cargo ? ` · ${h.cargo}` : ''}</div>
                </div>
                <button onClick={() => { setErro(''); setEdit(h) }} style={btnSec}>Editar</button>
                <button onClick={() => setExcluir(h)} aria-label={`Excluir habilidade ${h.habilidade} de ${h.nome}`} style={btnDel}><Trash2 size={15} strokeWidth={2} aria-hidden /></button>
              </div>
            ))}
          </div>
        )}

      {edit && (
        <div style={overlay} onClick={() => setEdit(null)}>
          <div style={modal} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, margin: '0 0 12px', color: TEXTO }}>{edit.id ? 'Editar habilidade' : 'Nova habilidade'}</h2>
            <label style={lbl}><span style={rot}>Pessoa *<AjudaCampo chave="pm.equipe.habilidade_lista" /></span>
              <select style={inp} value={edit.equipe_id ?? ''} onChange={(e) => setEdit({ ...edit, equipe_id: e.target.value })}>
                <option value="">— escolher —</option>
                {membros.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
              </select>
            </label>
            <label style={lbl}><span style={rot}>Habilidade *<AjudaCampo chave="pm.equipe.habilidade_nome" /></span>
              <input style={inp} value={edit.habilidade ?? ''} maxLength={60} onChange={(e) => setEdit({ ...edit, habilidade: e.target.value })} placeholder="ex.: Social Media" /></label>
            <label style={lbl}><span style={rot}>Nível<AjudaCampo chave="pm.equipe.habilidade_nivel" /></span>
              <select style={inp} value={edit.nivel ?? 2} onChange={(e) => setEdit({ ...edit, nivel: Number(e.target.value) })}>
                {NIVEIS.map((n) => <option key={n.v} value={n.v}>{n.l}</option>)}
              </select>
            </label>
            {erro && <p role="alert" style={{ color: VERMELHO, fontSize: 'var(--ps-fs-xs)', margin: '10px 0 0' }}>{erro}</p>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--ps-space-2)', marginTop: 14 }}>
              <button onClick={() => setEdit(null)} style={btnGhost}>Cancelar</button>
              <button disabled={busy} onClick={() => void salvar()} style={btnPri}>{busy ? 'Salvando…' : (edit.id ? 'SALVAR' : 'ADICIONAR')}</button>
            </div>
          </div>
        </div>
      )}

      {excluir && (
        <div role="dialog" aria-modal="true" aria-label="Excluir habilidade" style={overlay} onClick={() => setExcluir(null)}>
          <div style={{ ...modal, maxWidth: 'var(--ps-formulario-max)' }} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, margin: 0, color: TEXTO }}>Excluir “{excluir.habilidade}” de {excluir.nome}?</h2>
            <p style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, margin: '8px 0 0' }}>
              A habilidade deixa de aparecer na sugestão de alocação. A exclusão é rastreável (guarda quem excluiu e quando).
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--ps-space-2)', marginTop: 'var(--ps-space-4)' }}>
              <button disabled={busy} onClick={() => setExcluir(null)} style={btnGhost}>Cancelar</button>
              <button disabled={busy} onClick={() => void confirmarExcluir()} style={btnDelSolido}>Excluir</button>
            </div>
          </div>
        </div>
      )}
      {toast && <div style={toastStyle}>{toast}</div>}
    </section>
  )
}

const rot: CSSProperties = { display: 'inline-flex', alignItems: 'center' }
const lbl: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 8 }
const inp: CSSProperties = { border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '8px 10px', fontSize: 'var(--ps-fs-sm)', minHeight: 40, background: SUPERF, color: TEXTO }
const botaoBase: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontWeight: 700 }
const btnPri: CSSProperties = { ...botaoBase, border: 'none', background: DESTAQUE, color: 'var(--ps-contraste, var(--ps-fundo))', borderRadius: 'var(--ps-raio-botao)', padding: '10px 16px', minHeight: 42 }
const btnGhost: CSSProperties = { ...botaoBase, border: `1px solid ${BORDA}`, color: TEXTO, background: SUPERF, borderRadius: 'var(--ps-raio-botao)', padding: '10px 16px', fontWeight: 600, minHeight: 42 }
const btnSec: CSSProperties = { ...botaoBase, border: `1px solid ${BORDA}`, color: TEXTO, background: SUPERF, borderRadius: 'var(--ps-raio-botao)', padding: '6px 12px', fontSize: 'var(--ps-fs-xs)', fontWeight: 600, minHeight: 40 }
const btnDel: CSSProperties = { ...botaoBase, border: `1px solid ${VERMELHO}`, color: VERMELHO, background: SUPERF, borderRadius: 'var(--ps-raio-botao)', padding: '6px 10px', fontSize: 'var(--ps-fs-xs)', fontWeight: 600, minHeight: 40 }
const btnDelSolido: CSSProperties = { ...botaoBase, border: 'none', background: VERMELHO, color: 'var(--ps-contraste, var(--ps-fundo))', borderRadius: 'var(--ps-raio-botao)', padding: '10px 16px', minHeight: 42 }
const overlay: CSSProperties = { position: 'fixed', inset: 0, background: 'color-mix(in srgb, var(--ps-texto) 45%, transparent)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: 'var(--ps-space-4)', zIndex: 70, overflow: 'auto' }
const modal: CSSProperties = { background: SUPERF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: 'var(--ps-space-5)', width: '100%', maxWidth: 'var(--ps-formulario-max)', marginTop: 40, boxShadow: 'var(--ps-sombra)' }
const toastStyle: CSSProperties = { position: 'fixed', bottom: 20, left: '50%', transform: 'translateX(-50%)', background: 'var(--ps-estrutura)', color: 'var(--ps-contraste, var(--ps-fundo))', padding: '10px 18px', borderRadius: 999, fontSize: 'var(--ps-fs-sm)', zIndex: 80 }
