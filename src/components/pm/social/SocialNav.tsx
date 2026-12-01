"use client";
// Abas do Social (Planejamento · Calendário) — mesma família visual da P&M (Espresso + dourado).
import Link from "next/link";
import { CalendarDays, CalendarRange } from "lucide-react";

export function SocialNav({ ativo }: { ativo: "planejamento" | "calendario" }) {
  const item = (id: "planejamento" | "calendario", href: string, rotulo: string, Icone: typeof CalendarDays) => (
    <Link href={href} data-testid={`social-nav-${id}`} aria-current={ativo === id ? "page" : undefined}
      className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[length:var(--ps-fs-sm)] font-medium transition ${ativo === id ? "bg-[color:var(--ps-estrutura,#3D2314)] text-[color:var(--ps-fundo)] shadow-sm" : "text-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_70%,transparent)] hover:bg-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_6%,transparent)]"}`}>
      <Icone size={14} /> {rotulo}
    </Link>
  );
  return (
    <nav className="inline-flex rounded-full border border-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_12%,transparent)] bg-white p-1" aria-label="Social">
      {item("planejamento", "/dashboard/pm/planejamento", "Planejamento", CalendarRange)}
      {item("calendario", "/dashboard/pm/calendario", "Calendário", CalendarDays)}
    </nav>
  );
}
