'use client'
// RD-106 (CEO 28/11): tela honesta "em breve" pelo kit PS (EmBreveTela) — tokens --ps-*, ícone lucide, sem emoji/hex.
// CEO 29/11: link para página inexistente é PROIBIDO. A rota do menu (Agricultura › Gestão de Maquinário) dava 404.
import { Wrench } from 'lucide-react'
import EmBreveTela from '@/components/comum/EmBreveTela'

export default function Page() {
  return (
    <EmBreveTela
      titulo="Gestão de Maquinário"
      subtitulo="Agricultura"
      icone={Wrench}
      resumo="Aqui você vai controlar tratores e implementos — horas de uso, manutenção e custo por hora de máquina — para saber quanto cada operação custa. A tela ainda está em construção."
      previsao="Próxima onda do Agro — Agricultura"
      vaiExistir={[
        'Cadastro de cada máquina com horímetro e implementos',
        'Horas de uso por operação, talhão e safra',
        'Plano de manutenção preventiva e registro das trocas',
        'Custo por hora de máquina ligado ao financeiro',
      ]}
      hoje={[
        { rotulo: 'Custo de produção', descricao: 'Acompanhar custos da fazenda hoje', href: '/dashboard/agro/custo-arroba' },
        { rotulo: 'Visão geral do agro', descricao: 'Indicadores da fazenda', href: '/dashboard/agro/dashboard' },
      ]}
    />
  )
}
