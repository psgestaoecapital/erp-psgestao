// Gate (pedido Jordana) — OS da oficina: (1) descrição opcional (sem "Ordem de servico" na impressão),
// (2) editar itens no centralizado sem aprovação ajusta/estorna estoque e bloqueia OS faturada/entregue,
// (3) tipo Sped na busca de peças. Checagem estática (sem rede/banco). Não toca fiscal.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

const raiz = join(__dirname, '..', '..')
const migDir = join(raiz, 'supabase', 'migrations')
const migNome = readdirSync(migDir).find((f) => f.endsWith('_oficina_os_desc_itens_sped.sql'))
ok(!!migNome, 'migration oficina_os_desc_itens_sped existe')
const mig = migNome ? readFileSync(join(migDir, migNome), 'utf8') : ''

// (1) impressão: sentinel/vazia → nomes dos serviços dos itens; nunca "Ordem de servico"
ok(/CREATE OR REPLACE FUNCTION public\.fn_os_imprimir_dados\(/.test(mig), 'recria fn_os_imprimir_dados')
ok(/v_desc_srv = 'Ordem de servico'/.test(mig), 'trata o sentinel "Ordem de servico"')
ok(/string_agg\(DISTINCT btrim\(i\.descricao\)/.test(mig) && /i\.tipo = 'servico'/.test(mig), 'deriva a descrição dos nomes dos serviços')
ok(/'descricao_servico', v_desc_srv/.test(mig), 'saída usa a descrição derivada (não o campo cru)')
ok(/REVOKE ALL ON FUNCTION public\.fn_os_imprimir_dados\(uuid, boolean\) FROM PUBLIC, anon/.test(mig), 'fn_os_imprimir_dados · REVOKE anon')

// (3) busca devolve tipo_item_sped (JOIN em erp_produtos; mantém p_modo)
ok(/CREATE OR REPLACE FUNCTION public\.fn_oficina_pecas_buscar_v2\([\s\S]*?p_modo text DEFAULT 'contendo'/.test(mig), 'v2 mantém p_modo')
ok(/'tipo_item_sped', ep\.tipo_item_sped/.test(mig), 'v2 devolve tipo_item_sped')
ok(/LEFT JOIN erp_produtos ep ON ep\.id = v\.id/.test(mig), 'v2 faz JOIN em erp_produtos (sem alterar a view)')
ok(/REVOKE ALL ON FUNCTION public\.fn_oficina_pecas_buscar_v2\(uuid, text, text\) FROM PUBLIC, anon/.test(mig), 'v2 · REVOKE anon')

// (2) salvar: bloqueio + ajuste/estorno de estoque + preço no sem-aprovação
ok(/CREATE OR REPLACE FUNCTION public\.fn_oficina_diagnostico_salvar\(/.test(mig), 'recria fn_oficina_diagnostico_salvar')
ok(/'os_bloqueada'/.test(mig) && /v_fat OR v_status IN \('entregue','cancelada'\)/.test(mig), 'bloqueia OS faturada/entregue/cancelada')
ok(/v_old_mov IS NOT NULL[\s\S]*?v_delta := round\(v_new_qtd - v_old_qtd, 2\)/.test(mig), 'ajusta o estoque pela diferença de quantidade')
ok(/CASE WHEN v_delta > 0 THEN 'saida' ELSE 'entrada' END/.test(mig), 'direção do ajuste (saída se aumentou, entrada se diminuiu)')
ok(/Estorno de item excluído da OS[\s\S]*?p_tipo := 'entrada'/.test(mig) || /p_tipo := 'entrada'[\s\S]*?Estorno de item/.test(mig), 'estorna o estoque do item excluído (entrada)')
ok(/aprovado IS DISTINCT FROM true OR v_auto_aprova/.test(mig), 'sem aprovação: preço de item aprovado pode mudar')
ok(/REVOKE ALL ON FUNCTION public\.fn_oficina_diagnostico_salvar\(uuid, uuid, jsonb\) FROM PUBLIC, anon/.test(mig), 'salvar · REVOKE anon')

// não altera estas funções
ok(!/CREATE OR REPLACE FUNCTION public\.fn_os_criar\(/.test(mig), 'não altera fn_os_criar')
ok(!/CREATE OR REPLACE FUNCTION public\.fn_os_nfse_preparar\(/.test(mig), 'não altera fn_os_nfse_preparar')
ok(mig.includes("'oficina.os.descricao_servico'"), 'ajuda da descrição opcional semeada')

// front (1): descrição opcional na tela
const osPage = readFileSync(join(raiz, 'src', 'app', 'dashboard', 'os', 'page.tsx'), 'utf8')
ok(!/Descrição do serviço é obrigatória/.test(osPage), 'tela não exige mais a descrição')
ok(/Descrição do serviço \(opcional\)/.test(osPage) && osPage.includes('chave="oficina.os.descricao_servico"'), 'label (opcional) + "?"')
ok(/disabled=\{salvando\}/.test(osPage), 'botão salvar não depende mais da descrição')

// front (2): editar itens editável no sem-aprovação
const inos = readFileSync(join(raiz, 'src', 'lib', 'oficina', 'itensNaOS.ts'), 'utf8')
ok(/itemEditavelNaOS\(it: ItemDiagOS, semAprovacao = false\)/.test(inos), 'itemEditavelNaOS aceita semAprovacao')
ok(/if \(semAprovacao\) return \(it\.status_item \?\? 'pendente'\) !== 'recusado'/.test(inos), 'sem aprovação: item aprovado continua editável')
const osc = readFileSync(join(raiz, 'src', 'components', 'comum', 'OrdemServicoCard.tsx'), 'utf8')
ok(/const semAprovacao = oficina\.modelo === 'centralizado' && !oficina\.trabalhaAprovacao/.test(osc), 'OS card calcula semAprovacao')
ok(/edicaoInicialOS\(itensDiag, semAprovacao\)/.test(osc), 'edição carrega os itens (semAprovacao)')
ok(/idsRemovidosNaEdicao\(itensDiag, edItens, semAprovacao\), semAprovacao\)/.test(osc), 'salvar respeita semAprovacao')

// front (3): Sped na busca
const pa = readFileSync(join(raiz, 'src', 'components', 'comum', 'ProdutoAutocomplete.tsx'), 'utf8')
ok(/tipo_item_sped\?: string \| null/.test(pa), 'ProdutoAutocomplete tem tipo_item_sped no tipo')
ok(/rotuloSped\(p\.tipo_item_sped\)/.test(pa) && /Sped /.test(pa), 'mostra o Sped no resultado da busca')
ok(pa.includes('chave="oficina.os.item_tipo_sped"'), 'Sped na busca com "?" (RD-95)')
ok(/TIPOS_ITEM_SPED/.test(pa), 'reusa o catálogo único TIPOS_ITEM_SPED (RD-26)')

if (falhas) { console.error(`\n✗ check-oficina-os-desc-itens-sped: ${falhas} falha(s)`); process.exit(1) }
console.log('\n✓ check-oficina-os-desc-itens-sped — descrição opcional + editar itens (estoque) + tipo Sped na busca.')
