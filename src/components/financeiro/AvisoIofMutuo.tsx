"use client";
// src/components/financeiro/AvisoIofMutuo.tsx
//
// Aviso legal do IOF no empréstimo entre empresas do grupo (mútuo) — RD-107, Decreto 6.306/2007.
// Fica VISÍVEL no contrato do par e em cada transferência (liberação): a operação de crédito entre
// pessoas jurídicas está sujeita ao IOF, mas o valor depende do prazo e deve ser confirmado com o
// contador. O sistema NÃO calcula nem lança o IOF automaticamente (RD-107, item 2: valor legal não
// confirmado nunca é aplicado). A citação da base legal fica no próprio texto do aviso.
//
// RD-106: cores só por var(--ps-…) (sem hex cravado); ícone de biblioteca (sem emoji); fonte herdada.

import { ShieldAlert } from "lucide-react";

export function AvisoIofMutuo({ onde }: { onde: "contrato" | "transferencia" }) {
  const quando =
    onde === "contrato"
      ? "deste empréstimo entre empresas"
      : "desta transferência entre empresas do grupo";
  return (
    <div
      className="rounded-lg px-3 py-2 text-xs leading-relaxed"
      style={{
        background: "color-mix(in srgb, var(--ps-amarelo) 16%, var(--ps-superficie))",
        color: "color-mix(in srgb, var(--ps-amarelo), var(--ps-texto) 55%)",
      }}
      data-testid="mutuo-aviso-iof"
    >
      <span className="flex items-start gap-2">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <span>
          <strong>IOF sobre mútuo entre PJ (Decreto 6.306/2007):</strong> a confirmar com o seu
          contador — o sistema ainda não calcula. A operação de crédito {quando} pode estar sujeita
          ao IOF (Lei nº 9.779/1999, art. 13; Decreto nº 6.306/2007, art. 7º), apurado conforme o
          prazo. Nenhum valor de IOF é calculado ou lançado automaticamente: quando o contador
          confirmar o valor, use “Confirmar IOF” para gerar o título a pagar em quem emprestou.
        </span>
      </span>
    </div>
  );
}
