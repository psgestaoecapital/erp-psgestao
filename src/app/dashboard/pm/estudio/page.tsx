'use client'
// P&M · Estúdio de criação com IA (tela 129) — rota honesta "em breve" (PRIORIDADE 06b, CEO 29/11).
// A rota dava "Página não encontrada"; agora existe e é honesta. A função (criação com o kit da marca) vem nas
// fatias Z4 seguintes, depois das tarefas 01–07. RD-106: casco PaginaPremium + corpo do kit, sem migration.
import { Sparkles } from 'lucide-react'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { ConteudoEmBreve } from '@/components/comum/EmBreveTela'

export default function EstudioPage() {
  return (
    <PaginaPremium titulo="Estúdio de criação com IA" subtitulo="P&M · criação com o kit da marca do cliente">
      <ConteudoEmBreve
        icone={Sparkles}
        resumo="Estamos montando o estúdio de criação. Ele vai usar o kit da marca de cada cliente (tom de voz, cores, termos) como fonte única para gerar e revisar peças. Enquanto isso, o kit já pode ser preenchido e as legendas por rede já saem do post do planejamento."
        previsao="a partir de dezembro de 2026, logo após a entrega do P&M (prevista para 02/12) — as primeiras fatias (peça-mestre e texto por rede no tom do cliente) vêm em seguida."
        vaiExistir={[
          'Peça-mestre que gera as variações e os redimensionamentos para feed, story, reels e banner, dentro do kit da marca.',
          'Texto e legenda por rede no tom de voz do cliente, com chamada e hashtags, editáveis antes de aprovar.',
          'Modelos com campos que mudam por cliente, para reaproveitar o layout sem recomeçar.',
          'Custo de IA por peça somado ao custo do job e à margem, sem custo fixo para a PS.',
        ]}
        hoje={[
          { rotulo: 'Marca do cliente', descricao: 'Preencha o kit (tom, cores, termos) no cadastro do cliente.', href: '/dashboard/producao' },
          { rotulo: 'Planejamento', descricao: 'Monte o post e gere a legenda por rede no tom do cliente.', href: '/dashboard/pm/planejamento' },
          { rotulo: 'Briefings', descricao: 'Crie o briefing do trabalho, inclusive a partir da conversa.', href: '/dashboard/pm/briefings' },
        ]}
      />
    </PaginaPremium>
  )
}
