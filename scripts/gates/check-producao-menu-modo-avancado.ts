// Gate (CEO 07/12, épico de Produção P6) — menu de Produção só com PRODUTO e PASSOS; telas antigas no "Modo avançado".
// Prova estática da migration: as 5 telas na ordem pedida; as 5 antigas na seção nova; acesso PRESERVADO (seção nova para
// quem tinha "produtividade"; Postos e vagas por módulo para quem só tinha RH), com o acesso gravado ANTES de mover.
import { readFileSync } from 'node:fs'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

const mig = readFileSync('supabase/migrations/20261209191145_prod_menu_modo_avancado.sql', 'utf8')
const ordem = ['producao_montar_produto', 'producao_medir', 'producao_custo_produto', 'producao_utilidades', 'producao_bi_produtividade']
ordem.forEach((id, i) => ok(new RegExp(`\\('${id}', ${i}\\)`).test(mig), `Produção: ${id} na posição ${i}`))
for (const id of ['produtividade_mapa', 'produtividade_tarefas', 'produtividade_ficha_tempos', 'produtividade_produtos', 'produtividade'])
  ok(new RegExp(`\\('${id}', 40\\d\\)`).test(mig), `${id} vai para o modo avançado`)
ok(/INSERT INTO public\.rbac_papel_acesso[\s\S]*?WHERE a\.subgrupo = 'produtividade'/.test(mig), 'quem tinha a seção Produtividade recebe a seção nova')
ok(/INSERT INTO public\.rbac_papel_modulo[\s\S]*?'produtividade'[\s\S]*?WHERE a\.subgrupo = 'recursos_humanos'/.test(mig), 'quem só tinha RH segue vendo só Postos e vagas (por módulo)')
ok(mig.indexOf('INSERT INTO public.rbac_papel_acesso') < mig.indexOf("UPDATE public.module_catalog SET subgrupo = 'producao_avancado'"), 'o acesso é gravado antes de mover as telas')
ok(!/\b(DELETE|DROP|TRUNCATE)\b/i.test(mig.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')), 'nada é apagado (só inclui e reordena)')
ok(!/rota\s*=/.test(mig), 'as rotas não mudam (links antigos continuam valendo)')
const menu = readFileSync('src/lib/menu/useSidebarModulos.ts', 'utf8')
ok(/PRODUCAO_AVANCADO: 'Produção · modo avançado'/.test(menu), 'a seção aparece como "Produção · modo avançado"')

if (falhas) { console.error(`\ncheck-producao-menu-modo-avancado: ${falhas} falha(s)`); process.exit(1) }
console.log('\nMenu de Produção e modo avançado (P6): ok')
