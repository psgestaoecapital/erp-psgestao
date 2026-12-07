'use client'
// Ausências da equipe (tela 121, P&M). Férias, folgas, feriados e afastamentos por pessoa —
// é o que reduz a capacidade real da agência na janela. Banco aditivo #7337:
// agency_ausencia + fn_agency_ausencia_listar/salvar/excluir (SECURITY DEFINER, guarda por company_id).
// RD-106: tokens --ps-* (0 hex solto), ícones lucide (0 emoji), exclusão por modal (sem window.confirm).
// RD-95: "?" em cada campo (chaves pm.equipe.ausencia_* já no banco).
// Erro-porque (CEO 01/12): valida antes de salvar nomeando o campo; no erro do banco usa erroAmigavel.
import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { EstadoVazio } from '@/components/comum/EstadosTela'
import { Plus, Trash2, CalendarOff } from 'lucide-react'

const TEXTO = 'var(--ps-texto)'
const TEXTM = 'var(--ps-texto-suave)'
const BORDA = 'var(--ps-borda)'
const SUPERF = 'var(--ps-superficie)'
const DESTAQUE = 'var(--ps-destaque)'
const VERMELHO = 'var(--ps-vermelho)'

const TIPOS = [
  { v: 'ferias', l: 'Férias' },
  { v: 'folga', l: 'Folga' },
  { v: 'feriado', l: 'Feriado' },
  { v: 'afastamento', l: 'Afastamento' },
  { v: 'outro', l: 'Outro' },
] as const
const tipoLabel = (t: string) => TIPOS.find((x) => x.v === t)?.l ?? t

type Ausencia = {
  id: string; equipe_id: string; nome: string; tipo: string
  data_inicio: string; data_fim: string; motivo: string | null; dias: number
}
type MembroOpt = { id: string; nome: string }

// 'AAAA-MM-DD' -> 'DD/MM' (sem fuso: só mostra o dia informado)
const fmtDia = (d: string | null | undefined) =>
  d && /^\d{4}-\d{2}-\d{2}/.test(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '—'
const hojeSP = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }) // AAAA-MM-DD

export function AusenciasEquipe({ empresa }: { empresa: string }) {
  const [lista, setLista] = useState<Ausencia[]>([])
  const [membros, setMembros] = useState<MembroOpt[]>([])
  const [loading, setLoading] = useState(true)
  const [edit, setEdit] = useState<Partial<Ausencia> | null>(null)
  const [erro, setErro] = useState('')
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [excluir, setExcluir] = useState<Ausencia | null>(null)

  const carregar = async () => {
    setLoading(true)
    const [aus, eq] = await Promise.all([
      supabase.rpc('fn_agency_ausencia_listar', { p_company_id: empresa, p_de: null, p_ate: null }),
      supabase.from('agency_equipe').select('id,nome').eq('company_id', empresa).is('excluido_em', null).eq('ativo', true).order('nome'),
    ])
    const r = aus.data as { ok?: boolean; ausencias?: Ausencia[] } | null
    setLista((r?.ausencias ?? []) as Ausencia[])
    setMembros(((eq.data ?? []) as MembroOpt[]))
    setLoading(false)
  }
  useEffect(() => { if (empresa) void carregar() }, [empresa]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3000); return () => clearTimeout(t) }, [toast])

  const dias = useMemo(() => lista.reduce((s, a) => s + Number(a.dias ?? 0), 0), [lista])

  function abrirNova() {
    const h = hojeSP()
    setErro(''); setEdit({ tipo: 'ferias', data_inicio: h, data_fim: h })
  }

  async function salvar() {
    if (!edit) return
    // erro-porque: valida nomeando o campo antes de bater no banco
    if (!edit.equipe_id) { setErro('Escolha a pessoa da equipe.'); return }
    if (!edit.data_inicio) { setErro('Informe a data de início.'); return }
    if (!edit.data_fim) { setErro('Informe a data de término.'); return }
    if (edit.data_fim < edit.data_inicio) { setErro('A data de término é anterior à de início. Ajuste o período.'); return }
    setErro(''); setBusy(true)
    const { data, error } = await supabase.rpc('fn_agency_ausencia_salvar', {
      p_company_id: empresa, p_equipe_id: edit.equipe_id, p_tipo: edit.tipo ?? 'ferias',
      p_data_inicio: edit.data_inicio, p_data_fim: edit.data_fim, p_motivo: edit.motivo ?? null, p_id: edit.id ?? null,
    })
    setBusy(false)
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) {
      const amigavel = r?.erro === 'equipe_obrigatoria' || r?.erro === 'equipe_invalida' ? 'Escolha uma pessoa válida da equipe desta empresa.'
        : r?.erro === 'data_inicio_obrigatoria' ? 'Informe a data de início.'
        : r?.erro === 'data_fim_obrigatoria' ? 'Informe a data de término.'
        : r?.erro === 'periodo_invalido' ? 'A data de término é anterior à de início. Ajuste o período.'
        : r?.erro === 'tipo_invalido' ? 'O tipo de ausência é inválido. Escolha um da lista.'
        : 'Não foi possível salvar a ausência. Tente de novo.'
      setErro(erroAmigavel(error, amigavel)); return
    }
    setToast(edit.id ? 'Ausência ALTERADA.' : 'Ausência REGISTRADA.'); setEdit(null); void carregar()
  }

  async function confirmarExcluir() {
    if (!excluir) return
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_agency_ausencia_excluir', { p_id: excluir.id, p_motivo: null })
    setBusy(false)
    const r = data as { ok?: boolean } | null
    if (error || !r?.ok) { setToast(erroAmigavel(error, 'Não foi possível excluir a ausência. Tente de novo.')); return }
    setToast('Ausência EXCLUÍDA.'); setExcluir(null); void carregar()
  }

  return (
    <section style={{ marginTop: 'var(--ps-space-6)' }}>
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 'var(--ps-space-3)', flexWrap: 'wrap', marginBottom: 'var(--ps-space-3)' }}>
        <div>
          <h2 style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, margin: 0, color: TEXTO, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <CalendarOff size={18} strokeWidth={2} aria-hidden /> Ausências e férias<AjudaCampo chave="pm.equipe.ausencia_lista" />
          </h2>
          <p style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, margin: '2px 0 0' }}>
            Férias, folgas, feriados e afastamentos reduzem a capacidade da equipe na janela.
            {lista.length > 0 && <> {lista.length} registro(s) · {dias} dia(s) no período.</>}
          </p>
        </div>
        <button onClick={abrirNova} style={btnPri}><Plus size={16} strokeWidth={2} aria-hidden /> Nova ausência</button>
      </div>

      {loading ? <div style={{ padding: 'var(--ps-space-5)', textAlign: 'center', color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>Carregando…</div>
        : lista.length === 0 ? (
          <EstadoVazio titulo="Nenhuma ausência registrada no período"
            descricao="Registre férias, folgas, feriados e afastamentos para que a capacidade da equipe reflita quem está de fato disponível."
            acao={<button onClick={abrirNova} style={btnPri}><Plus size={16} strokeWidth={2} aria-hidden /> Nova ausência</button>} />
        ) : (
          <div style={{ display: 'grid', gap: 'var(--ps-space-2)' }}>
            {lista.map((a) => (
              <div key={a.id} style={{ background: SUPERF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: '12px 14px', display: 'flex', gap: 'var(--ps-space-3)', alignItems: 'center', flexWrap: 'wrap' }}>
                <div style={{ flex: 1, minWidth: 160 }}>
                  <div style={{ fontWeight: 700, color: TEXTO }}>{a.nome}</div>
                  <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 2 }}>
                    {tipoLabel(a.tipo)} · {fmtDia(a.data_inicio)}–{fmtDia(a.data_fim)} · {a.dias} dia(s)
                    {a.motivo ? ` · ${a.motivo}` : ''}
                  </div>
                </div>
                <button onClick={() => { setErro(''); setEdit(a) }} style={btnSec}>Editar</button>
                <button onClick={() => setExcluir(a)} aria-label={`Excluir ausência de ${a.nome}`} style={btnDel}><Trash2 size={15} strokeWidth={2} aria-hidden /></button>
              </div>
            ))}
          </div>
        )}

      {edit && (
        <div style={overlay} onClick={() => setEdit(null)}>
          <div style={modal} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, margin: '0 0 12px', color: TEXTO }}>{edit.id ? 'Editar ausência' : 'Nova ausência'}</h2>
            <label style={lbl}><span style={rot}>Pessoa *<AjudaCampo chave="pm.equipe.ausencia_lista" /></span>
              <select style={inp} value={edit.equipe_id ?? ''} onChange={(e) => setEdit({ ...edit, equipe_id: e.target.value })}>
                <option value="">— escolher —</option>
                {membros.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
              </select>
            </label>
            <label style={lbl}><span style={rot}>Tipo<AjudaCampo chave="pm.equipe.ausencia_tipo" /></span>
              <select style={inp} value={edit.tipo ?? 'ferias'} onChange={(e) => setEdit({ ...edit, tipo: e.target.value })}>
                {TIPOS.map((t) => <option key={t.v} value={t.v}>{t.l}</option>)}
              </select>
            </label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--ps-space-3)' }}>
              <label style={lbl}><span style={rot}>Início *<AjudaCampo chave="pm.equipe.ausencia_periodo" /></span>
                <input type="date" style={inp} value={edit.data_inicio ?? ''} onChange={(e) => setEdit({ ...edit, data_inicio: e.target.value })} /></label>
              <label style={lbl}><span style={rot}>Término *<AjudaCampo chave="pm.equipe.ausencia_periodo" /></span>
                <input type="date" style={inp} value={edit.data_fim ?? ''} onChange={(e) => setEdit({ ...edit, data_fim: e.target.value })} /></label>
            </div>
            <label style={lbl}><span style={rot}>Motivo (opcional)<AjudaCampo chave="pm.equipe.ausencia_motivo" /></span>
              <input style={inp} value={edit.motivo ?? ''} maxLength={200} onChange={(e) => setEdit({ ...edit, motivo: e.target.value })} placeholder="ex.: férias programadas" /></label>
            {erro && <p role="alert" style={{ color: VERMELHO, fontSize: 'var(--ps-fs-xs)', margin: '10px 0 0' }}>{erro}</p>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--ps-space-2)', marginTop: 14 }}>
              <button onClick={() => setEdit(null)} style={btnGhost}>Cancelar</button>
              <button disabled={busy} onClick={() => void salvar()} style={btnPri}>{busy ? 'Salvando…' : (edit.id ? 'SALVAR' : 'REGISTRAR')}</button>
            </div>
          </div>
        </div>
      )}

      {excluir && (
        <div role="dialog" aria-modal="true" aria-label="Excluir ausência" style={overlay} onClick={() => setExcluir(null)}>
          <div style={{ ...modal, maxWidth: 'var(--ps-formulario-max)' }} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, margin: 0, color: TEXTO }}>Excluir a ausência de {excluir.nome}?</h2>
            <p style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, margin: '8px 0 0' }}>
              O período deixa de descontar a capacidade da equipe. A exclusão é rastreável (guarda quem excluiu e quando).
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
