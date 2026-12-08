'use client'
// P&M · Planejamento — botão "Rascunhar próximo mês" por fee (PRIORIDADE 10/12 · fatia 3f32b65e, UI).
// Componente ADITIVO (não edita a página do Planejamento além de montar o botão): escolhe o fee, pede a PROPOSTA
// determinística ao /api/pm/rascunho-proximo-mes (PREVIEW, nada grava), deixa a pessoa editar/remover os posts e só
// então grava como RASCUNHO pela fn_pm_rascunho_proximo_mes_gravar. Sem cron: só quando clicar. Nada é publicado nem
// enviado ao cliente — nasce em 'rascunho' para revisão. O custo de IA entra no fee/job (a proposta aqui é
// determinística; a geração de conteúdo por IA fica na legenda/briefing).
// RD-106: kit (FormularioLateral), tokens --ps-*, 0 cor cravada, 0 emoji, sem window.* (modal do kit). RD-95: "?".
import { useState } from 'react'
import { Wand2, Trash2, CalendarPlus } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { FormularioLateral } from '@/components/comum/FormularioLateral'

type FeeOpc = { id: string; cliente: string }
type PostRasc = { tipo_servico: string; assunto: string; publicar_em: string }

// Mensagem amigável (RD-98) para os códigos de erro da RPC — nunca erro cru do banco.
function mensagemGravar(erro?: string): string {
  switch (erro) {
    case 'fee_obrigatorio': return 'Escolha o fee (contrato) para rascunhar o próximo mês.'
    case 'fee_nao_encontrado': return 'Fee não encontrado. Recarregue a tela.'
    case 'fee_nao_ativo': return 'O fee precisa estar ativo para rascunhar o próximo mês.'
    case 'fee_sem_cliente': return 'O fee ainda não está ligado a um cliente.'
    case 'mes_precisa_ser_futuro': return 'O rascunho é do mês seguinte — o mês precisa ser futuro.'
    case 'sem_posts':
    case 'nenhum_post_valido': return 'Deixe pelo menos um post com assunto para gravar o rascunho.'
    default: return 'Não foi possível gravar o rascunho agora. Tente de novo.'
  }
}

function rotuloMesAlvo(mesAlvo: string): string {
  const meses = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
  const [ano, mes] = mesAlvo.split('-').map(Number)
  if (!ano || !mes) return mesAlvo
  return `${meses[mes - 1]} de ${ano}`
}

const btn = 'inline-flex items-center gap-1.5 rounded-xl border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-4 py-2.5 text-[length:var(--ps-fs-sm)] font-medium text-[color:var(--ps-texto)] shadow-sm hover:opacity-90 disabled:opacity-40'
const inp = 'w-full rounded-xl border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-3 py-2.5 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto)] focus:border-[color:var(--ps-destaque)] focus:outline-none'
const rot = 'mb-1 flex items-center text-[length:var(--ps-fs-xs)] font-semibold text-[color:var(--ps-texto)]'

export function RascunhoProximoMes({ empresa, onCriado }: { empresa: string | null; onCriado?: () => void }) {
  const [aberto, setAberto] = useState(false)
  const [fees, setFees] = useState<FeeOpc[]>([])
  const [feeId, setFeeId] = useState('')
  const [carregandoFees, setCarregandoFees] = useState(false)
  const [preview, setPreview] = useState<{ mesAlvo: string; cliente: string; posts: PostRasc[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [aviso, setAviso] = useState<string | null>(null)
  const [okMsg, setOkMsg] = useState<string | null>(null)

  async function abrir() {
    setAberto(true); setPreview(null); setAviso(null); setOkMsg(null); setFeeId('')
    if (!empresa) { setFees([]); return }
    setCarregandoFees(true)
    try {
      const { data: cs } = await supabase
        .from('agency_contratos')
        .select('id, erp_cliente_id')
        .eq('company_id', empresa)
        .eq('status', 'ativo')
        .not('erp_cliente_id', 'is', null)
      const lista = ((cs ?? []) as { id: string; erp_cliente_id: string }[])
      const ids = Array.from(new Set(lista.map((c) => c.erp_cliente_id)))
      const nomes: Record<string, string> = {}
      if (ids.length) {
        const { data: cl } = await supabase.from('erp_clientes').select('id, nome_fantasia, razao_social').in('id', ids)
        for (const c of ((cl ?? []) as { id: string; nome_fantasia: string | null; razao_social: string | null }[])) {
          nomes[c.id] = (c.nome_fantasia || c.razao_social || 'Cliente')
        }
      }
      setFees(lista.map((c) => ({ id: c.id, cliente: nomes[c.erp_cliente_id] || 'Cliente' })).sort((a, b) => a.cliente.localeCompare(b.cliente)))
    } finally {
      setCarregandoFees(false)
    }
  }

  async function gerar() {
    if (!feeId) { setAviso('Escolha o fee (contrato) para rascunhar o próximo mês.'); return }
    setBusy(true); setAviso(null); setOkMsg(null)
    try {
      const { data: sess } = await supabase.auth.getSession()
      const token = sess.session?.access_token
      if (!token) { setAviso('Sessão expirada — entre de novo para montar o rascunho.'); return }
      const res = await fetch('/api/pm/rascunho-proximo-mes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ feeId }),
      })
      const j = await res.json().catch(() => ({ ok: false }))
      if (!j?.ok) { setAviso(j?.erro || 'Não consegui montar o rascunho agora. Tente de novo.'); return }
      const posts: PostRasc[] = (j.posts ?? []).map((p: { tipo_servico?: string; assunto?: string; publicar_em?: string }) => ({
        tipo_servico: String(p.tipo_servico ?? '').trim() || 'Post',
        assunto: String(p.assunto ?? '').trim(),
        publicar_em: String(p.publicar_em ?? ''),
      }))
      setPreview({ mesAlvo: String(j.mesAlvo), cliente: String(j.cliente ?? 'Cliente'), posts })
    } finally {
      setBusy(false)
    }
  }

  async function gravar() {
    if (!preview || !feeId) return
    const posts = preview.posts.filter((p) => p.assunto.trim())
    if (!posts.length) { setAviso('Deixe pelo menos um post com assunto para gravar o rascunho.'); return }
    setBusy(true); setAviso(null)
    try {
      const { data, error } = await supabase.rpc('fn_pm_rascunho_proximo_mes_gravar', {
        p_fee_id: feeId,
        p_mes: `${preview.mesAlvo}-01`,
        p_posts: posts,
      })
      const r = (data ?? {}) as { ok?: boolean; erro?: string; itens?: number; ja_existia?: boolean }
      if (error || !r.ok) { setAviso(mensagemGravar(r.erro)); return }
      setOkMsg(r.ja_existia
        ? 'Já havia um planejamento deste mês para o cliente — nada foi duplicado.'
        : `Rascunho criado com ${r.itens} post(s) para ${rotuloMesAlvo(preview.mesAlvo)}. Revise e aprove no planejamento.`)
      onCriado?.()
    } finally {
      setBusy(false)
    }
  }

  function editarAssunto(i: number, valor: string) {
    setPreview((pv) => (pv ? { ...pv, posts: pv.posts.map((p, idx) => (idx === i ? { ...p, assunto: valor } : p)) } : pv))
  }
  function removerPost(i: number) {
    setPreview((pv) => (pv ? { ...pv, posts: pv.posts.filter((_, idx) => idx !== i) } : pv))
  }

  return (
    <>
      <button onClick={() => void abrir()} className={btn} data-testid="planejamento-rascunhar-proximo">
        <Wand2 size={15} /> Rascunhar próximo mês
      </button>

      <FormularioLateral
        aberto={aberto}
        aoFechar={() => setAberto(false)}
        titulo="Rascunhar próximo mês"
        subtitulo="A partir do escopo do fee, das datas do segmento e do que já foi feito este mês"
        ajudaChave="pm.fee.planejar"
        rodape={
          <div className="flex items-center justify-end gap-2">
            <button onClick={() => setAberto(false)} className="rounded-xl px-4 py-2.5 text-[length:var(--ps-fs-sm)] font-medium text-[color:var(--ps-texto-suave)] hover:opacity-80">Fechar</button>
            {!preview
              ? <button disabled={busy || !feeId} onClick={() => void gerar()} className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--ps-estrutura)] px-5 py-2.5 text-[length:var(--ps-fs-sm)] font-medium text-white disabled:opacity-40" data-testid="rascunho-gerar"><Wand2 size={15} /> {busy ? 'Montando…' : 'Montar rascunho'}</button>
              : <button disabled={busy} onClick={() => void gravar()} className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--ps-estrutura)] px-5 py-2.5 text-[length:var(--ps-fs-sm)] font-medium text-white disabled:opacity-40" data-testid="rascunho-gravar"><CalendarPlus size={15} /> {busy ? 'Gravando…' : 'Gravar como rascunho'}</button>}
          </div>
        }
      >
        <div className="space-y-4">
          {aviso && (
            <div className="rounded-xl border border-[color:var(--ps-borda)] bg-[color-mix(in_srgb,var(--ps-vermelho)_8%,transparent)] px-3 py-2.5 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto)]" role="alert">{aviso}</div>
          )}
          {okMsg && (
            <div className="rounded-xl border border-[color:var(--ps-borda)] bg-[color-mix(in_srgb,var(--ps-verde)_10%,transparent)] px-3 py-2.5 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto)]" role="status">{okMsg}</div>
          )}

          {!preview && (
            <label className="block" data-ajuda="pm.pauta.filtro.fee">
              <span className={rot}>Fee (contrato)<AjudaCampo chave="pm.pauta.filtro.fee" /></span>
              <select className={inp} value={feeId} onChange={(e) => setFeeId(e.target.value)} disabled={carregandoFees} data-testid="rascunho-fee">
                <option value="">{carregandoFees ? 'Carregando fees…' : fees.length ? 'Escolha o fee…' : 'Nenhum fee ativo com cliente'}</option>
                {fees.map((f) => <option key={f.id} value={f.id}>{f.cliente}</option>)}
              </select>
              <span className="mt-1 block text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">O número de posts vem da quantidade contratada no fee.</span>
            </label>
          )}

          {preview && (
            <div className="space-y-3">
              <div className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">
                <span className="font-semibold text-[color:var(--ps-texto)]">{preview.cliente}</span> · {rotuloMesAlvo(preview.mesAlvo)} · {preview.posts.length} post(s) propostos
              </div>
              <div className="flex items-center">
                <span className={rot}>Posts propostos (edite ou remova antes de gravar)<AjudaCampo chave="pm.post.assunto" /></span>
              </div>
              {preview.posts.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[color:var(--ps-borda)] px-3 py-6 text-center text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">
                  Nenhum post — monte de novo escolhendo um fee com escopo contratado.
                </div>
              ) : (
                <ul className="space-y-2">
                  {preview.posts.map((p, i) => (
                    <li key={i} className="flex items-start gap-2 rounded-xl border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] p-2.5">
                      <div className="flex-1" data-ajuda="pm.post.assunto">
                        <input className={inp} value={p.assunto} onChange={(e) => editarAssunto(i, e.target.value)} data-testid="rascunho-post-assunto" aria-label="Assunto do post" />
                        <span className="mt-1 block text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">{p.tipo_servico} · {p.publicar_em}</span>
                      </div>
                      <button onClick={() => removerPost(i)} aria-label="remover post do rascunho" className="rounded-full p-2 text-[color-mix(in_srgb,var(--ps-vermelho)_80%,var(--ps-texto))] hover:bg-[color-mix(in_srgb,var(--ps-vermelho)_8%,transparent)]" data-testid="rascunho-post-remover"><Trash2 size={16} /></button>
                    </li>
                  ))}
                </ul>
              )}
              <button onClick={() => { setPreview(null); setAviso(null); setOkMsg(null) }} className="text-[length:var(--ps-fs-sm)] font-medium text-[color:var(--ps-destaque)] hover:opacity-80">Escolher outro fee</button>
            </div>
          )}
        </div>
      </FormularioLateral>
    </>
  )
}
