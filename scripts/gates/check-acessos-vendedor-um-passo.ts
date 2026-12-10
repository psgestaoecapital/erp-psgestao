// Gate (cadastrar vendedor em UM passo, CEO 02/12): o código do vendedor é escolhido já no "Adicionar pessoa" e a
// função + o código são aplicados sozinhos (ao vincular OU ao aceitar o convite). Banco aditivo + telas. Só estático.
import { readFileSync, existsSync } from 'node:fs'

let falhas = 0
const req = (c: boolean, m: string) => { if (!c) { falhas++; console.error(`✗ ${m}`) } else console.log(`✓ ${m}`) }
const ler = (p: string) => (existsSync(p) ? readFileSync(p, 'utf8') : '')

const MIG = 'supabase/migrations/20261205070045_acessos_vendedor_um_passo.sql'
const PAGE = 'src/app/dashboard/admin/acessos/page.tsx'
const ROUTE = 'src/app/api/acessos/enviar-link/route.ts'

const mig = ler(MIG)
req(/ALTER TABLE public\.invites ADD COLUMN IF NOT EXISTS papel_slug text/.test(mig) && /ADD COLUMN IF NOT EXISTS vendedor_codigo text/.test(mig), 'invites ganha papel_slug + vendedor_codigo (aditivo)')
req(/fn_acessos_convidar_pessoa\([\s\S]*p_papel_slug text[\s\S]*p_vendedor_codigo text/.test(mig), 'convidar aceita papel_slug + vendedor_codigo')
req(/INSERT INTO invites[\s\S]*papel_slug, vendedor_codigo/.test(mig), 'convidar guarda papel_slug + vendedor_codigo no convite')
req(/REVOKE ALL ON FUNCTION public\.fn_acessos_convidar_pessoa\(uuid,text,text,text\[\],text,uuid\[\],jsonb,text,text,text,text\)/.test(mig), 'convidar: REVOKE anon (nova assinatura)')
req(/fn_provisionar_acesso_por_invite[\s\S]*fn_provisionar_user_scope\(inv\.used_by[\s\S]*user_scope SET papel_slug = inv\.papel_slug/.test(mig), 'ao aceitar: aplica a função (user_scope.papel_slug)')
req(/com_vendedor_acesso[\s\S]*inv\.vendedor_codigo[\s\S]*ON CONFLICT \(company_id, user_id\)/.test(mig), 'ao aceitar: aplica o código do vendedor')
req(/PROVISION_PAPEL_FALHOU/.test(mig) && /PROVISION_CODIGO_FALHOU/.test(mig), 'aplicação à prova de falha (não derruba o provisionamento)')
req(/CREATE OR REPLACE FUNCTION public\.fn_acessos_convite_trocar_codigo\([\s\S]*?SECURITY DEFINER/.test(mig) && /REVOKE ALL ON FUNCTION public\.fn_acessos_convite_trocar_codigo\(/.test(mig), 'trocar_codigo: SD + REVOKE anon')
req(/fn_acessos_pode_gerir\(/.test(mig), 'trocar_codigo: guarda dono/gerente/admin')

const route = ler(ROUTE)
req(/from\('invites'\)\.select\('id, email, created_at, expires_at, invite_code, vendedor_codigo, papel_slug'\)/.test(route), 'rota devolve invite_code + vendedor_codigo (link/código no convite pendente)')

const page = ler(PAGE)
req(/data-testid="novo-vendedor-codigo"/.test(page) && /ehVendedor &&/.test(page), 'Adicionar pessoa: código do vendedor inline quando Vendedor Comercial')
req(/if \(ehVendedor && !codigoVend\)/.test(page), 'Adicionar pessoa: código obrigatório para vendedor')
req(/p_vendedor_codigo: ehVendedor \? codigoVend : null/.test(page) && /p_papel_slug: papelSlug \|\| null/.test(page), 'Adicionar pessoa: envia papel_slug + vendedor_codigo')
req(/fn_com_vendedor_acesso_salvar[\s\S]*p_user_id: uid/.test(page), 'Adicionar pessoa (já tem login): aplica o código num passo')
req(/Adicionar e enviar acesso/.test(page), 'botão único "Adicionar e enviar acesso"')
// CEO 09/12: WhatsApp e "copiar link" vivem no cartão ProximoPasso (reusado por pessoa, convite e pós-cadastro).
const ppCmp = ler('src/components/acessos/ProximoPasso.tsx')
req(/wa\.me\/\?text=/.test(ppCmp), 'convite: link por WhatsApp (ProximoPasso)')
req(/fn_acessos_convite_trocar_codigo/.test(page) && /data-testid="convite-trocar-codigo"/.test(page), 'convite pendente: trocar código')
req(/data-testid="pp-copiar"/.test(ppCmp), 'convite pendente: copiar link (ProximoPasso)')

if (falhas) { console.error(`\n${falhas} verificação(ões) do vendedor em um passo (PR3) falharam.`); process.exit(1) }
console.log('✓ PR3 vendedor em um passo: código inline + aplica função/código (vincular ou aceitar) + convite pendente OK')
