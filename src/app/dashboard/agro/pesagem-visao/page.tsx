'use client'
// RD-106 (CEO 28/11): tela honesta "em breve" pelo kit PS (EmBreveTela) — tokens --ps-*, ícone lucide, sem emoji/hex.
import { Camera } from 'lucide-react'
import EmBreveTela from '@/components/comum/EmBreveTela'

export default function Page() {
  return (
    <EmBreveTela
      titulo="Pesagem por visão (IA)"
      subtitulo="Pecuária"
      icone={Camera}
      resumo="Aqui você vai estimar o peso do animal por foto ou pela câmera da balança, sem parar o manejo para pesar um a um. A tela ainda está em construção."
      previsao="Próxima onda da Pecuária"
      vaiExistir={[
        'Estimativa de peso a partir de uma foto do animal',
        'Leitura automática pela câmera no corredor ou na balança',
        'Conferência da estimativa contra a pesagem real',
        'Peso estimado gravado no histórico do animal e do lote',
      ]}
      hoje={[
        { rotulo: 'Rebanho', descricao: 'Peso e histórico de cada animal', href: '/dashboard/agro/rebanho' },
        { rotulo: 'Manejo', descricao: 'Registrar pesagem no evento de manejo', href: '/dashboard/agro/manejo' },
      ]}
    />
  )
}
