'use client'
// P&M · Mídia / PI (tela 117) — rota honesta "em breve" (PRIORIDADE 06b, CEO 29/11).
// A rota dava "Página não encontrada"; agora existe e é honesta. A função (PI completo, veiculação) vem depois.
// RD-106: casco PaginaPremium + corpo do kit, sem migration.
import { Megaphone } from 'lucide-react'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { ConteudoEmBreve } from '@/components/comum/EmBreveTela'

export default function MidiaPage() {
  return (
    <PaginaPremium titulo="Mídia (PI)" subtitulo="P&M · plano de inserção e veiculação">
      <ConteudoEmBreve
        icone={Megaphone}
        resumo="Estamos montando a tela de Mídia. Ela vai tratar o PI (plano de inserção) e a veiculação ponta a ponta. Enquanto isso, a parte comercial do trabalho já pode ser feita nas propostas e nos contratos."
        vaiExistir={[
          'PI completo conforme as normas-padrão do mercado, com autorização que cria o título no financeiro.',
          'Exportação no formato de meios do mercado e comprovante de veiculação anexado.',
          'Elo do PI com a campanha, para ver custo e resultado por campanha.',
        ]}
        hoje={[
          { rotulo: 'Propostas', descricao: 'Monte a proposta comercial do cliente.', href: '/dashboard/pm/propostas' },
          { rotulo: 'Contratos', descricao: 'Formalize o contrato e as condições.', href: '/dashboard/pm/contratos' },
        ]}
      />
    </PaginaPremium>
  )
}
