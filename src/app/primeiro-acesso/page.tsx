"use client";
// Página aberta pela pessoa convidada pelo LINK DE PRIMEIRO ACESSO (SIT 2). Não exige login: consome o token e,
// se tudo estiver certo (não usado, não expirado, conta ainda não entrou), leva para criar a senha. Erro → mensagem
// clara, sem jargão. O trabalho pesado (validação + link de recuperação) é no servidor (rota /consumir, service key).
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";

function PrimeiroAcesso() {
  const params = useSearchParams();
  const token = params.get("c");
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    if (!token) { setErro("Link inválido. Peça um novo a quem te cadastrou."); return; }
    (async () => {
      const r = await fetch("/api/acessos/primeiro-acesso/consumir", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }),
      });
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; redirect?: string; erro?: string };
      if (j.ok && j.redirect) { window.location.href = j.redirect; return; }
      setErro(j.erro || "Não foi possível abrir seu acesso. Tente de novo em instantes.");
    })();
  }, [token]);

  return (
    <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 20, background: "#FAF7F2" }}>
      <div style={{ maxWidth: 420, width: "100%", background: "#fff", border: "1px solid #E0D8CC", borderRadius: 14, padding: "28px 24px", textAlign: "center" }}>
        <div style={{ fontSize: 18, fontWeight: 800, color: "#3D2314", marginBottom: 10 }}>PS Gestão</div>
        {!erro ? (
          <div style={{ color: "#6B5D4F", fontSize: 14 }}>Preparando seu primeiro acesso…</div>
        ) : (
          <>
            <div data-testid="pa-erro" style={{ color: "#B91C1C", fontSize: 14, fontWeight: 600, lineHeight: 1.5, marginBottom: 16 }}>{erro}</div>
            <a href="/login" style={{ display: "inline-block", background: "#C8941A", color: "#fff", fontWeight: 700, fontSize: 14, borderRadius: 8, padding: "10px 18px", textDecoration: "none" }}>
              Ir para o login
            </a>
          </>
        )}
      </div>
    </div>
  );
}

export default function Page() {
  return (
    <Suspense fallback={null}>
      <PrimeiroAcesso />
    </Suspense>
  );
}
