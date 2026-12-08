"use client";
// Atribuir função em lote (P&M · acessos · PARTE 2, CEO 02/12): escolhe UMA função e aplica a
// várias pessoas de uma vez. Reusa a RPC com guarda fn_acessos_definir_papel_rbac (uma chamada por
// pessoa: a trava do servidor valida empresa + quem gere + função da vertical, nunca escala admin).
// Front-only; não cria backend. A ajuda do seletor de função vem do próprio SeletorPapelReal.
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { Layers, Users } from "lucide-react";
import { SeletorPapelReal, type PapelRbac } from "./SeletorPapelReal";

const GO = "var(--ps-gold,#C8941A)", BG = "var(--ps-bg,#FAF7F2)", BG2 = "var(--ps-bg2,#FFFFFF)", BG3 = "var(--ps-bg3,#F0ECE3)",
  BD = "var(--ps-border,#E0D8CC)", TX = "var(--ps-text,#3D2314)", TXM = "var(--ps-text-m,#6B5D4F)", TXD = "var(--ps-text-d,#9C8E80)",
  OK = "var(--ps-ok,#15803D)", ERRO = "var(--ps-erro,#B91C1C)";

export type PessoaLote = { user_id: string; email: string; nome: string | null; is_master: boolean };

export default function AtribuirFuncaoEmLote({ companyId, pessoas, papeisRbac, papelAtual, onSaved }: {
  companyId: string; pessoas: PessoaLote[]; papeisRbac: PapelRbac[]; papelAtual: Record<string, string>; onSaved: () => void;
}) {
  const [aberto, setAberto] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [papelSlug, setPapelSlug] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);

  if (papeisRbac.length === 0) return null; // sem funções no catálogo da vertical → não mostra o lote

  const toggle = (uid: string) => setSel((prev) => { const n = new Set(prev); n.has(uid) ? n.delete(uid) : n.add(uid); return n; });
  const todos = () => setSel((prev) => (prev.size === pessoas.length ? new Set() : new Set(pessoas.map((p) => p.user_id))));
  const nomeFuncao = papeisRbac.find((r) => r.slug === papelSlug)?.nome ?? papelSlug;

  async function aplicar() {
    if (!papelSlug) { setMsg({ ok: false, t: "Escolha a função a aplicar." }); return; }
    if (sel.size === 0) { setMsg({ ok: false, t: "Marque ao menos uma pessoa." }); return; }
    setBusy(true); setMsg(null);
    let ok = 0; const falhas: string[] = [];
    for (const uid of sel) {
      const { data, error } = await supabase.rpc("fn_acessos_definir_papel_rbac", { p_company_id: companyId, p_user_id: uid, p_papel_slug: papelSlug });
      const r = data as { ok?: boolean; erro?: string } | null;
      if (error || !r?.ok) { const p = pessoas.find((x) => x.user_id === uid); falhas.push(`${p?.nome || p?.email || uid}: ${error?.message || r?.erro || "falha"}`); }
      else ok++;
    }
    setBusy(false);
    setMsg({ ok: falhas.length === 0, t: `Função "${nomeFuncao}" aplicada a ${ok} pessoa(s).` + (falhas.length ? ` Não aplicou em ${falhas.length}: ${falhas.join(" · ")}` : "") });
    if (ok > 0) { setSel(new Set()); onSaved(); }
  }

  return (
    <div style={{ background: BG2, border: `1px solid ${BD}`, borderRadius: 12, padding: 12, marginBottom: 12 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, textTransform: "uppercase", letterSpacing: 0.5, color: TXM, fontWeight: 800 }}>
          <Layers size={15} color={GO} /> Atribuir função em lote
        </span>
        <button onClick={() => setAberto((v) => !v)}
          style={{ display: "inline-flex", alignItems: "center", gap: 6, background: aberto ? BG3 : GO, color: aberto ? TX : BG2, border: `1px solid ${aberto ? BD : GO}`, borderRadius: 8, padding: "6px 12px", fontWeight: 700, cursor: "pointer", fontSize: 12.5 }}>
          {aberto ? "Fechar" : "Atribuir em lote"}
        </button>
      </div>

      {aberto && (
        <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ fontSize: 12.5, color: TXM }}>
            Escolha a função e marque as pessoas: a mesma função é aplicada a todas de uma vez. Substitui a função atual de quem já tem.
          </div>

          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: TXM, marginBottom: 6, display: "inline-flex", alignItems: "center", gap: 6 }}>
              <Users size={14} color={GO} /> Função a aplicar
            </div>
            <SeletorPapelReal papeis={papeisRbac} value={papelSlug} onChange={setPapelSlug} testId="papel-lote"
              selectStyle={{ padding: "8px 12px", borderRadius: 8, border: `1px solid ${BD}`, background: BG, color: TX, fontWeight: 600, maxWidth: 360 }} />
          </div>

          <div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", marginBottom: 6 }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: TXM }}>Pessoas · {sel.size}/{pessoas.length} selecionada(s)</span>
              <button onClick={todos} style={{ background: "none", border: `1px solid ${BD}`, borderRadius: 8, padding: "4px 10px", color: TXM, fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
                {sel.size === pessoas.length ? "Limpar seleção" : "Selecionar todos"}
              </button>
            </div>
            {/* checkboxes de seleção de pessoa — self-evident; cobertura RD-95 pelo data-ajuda do grupo */}
            <div data-ajuda="acessos.funcao_lote.pessoas" style={{ display: "flex", flexDirection: "column", gap: 4, maxHeight: 280, overflowY: "auto", border: `1px solid ${BD}`, borderRadius: 8, padding: 8, background: BG }}>
              {pessoas.length === 0 && <span style={{ color: TXD, fontSize: 13 }}>Nenhuma pessoa nesta empresa.</span>}
              {pessoas.map((p) => {
                const atual = papelAtual[p.user_id];
                const atualNome = atual ? (papeisRbac.find((r) => r.slug === atual)?.nome ?? atual) : null;
                return (
                  <label key={p.user_id} data-ajuda="acessos.funcao_lote.pessoas" style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: TX, cursor: "pointer", padding: "3px 2px" }}>
                    <input type="checkbox" checked={sel.has(p.user_id)} onChange={() => toggle(p.user_id)} aria-label={`Selecionar ${p.nome || p.email}`} />
                    <span style={{ fontWeight: 700 }}>{p.nome || p.email}</span>
                    {p.nome && <span style={{ color: TXD, fontSize: 11 }}>{p.email}</span>}
                    {atualNome && <span style={{ color: TXM, fontSize: 11 }}>· hoje: {atualNome}</span>}
                  </label>
                );
              })}
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <button disabled={busy} onClick={() => void aplicar()}
              style={{ display: "inline-flex", alignItems: "center", gap: 6, background: GO, color: BG2, border: "none", borderRadius: 8, padding: "9px 16px", fontWeight: 700, cursor: busy ? "default" : "pointer", opacity: busy ? 0.6 : 1 }}>
              <Layers size={15} /> {busy ? "Aplicando…" : `Aplicar função a ${sel.size || 0} pessoa(s)`}
            </button>
            {msg && <span style={{ fontSize: 13, fontWeight: 600, color: msg.ok ? OK : ERRO }}>{msg.t}</span>}
          </div>
        </div>
      )}
    </div>
  );
}
