// Gate (ajuste da #6901) — mostra o CUSTO da peça já na edição da OS (na seleção) e na lista de busca. Front-only.
// Mesmo valor que grava em custo_unitario (preco_custo_medio → preco_custo). Estático, sem rede.
import { readFileSync, existsSync } from 'node:fs'
let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }
const rd = (p: string) => (existsSync(p) ? readFileSync(p, 'utf8') : '')

const lib = rd('src/lib/oficina/itensNaOS.ts')
ok(/EdicaoItemOS = \{[^}]*custo_unitario\?: number \| null/.test(lib), 'EdicaoItemOS carrega custo_unitario')
ok(/custo_unitario: it\.custo_unitario != null/.test(lib), 'edicaoInicialOS traz o custo do item gravado')

const card = rd('src/components/comum/OrdemServicoCard.tsx')
ok(/const custo = p\.preco_custo_medio \?\? p\.preco_custo \?\? null/.test(card), 'ligarPecaEstoque captura o custo na seleção (mesma prioridade da gravação)')
ok(/produto_id: null, produto_nome: null, unidade: null, custo_unitario: null/.test(card), 'remover a peça limpa o custo')
ok(/os-item-ed-custo-/.test(card) && /Custo un\.:/.test(card) && /e\.custo_unitario != null \? fmtBRL/.test(card), 'linha em edição mostra "Custo un." (— quando nulo)')
ok((card.match(/AjudaCampo chave="os\.item_custo"/g) ?? []).length >= 1 && /os-item-ed-custo-[\s\S]{0,400}AjudaCampo chave="os\.item_custo"/.test(card), '"?" RD-95 (os.item_custo) no custo da edição')
ok(/rpcBusca="fn_oficina_pecas_buscar_v2" minChars=\{2\} mostrarCusto/.test(card), 'busca de peça mostra o custo nos resultados')

const comp = rd('src/components/comum/ProdutoAutocomplete.tsx')
ok(/mostrarCusto\?: boolean/.test(comp) && /mostrarCusto = false/.test(comp), 'ProdutoAutocomplete: prop mostrarCusto (default off — não vaza em outros usos)')
ok(/mostrarCusto && \(\(\) => \{ const c = brlCusto\(p\.preco_custo_medio \?\? p\.preco_custo\)/.test(comp), 'resultado da busca mostra o custo quando permitido')

if (falhas) { console.error(`${falhas} falha(s)`); process.exit(1) }
console.log('check-oficina-custo-peca-edicao OK')
