// Revenda R1b · global teardown: devolve a Demonstração Revenda ao seed (fn_demo_reset). A demo pode
// ser mexida à vontade pelas jornadas porque ao fim ela é restaurada.

import { demosDaRaia, donoDaRaia, raiaAtual, resetarDemo, soltarTravaDemo, soltarTravasDaRaia } from './support/api'

export default async function globalTeardown(): Promise<void> {
  // @pos em paralelo por DEMO: a raia só devolve as travas das DEMOs DELA. O reset da demo e a trava da suíte ficam para o
  // passo final do workflow (scripts/e2e-pos-final.ts), DEPOIS de todas as raias — senão a 1ª raia a terminar resetaria a
  // demo e soltaria a suíte no meio das outras.
  if (raiaAtual()) {
    if (demosDaRaia().length) { await soltarTravasDaRaia(demosDaRaia(), donoDaRaia()); console.log(`[trava-demo] raia ${raiaAtual()}: travas das DEMOs soltas`) }
    return
  }
  try {
    await resetarDemo()
    console.log('[jornadas-revenda] fn_demo_reset ok — demo restaurada ao seed')
  } catch (e) {
    console.error('[jornadas-revenda] fn_demo_reset falhou:', e instanceof Error ? e.message : String(e))
  }
  // RD-78 · devolve a trava da demo só DEPOIS do reset (a próxima suíte começa do seed)
  const dono = process.env.JORNADA_TRAVA_DONO
  if (dono) { await soltarTravaDemo(dono); console.log('[trava-demo] solta') }
}
