'use client'
// P&M · Portal e relatório ao cliente (tela 119) — rota honesta "em breve" (PRIORIDADE 06b, CEO 29/11).
// A rota dava "Página não encontrada"; agora existe e é honesta. A função (portal do cliente) vem depois.
// RD-106: casco PaginaPremium + corpo do kit, sem migration.
import { LayoutDashboard } from 'lucide-react'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { ConteudoEmBreve } from '@/components/comum/EmBreveTela'

export default function PortalClientePage() {
  return (
    <PaginaPremium titulo="Portal e relatório ao cliente" subtitulo="P&M · o que o cliente vê e aprova">
      <ConteudoEmBreve
        icone={LayoutDashboard}
        resumo="Estamos montando o portal do cliente. Ele vai reunir pedidos, aprovações, saldo do fee e relatórios. Enquanto isso, a aprovação de peças e os relatórios de documentos já estão disponíveis internamente."
        previsao="em construção agora, na conclusão do P&M — a primeira parte é a aprovação do cliente por link (prazo, lembrete e vencimento)."
        vaiExistir={[
          'Portal do cliente com pedidos, aprovações e saldo do fee em um só lugar.',
          'Pedido do cliente que vira rascunho de trabalho, conferindo o saldo do fee.',
          'Relatório mensal automático: contratado × entregue × resultado, pronto para apresentar.',
        ]}
        hoje={[
          { rotulo: 'Aprovação', descricao: 'Envie peças para aprovação e acompanhe o retorno.', href: '/dashboard/pm/aprovacao' },
          { rotulo: 'Relatório de documentos', descricao: 'Reúna e compartilhe os documentos do trabalho.', href: '/dashboard/pm/relatorio-documentos' },
        ]}
      />
    </PaginaPremium>
  )
}
