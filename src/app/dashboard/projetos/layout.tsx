// src/app/dashboard/projetos/layout.tsx
// Sub-navegação premium agrupada do Hub Projetos
// Grupos: Comercial · Técnico · Execução · Configurações (direita)

"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  Users,
  MapPin,
  FileSignature,
  Ruler,
  BookOpenText,
  Package,
  HardHat,
  Construction,
  Settings,
  Smartphone,
  Tag,
  BarChart3,
  Gauge,
  Calculator,
  Route,
  Truck,
  type LucideIcon,
} from "lucide-react";
import HubRotaGuard from "@/components/layout/HubRotaGuard";

interface Tab {
  href: string;
  label: string;
  icon: LucideIcon;
  key: string;
}

const COMERCIAL: Tab[] = [
  { href: "/dashboard/projetos",                label: "Painel",      icon: LayoutDashboard, key: "1" },
  { href: "/dashboard/projetos/clientes",       label: "Clientes",    icon: Users,           key: "2" },
  { href: "/dashboard/projetos/visitas",        label: "Visitas",     icon: MapPin,          key: "3" },
  { href: "/dashboard/projetos/propostas",      label: "Propostas",   icon: FileSignature,   key: "4" },
  { href: "/dashboard/projetos/tabelas-preco",  label: "Tabela de preço", icon: Tag,         key: "t" },
  { href: "/dashboard/projetos/instalar-app",   label: "Instalar app", icon: Smartphone,     key: "i" },
];

const TECNICO: Tab[] = [
  { href: "/dashboard/projetos/engenharia",     label: "Engenharia",  icon: Ruler,        key: "5" },
  { href: "/dashboard/projetos/catalogo",       label: "Catálogo",    icon: BookOpenText, key: "6" },
  { href: "/dashboard/projetos/insumos",        label: "Insumos",     icon: Package,      key: "7" },
  { href: "/dashboard/projetos/mao-obra",       label: "Mão de obra", icon: HardHat,      key: "8" },
  { href: "/dashboard/projetos/calculadora",    label: "Calculadora", icon: Calculator,   key: "c" },
];

const EXECUCAO: Tab[] = [
  { href: "/dashboard/projetos/obras",          label: "Obras",          icon: Construction, key: "9" },
  { href: "/dashboard/projetos/obras/resultado", label: "Resultado",      icon: BarChart3,    key: "0" },
  { href: "/dashboard/projetos/cockpit",         label: "Cockpit",        icon: Gauge,        key: "" },
  { href: "/dashboard/projetos/viagens",         label: "Viagens",        icon: Route,        key: "" },
  { href: "/dashboard/projetos/frota",           label: "Frota",          icon: Truck,        key: "" },
];

const CONFIG: Tab = {
  href: "/dashboard/projetos/configuracoes",
  label: "Configurações",
  icon: Settings,
  key: ",",
};

const ALL_TABS = [...COMERCIAL, ...TECNICO, ...EXECUCAO, CONFIG];

function TabLink({ tab, isActive }: { tab: Tab; isActive: boolean }) {
  const Icon = tab.icon;
  return (
    <Link
      href={tab.href}
      title={`Ctrl+${tab.key}`}
      aria-current={isActive ? "page" : undefined}
      className={`flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition-colors ${
        isActive
          ? "border-[var(--ps-ouro,#C8941A)] bg-[#3D2314]/5 text-[#3D2314]"
          : "border-transparent text-[#3D2314]/60 hover:bg-[#3D2314]/5 hover:text-[#3D2314]"
      }`}
    >
      <Icon size={16} strokeWidth={2} />
      {tab.label}
    </Link>
  );
}

function Separator() {
  return <div className="mx-3 h-5 w-px shrink-0 bg-[#3D2314]/15" aria-hidden />;
}

function isActiveTab(tab: Tab, pathname: string | null): boolean {
  if (!pathname) return false;
  if (tab.href === "/dashboard/projetos") return pathname === tab.href;
  // Cockpit de uma obra (/obras/[id]/cockpit) e Resultado têm aba própria: "Obras" não acende nelas.
  const ehCockpit = /^\/dashboard\/projetos\/obras\/[^/]+\/cockpit/.test(pathname);
  if (tab.href === "/dashboard/projetos/cockpit") return pathname.startsWith(tab.href) || ehCockpit;
  if (tab.href === "/dashboard/projetos/obras") {
    return pathname.startsWith(tab.href) && !ehCockpit && !pathname.startsWith("/dashboard/projetos/obras/resultado");
  }
  return pathname.startsWith(tab.href);
}

export default function ProjetosLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const navRef = useRef<HTMLDivElement>(null);

  // No celular a sub-nav rola na horizontal: leva a aba ativa para a vista (sem ela ficar cortada na borda).
  useEffect(() => {
    const ativa = navRef.current?.querySelector<HTMLElement>('[aria-current="page"]');
    ativa?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [pathname]);

  // Atalhos Ctrl+1..0 + Ctrl+,
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      const tab = ALL_TABS.find((t) => t.key === e.key);
      if (tab) {
        e.preventDefault();
        router.push(tab.href);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [router]);

  return (
    <div className="min-h-screen bg-[var(--ps-fundo,#FFFFFF)]">
      {/* Breadcrumb */}
      <div className="px-6 pt-4 pb-2">
        <nav className="text-xs text-[#3D2314]/50">
          <Link href="/dashboard/projetos" className="hover:text-[#3D2314]">
            Início
          </Link>
          <span className="mx-2">/</span>
          <span className="text-[#3D2314]/70">Projetos</span>
        </nav>
      </div>

      {/* Sub-nav sticky agrupada */}
      <div className="sticky top-0 z-10 border-b border-[var(--ps-moldura,#E4D3A3)] bg-[var(--ps-fundo,#FFFFFF)]">
        <div className="mx-auto max-w-7xl px-6">
          {/* Desktop largo (>=lg): as abas quebram em linhas (nenhuma fica cortada). Ate tablet (incl. 871 px): a
              rolagem fica DENTRO da barra (overflow-x-auto), para a pagina nunca ganhar rolagem lateral. */}
          <div
            ref={navRef}
            data-testid="hub-subnav"
            className="flex items-center overflow-x-auto lg:flex-wrap lg:overflow-visible"
          >
            {/* Grupo Comercial */}
            <div className="flex items-center">
              {COMERCIAL.map((t) => (
                <TabLink key={t.href} tab={t} isActive={isActiveTab(t, pathname)} />
              ))}
            </div>

            <Separator />

            {/* Grupo Técnico */}
            <div className="flex items-center">
              {TECNICO.map((t) => (
                <TabLink key={t.href} tab={t} isActive={isActiveTab(t, pathname)} />
              ))}
            </div>

            <Separator />

            {/* Grupo Execução */}
            <div className="flex items-center">
              {EXECUCAO.map((t) => (
                <TabLink key={t.href} tab={t} isActive={isActiveTab(t, pathname)} />
              ))}
            </div>

            {/* Configurações (à direita) */}
            <div className="ml-auto shrink-0 pl-3">
              <TabLink tab={CONFIG} isActive={isActiveTab(CONFIG, pathname)} />
            </div>
          </div>
        </div>
      </div>

      <HubRotaGuard>{children}</HubRotaGuard>
    </div>
  );
}
