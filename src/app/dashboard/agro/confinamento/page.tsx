'use client'
// RD-106 (CEO 28/11): tela honesta "em breve" pelo kit PS (EmBreveTela) — tokens --ps-*, ícone lucide, sem emoji/hex.
import { Scale } from 'lucide-react'
import EmBreveTela from '@/components/comum/EmBreveTela'

export default function Page() {
  return (
    <EmBreveTela
      titulo="Confinamento"
      subtitulo="Pecuária"
      icone={Scale}
      resumo="Aqui você vai controlar o confinamento — dieta, trato no cocho e conversão alimentar — para saber quanto cada arroba está custando. A tela ainda está em construção."
      previsao="Próxima onda da Pecuária"
      vaiExistir={[
        'Lotes de confinamento com entrada, saída e dias de cocho',
        'Dieta e trato: consumo de ração por lote e por dia',
        'Conversão alimentar: quilos de ração para cada quilo ganho',
        'Custo da arroba produzida no confinamento, ligado ao financeiro',
      ]}
      hoje={[
        { rotulo: 'Custo da arroba', descricao: 'Acompanhar o custo da arroba hoje', href: '/dashboard/agro/custo-arroba' },
        { rotulo: 'Pasto', descricao: 'Avaliar e manejar os pastos', href: '/dashboard/agro/pasto' },
        { rotulo: 'Rebanho', descricao: 'Cadastro e situação de cada animal', href: '/dashboard/agro/rebanho' },
      ]}
    />
  )
}
