'use client'
// RD-106 (CEO 28/11): tela honesta "em breve" pelo kit PS (EmBreveTela) — tokens --ps-*, ícone lucide, sem emoji/hex.
// CEO 29/11: link para página inexistente é PROIBIDO. A rota do menu (Agricultura › Colheita) dava 404; agora é honesta.
import { Boxes } from 'lucide-react'
import EmBreveTela from '@/components/comum/EmBreveTela'

export default function Page() {
  return (
    <EmBreveTela
      titulo="Colheita"
      subtitulo="Agricultura"
      icone={Boxes}
      resumo="Aqui você vai registrar a colheita por talhão — quantidade colhida, umidade e destino — para fechar a produtividade e o resultado da safra. A tela ainda está em construção."
      previsao="Próxima onda do Agro — Agricultura"
      vaiExistir={[
        'Quantidade colhida por talhão, com data e umidade',
        'Produtividade (sacas/ha) calculada por talhão',
        'Destino da colheita: armazém, venda ou semente',
        'Resultado da safra ligado ao financeiro da fazenda',
      ]}
      hoje={[
        { rotulo: 'Custo de produção', descricao: 'Acompanhar custos da fazenda hoje', href: '/dashboard/agro/custo-arroba' },
        { rotulo: 'Visão geral do agro', descricao: 'Indicadores da fazenda', href: '/dashboard/agro/dashboard' },
      ]}
    />
  )
}
