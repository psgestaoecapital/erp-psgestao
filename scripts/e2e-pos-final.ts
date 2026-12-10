// @pos EM PARALELO POR DEMO (Eng. Chefe 09/12, decisão c): com as raias, o global-teardown de cada processo NÃO reseta a
// demo (a 1ª raia a terminar resetaria a demo no meio das outras). Este passo roda UMA vez, depois que TODAS as raias e a
// fase serial terminaram: devolve a Demonstração Revenda ao seed (o mesmo fn_demo_reset do teardown de sempre). A trava da
// suíte é solta logo depois, pelo passo "Soltar a trava da demo (sempre)" (scripts/e2e-trava-soltar.ts).
import { resetarDemo } from '../e2e/support/api'

async function main(): Promise<void> {
  try {
    await resetarDemo()
    console.log('[pos-paralelo] fn_demo_reset ok — demo restaurada ao seed (depois de todas as raias)')
  } catch (e) {
    console.error('[pos-paralelo] fn_demo_reset falhou:', e instanceof Error ? e.message : String(e))
  }
}

void main()
