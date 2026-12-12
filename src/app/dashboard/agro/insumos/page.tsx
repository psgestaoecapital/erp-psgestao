'use client'
// RD-106 (CEO 28/11): tela honesta "em breve" pelo kit PS (EmBreveTela) — tokens --ps-*, ícone lucide, sem emoji/hex.
// CEO 29/11: link para página inexistente é PROIBIDO. A rota do menu (Agricultura › Gestão de Insumos) dava 404.
import { Package } from 'lucide-react'
import EmBreveTela from '@/components/comum/EmBreveTela'

export default function Page() {
  return (
    <EmBreveTela
      titulo="Gestão de Insumos"
      subtitulo="Agricultura"
      icone={Package}
      resumo="Aqui você vai controlar o estoque de sementes, fertilizantes e defensivos — entrada, saída e custo — para não faltar no plantio nem sobrar parado. A tela ainda está em construção."
      previsao="Próxima onda do Agro — Agricultura"
      vaiExistir={[
        'Estoque de sementes, fertilizantes e defensivos',
        'Entrada por compra e saída por aplicação no talhão',
        'Custo do insumo por talhão e por safra',
        'Aviso de estoque baixo antes da operação',
      ]}
      hoje={[
        { rotulo: 'Custo de produção', descricao: 'Acompanhar custos da fazenda hoje', href: '/dashboard/agro/custo-arroba' },
        { rotulo: 'Visão geral do agro', descricao: 'Indicadores da fazenda', href: '/dashboard/agro/dashboard' },
      ]}
    />
  )
}
