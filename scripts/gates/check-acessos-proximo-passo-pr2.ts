// Gate (CEO 09/12 · Admin › Acessos · PR2 "o sistema diz o próximo passo" — ações).
// Trava as invariantes de segurança do cancelar convite, corrigir e-mail, link de primeiro acesso e do fix do
// remover_pessoa. Checagem estática (sem rede/banco): roda no build.
import { readFileSync, readdirSync } from 'node:fs'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }

// acha a migration pelo NOME (não pela versão): a fila renumera a versão sem mudar o conteúdo
const migNome = readdirSync('supabase/migrations').find((f) => f.endsWith('_acessos_proximo_passo_pr2.sql'))
if (!migNome) { console.error('✗ migration *_acessos_proximo_passo_pr2.sql não encontrada'); process.exit(1) }
const mig = readFileSync(`supabase/migrations/${migNome}`, 'utf8')

// 1) toda função nova/recriada é SECURITY DEFINER, guardada por fn_acessos_pode_gerir e sem anon.
for (const fn of ['fn_acessos_convite_cancelar', 'fn_acessos_convite_corrigir_email', 'fn_acessos_primeiro_acesso_criar', 'fn_acessos_remover_pessoa']) {
  ok(new RegExp(`FUNCTION public\\.${fn}\\b`).test(mig), `${fn}: definida na migration`)
  ok(new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\b[^;]*FROM PUBLIC, anon`).test(mig), `${fn}: REVOKE anon`)
}
ok((mig.match(/fn_acessos_pode_gerir\(/g) || []).length >= 4, 'guarda fn_acessos_pode_gerir em todas as funções de acesso')

// 2) cancelar não apaga (trilha): marca cancelado_em e expira na hora; audita.
ok(/cancelado_em\s*=\s*now\(\)/.test(mig) && /expires_at\s*=\s*now\(\)/.test(mig), 'cancelar: marca cancelado_em e expira na hora (não apaga)')
ok(/ACESSO_CONVITE_CANCELADO/.test(mig), 'cancelar: registra em audit_log_global')

// 3) corrigir e-mail do convite COPIA os campos (não recria "do zero").
for (const campo of ['areas_liberadas', 'plantas', 'horario', 'client_role', 'papel_slug', 'vendedor_codigo']) {
  ok(new RegExp(`inv\\.${campo}`).test(mig), `corrigir e-mail do convite copia ${campo}`)
}

// 4) token de primeiro acesso: tabela com RLS LIGADA e SÓ service (sem policy p/ anon/authenticated).
ok(/CREATE TABLE IF NOT EXISTS public\.acesso_primeiro_acesso_token/.test(mig), 'tabela de token de primeiro acesso criada')
ok(/ENABLE ROW LEVEL SECURITY/.test(mig), 'token: RLS ligada')
ok(/REVOKE ALL ON TABLE public\.acesso_primeiro_acesso_token FROM anon/.test(mig)
  && /REVOKE ALL ON TABLE public\.acesso_primeiro_acesso_token FROM authenticated/.test(mig), 'token: anon e authenticated não leem (só service)')
ok(!/CREATE POLICY[\s\S]*acesso_primeiro_acesso_token/.test(mig), 'token: nenhuma policy abre a tabela (service bypassa RLS)')

// 5) fix: remover a pessoa DESATIVA o acesso de vendedor dela naquela empresa.
ok(/UPDATE public\.com_vendedor_acesso SET ativo=false[\s\S]*WHERE company_id=p_company_id AND user_id=p_user_id/.test(mig),
  'remover_pessoa desativa com_vendedor_acesso da pessoa nesta empresa')

// 6) a rota "corrigir e-mail de conta" BLOQUEIA quem já entrou (quem já entrou troca no próprio perfil) e oferece
//    vincular quando o e-mail novo já existe.
const rCorrigir = readFileSync('src/app/api/acessos/corrigir-email/route.ts', 'utf8')
ok(/podeGerir\(u\.token, companyId\)/.test(rCorrigir), 'corrigir-email: permissão antes de tudo')
ok(rCorrigir.indexOf('last_sign_in_at') > 0 && rCorrigir.indexOf('last_sign_in_at') < rCorrigir.lastIndexOf('updateUserById'),
  'corrigir-email: bloqueia quem já entrou antes de trocar')
ok(/ja_existe:\s*true/.test(rCorrigir), 'corrigir-email: e-mail novo já existente → oferece vincular (não troca)')
// AJUSTE 3: busca sem diferenciar maiúsc./minúsc. e, se a autenticação recusar por e-mail já usado, 409 "já existe" (não 502).
ok(/\.ilike\('email'/.test(rCorrigir), 'corrigir-email: procura e-mail existente sem diferenciar maiúsc./minúsc. (ilike)')
ok(/status\?\:\s*number[\s\S]*ja_existe:\s*true/.test(rCorrigir) || /already\|exist/.test(rCorrigir),
  'corrigir-email: updateUserById recusado por e-mail já existente → 409 "já existe", não 502')

// 7) consumir o link de primeiro acesso: sem login, mas valida usado/expirado/conta-já-entrou antes do link.
const rCons = readFileSync('src/app/api/acessos/primeiro-acesso/consumir/route.ts', 'utf8')
ok(/usado_em/.test(rCons) && /expira_em/.test(rCons) && /last_sign_in_at/.test(rCons), 'consumir: valida usado, expirado e conta-já-entrou')
ok(rCons.indexOf('last_sign_in_at') < rCons.indexOf('generateLink'), 'consumir: valida antes de gerar o link de recuperação')
ok(/usado_em:\s*new Date\(\)\.toISOString\(\)/.test(rCons), 'consumir: marca o token como usado (uso único)')
// AJUSTE 2: uso único ATÔMICO — marca usado_em só se nulo (claim) ANTES do generateLink; se o link falhar, devolve o token.
ok(/\.is\('usado_em',\s*null\)\.select\('id'\)/.test(rCons), 'consumir: claim atômico (update usado_em WHERE usado_em IS NULL RETURNING id)')
ok(rCons.indexOf(".is('usado_em', null).select('id')") < rCons.indexOf('generateLink({'), 'consumir: claim do uso único vem ANTES do generateLink')
ok(/usado_em:\s*null/.test(rCons), 'consumir: rollback do usado_em quando o generateLink falha (pessoa tenta de novo)')

// AJUSTE 1: a lista de convites pendentes esconde convite CANCELADO (não fica como "venceu").
const rEnviar = readFileSync('src/app/api/acessos/enviar-link/route.ts', 'utf8')
ok(/\.is\('cancelado_em',\s*null\)/.test(rEnviar), 'enviar-link GET: convite cancelado some da lista (filtra cancelado_em null)')

// 8) componente: botões de cancelar e corrigir; quem já entrou NÃO corrige aqui; input novo tem "?" (RD-95).
const pp = readFileSync('src/components/acessos/ProximoPasso.tsx', 'utf8')
ok(/data-testid="pp-cancelar"/.test(pp) && /data-testid="pp-corrigir"/.test(pp), 'ProximoPasso tem Cancelar convite e Corrigir e-mail')
ok(/disabled=\{isSit3/.test(pp), 'Corrigir e-mail desabilitado para quem já entrou')
ok(/chave="acessos\.corrigir_email"/.test(pp), 'input de e-mail novo tem "?" (AjudaCampo acessos.corrigir_email)')
ok(mig.includes("'acessos.corrigir_email'"), 'chave de ajuda acessos.corrigir_email semeada na migration')
// 🛡️ nunca expõe link de recuperação na tela/WhatsApp (SIT 2 usa o link de primeiro acesso, de uso único).
ok(!/type=recovery|action_link|\/auth\/nova-senha/.test(pp), 'ProximoPasso nunca expõe link de recuperação')

if (falhas) { console.error(`\ncheck-acessos-proximo-passo-pr2: ${falhas} falha(s)`); process.exit(1) }
console.log('\ncheck-acessos-proximo-passo-pr2: ok')
