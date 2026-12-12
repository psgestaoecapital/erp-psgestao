'use client'
// RD-106 (CEO 28/11): tela honesta "em breve" pelo kit PS (EmBreveTela) — tokens --ps-*, ícone lucide, sem emoji/hex.
// CEO 29/11: link para página inexistente é PROIBIDO. A rota do menu (Agricultura › Dashboard Safra) dava 404.
import { LineChart } from 'lucide-react'
import EmBreveTela from '@/components/comum/EmBreveTela'

export default function Page() {
  return (
    <EmBreveTela
      titulo="Dashboard Safra"
      subtitulo="Agricultura"
      icone={LineChart}
      resumo="Aqui você vai acompanhar a safra do começo ao fim — área plantada, custo por hectare e produtividade — num painel só. A tela ainda está em construção."
      previsao="Próxima onda do Agro — Agricultura"
      vaiExistir={[
        'Área plantada e colhida por cultura e por talhão',
        'Custo por hectare e por saca, por safra',
        'Produtividade (sacas/ha) comparada entre safras',
        'Resultado da safra ligado ao financeiro da fazenda',
      ]}
      hoje={[
        { rotulo: 'Custo de produção', descricao: 'Acompanhar custos da fazenda hoje', href: '/dashboard/agro/custo-arroba' },
        { rotulo: 'Visão geral do agro', descricao: 'Indicadores da fazenda', href: '/dashboard/agro/dashboard' },
      ]}
    />
  )
}
