// Orçamento · envio da proposta (Eng. Chefe 04/12): regras puras do campo "Para" (sem banco), usadas pelo painel
// de finalização e pelo gate check-orcamento-pdf-envio.
export type Canal = "email" | "whatsapp";

const RE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Telefone para o WhatsApp: só dígitos; sem DDI (10–11 dígitos) prefixa 55 (Brasil). */
export function soDigitos(t: string | null | undefined): string {
  const d = (t || "").replace(/\D/g, "");
  if (!d) return "";
  return d.length <= 11 ? "55" + d : d;
}

/** Valida o "Para": devolve a mensagem do problema, ou null se está certo. */
export function validarDestino(canal: Canal, valor: string): string | null {
  const v = valor.trim();
  if (!v) return canal === "email" ? "Informe o e-mail de quem vai receber." : "Informe o celular de quem vai receber.";
  if (canal === "email") return RE_EMAIL.test(v) ? null : "E-mail em formato inválido. Ex.: compras@empresa.com.br";
  const d = v.replace(/\D/g, "");
  // 10–11 dígitos (DDD + número) ou 12–13 com o DDI 55
  if (d.length < 10 || d.length > 13) return "Celular em formato inválido. Use DDD + número, ex.: (11) 98888-7777";
  return null;
}
