'use client'
// SPEC3 (pedido Jordana) · mecânico(s) de CADA serviço da OS (erp_os_item_mecanico), quando a empresa liga
// "Comissão por serviço" (erp_oficina_parametros.mecanico_por_servico). A comissão do serviço é dividida em
// partes iguais entre os mecânicos escolhidos aqui (fn_oficina_servicos_por_mecanico). Dropdown vem de
// fn_oficina_mecanicos(company); nome fora da lista cadastra na hora (dedup por nome normalizado no banco).
// Só nomes (RD-100, sem login/e-mail). Mobile-first. "?" via data-ajuda no contêiner (RD-95).
import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'
import AjudaCampo from '@/components/ajuda/AjudaCampo'
import { Wrench } from 'lucide-react'

const C = { espresso: '#3D2314', espressoM: '#6B5D4F', border: '#E0D8CC', gold: '#C8941A', goldBg: '#FDF7E8', red: '#B91C1C' }

export default function OSItemMecanicosInline({ itemId, osId, companyId }: { itemId: string; osId: string; companyId: string }) {
  const [nomes, setNomes] = useState<string[]>([])
  const [opcoes, setOpcoes] = useState<string[]>([])
  const [nome, setNome] = useState('')
  const [busy, setBusy] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    const [{ data: ms }, { data: op }] = await Promise.all([
      supabase.rpc('fn_os_item_mecanico_listar', { p_os_id: osId }),
      supabase.rpc('fn_oficina_mecanicos', { p_company_id: companyId }),
    ])
    setNomes(((ms ?? []) as Array<{ item_id: string; mecanico_nome: string }>)
      .filter((m) => m.item_id === itemId).map((m) => m.mecanico_nome))
    setOpcoes(((op ?? []) as Array<{ nome: string }>).map((r) => r.nome).filter(Boolean))
  }, [osId, companyId, itemId])

  useEffect(() => { void carregar() }, [carregar])

  // envia a lista completa (set) — o banco faz dedup por nome normalizado e recusa e-mail/login
  async function definir(lista: string[]) {
    setBusy(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_os_item_mecanico_definir', { p_item_id: itemId, p_nomes: lista })
    setBusy(false)
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) { setErro(error?.message ?? r?.erro ?? 'Não foi possível salvar os mecânicos.'); return }
    await carregar()
  }

  function adicionar(n: string) {
    const v = n.trim()
    if (!v) return
    setNome('')
    void definir([...nomes, v])
  }
  function remover(n: string) {
    void definir(nomes.filter((x) => x.trim().toLowerCase() !== n.trim().toLowerCase()))
  }

  const inp: CSSProperties = { minHeight: 36, padding: '6px 8px', border: `1px solid ${C.border}`, borderRadius: 7, fontSize: 12, color: C.espresso, background: '#fff' }
  const jaInclusos = new Set(nomes.map((m) => m.trim().toLowerCase()))
  const disponiveis = opcoes.filter((o) => !jaInclusos.has(o.trim().toLowerCase()))

  return (
    <div data-ajuda="oficina.os.item_mecanico" style={{ padding: '2px 0 6px 26px' }}>
      <span style={{ display: 'flex', alignItems: 'center', fontSize: 10.5, color: C.espressoM, fontWeight: 600, marginBottom: 3 }}>
        Mecânico do serviço<AjudaCampo chave="oficina.os.item_mecanico" rota="/dashboard/os" />
      </span>
      {nomes.length > 0 && (
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginBottom: 5 }}>
          {nomes.map((n) => (
            <span key={n} data-testid="os-item-mecanico-chip"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5, fontWeight: 600, color: C.espresso, background: C.goldBg, border: `1px solid ${C.border}`, borderRadius: 999, padding: '3px 9px' }}>
              <Wrench size={12} strokeWidth={1.5} aria-hidden style={{ flexShrink: 0 }} />{n}
              <button type="button" onClick={() => remover(n)} disabled={busy} aria-label={`Remover ${n}`}
                title="Tirar deste serviço" style={{ background: 'none', border: 'none', color: C.red, cursor: 'pointer', padding: 0, fontSize: 12, lineHeight: 1 }}>✕</button>
            </span>
          ))}
        </div>
      )}
      <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
        {disponiveis.length > 0 && (
          <select value="" onChange={(e) => { if (e.target.value) adicionar(e.target.value) }} disabled={busy}
            data-testid="os-item-mecanico-select" style={{ ...inp, maxWidth: 200 }}>
            <option value="">+ Mecânico da lista…</option>
            {disponiveis.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        )}
        <input value={nome} onChange={(e) => setNome(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); adicionar(nome) } }}
          placeholder="ou digite o nome e Enter" data-testid="os-item-mecanico-nome" style={{ ...inp, flex: 1, minWidth: 130 }} />
      </div>
      {erro && <div role="alert" style={{ fontSize: 11, color: C.red, marginTop: 3 }}>{erro}</div>}
    </div>
  )
}
