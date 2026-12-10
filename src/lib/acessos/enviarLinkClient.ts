// Cliente de "Enviar link de acesso" (só navegador — importa o supabase do browser).
// Mantido FORA de src/lib/acessos/enviarLink.ts porque aquele arquivo é importado também pela rota de servidor
// (/api/acessos/enviar-link) e não pode arrastar o cliente do browser para o servidor.
import { supabase } from '@/lib/supabase'

export type AlvoLink = { user_id: string } | { invite_id: string }

export interface RespostaEnvio {
  ok: boolean
  rotulo?: string
  destino?: string       // e-mail COMPLETO (quem recebe a resposta é o master, que já vê o e-mail na lista);
                         // a tela mascara com mascararEmail antes de exibir/encaminhar (LGPD).
  enviado_em?: string
  por?: string | null
  erro?: string
}

export async function chamarEnviarLink(companyId: string, alvo: AlvoLink): Promise<RespostaEnvio> {
  const { data: { session } } = await supabase.auth.getSession()
  const r = await fetch('/api/acessos/enviar-link', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: session ? `Bearer ${session.access_token}` : '' },
    body: JSON.stringify({ company_id: companyId, ...alvo }),
  })
  const j = (await r.json().catch(() => ({}))) as RespostaEnvio & { error?: string }
  return j.ok
    ? { ok: true, rotulo: j.rotulo, destino: j.destino, enviado_em: j.enviado_em, por: j.por ?? null }
    : { ok: false, erro: j.erro || j.error || 'Não foi possível enviar.' }
}
