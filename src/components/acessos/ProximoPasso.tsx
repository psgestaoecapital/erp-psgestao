"use client";
// Admin › Acessos · "o sistema diz o próximo passo" (CEO 09/12). Depois de CRIAR, RECADASTRAR ou CORRIGIR uma
// pessoa — e em cada pessoa/convite da lista — a tela diz o que fazer AGORA, com os botões prontos e o porquê.
// Origem: master excluiu e recadastrou um vendedor que JÁ tinha conta e JÁ entrava → o convite devolveu
// acao='vinculado' e a tela não mostrava nada → o master achou que faltava permissão (não faltava).
//
// 🛡️ SITUAÇÃO 3 (já entrou) NUNCA mostra link de recuperação, nem na tela nem no WhatsApp: a mensagem poderia
//    ser encaminhada e daria a senha da conta a quem a tivesse. O link de senha continua saindo só por e-mail
//    (rota /api/acessos/enviar-link, que gera o link de recuperação no servidor).
//    SITUAÇÃO 2 (tem conta e nunca entrou) manda pelo WhatsApp o LINK DE PRIMEIRO ACESSO (PR 2): token de uso único
//    que some no primeiro login, por isso é seguro de encaminhar — diferente do link de recuperação.
import { useState } from "react";
import { Send, MessageCircle, Copy, Check, AlertTriangle, Mail, X, Pencil } from "lucide-react";
import { mascararEmail, type UltimoEnvio } from "@/lib/acessos/enviarLink";
import { chamarEnviarLink } from "@/lib/acessos/enviarLinkClient";
import { cancelarConvite, corrigirEmailConvite, corrigirEmailConta, gerarLinkPrimeiroAcesso } from "@/lib/acessos/acoesClient";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";

const GO = "var(--ps-gold,#C8941A)", BG = "var(--ps-bg,#FAF7F2)", BG2 = "var(--ps-bg2,#FFFFFF)", BG3 = "var(--ps-bg3,#F0ECE3)",
  BD = "var(--ps-border,#E0D8CC)", TX = "var(--ps-text,#3D2314)", TXM = "var(--ps-text-m,#6B5D4F)", TXD = "var(--ps-text-d,#9C8E80)",
  G = "#22C55E", R = "#EF4444", WA = "#25D366";

// Qual pessoa/convite este cartão representa.
export type SituacaoAcesso =
  | { tipo: "convite"; inviteId: string; link: string | null; validadeAte?: string | null }   // SIT 1 — sem conta
  | { tipo: "conta"; userId: string; jaEntrou: boolean };                                      // SIT 2 (!jaEntrou) / SIT 3 (jaEntrou)

export interface ProximoPassoProps {
  companyId: string;
  empresaNome: string;
  nome: string | null;
  email: string;
  situacao: SituacaoAcesso;
  vendedorCodigo?: string | null;
  ultimoEnvio?: UltimoEnvio;
  onEnviado?: (e: UltimoEnvio) => void;
  onMudou?: () => void;   // recarrega a lista depois de cancelar convite / corrigir e-mail (a situação muda)
}

const fmtData = (iso?: string | null) => {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString("pt-BR");
};
const fmtHora = (iso?: string | null) => {
  const d = iso ? new Date(iso) : new Date();
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });
};
const origin = () => (typeof window !== "undefined" ? window.location.origin : "");

// Texto do WhatsApp por situação.
function textoWhatsApp(p: ProximoPassoProps, linkPrimeiroAcesso?: string | null): string {
  const nome = (p.nome || "").trim();
  const ola = nome ? `Olá ${nome}! ` : "Olá! ";
  if (p.situacao.tipo === "convite") {
    const val = fmtData(p.situacao.validadeAte);
    const linha = p.situacao.link
      ? `Toque no link para criar sua senha: ${p.situacao.link}${val ? ` (vale até ${val})` : ""}.`
      : `Peça o link de convite para quem te cadastrou.`;
    return `${ola}Seu acesso ao PS Gestão (${p.empresaNome}) está pronto. ${linha}`;
  }
  // SIT 2 — tem conta e nunca entrou: manda o link de primeiro acesso (uso único, some no 1º login → seguro).
  if (!p.situacao.jaEntrou && linkPrimeiroAcesso) {
    return `${ola}Seu acesso ao PS Gestão (${p.empresaNome}) está pronto. Toque no link para criar sua senha: ${linkPrimeiroAcesso} (vale por 7 dias e só funciona uma vez).`;
  }
  // SIT 3 (e SIT 2 antes de gerar o link) — nunca manda link; manda o passo a passo do login (seguro de encaminhar).
  return `${ola}Seu acesso ao PS Gestão (${p.empresaNome}) está liberado. Entre em ${origin()}/login com o e-mail ${mascararEmail(p.email)}. Se não lembrar a senha, toque em "Esqueci minha senha". Acabamos de enviar também um e-mail para criar senha nova.`;
}

function conteudo(p: ProximoPassoProps): { titulo: string; explicacao: string; rotuloEmail: string } {
  const quem = p.nome || p.email;
  const masc = mascararEmail(p.email);
  if (p.situacao.tipo === "convite") {
    return {
      titulo: `Convite enviado — falta ${quem} aceitar`,
      explicacao: "Enquanto não aceitar, o acesso não abre. Reenvie o e-mail, mande pelo WhatsApp, copie o link — ou corrija o e-mail / cancele o convite.",
      rotuloEmail: "Reenviar e-mail",
    };
  }
  if (!p.situacao.jaEntrou) {
    return {
      titulo: `${quem} já tem cadastro, mas ainda não criou a senha`,
      explicacao: `Mande o e-mail para a pessoa criar a senha (vai para ${masc}; olhe também o Lixo Eletrônico — o link vale ~1 hora). Ou mande o link de primeiro acesso pelo WhatsApp.`,
      rotuloEmail: "Enviar e-mail para criar a senha",
    };
  }
  const vend = p.vendedorCodigo ? ` como vendedor ${p.vendedorCodigo}` : "";
  return {
    titulo: `${quem} já tem login — não precisa de convite. Acesso religado${vend}.`,
    explicacao: `Se ele não lembra a senha, mande o e-mail de senha nova (vai para ${masc}; olhar também o Lixo Eletrônico — o link vale ~1 hora) ou o WhatsApp com o passo a passo.`,
    rotuloEmail: "Enviar e-mail de senha nova",
  };
}

const btnBase: React.CSSProperties = { display: "inline-flex", alignItems: "center", gap: 6, borderRadius: 8, padding: "8px 13px", fontWeight: 700, fontSize: 13, cursor: "pointer", textDecoration: "none" };
const btnSec: React.CSSProperties = { ...btnBase, background: BG2, color: TX, border: `1px solid ${BD}`, fontWeight: 600 };

export default function ProximoPasso(props: ProximoPassoProps) {
  const { companyId, situacao, ultimoEnvio, onEnviado, onMudou } = props;
  const c = conteudo(props);

  const [busy, setBusy] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const [res, setRes] = useState<{ ok: boolean; t: string } | null>(null);
  const [linkPA, setLinkPA] = useState<string | null>(null);   // link de primeiro acesso (SIT 2), gerado sob demanda
  const [editandoEmail, setEditandoEmail] = useState(false);
  const [emailNovo, setEmailNovo] = useState("");
  const falhou = res?.ok === false;

  const isConvite = situacao.tipo === "convite";
  const isSit2 = situacao.tipo === "conta" && !situacao.jaEntrou;
  const isSit3 = situacao.tipo === "conta" && situacao.jaEntrou;
  const linkParaCopiar = isConvite ? situacao.link : linkPA;   // SIT 1 copia convite; SIT 2 copia o link de 1º acesso
  const wa = textoWhatsApp(props, linkPA);
  const waHref = `https://wa.me/?text=${encodeURIComponent(wa)}`;

  async function enviarEmail() {
    const alvo = situacao.tipo === "convite" ? { invite_id: situacao.inviteId } : { user_id: situacao.userId };
    setBusy(true); setRes(null);
    const r = await chamarEnviarLink(companyId, alvo);
    setBusy(false);
    if (r.ok) {
      setRes({ ok: true, t: `Enviado por e-mail para ${mascararEmail(r.destino ?? props.email)} às ${fmtHora(r.enviado_em)}${r.por ? ` por ${r.por}` : ""}.` });
      onEnviado?.({ em: r.enviado_em || new Date().toISOString(), por: r.por ?? null });
    } else {
      setRes({ ok: false, t: `${r.erro || "O e-mail não saiu."} Mande pelo WhatsApp.` });
    }
  }

  // SIT 2: gera (uma vez) o link de primeiro acesso e abre o WhatsApp com ele.
  async function whatsappSit2() {
    if (situacao.tipo !== "conta") return;
    setBusy(true); setRes(null);
    let link = linkPA;
    if (!link) {
      const r = await gerarLinkPrimeiroAcesso(companyId, situacao.userId);
      if (!r.ok || !r.link) { setBusy(false); setRes({ ok: false, t: r.erro || "Não foi possível gerar o link." }); return; }
      link = r.link; setLinkPA(link);
    }
    setBusy(false);
    const texto = textoWhatsApp(props, link);
    window.open(`https://wa.me/?text=${encodeURIComponent(texto)}`, "_blank", "noreferrer");
  }

  async function copiar() {
    if (!linkParaCopiar) return;
    try { await navigator.clipboard.writeText(linkParaCopiar); setCopiado(true); setTimeout(() => setCopiado(false), 2500); }
    catch { setRes({ ok: true, t: linkParaCopiar }); }
  }

  async function cancelar() {
    if (situacao.tipo !== "convite") return;
    if (typeof window !== "undefined" && !window.confirm("Cancelar este convite? O link para de funcionar. (O cadastro não é apagado — fica o histórico.)")) return;
    setBusy(true); setRes(null);
    const r = await cancelarConvite(situacao.inviteId);
    setBusy(false);
    if (r.ok) { setRes({ ok: true, t: "Convite cancelado." }); onMudou?.(); }
    else setRes({ ok: false, t: r.erro || "Não foi possível cancelar." });
  }

  async function salvarEmail() {
    const email = emailNovo.trim().toLowerCase();
    if (!email.includes("@")) { setRes({ ok: false, t: "Informe um e-mail válido." }); return; }
    setBusy(true); setRes(null);
    const r = isConvite
      ? await corrigirEmailConvite(situacao.inviteId, email)
      : await corrigirEmailConta(companyId, (situacao as { userId: string }).userId, email);
    setBusy(false);
    if (r.ok) { setRes({ ok: true, t: `E-mail corrigido para ${mascararEmail(email)}.` }); setEditandoEmail(false); setEmailNovo(""); onMudou?.(); }
    else setRes({ ok: false, t: r.erro || "Não foi possível corrigir o e-mail." });
  }

  return (
    <div data-testid="proximo-passo" style={{ border: `1px solid ${GO}`, borderRadius: 10, background: BG3, padding: "12px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ fontWeight: 800, color: TX, fontSize: 13.5, display: "inline-flex", alignItems: "center", gap: 6 }}>
        <Send size={14} color={GO} /> Próximo passo
      </div>
      <div data-testid="pp-titulo" style={{ fontWeight: 700, color: TX, fontSize: 13.5 }}>{c.titulo}</div>
      <div style={{ color: TXM, fontSize: 12.5, lineHeight: 1.5 }}>{c.explicacao}</div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginTop: 2 }}>
        <button data-testid="pp-email" disabled={busy} onClick={() => void enviarEmail()}
          style={{ ...btnBase, background: falhou ? BG2 : GO, color: falhou ? TX : "#fff", border: `1px solid ${GO}`, opacity: busy ? 0.6 : 1 }}>
          <Mail size={14} color={falhou ? GO : "#fff"} /> {busy ? "Enviando…" : c.rotuloEmail}
        </button>

        {isSit2 ? (
          <button data-testid="pp-whatsapp" type="button" disabled={busy} onClick={() => void whatsappSit2()}
            style={{ ...btnBase, background: falhou ? WA : BG2, color: falhou ? "#fff" : TX, border: `1px solid ${falhou ? WA : BD}`, opacity: busy ? 0.6 : 1 }}>
            <MessageCircle size={14} color={falhou ? "#fff" : WA} /> Enviar pelo WhatsApp
          </button>
        ) : (
          <a data-testid="pp-whatsapp" href={waHref} target="_blank" rel="noreferrer"
            style={{ ...btnBase, background: falhou ? WA : BG2, color: falhou ? "#fff" : TX, border: `1px solid ${falhou ? WA : BD}` }}>
            <MessageCircle size={14} color={falhou ? "#fff" : WA} /> Enviar pelo WhatsApp
          </a>
        )}

        {!!linkParaCopiar && (
          <button data-testid="pp-copiar" type="button" onClick={() => void copiar()} style={btnSec}>
            {copiado ? <Check size={14} color={G} /> : <Copy size={14} color={TXD} />} {copiado ? "Copiado" : "Copiar link"}
          </button>
        )}

        {/* Corrigir e-mail — quem JÁ entrou troca o próprio e-mail no perfil, então aqui fica desabilitado. */}
        <button data-testid="pp-corrigir" type="button" disabled={isSit3 || busy}
          title={isSit3 ? "A própria pessoa troca o e-mail no perfil dela." : "Corrigir o e-mail digitado errado"}
          onClick={() => setEditandoEmail((v) => !v)}
          style={{ ...btnSec, opacity: isSit3 ? 0.5 : 1, cursor: isSit3 ? "not-allowed" : "pointer" }}>
          <Pencil size={14} color={TXD} /> Corrigir e-mail
        </button>

        {isConvite && (
          <button data-testid="pp-cancelar" type="button" disabled={busy} onClick={() => void cancelar()}
            style={{ ...btnSec, color: R, border: `1px solid ${BD}` }}>
            <X size={14} color={R} /> Cancelar convite
          </button>
        )}
      </div>

      {editandoEmail && !isSit3 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", background: BG2, border: `1px solid ${BD}`, borderRadius: 8, padding: "8px 10px" }}>
          <label data-ajuda="acessos.corrigir_email" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, flex: "1 1 320px", minWidth: 0 }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, color: TXM, fontWeight: 600 }}>
              E-mail certo <AjudaCampo chave="acessos.corrigir_email" rota="/dashboard/admin/acessos" />
            </span>
            <input data-testid="pp-email-novo" type="email" value={emailNovo} onChange={(e) => setEmailNovo(e.target.value)}
              placeholder="email@empresa.com.br" autoComplete="off"
              style={{ flex: "1 1 220px", minWidth: 200, border: `1px solid ${BD}`, borderRadius: 7, padding: "7px 10px", fontSize: 13, color: TX, background: BG }} />
          </label>
          <button data-testid="pp-email-salvar" type="button" disabled={busy} onClick={() => void salvarEmail()}
            style={{ ...btnBase, background: GO, color: "#fff", border: `1px solid ${GO}`, opacity: busy ? 0.6 : 1 }}>
            {busy ? "Salvando…" : "Salvar e-mail"}
          </button>
          <button type="button" onClick={() => { setEditandoEmail(false); setEmailNovo(""); }} style={{ ...btnSec }}>Cancelar</button>
        </div>
      )}

      {res && (
        <div data-testid="pp-enviado" style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 600, color: res.ok ? "#166534" : R }}>
          {res.ok ? <Check size={13} color={G} /> : <AlertTriangle size={13} color={R} />} {res.t}
        </div>
      )}
      {!res && ultimoEnvio && (
        <div style={{ fontSize: 11.5, color: TXD }}>Último envio: {new Date(ultimoEnvio.em).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}{ultimoEnvio.por ? ` por ${ultimoEnvio.por}` : ""}</div>
      )}
    </div>
  );
}
