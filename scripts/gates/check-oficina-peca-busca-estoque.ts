// Gate — OS (centralizado): ao incluir PEÇA, buscar no estoque e trazer o preço de venda.
// A busca é ADITIVA (fn_oficina_pecas_buscar_v2): acento não importa + busca pela descrição + relevância, sem mexer
// na v1. O front reaproveita o MESMO ProdutoAutocomplete com rpcBusca/minChars. Estático, sem rede.
import { readFileSync, readdirSync, existsSync } from 'node:fs'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

const dir = 'supabase/migrations'
const nome = readdirSync(dir).find((n) => n.endsWith('_oficina_peca_busca_estoque_v2.sql'))
ok(!!nome, 'migration da busca de peça (v2) presente')
const mig = nome ? readFileSync(`${dir}/${nome}`, 'utf8') : ''

ok(/CREATE OR REPLACE FUNCTION public\.fn_oficina_pecas_buscar_v2\(p_company_id uuid, p_termo text/.test(mig), 'CREATE OR REPLACE fn_oficina_pecas_buscar_v2(uuid, text)')
// ADITIVA: NÃO recria a v1 (fn_oficina_pecas_buscar sem _v2)
ok(!/CREATE OR REPLACE FUNCTION public\.fn_oficina_pecas_buscar\(/.test(mig), 'não recria a v1 (fn_oficina_pecas_buscar) — mudança aditiva')
// acento não importa
ok(/fn_texto_busca_norm/.test(mig), 'busca sem acento (fn_texto_busca_norm)')
// busca pela descrição além de nome/código/código de barras
ok(/fn_texto_busca_norm\(v\.descricao\)/.test(mig), 'busca também pela descrição do produto')
ok(/fn_texto_busca_norm\(v\.nome\)/.test(mig) && /fn_texto_busca_norm\(v\.codigo\)/.test(mig) && /fn_texto_busca_norm\(v\.codigo_barras\)/.test(mig), 'busca por nome, código e código de barras')
// traz o preço de venda no retorno
ok(/'preco_venda', v\.preco_venda/.test(mig), 'retorna o preço de venda (preenche o valor unitário)')
// relevância: código exato primeiro
ok(/fn_texto_busca_norm\(v\.codigo\) = t\.norm THEN 0/.test(mig), 'ordena por relevância: código exato primeiro')
ok(/LIMIT 20/.test(mig), 'LIMIT 20')
// não é SECURITY DEFINER (igual à v1) mas fecha ao anon — ignora a frase em comentários SQL
const migSemComentarios = mig.replace(/--[^\n]*/g, '')
ok(!/SECURITY DEFINER/.test(migSemComentarios), 'não é SECURITY DEFINER (roda com a RLS do usuário, como a v1)')
ok(/REVOKE ALL ON FUNCTION public\.fn_oficina_pecas_buscar_v2\(uuid, text\) FROM PUBLIC, anon/.test(mig), 'fechada ao anon')
ok(/GRANT EXECUTE ON FUNCTION public\.fn_oficina_pecas_buscar_v2\(uuid, text\) TO authenticated, service_role/.test(mig), 'EXECUTE a authenticated/service_role')
// ajuda RD-95 do campo novo
ok(/'oficina\.os\.peca_estoque'/.test(mig) && /'publicado'/.test(mig), 'ajuda RD-95 "Peça do estoque" publicada')

// front — reaproveita o MESMO componente de busca de produto
const card = existsSync('src/components/comum/OrdemServicoCard.tsx') ? readFileSync('src/components/comum/OrdemServicoCard.tsx', 'utf8') : ''
ok(/import ProdutoAutocomplete, \{ type ProdutoSelecionado \}/.test(card), 'OrdemServicoCard importa o ProdutoAutocomplete (reaproveita o componente)')
ok(/rpcBusca="fn_oficina_pecas_buscar_v2"/.test(card), 'busca da peça usa a RPC v2')
ok(/minChars=\{2\}/.test(card), 'mínimo de 2 caracteres')
ok(/ligarPecaEstoque/.test(card), 'liga a peça ao estoque (produto_id/unidade/preço de venda)')
ok(/e\.tipo === 'peca' &&/.test(card), 'linha de busca aparece no item de PEÇA')
ok(/sem preço de venda no estoque/.test(card), 'avisa quando a peça não tem preço de venda (nunca assume 0)')
ok(/AjudaCampo chave="oficina\.os\.peca_estoque"/.test(card), '"?" RD-95 da busca de peça')

const comp = existsSync('src/components/comum/ProdutoAutocomplete.tsx') ? readFileSync('src/components/comum/ProdutoAutocomplete.tsx', 'utf8') : ''
ok(/rpcBusca\?: string/.test(comp) && /minChars\?: number/.test(comp), 'ProdutoAutocomplete aceita rpcBusca/minChars (busca por RPC)')
ok(/preco_venda\?: number \| null/.test(comp), 'ProdutoSelecionado carrega preco_venda')

if (falhas) { console.error(`${falhas} falha(s)`); process.exit(1) }
console.log('check-oficina-peca-busca-estoque OK')
