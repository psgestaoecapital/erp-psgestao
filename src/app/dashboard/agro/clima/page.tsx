'use client'
// RD-106 (CEO 28/11): tela honesta "em breve" pelo kit PS (EmBreveTela) — tokens --ps-*, ícone lucide, sem emoji/hex.
// CEO 29/11: link para página inexistente é PROIBIDO. A rota do menu (Agricultura › IoT Clima) dava 404; agora é honesta.
import { Cloud } from 'lucide-react'
import EmBreveTela from '@/components/comum/EmBreveTela'

export default function Page() {
  return (
    <EmBreveTela
      titulo="IoT Clima"
      subtitulo="Agricultura"
      icone={Cloud}
      resumo="Aqui você vai acompanhar chuva, temperatura e umidade da propriedade por estações no campo, para decidir plantio, irrigação e aplicação na hora certa. A tela ainda está em construção."
      previsao="Próxima onda do Agro — Agricultura"
      vaiExistir={[
        'Leitura de chuva, temperatura e umidade por estação',
        'Histórico do clima por talhão e por período',
        'Alertas de janela boa para plantio, irrigação e aplicação',
        'Ligação com o maquinário e a aplicação de defensivos',
      ]}
      hoje={[
        { rotulo: 'Áreas da propriedade', descricao: 'Áreas e uso da terra hoje', href: '/dashboard/agro/areas' },
        { rotulo: 'Visão geral do agro', descricao: 'Indicadores da fazenda', href: '/dashboard/agro/dashboard' },
      ]}
    />
  )
}
