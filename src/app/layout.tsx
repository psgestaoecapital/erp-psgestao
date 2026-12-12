import type { Metadata, Viewport } from "next";
import "./globals.css";
import PwaBootstrap from "@/components/pwa/PwaBootstrap";
import ChunkReloadGuard from "@/components/pwa/ChunkReloadGuard";
import FaviconMarca from "@/components/layout/FaviconMarca";

export const metadata: Metadata = {
  title: "PS Gestão e Capital — ERP Inteligente",
  description: "Assessoria Empresarial · BPO Financeiro · Consultoria de Investimentos",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, statusBarStyle: "default", title: "PS Gestão" },
  // UP-B2 (CEO 07/12) · logo PS nítido na aba de TODAS as abas. O favicon.ico do repo é 32×22 (não
  // quadrado) e aparece espremido/borrado na aba; icon-192.png é o monograma PS quadrado e nítido.
  // Declarado primeiro como PNG para os navegadores modernos usarem a versão quadrada (reduzida com
  // nitidez); .ico com sizes "any" fica como fallback universal. Sem upload → logo PS do repo (o
  // logo PS enviado pelo admin entra numa fatia posterior, sobre o mesmo ponto).
  icons: {
    icon: [
      { url: "/icon-192.png", type: "image/png", sizes: "192x192" },
      { url: "/favicon.ico", sizes: "any" },
    ],
    shortcut: "/icon-192.png",
    // apple-touch-icon.png do repo é 180×127 (espremido); o quadrado 192 fica nítido no iOS/atalho.
    apple: "/icon-192.png",
  },
};

export const viewport: Viewport = {
  themeColor: "#3D2314",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>
        {children}
        {/* UP-B2 · troca o favicon da aba pelo logo do produto enviado pela equipe PS (bucket 'marca');
            sem upload, mantém o favicon padrão do repo declarado em metadata.icons acima. */}
        <FaviconMarca />
        <ChunkReloadGuard />
        <PwaBootstrap />
      </body>
    </html>
  );
}
