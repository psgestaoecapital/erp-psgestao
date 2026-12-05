'use client'
// #ajuste5 (pedido Jordana) · OS centralizado: indica um ou mais MECÂNICOS que atenderam a OS (erp_os_mecanico).
// Dropdown vem de fn_oficina_mecanicos(company); nome fora da lista cadastra na 1ª vez (fn_os_mecanico_adicionar,
// que dedup por nome normalizado). Remover = fn_os_remover_mecanico. Só nomes (RD-100, sem login/e-mail). RD-98.
import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

type MecOS = { id: string; mecanico_nome: string; papel: string; ativo: boolean }

const C = { espresso: '#3D2314', espressoM: '#6B5D4F', border: '#E0D8CC', gold: '#C8941A', goldBg: '#FDF7E8', red: '#B91C1C' }

export default function OSMecanicosCard({ osId, companyId }: { osId: string; companyId: string }) {
  const [lista, setLista] = useState<MecOS[]>([])
  const [opcoes, setOpcoes] = useState<string[]>([])
  const [nome, setNome] = useState('')
  const [busy, setBusy] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    const [{ data: ms }, { data: op }] = await Promise.all([
      supabase.rpc('fn_os_mecanicos_listar', { p_os_id: osId }),
      supabase.rpc('fn_oficina_mecanicos', { p_company_id: companyId }),
    ])
    setLista(((ms ?? []) as MecOS[]).filter((m) => m.ativo))
    setOpcoes(((op ?? []) as Array<{ nome: string }>).map((r) => r.nome).filter(Boolean))
  }, [osId, companyId])

  useEffect(() => { void carregar() }, [carregar])

  async function adicionar(n: string) {
    const v = n.trim()
    if (!v) return
    setBusy(true); setErro(null)
    // 1º mecânico = responsável; os demais = auxiliar (papel válido para a constraint; a função deduplica por nome)
    const papel = lista.some((m) => m.papel === 'responsavel') ? 'auxiliar' : 'responsavel'
    const { data, error } = await supabase.rpc('fn_os_mecanico_adicionar', { p_os_id: osId, p_nome: v, p_papel: papel })
    setBusy(false)
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) { setErro(error?.message ?? r?.erro ?? 'Não foi possível incluir o mecânico.'); return }
    setNome('')
    await carregar()
  }

  async function remover(id: string) {
    setBusy(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_os_remover_mecanico', { p_os_mecanico_id: id })
    setBusy(false)
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) { setErro(error?.message ?? r?.erro ?? 'Não foi possível remover.'); return }
    await carregar()
  }

  const inp: CSSProperties = { minHeight: 40, padding: '8px 10px', border: `1px solid ${C.border}`, borderRadius: 8, fontSize: 13, color: C.espresso, background: '#fff' }
  const jaInclusos = new Set(lista.map((m) => m.mecanico_nome.trim().toLowerCase()))
  const disponiveis = opcoes.filter((o) => !jaInclusos.has(o.trim().toLowerCase()))

  return (
    <div style={{ display: 'block' }}>
      <span style={{ display: 'flex', alignItems: 'center', fontSize: 11, color: C.espressoM, fontWeight: 600, marginBottom: 4 }}>
        Mecânico que atendeu<AjudaCampo chave="os.mecanico" rota="/dashboard/os" />
      </span>
      {lista.length > 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
          {lista.map((m) => (
            <span key={m.id} data-testid="os-mecanico-chip"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, color: C.espresso, background: C.goldBg, border: `1px solid ${C.border}`, borderRadius: 999, padding: '4px 10px' }}>
              🔧 {m.mecanico_nome}
              <button type="button" onClick={() => void remover(m.id)} disabled={busy} aria-label={`Remover ${m.mecanico_nome}`}
                title="Remover da OS" style={{ background: 'none', border: 'none', color: C.red, cursor: 'pointer', padding: 0, fontSize: 13, lineHeight: 1 }}>✕</button>
            </span>
          ))}
        </div>
      )}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        {disponiveis.length > 0 && (
          <select value="" onChange={(e) => { if (e.target.value) void adicionar(e.target.value) }} disabled={busy}
            data-testid="os-mecanico-select" style={{ ...inp, maxWidth: 220 }}>
            <option value="">+ Mecânico da lista…</option>
            {disponiveis.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        )}
        <input value={nome} onChange={(e) => setNome(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void adicionar(nome) } }}
          placeholder="ou digite o nome e Enter" data-testid="os-mecanico-nome" style={{ ...inp, flex: 1, minWidth: 140 }} />
        <button type="button" onClick={() => void adicionar(nome)} disabled={busy || !nome.trim()} data-testid="os-mecanico-add"
          style={{ minHeight: 40, padding: '0 14px', borderRadius: 8, border: 'none', background: C.gold, color: '#3D2314', fontWeight: 700, cursor: busy || !nome.trim() ? 'not-allowed' : 'pointer', opacity: busy || !nome.trim() ? 0.6 : 1 }}>
          Incluir
        </button>
      </div>
      {erro && <div role="alert" style={{ fontSize: 12, color: C.red, marginTop: 4 }}>{erro}</div>}
    </div>
  )
}
