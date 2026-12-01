// Gate — Oficina · "Consulta de estoque" (só leitura; custo só p/ quem pode). Estático, sem rede.
import { readFileSync, readdirSync, existsSync } from 'node:fs'
let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }
const rd = (p: string) => (existsSync(p) ? readFileSync(p, 'utf8') : '')

const dir = 'supabase/migrations'
const nome = readdirSync(dir).find((n) => n.endsWith('_oficina_consulta_estoque.sql'))
ok(!!nome, 'migration presente')
const mig = nome ? readFileSync(`${dir}/${nome}`, 'utf8') : ''

ok(/CREATE OR REPLACE FUNCTION public\.fn_oficina_pode_ver_custo\(p_company_id uuid\)/.test(mig), 'fn_oficina_pode_ver_custo')
ok(/'financeiro','acesso_total','owner','admin','adm','socio'/.test(mig) && /fn_oficina_papel\(p_company_id\) = 'OFICINA_DONO'/.test(mig), 'papéis que veem custo (+OFICINA_DONO)')
ok(/CREATE OR REPLACE FUNCTION public\.fn_oficina_estoque_consultar\(/.test(mig) && /p_situacao text/.test(mig) && /p_categoria text/.test(mig) && /p_limite int/.test(mig) && /p_deslocamento int/.test(mig), 'fn_oficina_estoque_consultar(assinatura com situação/categoria/limite/deslocamento)')
ok(/PERFORM public\.fn__guarda_empresa\(p_company_id\)/.test(mig), 'guarda de empresa')
ok(/STABLE/.test(mig) && !/CREATE TEMP TABLE/.test(mig), 'STABLE sem TEMP TABLE (seguro p/ chamada repetida)')
ok(/v_custo := public\.fn_oficina_pode_ver_custo/.test(mig) && /'preco_custo', CASE WHEN v_custo THEN/.test(mig) && /'margem_pct', CASE/.test(mig), 'custo/margem só quando pode_ver_custo (protegido na função)')
ok(/coalesce\(v\.tipo, ''\) <> 'servico'/.test(mig) && /coalesce\(v\.ativo, true\) = true/.test(mig), 'exclui serviço e inativo (como a OS)')
ok(/fn_texto_busca_norm\(v\.nome\)/.test(mig) && /fn_texto_busca_norm\(v\.descricao\)/.test(mig), 'busca sem acento em nome/código/código de barras/descrição')
ok(/'zerado'/.test(mig) && /'abaixo_minimo'/.test(mig) && /'com_saldo'/.test(mig), 'filtros de situação')
ok(/LIMIT v_lim OFFSET v_off/.test(mig) && /LEAST\(GREATEST\(COALESCE\(p_limite, 50\), 1\), 200\)/.test(mig), 'paginação no servidor (nunca tudo; teto 200)')
ok(/'total', v_total/.test(mig) && /'categorias', v_cats/.test(mig), 'devolve total e categorias (paginação + filtro)')
for (const fn of ['fn_oficina_pode_ver_custo', 'fn_oficina_estoque_consultar']) ok(new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\(`).test(mig), `fn-guards: REVOKE anon em ${fn}`)
ok(/module_catalog[\s\S]*oficina_consulta_estoque/.test(mig) && /subgrupo\) *\n? *SELECT 'oficina_consulta_estoque'[\s\S]*'oficina_operacao'/.test(mig.replace(/\s+/g, ' ')) || /'oficina_consulta_estoque', 'Consulta de estoque'[\s\S]*'oficina_operacao'/.test(mig), 'tela no menu junto da oficina (subgrupo oficina_operacao)')
ok(/system_screens[\s\S]*consulta-estoque/.test(mig), 'system_screens')
ok(/'oficina\.estoque\.busca'/.test(mig) && /'oficina\.estoque\.custo'/.test(mig) && /'oficina\.estoque\.consulta'/.test(mig), 'ajuda RD-95')

const pg = rd('src/app/dashboard/oficina/consulta-estoque/page.tsx')
ok(/fn_oficina_estoque_consultar/.test(pg), 'tela chama a RPC')
ok(/podeCusto && </.test(pg) && /pode_ver_custo/.test(pg), 'tela esconde custo quando não pode ver')
ok(/est-situacao/.test(pg) && /est-categoria/.test(pg) && /est-busca/.test(pg), 'filtros na tela')
ok(/est-prev/.test(pg) && /est-next/.test(pg), 'paginação na tela')
ok(/est-csv/.test(pg) && /podeCusto \? \['Custo'/.test(pg), 'CSV sem custo p/ quem não pode ver')
ok(/Para movimentar, ajustar ou fazer inventário, use o módulo de Gestão/.test(pg), 'aviso de só-consulta')
ok(/Abrir no cadastro de Produtos/.test(pg), 'link para a GE')
ok(!/ajustar saldo|dar entrada|inventário.*botão|setEstoque|movimentar\(/.test(pg), 'sem botão de alterar estoque/preço')

if (falhas) { console.error(`${falhas} falha(s)`); process.exit(1) }
console.log('check-oficina-consulta-estoque OK')
