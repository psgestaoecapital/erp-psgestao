'use client'

import { Suspense } from 'react'
import { CustoView } from '@/components/producao/montagem/CustoView'

export default function Page() {
  return (
    <Suspense fallback={null}>
      <CustoView />
    </Suspense>
  )
}
