"use client";
// Admin › Acessos · "o sistema diz o próximo passo" (CEO 09/12). Depois de CRIAR, RECADASTRAR ou CORRIGIR uma
// pessoa — e em cada pessoa/convite da lista — a tela diz o que fazer AGORA, com os botões prontos e o porquê.
// Origem: master excluiu e recadastrou um vendedor que JÁ tinha conta e JÁ entrava → o convite devolveu
// acao='vinculado' e a tela não mostrava nada → o master achou que faltava permissão (não faltava).
//
// 🛡️ SITUAÇÃO 3 (já entrou) NUNCA mostra link de recuperação, nem na tela nem no WhatsApp: a mensagem poderia
//    ser encaminhada e daria a senha da conta a quem a tivesse. O link de senha continua saindo só por e-mail
//    (rota /api/acessos/enviar-link, que gera o link de recuperação no servidor).
import { useState } from "react";
import { Send, MessageCircle, Copy, Check, AlertTriangle, Mail } from "lucide-react";
import { mascararEmail, type UltimoEnvio } from "@/lib/acessos/enviarLink";
import { chamarEnviarLink } from "@/lib/acessos/enviarLinkClient";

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

// Texto do WhatsApp por situação. SIT 2 usa o texto da SIT 3 até o link de primeiro acesso existir (PR 2).
function textoWhatsApp(p: ProximoPassoProps): string {
  const nome = (p.nome || "").trim();
  const ola = nome ? `Olá ${nome}! ` : "Olá! ";
  if (p.situacao.tipo === "convite") {
    const val = fmtData(p.situacao.validadeAte);
    const linha = p.situacao.link
      ? `Toque no link para criar sua senha: ${p.situacao.link}${val ? ` (vale até ${val})` : ""}.`
      : `Peça o link de convite para quem te cadastrou.`;
    return `${ola}Seu acesso ao PS Gestão (${p.empresaNome}) está pronto. ${linha}`;
  }
  // SIT 2 e SIT 3 — nunca manda link; manda o passo a passo do login (seguro de encaminhar).
  return `${ola}Seu acesso ao PS Gestão (${p.empresaNome}) está liberado. Entre em ${origin()}/login com o e-mail ${mascararEmail(p.email)}. Se não lembrar a senha, toque em "Esqueci minha senha". Acabamos de enviar também um e-mail para criar senha nova.`;
}

function conteudo(p: ProximoPassoProps): { titulo: string; explicacao: string; rotuloEmail: string; podeCopiar: boolean } {
  const quem = p.nome || p.email;
  const masc = mascararEmail(p.email);
  if (p.situacao.tipo === "convite") {
    return {
      titulo: `Convite enviado — falta ${quem} aceitar`,
      explicacao: "Enquanto não aceitar, o acesso não abre. Reenvie o e-mail, mande pelo WhatsApp ou copie o link do convite.",
      rotuloEmail: "Reenviar e-mail",
      podeCopiar: !!p.situacao.link,
    };
  }
  if (!p.situacao.jaEntrou) {
    return {
      titulo: `${quem} já tem cadastro, mas ainda não criou a senha`,
      explicacao: `Mande o e-mail para a pessoa criar a senha (vai para ${masc}; olhe também o Lixo Eletrônico — o link vale ~1 hora). Ou mande o passo a passo pelo WhatsApp.`,
      rotuloEmail: "Enviar e-mail para criar a senha",
      podeCopiar: false, // link de primeiro acesso seguro chega no PR 2
    };
  }
  const vend = p.vendedorCodigo ? ` como vendedor ${p.vendedorCodigo}` : "";
  return {
    titulo: `${quem} já tem login — não precisa de convite. Acesso religado${vend}.`,
    explicacao: `Se ele não lembra a senha, mande o e-mail de senha nova (vai para ${masc}; olhar também o Lixo Eletrônico — o link vale ~1 hora) ou o WhatsApp com o passo a passo.`,
    rotuloEmail: "Enviar e-mail de senha nova",
    podeCopiar: false,
  };
}

const btnBase: React.CSSProperties = { display: "inline-flex", alignItems: "center", gap: 6, borderRadius: 8, padding: "8px 13px", fontWeight: 700, fontSize: 13, cursor: "pointer", textDecoration: "none" };

export default function ProximoPasso(props: ProximoPassoProps) {
  const { companyId, situacao, ultimoEnvio, onEnviado } = props;
  const c = conteudo(props);
  const wa = textoWhatsApp(props);
  const waHref = `https://wa.me/?text=${encodeURIComponent(wa)}`;
  const linkConvite = situacao.tipo === "convite" ? situacao.link : null;

  const [busy, setBusy] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const [res, setRes] = useState<{ ok: boolean; t: string } | null>(null);
  // Quando o e-mail falha, o WhatsApp vira o caminho destacado.
  const falhou = res?.ok === false;

  async function enviarEmail() {
    const alvo = situacao.tipo === "convite" ? { invite_id: situacao.inviteId } : { user_id: situacao.userId };
    setBusy(true); setRes(null);
    const r = await chamarEnviarLink(companyId, alvo);
    setBusy(false);
    if (r.ok) {
      const txt = `Enviado por e-mail para ${mascararEmail(r.destino ?? props.email)} às ${fmtHora(r.enviado_em)}${r.por ? ` por ${r.por}` : ""}.`;
      setRes({ ok: true, t: txt });
      onEnviado?.({ em: r.enviado_em || new Date().toISOString(), por: r.por ?? null });
    } else {
      setRes({ ok: false, t: `${r.erro || "O e-mail não saiu."} Mande pelo WhatsApp.` });
    }
  }

  async function copiar() {
    if (!linkConvite) return;
    try {
      await navigator.clipboard.writeText(linkConvite);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2500);
    } catch {
      setRes({ ok: true, t: linkConvite });
    }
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

        <a data-testid="pp-whatsapp" href={waHref} target="_blank" rel="noreferrer"
          style={{ ...btnBase, background: falhou ? WA : BG2, color: falhou ? "#fff" : TX, border: `1px solid ${falhou ? WA : BD}` }}>
          <MessageCircle size={14} color={falhou ? "#fff" : WA} /> Enviar pelo WhatsApp
        </a>

        {c.podeCopiar && (
          <button data-testid="pp-copiar" type="button" onClick={() => void copiar()}
            style={{ ...btnBase, background: BG2, color: TX, border: `1px solid ${BD}`, fontWeight: 600 }}>
            {copiado ? <Check size={14} color={G} /> : <Copy size={14} color={TXD} />} {copiado ? "Copiado" : "Copiar link"}
          </button>
        )}
      </div>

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
