// Gate · Produtividade — Ficha de tempos: a família de códigos vem de um OBJETO da RPC, nunca é tratada como array.
// Regressão real (Frioeste, 07/12): fn_prod_produto_codigos_listar devolve { ok, primario, codigos:[] }; a tela casava
// o objeto inteiro em `familia` e quebrava em familia.filter (TypeError: es.filter is not a function → "page couldn't
// load"). Este gate estático (sem rede/banco) trava a extração de .codigos e o tipo array de `familia`.
import { readFileSync } from 'node:fs'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }
const src = readFileSync('src/app/dashboard/produtividade/ficha-tempos/page.tsx', 'utf8')

// 1) o retorno da RPC é lido como objeto e a tela usa .codigos (não casta o objeto para CodigoFamilia[]).
ok(/fn_prod_produto_codigos_listar/.test(src), 'a tela chama fn_prod_produto_codigos_listar')
ok(/codigos\?\?\s*\[\]|r\.codigos/.test(src), 'extrai .codigos do objeto da RPC (r.codigos ?? [])')
ok(!/setFamilia\(\s*(error\s*\?\s*\[\]\s*:\s*)?\(?\s*data as CodigoFamilia\[\]/.test(src),
  'NÃO casta o objeto da RPC direto para CodigoFamilia[] (era a causa do TypeError)')

// 2) `familia` é tipada como array (o .filter/.map da família só é seguro sobre array).
ok(/useState<CodigoFamilia\[\]>\(\[\]\)/.test(src), 'familia é useState<CodigoFamilia[]>')

// 3) trocar a rota quando o produto já tem uma (por origem): o controle existe e chama a ligação.
ok(/data-testid="ficha-tempos-fluxo-trocar-salvar"/.test(src), 'botão "Trocar rota" presente quando já há rota')
ok(/onClick=\{\(\)\s*=>\s*void ligarFluxo\(\)\}[^>]*data-testid="ficha-tempos-fluxo-trocar-salvar"/.test(src),
  'o botão Trocar rota chama ligarFluxo (fn_prod_produto_ligar_fluxo por origem)')

if (falhas) { console.error(`\n${falhas} falha(s)`); process.exit(1) }
console.log('\nOK · Ficha de tempos: família via .codigos + trocar rota')
