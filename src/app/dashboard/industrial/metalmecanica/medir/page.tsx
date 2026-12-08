'use client'

import { Suspense } from 'react'
import { MedirView } from '@/components/producao/montagem/MedirView'

export default function Page() {
  return (
    <Suspense fallback={null}>
      <MedirView />
    </Suspense>
  )
}
