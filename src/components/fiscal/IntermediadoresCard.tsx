'use client'
// PAF-NFC-e SC · F3.1 (Req. X) · cadastro de Intermediadores de pagamento/transação por empresa.
// Código 001, 002… gerado pelo banco; NÃO exclui (Req. X) — só inativa. Mobile-first, tokens (RD-106), "?" (RD-95).
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { Plus, Pencil, Ban, Check, X } from 'lucide-react'

type Intermediador = { id: string; codigo: string; tipo: 'pagamento' | 'transacao'; nome: string; cnpj: string | null; identificador: string | null; ativo: boolean }
type Rascunho = { id?: string; tipo: 'pagamento' | 'transacao'; nome: string; cnpj: string; identificador: string; ativo: boolean }
const ROTA = '/dashboard/configuracoes/fiscal'
const VAZIO: Rascunho = { tipo: 'pagamento', nome: '', cnpj: '', identificador: '', ativo: true }
const inp = 'w-full bg-white border border-[#3D2314]/15 rounded-md px-3 py-2 text-[13px] text-[#3D2314]'
const lbl = 'block text-[11px] text-[#3D2314]/60 mb-1 flex items-center gap-1'

export default function IntermediadoresCard({ companyId }: { companyId: string }) {
  const [itens, setItens] = useState<Intermediador[]>([])
  const [carregando, setCarregando] = useState(true)
  const [form, setForm] = useState<Rascunho | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [salvando, setSalvando] = useState(false)

  const carregar = useCallback(async () => {
    setCarregando(true)
    const { data } = await supabase.rpc('fn_paf_intermediador_listar', { p_company_id: companyId })
    setItens((data as Intermediador[] | null) ?? [])
    setCarregando(false)
  }, [companyId])
  useEffect(() => { void carregar() }, [carregar])

  async function salvar() {
    if (!form) return
    setSalvando(true); setMsg(null)
    const { data, error } = await supabase.rpc('fn_paf_intermediador_salvar', {
      p_dados: { company_id: companyId, id: form.id ?? null, tipo: form.tipo, nome: form.nome, cnpj: form.cnpj, identificador: form.identificador, ativo: form.ativo },
    })
    const r = data as { ok?: boolean; erro?: string } | null
    setSalvando(false)
    if (error || !r || r.ok === false) { setMsg('❌ ' + (error?.message ?? r?.erro ?? 'Não foi possível salvar.')); return }
    setForm(null); await carregar()
  }
  async function inativar(id: string) {
    setMsg(null)
    const { data, error } = await supabase.rpc('fn_paf_intermediador_inativar', { p_id: id })
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r || r.ok === false) { setMsg('❌ ' + (error?.message ?? r?.erro ?? 'Não foi possível inativar.')); return }
    await carregar()
  }

  return (
    <div className="bg-white border border-[#3D2314]/10 rounded-xl overflow-hidden">
      <div className="px-5 py-3 border-b border-[#3D2314]/10 flex items-center justify-between gap-2 flex-wrap">
        <div>
          <div className="text-[11px] text-[#3D2314]/55 tracking-[0.8px] uppercase font-medium">PAF-NFC-e · Santa Catarina</div>
          <h2 className="text-[14px] font-medium text-[#3D2314]">Intermediadores de pagamento e transação</h2>
        </div>
        {!form && (
          <button type="button" data-testid="paf-intermediador-novo" onClick={() => setForm({ ...VAZIO })}
            className="inline-flex items-center gap-1 text-[12px] font-medium px-3 py-1.5 rounded-md border border-[var(--ps-gold,#C8941A)] text-[var(--ps-gold,#C8941A)] bg-white">
            <Plus size={14} /> Novo
          </button>
        )}
      </div>

      <div className="p-5 space-y-3">
        <p className="text-[12px] text-[#3D2314]/60">
          Adquirentes (maquininha/gateway) e plataformas (marketplace) que intermedeiam suas vendas. O código (001, 002…)
          é gerado pelo sistema. Um intermediador já usado não é excluído — fica inativo.
        </p>
        {msg && <div className="text-[12px] text-[#B91C1C] bg-[#FEE2E2] rounded-md px-3 py-2 whitespace-pre-wrap">{msg}</div>}

        {form && (
          <div data-testid="paf-intermediador-form" className="border border-[#3D2314]/10 rounded-lg p-4 space-y-3 bg-[#FAF7F2]">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className={lbl}>Tipo<AjudaCampo chave="fiscal.intermediador.tipo" rota={ROTA} />
                <select data-testid="paf-intermediador-tipo" className={inp} value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value as 'pagamento' | 'transacao' })}>
                  <option value="pagamento">Pagamento (adquirente)</option>
                  <option value="transacao">Transação (marketplace)</option>
                </select>
              </label>
              <label className={lbl}>Nome<AjudaCampo chave="fiscal.intermediador.nome" rota={ROTA} />
                <input data-testid="paf-intermediador-nome" className={inp} value={form.nome} maxLength={120} onChange={(e) => setForm({ ...form, nome: e.target.value })} placeholder="Nome da plataforma / credenciadora" />
              </label>
              <label className={lbl}>CNPJ<AjudaCampo chave="fiscal.intermediador.cnpj" rota={ROTA} />
                <input data-testid="paf-intermediador-cnpj" className={inp} value={form.cnpj} inputMode="numeric" onChange={(e) => setForm({ ...form, cnpj: e.target.value })} placeholder="00.000.000/0000-00" />
              </label>
              <label className={lbl}>Identificador na plataforma<AjudaCampo chave="fiscal.intermediador.identificador" rota={ROTA} />
                <input data-testid="paf-intermediador-ident" className={inp} value={form.identificador} onChange={(e) => setForm({ ...form, identificador: e.target.value })} placeholder="id do seu cadastro na plataforma" />
              </label>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" disabled={salvando} data-testid="paf-intermediador-salvar" onClick={() => void salvar()}
                className="inline-flex items-center gap-1 text-[12px] font-medium px-3 py-1.5 rounded-md bg-[var(--ps-gold,#C8941A)] text-white disabled:opacity-50">
                <Check size={14} /> {salvando ? 'Salvando…' : 'Salvar'}
              </button>
              <button type="button" onClick={() => { setForm(null); setMsg(null) }} className="inline-flex items-center gap-1 text-[12px] px-3 py-1.5 rounded-md border border-[#3D2314]/15 text-[#3D2314]/70">
                <X size={14} /> Cancelar
              </button>
            </div>
          </div>
        )}

        {carregando ? (
          <div className="text-[12px] text-[#3D2314]/50">Carregando…</div>
        ) : itens.length === 0 ? (
          <div className="text-[12px] text-[#3D2314]/50">Nenhum intermediador cadastrado. Use “Novo” para incluir o primeiro (código 001).</div>
        ) : (
          <div className="space-y-2" data-testid="paf-intermediador-lista">
            {itens.map((i) => (
              <div key={i.id} className={`flex items-center justify-between gap-3 border rounded-lg px-3 py-2 ${i.ativo ? 'border-[#3D2314]/10 bg-white' : 'border-[#3D2314]/10 bg-[#F0ECE3] opacity-70'}`}>
                <div className="min-w-0">
                  <div className="text-[13px] text-[#3D2314] font-medium truncate">
                    <span className="font-mono text-[11px] text-[var(--ps-gold,#C8941A)] mr-1">{i.codigo}</span>{i.nome}
                    {!i.ativo && <span className="ml-2 text-[10px] text-[#3D2314]/50">(inativo)</span>}
                  </div>
                  <div className="text-[11px] text-[#3D2314]/55 truncate">{i.tipo === 'pagamento' ? 'Pagamento' : 'Transação'}{i.cnpj ? ` · CNPJ ${i.cnpj}` : ''}{i.identificador ? ` · ${i.identificador}` : ''}</div>
                </div>
                <div className="flex items-center gap-1 flex-shrink-0">
                  <button type="button" title="Editar" data-testid={`paf-intermediador-editar-${i.codigo}`} onClick={() => setForm({ id: i.id, tipo: i.tipo, nome: i.nome, cnpj: i.cnpj ?? '', identificador: i.identificador ?? '', ativo: i.ativo })}
                    className="p-1.5 rounded-md text-[#3D2314]/60 hover:bg-[#F0ECE3]"><Pencil size={14} /></button>
                  {i.ativo && (
                    <button type="button" title="Inativar (não exclui)" data-testid={`paf-intermediador-inativar-${i.codigo}`} onClick={() => void inativar(i.id)}
                      className="p-1.5 rounded-md text-[#B45309] hover:bg-[#FEF3C7]"><Ban size={14} /></button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
