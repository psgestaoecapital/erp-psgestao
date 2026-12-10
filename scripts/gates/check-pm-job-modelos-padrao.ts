// Gate · chamado #14613 (agência piloto) — "Modelos salvos" no Novo job: 4 modelos padrão + os da empresa. Sem rede.
import { readFileSync, readdirSync } from 'node:fs'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

const nome = readdirSync('supabase/migrations').find((f) => f.endsWith('_pm_job_modelos_padrao.sql'))
ok(!!nome, 'existe a migration *_pm_job_modelos_padrao.sql')
const mig = readFileSync(`supabase/migrations/${nome}`, 'utf8')
const cod = mig.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')

ok(/CHECK \(tipo IN \('contrato', 'proposta', 'escopo', 'orcamento', 'job'\)\)/.test(cod), "catálogo do sistema aceita o tipo 'job'")
ok(/CREATE UNIQUE INDEX IF NOT EXISTS uq_pm_modelo_pronto_tipo_nome ON public\.pm_modelo_pronto \(tipo, nome\)/.test(cod) && /ON CONFLICT \(tipo, nome\) DO UPDATE/.test(cod),
  'seed idempotente com ON CONFLICT (tipo, nome)')
for (const n of ['Externa — captação de foto e vídeo', 'Edição de vídeo', 'Edição de fotos', 'Post de rede social'])
  ok(cod.includes(`('job', '${n}',`), `modelo padrão: ${n}`)
ok(!/INSERT INTO public\.pm_modelo_pronto \([^)]*company_id/.test(cod), 'modelo padrão é global (sem company_id)')
ok(/p_tipo NOT IN \('contrato', 'proposta', 'escopo', 'orcamento', 'job'\)/.test(cod), 'listagem do catálogo aceita job')
ok(/ENABLE ROW LEVEL SECURITY/.test(cod) && /REVOKE ALL ON TABLE public\.agency_job_modelo FROM anon, PUBLIC;/.test(cod) && /agency_job_modelo_sel/.test(cod),
  'modelos da empresa: RLS por empresa, sem anônimo')
ok(/'padrao'/.test(cod) && /'empresa'/.test(cod) && /fn__guarda_empresa\(p_company_id\)/.test(cod), 'listar devolve padrão do sistema + da minha empresa, com guarda')
ok(/jsonb_build_object\(\s*'tipo'[\s\S]{0,200}'titulo'[\s\S]{0,200}'descricao'/.test(cod), 'modelo da empresa guarda só peça, título e briefing')
for (const f of ['fn_pm_job_modelos_listar(uuid)', 'fn_pm_job_modelo_salvar(uuid, text, jsonb)', 'fn_pm_job_modelo_excluir(uuid)'])
  ok(cod.includes(`REVOKE ALL ON FUNCTION public.${f} FROM PUBLIC, anon;`), `${f} fechada a anônimo`)
ok(!/\b(DELETE\s+FROM|DROP\s+(TABLE|COLUMN|FUNCTION))\b/i.test(cod), 'nada é apagado')
for (const k of ['pm.job.modelos', 'pm.job.modelo_salvar']) ok(mig.includes(`('${k}',`), `"?" ${k} no banco`)

const comp = readFileSync('src/components/pm/JobModelos.tsx', 'utf8')
ok(/fn_pm_job_modelos_listar/.test(comp) && />Padrão do sistema</.test(comp) && />Da minha empresa</.test(comp) && /chave="pm\.job\.modelos"/.test(comp), 'tela lista "Padrão do sistema" + "Da minha empresa" com o "?"')
const prod = readFileSync('src/app/dashboard/producao/page.tsx', 'utf8')
ok(/\{!editId && sel && <JobModelos /.test(prod), 'Modelos salvos no topo do Novo job')
ok(/String\(f\.descricao \?\? ''\)\.trim\(\) \? f\.descricao : \(c\.descricao \?\? ''\)/.test(prod), 'aplicar modelo nunca apaga o briefing já escrito')
ok(/<SalvarModeloJob /.test(prod), 'Salvar como modelo da empresa no formulário do job')

if (falhas) { console.error(`\ncheck-pm-job-modelos-padrao: ${falhas} falha(s)`); process.exit(1) }
console.log('\nModelos de job (padrão + empresa): ok')
