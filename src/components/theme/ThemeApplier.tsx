'use client'
// Aplica a preferência de tema do usuário logado assim que o dashboard monta (CEO 10/10). Aplica o default na hora
// (sem piscar) e, ao ler a preferência de erp_usuario_preferencia (RLS: só a do próprio usuário), reaplica. Sem linha
// ou erro → segue no default (dourado / automatico). Não renderiza nada.
import { useEffect } from 'react'
import { supabase } from '@/lib/supabase'
import { aplicarTema } from '@/theme/aplicar-tema'
import { MODO_DEFAULT, type ModoTema, TEMA_DEFAULT } from '@/theme/theme-presets'
import { aplicarPadraoUi, buscarPadraoUi } from '@/theme/ui-padrao'

export default function ThemeApplier() {
  useEffect(() => {
    // RD-106: publica o padrão de tela (--ps-*) na hora com os defaults (= seed), sem piscar, e reaplica ao ler a RPC.
    aplicarPadraoUi(null)
    aplicarTema(TEMA_DEFAULT, MODO_DEFAULT)
    let vivo = true
    ;(async () => {
      try {
        const padrao = await buscarPadraoUi()
        if (vivo && padrao) aplicarPadraoUi(padrao)
      } catch { /* RPC ausente (pré-migration) → segue nos defaults */ }
      try {
        const { data } = await supabase.from('erp_usuario_preferencia').select('tema, modo').maybeSingle()
        if (vivo && data) aplicarTema(data.tema ?? TEMA_DEFAULT, (data.modo as ModoTema) ?? MODO_DEFAULT)
      } catch { /* sem preferência → segue no default */ }
    })()
    return () => { vivo = false }
  }, [])
  return null
}
