'use client'
// #financeiro-por-fora (pedido Jordana): na ficha da OS, marca que o financeiro desta OS foi lançado FORA dela
// (adiantamento, recebimento avulso). Marcada, a OS sai do "Financeiro pendente", mostra a etiqueta azul na lista e
// o estoque das peças baixa uma vez (igual ao gerar financeiro, sem criar título). Só a gestão marca/desmarca.
// Espelho de OSNFForaDaOS · grava por fn_os_fin_fora_marcar / fn_os_fin_fora_desmarcar.
import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

type FinFora = { observacao: string | null; valor: number | null; marcado_em: string | null }

const C = { espresso: '#3D2314', espressoM: '#6B5D4F', border: '#E0D8CC', blue: '#1D4ED8', blueBg: '#EFF6FF', red: '#B91C1C' }
const inp: CSSProperties = { width: '100%', minHeight: 44, padding: '10px 12px', border: `1px solid ${C.border}`, borderRadius: 8, fontSize: 14, color: C.espresso, background: '#FFFFFF' }
const lbl: CSSProperties = { display: 'flex', alignItems: 'center', fontSize: 11, color: C.espressoM, fontWeight: 600, marginBottom: 4 }

export default function OSFinForaDaOS({ osId, companyId, onChange }: { osId: string; companyId: string; onChange?: (marcado: boolean) => void }) {
  const [marcacao, setMarcacao] = useState<FinFora | null>(null)
  const [aberto, setAberto] = useState(false)
  const [observacao, setObservacao] = useState('')
  const [valor, setValor] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    const { data } = await supabase.from('erp_os_fin_fora')
      .select('observacao, valor, marcado_em')
      .eq('os_id', osId).eq('company_id', companyId).maybeSingle()
    const m = (data as FinFora | null) ?? null
    setMarcacao(m)
    onChange?.(!!m)
  }, [osId, companyId, onChange])

  useEffect(() => { void carregar() }, [carregar])

  function abrir() {
    setErro(null)
    setObservacao(marcacao?.observacao ?? '')
    setValor(marcacao?.valor != null ? String(marcacao.valor).replace('.', ',') : '')
    setAberto(true)
  }

  async function salvar() {
    setSalvando(true); setErro(null)
    const valorNum = valor.trim() ? Number(valor.replace(/\./g, '').replace(',', '.')) : null
    const { data, error } = await supabase.rpc('fn_os_fin_fora_marcar', {
      p_os_id: osId,
      p_dados: { observacao: observacao.trim() || null, valor: valorNum != null && Number.isFinite(valorNum) ? valorNum : null },
    })
    setSalvando(false)
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) { setErro(error?.message ?? r?.erro ?? 'Não foi possível marcar.'); return }
    setAberto(false)
    await carregar()
  }

  async function desmarcar() {
    if (!confirm('Desfazer "Financeiro por fora da OS"? A OS volta a aparecer em Financeiro pendente. O estoque já baixado NÃO é estornado automaticamente.')) return
    setSalvando(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_os_fin_fora_desmarcar', { p_os_id: osId })
    setSalvando(false)
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) { setErro(error?.message ?? r?.erro ?? 'Não foi possível desfazer.'); return }
    setAberto(false)
    await carregar()
  }

  return (
    <>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
        <button type="button" onClick={abrir} data-testid="os-fin-fora-abrir"
          title="O financeiro desta OS foi lançado por fora (adiantamento, recebimento avulso)? Marque aqui para tirá-la do Financeiro pendente."
          style={{ fontSize: 12, fontWeight: 600, borderRadius: 8, padding: '10px 14px', minHeight: 44, cursor: 'pointer',
            color: C.blue, background: marcacao ? C.blueBg : '#FFFFFF', border: `1px solid ${marcacao ? '#BFDBFE' : C.border}` }}>
          {marcacao ? 'Financeiro por fora ✓' : 'Financeiro por fora da OS'}
        </button>
        <AjudaCampo chave="os.financeiro.por_fora" rota="/dashboard/os" />
      </span>

      {aberto && (
        <div onClick={() => setAberto(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', zIndex: 300, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 12 }}>
          <div onClick={(e) => e.stopPropagation()} data-testid="os-fin-fora-modal"
            style={{ background: '#FFFFFF', borderRadius: 12, width: '100%', maxWidth: 440, maxHeight: '90vh', overflowY: 'auto', padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: C.espresso }}>Financeiro por fora da OS</div>
            <div style={{ fontSize: 12, color: C.espressoM }}>
              Use quando o financeiro desta OS foi lançado por fora (ex.: adiantamento). A OS sai do &quot;Financeiro pendente&quot; e o estoque das peças baixa uma vez. A nota fiscal pode ser emitida normalmente. Não cria título.
            </div>

            <label style={{ display: 'block' }}>
              <span style={lbl}>Valor (opcional)<AjudaCampo chave="os.financeiro.por_fora" rota="/dashboard/os" /></span>
              <input value={valor} onChange={(e) => setValor(e.target.value)} inputMode="decimal" placeholder="0,00" style={inp} data-testid="os-fin-fora-valor" />
            </label>
            <label style={{ display: 'block' }}>
              <span style={lbl}>Observação (opcional)<AjudaCampo chave="os.financeiro.por_fora" rota="/dashboard/os" /></span>
              <textarea value={observacao} onChange={(e) => setObservacao(e.target.value)} rows={2} style={{ ...inp, minHeight: 64 }} placeholder="Ex.: adiantamento recebido no caixa — recibo 123" data-testid="os-fin-fora-obs" />
            </label>

            {marcacao?.marcado_em && (
              <div style={{ fontSize: 11, color: C.espressoM }}>Marcado em {new Date(marcacao.marcado_em).toLocaleString('pt-BR')}.</div>
            )}
            {erro && <div role="alert" style={{ fontSize: 12, color: C.red }}>{erro}</div>}

            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
              {marcacao && (
                <button type="button" onClick={() => void desmarcar()} disabled={salvando} data-testid="os-fin-fora-desmarcar"
                  style={{ minHeight: 44, padding: '0 14px', borderRadius: 8, border: `1px solid ${C.border}`, background: '#FFFFFF', color: C.red, cursor: 'pointer' }}>
                  Desfazer
                </button>
              )}
              <button type="button" onClick={() => setAberto(false)}
                style={{ minHeight: 44, padding: '0 14px', borderRadius: 8, border: `1px solid ${C.border}`, background: '#FFFFFF', color: C.espressoM, cursor: 'pointer' }}>
                Cancelar
              </button>
              <button type="button" onClick={() => void salvar()} disabled={salvando} data-testid="os-fin-fora-salvar"
                style={{ minHeight: 44, padding: '0 16px', borderRadius: 8, border: 'none', background: C.blue, color: '#FFFFFF', fontWeight: 700, cursor: 'pointer', opacity: salvando ? 0.6 : 1 }}>
                {salvando ? 'Salvando…' : 'Marcar financeiro por fora'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
