'use client'
// RD-106 (CEO 28/11): tela honesta "em breve" pelo kit PS (EmBreveTela) — tokens --ps-*, ícone lucide, sem emoji/hex.
// CEO 29/11: link para página inexistente é PROIBIDO. A rota do menu (Agricultura › IoT Solo) dava 404; agora é honesta.
import { Layers } from 'lucide-react'
import EmBreveTela from '@/components/comum/EmBreveTela'

export default function Page() {
  return (
    <EmBreveTela
      titulo="IoT Solo"
      subtitulo="Agricultura"
      icone={Layers}
      resumo="Aqui você vai acompanhar a umidade e a fertilidade do solo por sensores no campo, para dosar água e adubo sem desperdício. A tela ainda está em construção."
      previsao="Próxima onda do Agro — Agricultura"
      vaiExistir={[
        'Umidade do solo por talhão, em tempo real pelos sensores',
        'Resultados de análise de solo (pH, nutrientes) por área',
        'Recomendação de adubação e correção por talhão',
        'Histórico para comparar com a produtividade da safra',
      ]}
      hoje={[
        { rotulo: 'Áreas da propriedade', descricao: 'Áreas e uso da terra hoje', href: '/dashboard/agro/areas' },
        { rotulo: 'Visão geral do agro', descricao: 'Indicadores da fazenda', href: '/dashboard/agro/dashboard' },
      ]}
    />
  )
}
