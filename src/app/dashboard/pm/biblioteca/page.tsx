'use client'
// P&M · Biblioteca de ativos (tela 133) — rota honesta "em breve" (PRIORIDADE 06b, CEO 29/11).
// A rota dava "Página não encontrada"; agora existe e é honesta. É da frente Z4 (minha): a função (biblioteca com
// busca por IA) vem nas fatias seguintes, depois das tarefas 01–07. RD-106: casco PaginaPremium + corpo do kit, sem migration.
import { Images } from 'lucide-react'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { ConteudoEmBreve } from '@/components/comum/EmBreveTela'

export default function BibliotecaPage() {
  return (
    <PaginaPremium titulo="Biblioteca de ativos" subtitulo="P&M · fotos, vídeos e artes aprovadas por cliente">
      <ConteudoEmBreve
        icone={Images}
        resumo="Estamos montando a biblioteca de ativos. Ela vai guardar fotos, vídeos e artes aprovadas por cliente, com marcação automática e busca por descrição, para reaproveitar em vez de produzir de novo. Enquanto isso, o portfólio reúne os trabalhos entregues."
        vaiExistir={[
          'Acervo por cliente de fotos, vídeos e artes aprovadas, separado por trabalho.',
          'Marcação automática e busca por descrição ("encontre o banner do Dia das Mães").',
          'Reaproveitamento direto na criação, dentro do kit da marca do cliente.',
        ]}
        hoje={[
          { rotulo: 'Portfólio', descricao: 'Veja os trabalhos já entregues do cliente.', href: '/dashboard/pm/portfolio' },
          { rotulo: 'Produção', descricao: 'Acompanhe as peças em produção e aprovadas.', href: '/dashboard/producao' },
        ]}
      />
    </PaginaPremium>
  )
}
