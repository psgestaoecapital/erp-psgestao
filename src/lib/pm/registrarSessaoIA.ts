import { supabase } from '@/lib/supabase'

// P&M · Tempo exato das sessões de IA vira hora do job (a9d6ca83 · fatia 1 — fundação).
// Helper reutilizável pelas telas que geram conteúdo com IA (legenda, briefing, rascunho, conferência): ao fim da
// sessão de trabalho na tela (a pessoa aceitou ou descartou o que a IA gerou), chame esta função com a janela
// início → fim. Ela registra o bloco de tempo no job via /api/pm/tempo-ia (origem 'sistema', confiança 'media').
//
// É FIRE-AND-FORGET: nunca lança nem bloqueia a interação. Se não houver job, empresa ou sessão válida, simplesmente
// não registra. A chamada é idempotente no servidor (mesma janela de sessão não duplica), então repetir é seguro.

export type TipoSessaoIA = 'briefing' | 'legenda' | 'rascunho' | 'conferencia'

export type SessaoIAArgs = {
  companyId: string
  jobId: string
  tipo: TipoSessaoIA
  inicioEm: string // ISO
  fimEm?: string // ISO; se ausente, informe duracaoMin
  duracaoMin?: number
  titulo?: string
}

export async function registrarSessaoIA(args: SessaoIAArgs): Promise<void> {
  try {
    if (!args?.companyId || !args?.jobId || !args?.inicioEm) return
    if (!args.fimEm && args.duracaoMin == null) return
    const { data: sess } = await supabase.auth.getSession()
    const token = sess.session?.access_token
    if (!token) return
    await fetch('/api/pm/tempo-ia', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        companyId: args.companyId,
        jobId: args.jobId,
        tipo: args.tipo,
        inicioEm: args.inicioEm,
        fimEm: args.fimEm,
        duracaoMin: args.duracaoMin,
        titulo: args.titulo,
      }),
    })
  } catch {
    // silencioso de propósito: registrar o tempo nunca pode atrapalhar o trabalho na tela.
  }
}
