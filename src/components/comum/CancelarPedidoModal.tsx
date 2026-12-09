"use client"

// SPEC (CEO/Eng. Chefe) "Cancelar pedido + nota juntos" — modal COMPARTILHADO entre o Vender e Faturar
// (/dashboard/commerce/otc) e a lista de Pedidos (/dashboard/pedidos). Um só caminho, sem paralelo.
//
// Orquestra, nesta ordem:
//   1) se há NFS-e AUTORIZADA vinculada → cancela no PROVEDOR pela rota /api/fiscal/nfse/cancelar
//      (que confirma o aceite REAL — RD-04). Se a prefeitura NÃO aceita, mostra o motivo cru e PARA:
//      o pedido NÃO é cancelado (nada de "meio cancelado").
//   2) só então fn_pedido_cancelar (cancela o pedido + parcelas previstas e limpa o vínculo fiscal, para
//      o pedido cancelado não ser "revertido" por um sync posterior da NFS-e).
//
// As chaves de ajuda ("?") vivem na rota /dashboard/commerce/otc (migration do cancelamento) e são
// buscadas por essa rota em qualquer tela — por isso o `rota` fixo abaixo.

import { useEffect, useMemo, useState } from "react"
import { X } from "lucide-react"
import { supabase } from "@/lib/supabase"
import { authFetch } from "@/lib/authFetch"
import { erroAmigavel } from "@/lib/erroAmigavel"
import { AjudaCampo } from "@/components/ajuda/AjudaCampo"

const AJUDA_ROTA = "/dashboard/commerce/otc"

const C = {
  espresso: "#3D2314", espressoM: "#6B5D4F", offWhite: "#FAF7F2", white: "#FFFFFF",
  cream: "#F0ECE3", border: "#E0D8CC", gold: "#C8941A",
  amber: "#C88A1A", amberBg: "#FFF8E1", red: "#EF4444", redBg: "#FEE2E2",
}

const fmtBRL = (v: number | null | undefined) =>
  (Number(v) || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })

export type PedidoCancelar = {
  id: string
  numero: string | null
  cliente_nome: string | null
  total: number | null
  company_id: string
}

type Motivo = { id: string; nome: string; exige_descricao: boolean }

export function CancelarPedidoModal({ pedido, nfseAutorizada, notaId, notaNumero, onClose, onDone }: {
  pedido: PedidoCancelar
  nfseAutorizada: boolean
  notaId: string | null
  notaNumero: string | null
  onClose: () => void
  onDone: (novoStatus: string) => void | Promise<void>
}) {
  const [motivos, setMotivos] = useState<Motivo[]>([])
  const [carregando, setCarregando] = useState(true)
  const [motivoId, setMotivoId] = useState("")
  const [texto, setTexto] = useState("")
  const [justificativa, setJustificativa] = useState("")
  const [salvando, setSalvando] = useState(false)
  const [etapa, setEtapa] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    ;(async () => {
      const { data } = await supabase
        .from("erp_motivo_perda")
        .select("id,nome,exige_descricao")
        .eq("company_id", pedido.company_id).eq("ativo", true)
        .order("ordem", { ascending: true, nullsFirst: false }).order("nome")
      if (!alive) return
      const lista = (data as Motivo[] | null) ?? []
      setMotivos(lista)
      if (lista.length === 1) setMotivoId(lista[0].id)
      setCarregando(false)
    })()
    return () => { alive = false }
  }, [pedido.company_id])

  const motivoSel = useMemo(() => motivos.find((m) => m.id === motivoId) ?? null, [motivos, motivoId])
  const exigeTexto = !!motivoSel?.exige_descricao
  const justificativaCurta = nfseAutorizada && justificativa.trim().length < 15

  async function confirmar() {
    if (!motivoId) { setErro("Escolha o motivo da perda."); return }
    if (exigeTexto && !texto.trim()) { setErro("Este motivo exige uma descrição."); return }
    if (nfseAutorizada && justificativa.trim().length < 15) {
      setErro("A justificativa do cancelamento da NFS-e precisa de pelo menos 15 caracteres."); return
    }
    setSalvando(true); setErro(null)

    // 1) Cancela a NFS-e autorizada no provedor ANTES. Só segue com o aceite real (RD-04).
    if (nfseAutorizada && notaId) {
      setEtapa("Cancelando a NFS-e na prefeitura…")
      try {
        const resp = await authFetch("/api/fiscal/nfse/cancelar", {
          method: "POST",
          body: JSON.stringify({ notaId, justificativa: justificativa.trim() }),
        })
        const jr = await resp.json().catch(() => null) as { ok?: boolean; mensagem?: string; motivo?: string } | null
        if (!resp.ok || !jr?.ok) {
          setErro(jr?.motivo || jr?.mensagem || "A prefeitura não aceitou o cancelamento da NFS-e. O pedido NÃO foi cancelado.")
          setSalvando(false); setEtapa(null); return
        }
      } catch {
        setErro("Não foi possível falar com o provedor para cancelar a NFS-e. O pedido NÃO foi cancelado — tente novamente.")
        setSalvando(false); setEtapa(null); return
      }
    }

    // 2) Cancela o pedido (e parcelas previstas) + limpa o vínculo fiscal.
    setEtapa("Cancelando o pedido…")
    const { data, error } = await supabase.rpc("fn_pedido_cancelar", {
      p_pedido_id: pedido.id, p_motivo_perda_id: motivoId, p_motivo_texto: texto.trim() || null,
    })
    setSalvando(false); setEtapa(null)
    if (error) { setErro(erroAmigavel(error, "Não foi possível cancelar o pedido.")); return }
    const r = data as { ok?: boolean; erro?: string; status?: string } | null
    if (!r?.ok) { setErro(r?.erro ?? "Não foi possível cancelar o pedido."); return }
    await onDone(r.status ?? "cancelado")
  }

  const bloqueado = salvando || carregando || !motivoId || justificativaCurta || (exigeTexto && !texto.trim())
  const btnBase: React.CSSProperties = { minHeight: 40, padding: "0 14px", borderRadius: 8, fontSize: 13, fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 6 }

  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.45)", zIndex: 98, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: "min(460px, 100%)", background: C.offWhite, border: `1px solid ${C.border}`, borderRadius: 12, boxShadow: "0 16px 48px rgba(0,0,0,0.25)", overflow: "hidden" }}>
        <div style={{ padding: "16px 20px", borderBottom: `1px solid ${C.border}`, display: "flex", alignItems: "center", gap: 10 }}>
          <X size={18} style={{ color: C.red }} />
          <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: C.espresso }}>Cancelar pedido{nfseAutorizada ? " e nota" : ""}</h3>
        </div>
        <div style={{ padding: 20, display: "flex", flexDirection: "column", gap: 12, fontSize: 13, color: C.espresso }}>
          <p style={{ margin: 0, lineHeight: 1.5 }}>
            Pedido <strong style={{ fontFamily: "monospace" }}>{pedido.numero ?? "—"}</strong> de <strong>{pedido.cliente_nome ?? "—"}</strong> ({fmtBRL(pedido.total)}).
          </p>

          {nfseAutorizada && (
            <div style={{ background: C.amberBg, border: `1px solid ${C.amber}55`, borderRadius: 8, padding: 10, display: "flex", flexDirection: "column", gap: 8 }}>
              <p style={{ margin: 0, fontSize: 12, color: C.espresso, lineHeight: 1.5 }}>
                Há uma <strong>NFS-e autorizada</strong> (nº {notaNumero ?? "—"}) vinculada. Ela será <strong>cancelada na prefeitura</strong> antes do pedido. O cancelamento só vale se a prefeitura aceitar.
              </p>
              <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <span style={{ fontSize: 11, color: C.espressoM, fontWeight: 600, display: "flex", alignItems: "center", gap: 4 }}>Justificativa do cancelamento da NFS-e<AjudaCampo chave="pedidos.cancelar_justificativa_nota" rota={AJUDA_ROTA} /></span>
                <textarea value={justificativa} onChange={(e) => setJustificativa(e.target.value)} rows={2} placeholder="Mínimo de 15 caracteres — ex.: venda cancelada a pedido do cliente."
                  style={{ padding: "8px 10px", borderRadius: 8, border: `1px solid ${justificativaCurta ? C.red : C.border}`, fontSize: 13, background: C.white, color: C.espresso, resize: "vertical" }} />
                {justificativaCurta && <span style={{ fontSize: 11, color: C.red }}>Faltam {15 - justificativa.trim().length} caractere(s).</span>}
              </label>
            </div>
          )}

          {carregando ? (
            <p style={{ fontSize: 12, color: C.espressoM, margin: 0 }}>Carregando motivos…</p>
          ) : (
            <>
              <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <span style={{ fontSize: 11, color: C.espressoM, fontWeight: 600, display: "flex", alignItems: "center", gap: 4 }}>Motivo da perda<AjudaCampo chave="otc.perda.motivo" rota={AJUDA_ROTA} /></span>
                <select value={motivoId} onChange={(e) => setMotivoId(e.target.value)}
                  style={{ padding: "8px 10px", borderRadius: 8, border: `1px solid ${C.border}`, fontSize: 13, background: C.white, color: C.espresso }}>
                  <option value="">{motivos.length === 0 ? "Nenhum motivo cadastrado" : "Selecione…"}</option>
                  {motivos.map((m) => <option key={m.id} value={m.id}>{m.nome}{m.exige_descricao ? " (exige descrição)" : ""}</option>)}
                </select>
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <span style={{ fontSize: 11, color: C.espressoM, fontWeight: 600, display: "flex", alignItems: "center", gap: 4 }}>Descrição {exigeTexto ? "(obrigatória)" : "(opcional)"}<AjudaCampo chave="otc.perda.descricao" rota={AJUDA_ROTA} /></span>
                <textarea value={texto} onChange={(e) => setTexto(e.target.value)} rows={2} placeholder="O que aconteceu?"
                  style={{ padding: "8px 10px", borderRadius: 8, border: `1px solid ${C.border}`, fontSize: 13, background: C.white, color: C.espresso, resize: "vertical" }} />
              </label>
            </>
          )}

          {etapa && <p style={{ fontSize: 12, color: C.espressoM, margin: 0 }}>{etapa}</p>}
          {erro && (
            <div role="alert" style={{ display: "flex", gap: 8, alignItems: "flex-start", background: C.redBg, border: `1px solid ${C.red}55`, borderRadius: 8, padding: 10, fontSize: 12, color: C.red }}>
              <X size={14} style={{ flexShrink: 0, marginTop: 1 }} /><span>{erro}</span>
            </div>
          )}
        </div>
        <div style={{ padding: "14px 20px", borderTop: `1px solid ${C.border}`, display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button onClick={onClose} disabled={salvando} style={{ ...btnBase, background: C.white, color: C.espresso, border: `1px solid ${C.border}`, opacity: salvando ? 0.6 : 1, cursor: salvando ? "not-allowed" : "pointer" }}>Voltar</button>
          <button onClick={() => void confirmar()} disabled={bloqueado} data-testid="pedido-cancelar-confirmar"
            style={{ ...btnBase, background: C.red, color: C.white, border: "none", opacity: bloqueado ? 0.6 : 1, cursor: bloqueado ? "not-allowed" : "pointer" }}>
            <X size={14} /> {salvando ? "Cancelando…" : `Cancelar pedido${nfseAutorizada ? " e nota" : ""}`}
          </button>
        </div>
      </div>
    </div>
  )
}
