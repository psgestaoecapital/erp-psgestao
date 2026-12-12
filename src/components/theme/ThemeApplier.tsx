'use client'
// Aplica a preferência de tema do usuário logado assim que o dashboard monta (CEO 10/10). Aplica o default na hora
// (sem piscar) e, ao ler a preferência de erp_usuario_preferencia (RLS: só a do próprio usuário), reaplica. Sem linha
// ou erro → segue no default (dourado / automatico). Não renderiza nada.
import { useEffect } from 'react'
import { supabase } from '@/lib/supabase'
import { aplicarTema } from '@/theme/aplicar-tema'
import { MODO_DEFAULT, type ModoTema, TEMA_DEFAULT } from '@/theme/theme-presets'
import { aplicarPadraoUi, buscarPadraoUi, sanitizarCoresUsuario, type UiPadraoOverride } from '@/theme/ui-padrao'
import { aplicarEstiloPremium, ESTILO_PADRAO, sanitizarEstilo } from '@/theme/estilo-premium'

export default function ThemeApplier() {
  useEffect(() => {
    // RD-106: publica o padrão de tela (--ps-*) na hora com os defaults (= seed), sem piscar, e reaplica ao ler a RPC.
    aplicarPadraoUi(null)
    aplicarTema(TEMA_DEFAULT, MODO_DEFAULT)
    // Estilo ultra premium (CEO 12/12): barra, ouro e paleta interna por cima do padrão — o da casa na hora, o do usuário
    // ao ler a preferência. Sempre por ÚLTIMO, porque aplicarPadraoUi/aplicarTema regravam as mesmas variáveis.
    aplicarEstiloPremium(ESTILO_PADRAO)
    let vivo = true
    ;(async () => {
      let padrao: UiPadraoOverride | null = null
      try {
        padrao = await buscarPadraoUi()
        if (vivo && padrao) { aplicarPadraoUi(padrao); aplicarEstiloPremium(ESTILO_PADRAO) }
      } catch { /* RPC ausente (pré-migration) → segue nos defaults */ }
      try {
        const { data } = await supabase.from('erp_usuario_preferencia').select('tema, modo, cores').maybeSingle()
        if (vivo && data) {
          aplicarTema(data.tema ?? TEMA_DEFAULT, (data.modo as ModoTema) ?? MODO_DEFAULT)
          // RD-106: cores do usuário por cima do padrão de tela (fundo/superfície/ícone/destaque/gráficos e, no
          // conjunto Escuro, texto/texto_suave/borda/estrutura — fatia 3b). Sem preferência de cores → segue no
          // padrão do banco (fundo branco). Semáforo/marca ficam fixos.
          const coresUsuario = sanitizarCoresUsuario(data.cores)
          if (coresUsuario) {
            const base = padrao ?? {}
            aplicarPadraoUi({ ...base, cores: { ...(base.cores ?? {}), ...coresUsuario } })
          }
          aplicarEstiloPremium(sanitizarEstilo((data.cores as { estilo?: unknown } | null)?.estilo))
        }
      } catch { /* sem preferência → segue no default */ }
    })()
    return () => { vivo = false }
  }, [])
  return null
}
