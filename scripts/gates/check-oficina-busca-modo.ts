// Gate (pedido Jordana) — Oficina: seletor "Contendo"/"Exato" na busca de peças da OS e na Consulta de estoque.
// Só leitura; não toca a regra de custo. Checagem estática (sem rede/banco).
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

const raiz = join(__dirname, '..', '..')
const migDir = join(raiz, 'supabase', 'migrations')
const migNome = readdirSync(migDir).find((f) => f.endsWith('_oficina_busca_contendo_exato.sql'))
ok(!!migNome, 'migration oficina_busca_contendo_exato existe')
const mig = migNome ? readFileSync(join(migDir, migNome), 'utf8') : ''

// helpers da regra única
for (const fn of ['fn_oficina_busca_casa', 'fn_oficina_busca_ord']) {
  ok(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\(`).test(mig), `define ${fn}`)
  ok(new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\([^)]*\\) FROM PUBLIC, anon`).test(mig), `${fn} · REVOKE anon`)
  ok(new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${fn}\\([^)]*\\) TO authenticated, service_role`).test(mig), `${fn} · GRANT`)
}
// regra exato: código sem zeros à esquerda, código de barras igual, palavra isolada (regex escapada)
ok(/ltrim\(public\.fn_texto_busca_norm\(p_codigo\), '0'\) = ltrim\(p_termo_norm, '0'\)/.test(mig), 'exato: código igual ignorando zeros à esquerda')
ok(/public\.fn_texto_busca_norm\(p_codigo_barras\) = p_termo_norm/.test(mig), 'exato: código de barras igual')
ok(/regexp_replace\(p_termo_norm, '\(\[\^\[:alnum:\]\]\)'/.test(mig), 'exato: termo ESCAPADO antes do regex')
ok(/\(\^\|\[\^\[:alnum:\]\]\)/.test(mig) && /\(\[\^\[:alnum:\]\]\|\$\)/.test(mig), 'exato: palavra isolada (delimitada por não-alfanumérico)')
// ordenação código-sem-zeros primeiro
ok(/WHEN ltrim\(public\.fn_texto_busca_norm\(p_codigo\), '0'\) = ltrim\(p_termo_norm, '0'\) THEN 0/.test(mig), 'ordenação: código igual (sem zeros) no topo')

// as 2 funções: substitui assinatura antiga (DROP) e recria com p_modo
ok(/DROP FUNCTION IF EXISTS public\.fn_oficina_pecas_buscar_v2\(uuid, text\)/.test(mig), 'DROP da assinatura antiga da v2')
ok(/CREATE OR REPLACE FUNCTION public\.fn_oficina_pecas_buscar_v2\([\s\S]*?p_modo text DEFAULT 'contendo'/.test(mig), 'v2 com p_modo default contendo')
ok(/DROP FUNCTION IF EXISTS public\.fn_oficina_estoque_consultar\(uuid, text, text, text, integer, integer\)/.test(mig), 'DROP da assinatura antiga do estoque')
ok(/CREATE OR REPLACE FUNCTION public\.fn_oficina_estoque_consultar\([\s\S]*?p_modo text DEFAULT 'contendo'/.test(mig), 'estoque com p_modo default contendo')
// grants reaplicados (estoque é DEFINER → régua check_fn_guards)
ok(/REVOKE ALL ON FUNCTION public\.fn_oficina_estoque_consultar\(uuid, text, text, text, integer, integer, text\) FROM PUBLIC, anon/.test(mig), 'estoque · REVOKE anon')
ok(/GRANT EXECUTE ON FUNCTION public\.fn_oficina_estoque_consultar\(uuid, text, text, text, integer, integer, text\) TO authenticated, service_role/.test(mig), 'estoque · GRANT')
ok(/GRANT EXECUTE ON FUNCTION public\.fn_oficina_pecas_buscar_v2\(uuid, text, text\) TO authenticated, service_role/.test(mig), 'v2 · GRANT')
// não altera a regra de custo
ok(!/CREATE OR REPLACE FUNCTION public\.fn_oficina_pode_ver_custo\(/.test(mig), 'não altera fn_oficina_pode_ver_custo')
ok(mig.includes("'oficina.busca.modo'"), 'ajuda do seletor semeada')

// front: ProdutoAutocomplete (OS/tablet/diagnóstico) com o seletor e p_modo
const pa = readFileSync(join(raiz, 'src', 'components', 'comum', 'ProdutoAutocomplete.tsx'), 'utf8')
ok(/modoBusca\?: boolean/.test(pa), 'ProdutoAutocomplete tem prop modoBusca')
ok(/args\.p_modo = modo/.test(pa), 'ProdutoAutocomplete envia p_modo na RPC')
ok(/ps_oficina_busca_modo/.test(pa) && /try \{/.test(pa), 'lembra o modo no navegador (try/catch)')
ok(pa.includes('chave="oficina.busca.modo"'), 'ProdutoAutocomplete · "?" do seletor (RD-95)')
ok(/-modo-\$\{m\}/.test(pa) && pa.includes("'Contendo'") && pa.includes("'Exato'"), 'ProdutoAutocomplete · botões Contendo/Exato')
const os = readFileSync(join(raiz, 'src', 'components', 'comum', 'OrdemServicoCard.tsx'), 'utf8')
ok(/rpcBusca="fn_oficina_pecas_buscar_v2"[^>]*modoBusca/.test(os), 'OS habilita o seletor (modoBusca)')
// front: Consulta de estoque
const est = readFileSync(join(raiz, 'src', 'app', 'dashboard', 'oficina', 'consulta-estoque', 'page.tsx'), 'utf8')
ok(/p_modo: modo/.test(est), 'Consulta de estoque envia p_modo')
ok(est.includes('data-testid="est-modo"'), 'Consulta de estoque · seletor de modo')
ok(est.includes('chave="oficina.busca.modo"'), 'Consulta de estoque · "?" do seletor (RD-95)')
ok(/ps_oficina_busca_modo/.test(est), 'Consulta de estoque lembra o modo')

if (falhas) { console.error(`\n✗ check-oficina-busca-modo: ${falhas} falha(s)`); process.exit(1) }
console.log('\n✓ check-oficina-busca-modo — seletor Contendo/Exato na OS e na Consulta de estoque; regra única; custo intacto.')
