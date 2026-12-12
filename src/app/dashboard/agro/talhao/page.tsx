'use client'
// RD-106 (CEO 28/11): tela honesta "em breve" pelo kit PS (EmBreveTela) — tokens --ps-*, ícone lucide, sem emoji/hex.
// CEO 29/11: link para página inexistente é PROIBIDO. A rota do menu (Agricultura › Cadastro de Talhão) existia
// mas não tinha página (404). Agora é honesta: diz o que vai existir e o que já dá para fazer hoje.
import { MapPin } from 'lucide-react'
import EmBreveTela from '@/components/comum/EmBreveTela'

export default function Page() {
  return (
    <EmBreveTela
      titulo="Cadastro de Talhão"
      subtitulo="Agricultura"
      icone={MapPin}
      resumo="Aqui você vai cadastrar os talhões da propriedade — nome, área em hectares e cultura — para organizar o plantio e acompanhar a lavoura por talhão. A tela ainda está em construção."
      previsao="Próxima onda do Agro — Agricultura"
      vaiExistir={[
        'Cadastro de cada talhão com nome, área (ha) e cultura atual',
        'Mapa simples do talhão com os limites da área',
        'Histórico de safras e culturas de cada talhão',
        'Ligação do talhão com o plantio, os insumos e a colheita',
      ]}
      hoje={[
        { rotulo: 'Áreas da propriedade', descricao: 'Áreas, piquetes e uso da terra hoje', href: '/dashboard/agro/areas' },
        { rotulo: 'Visão geral do agro', descricao: 'Indicadores da fazenda', href: '/dashboard/agro/dashboard' },
      ]}
    />
  )
}
