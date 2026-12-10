// Passo final (always) das aceitações: solta a trava da demo mesmo quando o run foi cancelado/estourou o timeout
// (o global-teardown não roda nesses casos e a lease ficava até 25 min, bloqueando a próxima aceitação sem teste rodado).
// Só solta a trava DESTE run (dono = URL do run); se não for dona, fn_e2e_trava_soltar não apaga nada.
// Também PURGA o lixo de E2E das demos (CEO 22/10): como roda SEMPRE (até em cancel/timeout), zera a acumulação de
// obras/centros de teste que estourava o limite de 1000 do dropdown "Centro de custo / obra" e travava o @pos.
import { DEMOS_CONHECIDAS, donoTrava, soltarTravaDemo, soltarTravasDaRaia, purgarLeftoversDemo, purgarReceberDemo, purgarProdutosDemo, purgarOrcamentosDemo } from '../e2e/support/api'

async function main(): Promise<void> {
  // @pos em paralelo por DEMO: solta as travas `demo:<id>` que as raias DESTE run deixaram (cancel/timeout pula o teardown).
  // Só apaga trava cujo dono é este run (fn_e2e_trava_soltar confere o dono).
  if (process.env.POS_PARALELO_ATIVO === '1') for (const r of ['serial', '1', '2', '3']) await soltarTravasDaRaia(DEMOS_CONHECIDAS, `${donoTrava()}#raia-${r}`)
  await soltarTravaDemo(donoTrava())
  console.log('[trava-demo] liberação final concluída')
  await purgarLeftoversDemo()
  // PDCA GE 13/11 (0c3345df/26111304): estanca o vazamento de títulos de teste em erp_receber na DEMO
  // quando o run é cancelado/estoura timeout e o afterAll do spec não roda. Soft-delete por marcador e2e.
  await purgarReceberDemo()
  // PDCA GE 14/11 (0c3345df/26111304): mesmo vazamento em erp_produtos (~20k linhas "E2E *"). Soft-delete.
  await purgarProdutosDemo()
  // PDCA GE 14/11 (26111304 · jornada OTC): mesmo vazamento em erp_orcamentos (~1,4k "Cliente Aceitação *")
  // que soterra o kanban de /dashboard/commerce/otc. Soft-delete por marcador dedicado.
  await purgarOrcamentosDemo()
}

void main()
