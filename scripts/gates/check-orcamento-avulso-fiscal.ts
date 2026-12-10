/**
 * Gate de build (CEO 01/12) — item avulso: FISCAL (emissão pede o código/NCM) + "Salvar no catálogo". Estático:
 *   1) ajuda "?" das 3 chaves novas (NFS-e serviço avulso, NF-e produto avulso, salvar no catálogo);
 *   2) NFS-e: modal tem prop `avulso` + aviso próprio (data-testid nfse-servico-avulso) com "?"; otc passa avulso;
 *   3) NF-e: NFeCard detecta item avulso sem NCM, avisa (nfe-pedido-avulso-sem-ncm) com "?" e segura a emissão;
 *   4) "Salvar no catálogo": botão na linha avulsa + link de volta; ProdutoForm/ServicoForm devolvem o id salvo.
 *   npm run gates -- orcamento-avulso-fiscal
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error(`✘ ${m}`) } else console.log(`✓ ${m}`) }
const ler = (p: string) => readFileSync(join(__dirname, '../..', p), 'utf8')

// 1) ajuda
const dir = join(__dirname, '../..', 'supabase/migrations')
const arq = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().reverse()
  .find((f) => readFileSync(join(dir, f), 'utf8').includes("'fiscal.nfse.emitir.servico_avulso'"))
ok(!!arq, `migration de ajuda do fiscal avulso encontrada (${arq ?? '—'})`)
const mig = arq ? readFileSync(join(dir, arq), 'utf8') : ''
for (const c of ['fiscal.nfse.emitir.servico_avulso', 'otc.nfe.produto_avulso', 'orcamentos.item.salvar_catalogo'])
  ok(mig.includes(`'${c}'`), `ajuda semeada: ${c}`)

// 2) NFS-e
const nfse = ler('src/components/fiscal/NFSeEmitirGovModal.tsx')
ok(/avulso\?:\s*boolean/.test(nfse) && /avulso = false/.test(nfse), 'NFSeEmitirGovModal: prop avulso')
ok(/data-testid=\{avulso \? 'nfse-servico-avulso'/.test(nfse) && /chave="fiscal\.nfse\.emitir\.servico_avulso"/.test(nfse), 'NFS-e: aviso do serviço avulso com "?"')
const otc = ler('src/app/dashboard/commerce/otc/page.tsx')
ok(/avulso=\{!!nfseSeed && !nfseSeed\.servicoId\}/.test(otc), 'otc: passa avulso ao modal NFS-e (serviço sem cadastro)')

// 3) NF-e
const nfe = ler('src/components/comum/NFeCard.tsx')
ok(/itens\?:\s*Array<\{\s*produto_id/.test(nfe), 'NFeCard: lê itens do pedido (fn_pedido_nfe_dados)')
ok(/avulsoSemFiscal\s*=\s*\(dados\.itens[\s\S]*!i\.produto_id && !String\(i\.ncm/.test(nfe), 'NFeCard: detecta produto avulso sem NCM')
ok(/data-testid="nfe-pedido-avulso-sem-ncm"/.test(nfe) && /chave="otc\.nfe\.produto_avulso"/.test(nfe), 'NF-e: aviso do produto avulso com "?"')
// o disabled pode ganhar mais guardas (fornecedor/antecipação); o que importa é manter avulsoSemFiscal no travamento.
ok(/disabled=\{emitindo \|\| excedeInfCpl \|\| avulsoSemFiscal\.length > 0/.test(nfe), 'NF-e: segura a emissão enquanto houver item avulso sem NCM')
ok(/Item avulso sem NCM:/.test(nfe), 'NF-e: emitir() recusa com o motivo (pede o cadastro)')

// 4) Salvar no catálogo
const pg = ler('src/app/dashboard/orcamentos/page.tsx')
ok(/import ProdutoForm.*from "@\/components\/cadastros\/ProdutoForm"/.test(pg) && /import ServicoForm.*from "@\/components\/cadastros\/ServicoForm"/.test(pg), 'orçamento importa ProdutoForm/ServicoForm')
ok(/data-testid="orc-avulso-salvar-catalogo"/.test(pg) && /chave="orcamentos\.item\.salvar_catalogo"/.test(pg), 'botão "Salvar no catálogo" na linha avulsa + "?"')
ok(/const linkarCadastro=/.test(pg) && /avulso:false/.test(pg), 'link de volta: a linha deixa de ser avulsa e aponta para o cadastro')
ok(/clonarDe=\{\{ descricao_resumida: it\.produto_nome/.test(pg) && /clonarDe=\{\{ nome: it\.produto_nome/.test(pg), 'cadastro abre PRÉ-PREENCHIDO (clonarDe), nunca cria sozinho')

// cadastros devolvem o id salvo
const servForm = ler('src/components/cadastros/ServicoForm.tsx')
ok(/onSalvo:\s*\(novoId\?: string\)/.test(servForm) && /\.insert\(payload\)\.select\('id'\)\.single\(\)/.test(servForm), 'ServicoForm devolve o id salvo')
const prodForm = ler('src/components/cadastros/ProdutoForm.tsx')
ok(/onSalvo:\s*\(cadastrarOutro\?: boolean, novoId\?: string\)/.test(prodForm) && /onSalvo\(cadastrarOutro, json\.id/.test(prodForm), 'ProdutoForm devolve o id salvo')

// 5) AJUSTE #7254 · "Cadastrar e vincular" o item avulso do pedido ao cadastro, pela própria emissão
const arqRpc = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().reverse()
  .find((f) => readFileSync(join(dir, f), 'utf8').includes('FUNCTION public.fn_pedido_item_vincular_cadastro'))
ok(!!arqRpc, `migration de fn_pedido_item_vincular_cadastro encontrada (${arqRpc ?? '—'})`)
const rpc = arqRpc ? readFileSync(join(dir, arqRpc), 'utf8') : ''
ok(/SECURITY DEFINER/.test(rpc) && /PERFORM public\.fn__guarda_empresa\(/.test(rpc), 'vincular: SECURITY DEFINER + fn__guarda_empresa')
ok(/REVOKE ALL ON FUNCTION public\.fn_pedido_item_vincular_cadastro\([^)]*\) FROM PUBLIC, anon/.test(rpc), 'vincular: REVOKE anon')
ok(/COALESCE\(v_item\.avulso, false\)/.test(rpc) && /Só um item avulso/.test(rpc), 'vincular: só item avulso, recusa com motivo')
ok(/status = 'autorizada'/.test(rpc) && /já tem nota fiscal autorizada/.test(rpc), 'vincular: recusa pedido com DF-e autorizado, com motivo')
ok(/data-testid="nfe-pedido-cadastrar-vincular"/.test(nfe) && /fn_pedido_item_vincular_cadastro/.test(nfe), 'NFeCard: botão "Cadastrar e vincular" chama a RPC e recarrega')

if (falhas > 0) { console.error(`\n[check-orcamento-avulso-fiscal] ${falhas} verificação(ões) falharam`); process.exit(1) }
console.log('\n[check-orcamento-avulso-fiscal] OK')
