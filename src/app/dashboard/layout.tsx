import { Suspense } from 'react'
import Sidebar from '@/components/layout/Sidebar'
import TopNav from '@/components/layout/TopNav'
import AreaRedirectGuard from '@/components/layout/AreaRedirectGuard'
import RecoveryGuard from '@/components/layout/RecoveryGuard'
import ConsentGuard from '@/components/layout/ConsentGuard'
import DashboardMain from '@/components/layout/DashboardMain'
import RouteAccessGuard from '@/components/layout/RouteAccessGuard'
import SyncEmpresaUrl from '@/components/layout/SyncEmpresaUrl'
import { SelectedCompanyProvider } from '@/contexts/SelectedCompanyContext'
import { AuthProvider } from '@/lib/AuthProvider'
import AjudaWidget from '@/components/ajuda/AjudaWidget'
import ChatWidget from '@/components/chat/ChatWidget'
import ThemeApplier from '@/components/theme/ThemeApplier'
import BarraProgressoRota from '@/components/comum/BarraProgressoRota'

// P0 · Camada 2 (16bc8561): AuthProvider lê a sessão UMA vez (getSession) e expõe useUsuario()
// para todas as telas — fim do getUser() por tela disputando a trava de sessão do mobile.
export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
    <SelectedCompanyProvider>
      {/* Tema por usuário (CEO 10/10): aplica a cor de destaque + claro/escuro da preferência do usuário */}
      <ThemeApplier />
      {/* UP-A2b (CEO 07/12): barra fina de progresso no topo em toda troca de rota (via usePathname, sem lib paga). */}
      <BarraProgressoRota />
      {/* Deep-link ?company=<id> troca a empresa ativa para a empresa do link (CEO 25/11). */}
      <Suspense fallback={null}><SyncEmpresaUrl /></Suspense>
      <Suspense fallback={null}><AreaRedirectGuard /></Suspense>
      <Suspense fallback={null}><RecoveryGuard /></Suspense>
      {/* GATE LGPD (P0): restaura a chamada que sumiu no #126. Redireciona pra ROTA /aceite
          quem está pendente na versão vigente — nunca modal no root (evita a causa do #126). */}
      <Suspense fallback={null}><ConsentGuard /></Suspense>
      {/* RD-106 · PP1 causa2 (fundo único): o casco do dashboard lê o token --ps-fundo (branco por padrão)
          em vez do bege cravado #FAF7F2, para a tela ser uma superfície só — sem borda/topo bege em volta
          do cartão branco do PaginaPremium. Fallback #FFFFFF garante o fundo antes do ThemeApplier publicar. */}
      <div className="min-h-screen" style={{ background: 'var(--ps-fundo, #FFFFFF)' }}>
        <Sidebar />
        <div className="md:ml-[220px] min-h-screen flex flex-col">
          <TopNav />
          <DashboardMain>
            {/* F2 (emergência LGPD/acesso): bloqueio de rota por papel, fail-closed, mesma regra do menu.
                Abrir pela URL uma seção não liberada para a função mostra "Acesso restrito" (nunca tela vazia). */}
            <Suspense fallback={null}>
              <RouteAccessGuard>{children}</RouteAccessGuard>
            </Suspense>
          </DashboardMain>
        </div>
      </div>
      {/* FABs flutuantes (ajuda "?" + comunicador). data-no-print → o @media print do globals.css esconde
          todo o subtree, tirando-os de CIMA da OS na impressão (pedido Jordana). display:none no wrapper
          remove os filhos position:fixed do render impresso. */}
      <div data-no-print="true">
        {/* Central de Ajuda · widget "?" contextual (F0 Fatia 3) — presente em toda tela do dashboard */}
        <AjudaWidget />
        {/* Comunicador Interno da Equipe · widget flutuante (tempo real) — presente em toda tela */}
        <ChatWidget />
      </div>
    </SelectedCompanyProvider>
    </AuthProvider>
  )
}
