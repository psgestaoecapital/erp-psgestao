'use client'
// RD-106 (CEO 28/11): tela honesta "em breve" pelo kit PS (EmBreveTela) — tokens --ps-*, ícone lucide, sem emoji/hex.
import { HeartPulse } from 'lucide-react'
import EmBreveTela from '@/components/comum/EmBreveTela'

export default function Page() {
  return (
    <EmBreveTela
      titulo="Reprodução"
      subtitulo="Pecuária"
      icone={HeartPulse}
      resumo="Aqui você vai acompanhar a reprodução do rebanho — da estação de monta até a parição — sem precisar de planilha à parte. A tela ainda está em construção."
      previsao="Próxima onda da Pecuária"
      vaiExistir={[
        'Estação de monta: período, lotes de matrizes e touros ou sêmen usados',
        'IATF e cobertura: protocolo, data e resultado por matriz',
        'Diagnóstico de gestação e previsão de parição',
        'Parição: nascimento do bezerro já ligado à mãe e ao lote',
      ]}
      hoje={[
        { rotulo: 'Rebanho', descricao: 'Cadastro e situação de cada animal', href: '/dashboard/agro/rebanho' },
        { rotulo: 'Manejo', descricao: 'Registrar os eventos de manejo do rebanho', href: '/dashboard/agro/manejo' },
      ]}
    />
  )
}
