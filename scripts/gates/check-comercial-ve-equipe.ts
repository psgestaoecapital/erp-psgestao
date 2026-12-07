// Gate (Comercial "Vê a equipe toda", CEO 02/12): a chave explícita ve_equipe dá modo líder, sem texto mágico na
// observação. Banco aditivo (coluna + scope + setter com guarda dono/gerente + log) e a tela liga/desliga em
// Admin › Vendedores e Admin › Acessos, só para quem tem vínculo comercial. Só checagem estática.
import { readFileSync, existsSync } from 'node:fs'

let falhas = 0
const req = (c: boolean, m: string) => { if (!c) { falhas++; console.error(`✗ ${m}`) } else console.log(`✓ ${m}`) }
const ler = (p: string) => (existsSync(p) ? readFileSync(p, 'utf8') : '')

const MIG = 'supabase/migrations/20261204142000_comercial_ve_equipe.sql'
const VEND = 'src/app/dashboard/admin/vendedores/page.tsx'
const ACES = 'src/app/dashboard/admin/acessos/page.tsx'

const mig = ler(MIG)
req(/ALTER TABLE public\.com_vendedor_acesso ADD COLUMN IF NOT EXISTS ve_equipe boolean NOT NULL DEFAULT false/.test(mig), 'coluna ve_equipe (aditiva, default false)')
req(/com_vendedor_acesso a[\s\S]*a\.ve_equipe\)/.test(mig) && /fn_bi_comercial_scope/.test(mig), 'scope: ve_equipe = true → líder')
req(/CREATE OR REPLACE FUNCTION public\.fn_com_vendedor_ve_equipe_salvar\([\s\S]*?SECURITY DEFINER/.test(mig), 'setter: SECURITY DEFINER')
req(/REVOKE ALL ON FUNCTION public\.fn_com_vendedor_ve_equipe_salvar\(/.test(mig), 'setter: REVOKE anon')
req(/fn_com_vendedor_acesso_pode\(/.test(mig), 'setter: guarda dono/gerente/admin (fn_com_vendedor_acesso_pode)')
req(/audit_log_global/.test(mig), 'setter: registra de→para no log de acesso')
req(/REVOKE ALL ON FUNCTION public\.fn_bi_comercial_scope\(/.test(mig), 'scope: REVOKE anon no arquivo')
req(/'ve_equipe', COALESCE\(a\.ve_equipe, false\)/.test(mig), 'listar devolve ve_equipe (tela mostra a chave)')
req(/comercial\.acesso\.ve_equipe'[\s\S]*'publicado'/.test(mig), 'ajuda da chave com status publicado')

const vend = ler(VEND)
req(/fn_com_vendedor_ve_equipe_salvar/.test(vend) && /toggleVeEquipe/.test(vend), 'Admin › Vendedores: liga/desliga a chave')
req(/chave="comercial\.acesso\.ve_equipe"/.test(vend), 'Admin › Vendedores: "?" na chave')

const aces = ler(ACES)
req(/fn_com_vendedor_ve_equipe_salvar/.test(aces) && /toggleVeEquipe/.test(aces), 'Admin › Acessos: liga/desliga a chave')
req(/chave="comercial\.acesso\.ve_equipe"/.test(aces), 'Admin › Acessos: "?" na chave')

if (falhas) { console.error(`\n${falhas} verificação(ões) do "Vê a equipe toda" (PR2) falharam.`); process.exit(1) }
console.log('✓ PR2 Vê a equipe toda: chave explícita + guarda + log + nas duas telas OK')
