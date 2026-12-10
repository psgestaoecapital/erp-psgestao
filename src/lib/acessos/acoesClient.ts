// Ações de Acessos do PR2 (só navegador): cancelar convite, corrigir e-mail (convite e conta) e gerar o link de
// primeiro acesso. As RPCs guardadas (fn_acessos_pode_gerir dentro) são chamadas direto; o que precisa de service
// key (trocar e-mail de conta Auth, gerar link) passa por rota.
import { supabase } from '@/lib/supabase'

export type Resposta = { ok: boolean; erro?: string; jaExiste?: boolean }

async function bearer(): Promise<string> {
  const { data: { session } } = await supabase.auth.getSession()
  return session ? `Bearer ${session.access_token}` : ''
}

export async function cancelarConvite(inviteId: string): Promise<Resposta> {
  const { data, error } = await supabase.rpc('fn_acessos_convite_cancelar', { p_invite_id: inviteId })
  const r = (data ?? {}) as { ok?: boolean; erro?: string }
  if (error) return { ok: false, erro: 'Não foi possível cancelar o convite.' }
  return r.ok ? { ok: true } : { ok: false, erro: r.erro || 'Não foi possível cancelar o convite.' }
}

// Convite pendente: cancela o antigo e cria um novo com o e-mail certo (copiando tudo). Devolve o link do novo.
export async function corrigirEmailConvite(inviteId: string, emailNovo: string): Promise<Resposta & { link?: string; inviteId?: string }> {
  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const { data, error } = await supabase.rpc('fn_acessos_convite_corrigir_email', {
    p_invite_id: inviteId, p_email_novo: emailNovo, p_base_url: origin,
  })
  const r = (data ?? {}) as { ok?: boolean; erro?: string; invite_id?: string; link?: string }
  if (error) return { ok: false, erro: 'Não foi possível corrigir o e-mail.' }
  return r.ok ? { ok: true, link: r.link, inviteId: r.invite_id } : { ok: false, erro: r.erro || 'Não foi possível corrigir o e-mail.' }
}

// Conta que ainda não entrou: troca o e-mail de login (rota com service key).
export async function corrigirEmailConta(companyId: string, userId: string, emailNovo: string): Promise<Resposta> {
  const r = await fetch('/api/acessos/corrigir-email', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: await bearer() },
    body: JSON.stringify({ company_id: companyId, user_id: userId, email_novo: emailNovo }),
  })
  const j = (await r.json().catch(() => ({}))) as { ok?: boolean; erro?: string; ja_existe?: boolean }
  return j.ok ? { ok: true } : { ok: false, erro: j.erro || 'Não foi possível corrigir o e-mail.', jaExiste: j.ja_existe }
}

// Link de primeiro acesso (SIT 2 — seguro de encaminhar; some no primeiro login).
export async function gerarLinkPrimeiroAcesso(companyId: string, userId: string): Promise<Resposta & { link?: string }> {
  const r = await fetch('/api/acessos/primeiro-acesso', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: await bearer() },
    body: JSON.stringify({ company_id: companyId, user_id: userId }),
  })
  const j = (await r.json().catch(() => ({}))) as { ok?: boolean; erro?: string; link?: string }
  return j.ok && j.link ? { ok: true, link: j.link } : { ok: false, erro: j.erro || 'Não foi possível gerar o link.' }
}
