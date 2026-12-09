'use client'

import { Suspense } from 'react'
import { FichaView } from '@/components/producao/montagem/FichaView'

export default function Page() {
  return (
    <Suspense fallback={null}>
      <FichaView />
    </Suspense>
  )
}
