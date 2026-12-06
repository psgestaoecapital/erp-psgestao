"use client";
// Orçamento (CEO 24/11) — painel de FINALIZAÇÃO: depois de salvar, o usuário escolhe como entregar
// a proposta. Salvar funciona sozinho; o envio é sempre por ação do usuário, nunca automático.
// Reusa a proposta pública (hash_publico) e o link que já existem — NÃO recria PDF nem página pública.
// Lista de ações EXTENSÍVEL (o CEO pediu "várias opções"). RD-95/96/98/100, mobile.
//
// Eng. Chefe 04/12 (FC Pisos e Tryo):
//  • DESTINATÁRIO EDITÁVEL: "Enviar por e-mail" e "Enviar por WhatsApp" abrem o campo "Para", já com o e-mail/telefone
//    do cliente, editável, com os contatos do cliente para escolher; valida o formato; opcional "salvar este contato
//    no cliente" (desmarcado). O destinatário usado fica no histórico do orçamento.
//  • "Não foi possível gerar o link": o hash_publico é varchar(32) e é gerado pelo banco no INSERT. O painel gerava
//    outro de 40 caracteres e o update caía. Agora usa o hash que já existe (relê do banco) e, se faltar, gera um de 32.

import { useEffect, useState } from "react";
import { X, Printer, Download, Mail, MessageCircle, Link2, Check, ArrowLeft, Send } from "lucide-react";
import { supabaseBrowser } from "@/lib/authFetch";
import { APP_URL } from "@/lib/appUrl";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";
import { soDigitos, validarDestino, type Canal } from "@/lib/orcamento/envioDestino";

export interface OrcParaFinalizar {
  id: string;
  numero: string;
  hash_publico: string | null;
  company_id?: string | null;
  cliente_id?: string | null;
  cliente_nome?: string | null;
  cliente_email?: string | null;
  cliente_telefone?: string | null;
  pdf_url?: string | null;
}

type Contato = { id: string; nome: string; email: string | null; telefone: string | null; celular: string | null; whatsapp: string | null };

export function FinalizarOrcamentoModal({ orc, onClose }: { orc: OrcParaFinalizar; onClose: () => void }) {
  const [hash, setHash] = useState<string | null>(orc.hash_publico);
  const [msg, setMsg] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [busy, setBusy] = useState(false);

  // Passo "Para" (e-mail / WhatsApp)
  const [canal, setCanal] = useState<Canal | null>(null);
  const [para, setPara] = useState("");
  const [erroPara, setErroPara] = useState<string | null>(null);
  const [contatos, setContatos] = useState<Contato[]>([]);
  const [salvarContato, setSalvarContato] = useState(false);
  const [nomeContato, setNomeContato] = useState("");

  // Contatos do cliente (agenda erp_contatos). Sem cliente cadastrado ou sem contatos: lista vazia, segue normal.
  useEffect(() => {
    if (!orc.cliente_id) return;
    let vivo = true;
    (async () => {
      try {
        const supabase = supabaseBrowser();
        let q = supabase.from("erp_contatos").select("id, nome, email, telefone, celular, whatsapp")
          .eq("entidade_tipo", "cliente").eq("entidade_id", orc.cliente_id).eq("ativo", true).order("nome").limit(50);
        if (orc.company_id) q = q.eq("company_id", orc.company_id);
        const { data } = await q;
        if (vivo) setContatos((data ?? []) as Contato[]);
      } catch { /* sem agenda: só o e-mail/telefone do cliente */ }
    })();
    return () => { vivo = false; };
  }, [orc.cliente_id, orc.company_id]);

  // Garante o link público. O banco já cria o hash no INSERT; se o painel abriu sem ele, relê antes de gerar.
  async function garantirHash(): Promise<string | null> {
    if (hash) return hash;
    setBusy(true);
    try {
      const supabase = supabaseBrowser();
      const { data: atual } = await supabase.from("erp_orcamentos").select("hash_publico").eq("id", orc.id).maybeSingle();
      const existente = (atual as { hash_publico?: string | null } | null)?.hash_publico;
      if (existente) { setHash(existente); return existente; }
      // hash_publico é varchar(32): 32 hex (um UUID sem hífens).
      const novo = crypto.randomUUID().replace(/-/g, "");
      const { error } = await supabase.from("erp_orcamentos").update({ hash_publico: novo }).eq("id", orc.id);
      if (error) {
        setMsg("Não foi possível gerar o link da proposta. Feche, abra o orçamento de novo e tente outra vez; se continuar, chame o suporte.");
        return null;
      }
      setHash(novo);
      return novo;
    } finally { setBusy(false); }
  }

  async function registrarEnvio(c: Canal, destino: string) {
    try {
      const supabase = supabaseBrowser();
      await supabase.from("erp_orcamentos").update({ enviado_em: new Date().toISOString(), enviado_canal: c }).eq("id", orc.id);
      if (orc.company_id) {
        await supabase.from("erp_orcamento_historico").insert({
          orcamento_id: orc.id, company_id: orc.company_id, evento: `enviado_${c}`,
          detalhe: `Proposta enviada por ${c === "email" ? "e-mail" : "WhatsApp"} para ${destino}`,
        });
      }
    } catch { /* registro é best-effort; não bloqueia o envio */ }
  }

  const link = (h: string) => `${APP_URL}/orcamento/${h}`;

  async function imprimir() {
    const h = await garantirHash(); if (!h) return;
    window.open(`${link(h)}?imprimir=1`, "_blank");
  }
  async function baixarPdf() {
    const h = await garantirHash(); if (!h) return;
    // PDF REAL (arquivo .pdf): rota /api/orcamento/<hash>/pdf (pdf-lib, cabeçalho dos 3 logos + itens + totais).
    window.open(`${APP_URL}/api/orcamento/${h}/pdf`, "_blank");
  }
  function abrirPara(c: Canal) {
    setMsg(null); setErroPara(null); setSalvarContato(false); setNomeContato("");
    setPara((c === "email" ? orc.cliente_email : orc.cliente_telefone) || "");
    setCanal(c);
  }
  // Opções da lista de contatos para o canal escolhido (sem repetir o que já é o do cliente)
  const opcoes = (c: Canal) => {
    const vistos = new Set<string>();
    const out: Array<{ rotulo: string; valor: string }> = [];
    const add = (rotulo: string, valor: string | null | undefined) => {
      const v = (valor || "").trim(); if (!v) return;
      const k = c === "email" ? v.toLowerCase() : v.replace(/\D/g, "");
      if (vistos.has(k)) return; vistos.add(k); out.push({ rotulo, valor: v });
    };
    add(orc.cliente_nome ? `${orc.cliente_nome} (cadastro)` : "Cliente (cadastro)", c === "email" ? orc.cliente_email : orc.cliente_telefone);
    for (const ct of contatos) {
      if (c === "email") add(ct.nome, ct.email);
      else add(ct.nome, ct.whatsapp || ct.celular || ct.telefone);
    }
    return out;
  };
  const jaConhecido = (c: Canal, v: string) => opcoes(c).some((o) => (c === "email" ? o.valor.toLowerCase() === v.trim().toLowerCase() : o.valor.replace(/\D/g, "") === v.replace(/\D/g, "")));

  async function enviarPara() {
    if (!canal) return;
    const problema = validarDestino(canal, para);
    if (problema) { setErroPara(problema); return; }
    if (salvarContato && !nomeContato.trim()) { setErroPara("Informe o nome do contato para salvar no cliente."); return; }
    const h = await garantirHash(); if (!h) return;
    const destino = para.trim();
    const saudacao = `Olá${orc.cliente_nome ? " " + orc.cliente_nome : ""}!`;
    if (canal === "email") {
      const assunto = encodeURIComponent(`Proposta ${orc.numero}`);
      const corpo = encodeURIComponent(`${saudacao}\n\nSegue a proposta ${orc.numero}:\n${link(h)}\n\nQualquer dúvida, estou à disposição.`);
      window.open(`mailto:${encodeURIComponent(destino)}?subject=${assunto}&body=${corpo}`, "_blank");
    } else {
      const texto = encodeURIComponent(`${saudacao} Segue a proposta ${orc.numero}: ${link(h)}`);
      window.open(`https://wa.me/${soDigitos(destino)}?text=${texto}`, "_blank");
    }
    await registrarEnvio(canal, destino);
    let aviso = `${canal === "email" ? "E-mail" : "WhatsApp"} aberto para ${destino}.`;
    if (salvarContato && orc.cliente_id && orc.company_id) {
      try {
        const supabase = supabaseBrowser();
        const dados = canal === "email" ? { email: destino } : { whatsapp: destino };
        const { data, error } = await supabase.rpc("fn_crm_contato_salvar", {
          p_company_id: orc.company_id, p_dados: { id: null, cliente_id: orc.cliente_id, nome: nomeContato.trim(), ...dados },
        });
        const r = data as { ok?: boolean; erro?: string } | null;
        aviso += error || r?.ok === false ? ` O contato não foi salvo no cliente${r?.erro ? ": " + r.erro : ""}.` : " Contato salvo no cliente.";
        if (!error && r?.ok !== false) setContatos((l) => [...l, { id: String((r as { id?: string } | null)?.id ?? Date.now()), nome: nomeContato.trim(), email: canal === "email" ? destino : null, telefone: null, celular: null, whatsapp: canal === "whatsapp" ? destino : null }]);
      } catch { aviso += " O contato não foi salvo no cliente."; }
    }
    setMsg(aviso);
    setCanal(null);
  }
  async function copiarLink() {
    const h = await garantirHash(); if (!h) return;
    try { await navigator.clipboard.writeText(link(h)); setCopiado(true); setTimeout(() => setCopiado(false), 2000); }
    catch { setMsg("Link: " + link(h)); }
  }

  // Lista EXTENSÍVEL de canais — acrescentar um novo canal = uma linha aqui.
  const acoes: Array<{ id: string; label: string; descricao: string; icon: typeof Printer; cor: string; onClick: () => void }> = [
    { id: "imprimir", label: "Imprimir", descricao: "Abre a proposta e manda para a impressora", icon: Printer, cor: "#3D2314", onClick: imprimir },
    { id: "pdf", label: "Baixar PDF", descricao: "Salva a proposta em PDF", icon: Download, cor: "#2563EB", onClick: baixarPdf },
    { id: "email", label: "Enviar por e-mail", descricao: orc.cliente_email ? `Para ${orc.cliente_email} (pode trocar)` : "Você escolhe para quem vai", icon: Mail, cor: "#B45309", onClick: () => abrirPara("email") },
    { id: "whatsapp", label: "Enviar por WhatsApp", descricao: orc.cliente_telefone ? `Para ${orc.cliente_telefone} (pode trocar)` : "Você escolhe para quem vai", icon: MessageCircle, cor: "#059669", onClick: () => abrirPara("whatsapp") },
    { id: "copiar", label: copiado ? "Link copiado!" : "Copiar link da proposta", descricao: "Cola onde quiser", icon: copiado ? Check : Link2, cor: "#7C3AED", onClick: copiarLink },
  ];

  const inp = "w-full rounded-lg border border-[#3D2314]/15 bg-white px-3 py-2.5 text-sm text-[#3D2314] outline-none focus:border-[#C8941A]";

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" onClick={onClose}>
      <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-[#FAF7F2] p-5 shadow-xl sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-1 flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 text-base font-semibold text-[#3D2314]">
            Proposta {orc.numero} salva
            <AjudaCampo chave="orcamentos.finalizar" rota="/dashboard/orcamentos" />
          </h3>
          <button onClick={onClose} aria-label="Fechar" className="rounded-lg p-1.5 text-[#3D2314]/60 hover:bg-[#3D2314]/5"><X size={18} /></button>
        </div>

        {msg && <div className="mb-3 break-all rounded-lg bg-amber-50 p-2 text-xs text-amber-800" data-testid="finalizar-msg">{msg}</div>}

        {canal ? (
          <div data-testid="finalizar-para">
            <button onClick={() => setCanal(null)} className="mb-3 flex items-center gap-1 text-xs font-medium text-[#3D2314]/70 hover:text-[#3D2314]">
              <ArrowLeft size={14} /> Voltar às opções
            </button>
            <div className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-[#3D2314]">
              {canal === "email" ? "Enviar por e-mail" : "Enviar por WhatsApp"}
            </div>
            <div data-ajuda={canal === "email" ? "orcamentos.envio.para_email" : "orcamentos.envio.para_whatsapp"}>
            <label className="mb-1 mt-3 flex items-center gap-1 text-xs font-medium text-[#3D2314]/70">
              Para
              <AjudaCampo chave={canal === "email" ? "orcamentos.envio.para_email" : "orcamentos.envio.para_whatsapp"} rota="/dashboard/orcamentos" />
            </label>
            <input
              value={para} autoFocus data-testid="finalizar-para-input"
              onChange={(e) => { setPara(e.target.value); setErroPara(null); }}
              type={canal === "email" ? "email" : "tel"} inputMode={canal === "email" ? "email" : "tel"}
              placeholder={canal === "email" ? "compras@empresa.com.br" : "(11) 98888-7777"} className={inp}
            />
            {erroPara && <div className="mt-1 text-xs text-red-700">{erroPara}</div>}
            </div>

            {opcoes(canal).length > 0 && (
              <div className="mt-3">
                <div className="mb-1 flex items-center gap-1 text-xs font-medium text-[#3D2314]/70">
                  Contatos do cliente
                  <AjudaCampo chave="orcamentos.envio.contatos" rota="/dashboard/orcamentos" />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {opcoes(canal).map((o) => {
                    const ativo = canal === "email" ? o.valor.toLowerCase() === para.trim().toLowerCase() : o.valor.replace(/\D/g, "") === para.replace(/\D/g, "");
                    return (
                      <button key={o.valor} onClick={() => { setPara(o.valor); setErroPara(null); }}
                        className={`rounded-full border px-3 py-1.5 text-left text-xs ${ativo ? "border-[#C8941A] bg-[#C8941A]/10 text-[#3D2314]" : "border-[#3D2314]/15 bg-white text-[#3D2314]/80 hover:border-[#C8941A]"}`}>
                        <span className="font-medium">{o.rotulo}</span> · {o.valor}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {orc.cliente_id && para.trim() && !jaConhecido(canal, para) && (
              <div className="mt-3 rounded-lg border border-[#3D2314]/10 bg-white p-3">
                <label className="flex items-center gap-2 text-xs text-[#3D2314]">
                  <input type="checkbox" checked={salvarContato} onChange={(e) => setSalvarContato(e.target.checked)} data-testid="finalizar-salvar-contato" />
                  Salvar este contato no cliente
                  <AjudaCampo chave="orcamentos.envio.salvar_contato" rota="/dashboard/orcamentos" />
                </label>
                {salvarContato && (
                  <div className="mt-2" data-ajuda="orcamentos.envio.nome_contato">
                    <label className="mb-1 flex items-center gap-1 text-xs font-medium text-[#3D2314]/70">
                      Nome do contato
                      <AjudaCampo chave="orcamentos.envio.nome_contato" rota="/dashboard/orcamentos" />
                    </label>
                    <input value={nomeContato} onChange={(e) => setNomeContato(e.target.value)} maxLength={120} placeholder="Ex.: Ana — Compras" className={inp} />
                  </div>
                )}
              </div>
            )}

            <button onClick={enviarPara} disabled={busy} data-testid="finalizar-enviar"
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-lg bg-[#3D2314] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#2A180D] disabled:opacity-50">
              <Send size={16} /> {canal === "email" ? "Abrir e-mail" : "Abrir WhatsApp"}
            </button>
            <p className="mt-2 text-[11px] text-[#3D2314]/55">O envio sai do seu e-mail/WhatsApp. O destinatário fica registrado no histórico do orçamento.</p>
          </div>
        ) : (
          <>
            <p className="mb-4 text-xs text-[#3D2314]/60">Como você quer entregar a proposta? Enviar é opcional — você pode só fechar.</p>
            <div className="space-y-2">
              {acoes.map((a) => {
                const Icon = a.icon;
                return (
                  <button key={a.id} onClick={a.onClick} disabled={busy}
                    className="flex w-full items-center gap-3 rounded-xl border border-[#3D2314]/10 bg-white px-4 py-3 text-left transition hover:border-[#C8941A] hover:bg-[#C8941A]/5 disabled:opacity-50">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg" style={{ background: a.cor + "15", color: a.cor }}>
                      <Icon size={18} />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-[#3D2314]">{a.label}</span>
                      <span className="block truncate text-xs text-[#3D2314]/55">{a.descricao}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            <button onClick={onClose} className="mt-4 w-full rounded-lg border border-[#3D2314]/15 bg-white px-4 py-2 text-sm font-medium text-[#3D2314]/80 hover:bg-[#3D2314]/5">
              Fechar (só salvar)
            </button>
          </>
        )}
      </div>
    </div>
  );
}
