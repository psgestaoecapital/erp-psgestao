// Gate (pedido Jordana · NFS-e → financeiro pelo LÍQUIDO): a nota emite primeiro; o botão "Gerar financeiro" abre a
// Nova Receita já preenchida (igual à OS) e, ao salvar, VINCULA a(s) receita(s) à nota pelo líquido — sem alterar
// fn_nfse_gerar_financeiro, fn_nfse_estornar_financeiro nem o fluxo de pedido. Checagem estática (sem rede/banco).
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

const raiz = join(__dirname, '..', '..')
const migDir = join(raiz, 'supabase', 'migrations')
const migNome = readdirSync(migDir).find((f) => f.endsWith('_nfse_vincular_financeiro.sql'))
ok(!!migNome, 'migration nfse_vincular_financeiro existe')
const mig = migNome ? readFileSync(join(migDir, migNome), 'utf8') : ''

// 1) líquido na AUTORIZAÇÃO — um lugar p/ todos os provedores (trigger BEFORE UPDATE), idempotente (só valor_liquido nulo)
ok(/CREATE TRIGGER\s+trg_nfse_liquido_na_autorizacao\s+BEFORE UPDATE ON public\.erp_nfse_emitidas/.test(mig), 'trigger BEFORE UPDATE de líquido na autorização')
ok(/fn_nfse_liquido_na_autorizacao/.test(mig) && /valor_liquido IS NULL/.test(mig), 'trigger só grava quando valor_liquido IS NULL (idempotente)')

// 2) funções novas definidas
for (const fn of ['fn_nfse_liquido', 'fn_nfse_retencoes_ajustar', 'fn_nfse_vincular_financeiro']) {
  ok(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\(`).test(mig), `define ${fn}`)
  // guarda de função (RD): REVOKE anon + GRANT authenticated
  ok(new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\([^)]*\\) FROM PUBLIC, anon`).test(mig), `${fn} · REVOKE anon`)
  ok(new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${fn}\\([^)]*\\) TO authenticated, service_role`).test(mig), `${fn} · GRANT authenticated`)
}

// 3) vincular: espelha a regra da OS + as travas do pedido
ok(/p_receber_ids uuid\[\]/.test(mig) && /p_aceitar_diferenca boolean DEFAULT false/.test(mig), 'vincular recebe array de receitas + aceitar_diferença')
ok(/financeiro_ja_gerado/.test(mig) && /deleted_at IS NULL AND [a-z_]+\.status <> 'cancelado'/.test(mig), 'idempotência por receita VIVA (volta se cancelada/excluída)')
ok(/soma_diferente_liquido/.test(mig), 'recusa quando a soma difere do líquido (salvo aceite)')
ok(/titulo_do_pedido_existente/.test(mig), 'anti-duplicata: pedido já faturado → não cria receita nova')
ok(/ref_externa_sistema\s*=\s*CASE WHEN COALESCE\(ref_externa_id/.test(mig), 'vínculo sem sobrescrever ref_externa já existente (como na OS)')
ok(/financeiro_gerado = true, erp_receber_id = p_receber_ids\[1\]/.test(mig), 'marca a nota (financeiro_gerado + erp_receber_id)')

// 4) NÃO altera as funções que o pedido/estorno usam
ok(!/CREATE OR REPLACE FUNCTION public\.fn_nfse_gerar_financeiro\(/.test(mig), 'não altera fn_nfse_gerar_financeiro')
ok(!/CREATE OR REPLACE FUNCTION public\.fn_nfse_estornar_financeiro\(/.test(mig), 'não altera fn_nfse_estornar_financeiro')

// 5) ajuda "?" (RD-95) das linhas/ações novas
for (const chave of ['fiscal.nfse.liquido.bruto', 'fiscal.nfse.liquido.retencoes', 'fiscal.nfse.liquido.valor', 'fiscal.nfse.gerar_financeiro', 'fiscal.nfse.ajustar_retencoes', 'fiscal.nfse.receita_vencimento', 'fiscal.nfse.receita_quadro']) {
  ok(mig.includes(`'${chave}'`), `ajuda semeada: ${chave}`)
}

// 6) a LISTA chama a vincular e tem os botões (gerar/ver/desfazer/ajustar) com os "?" das linhas de líquido
const lista = readFileSync(join(raiz, 'src', 'app', 'dashboard', 'fiscal', 'nfse', 'NFSeListClient.tsx'), 'utf8')
ok(/rpc\('fn_nfse_vincular_financeiro'/.test(lista), 'lista chama fn_nfse_vincular_financeiro')
ok(/rpc\('fn_nfse_retencoes_ajustar'/.test(lista), 'lista chama fn_nfse_retencoes_ajustar')
for (const t of ['nfse-gerar-financeiro', 'nfse-ver-financeiro', 'nfse-desfazer-financeiro', 'nfse-ajustar-retencoes']) {
  ok(lista.includes(`data-testid="${t}"`), `botão ${t}`)
}
ok(/NovaReceitaModal/.test(lista), 'lista abre a Nova Receita (igual à OS)')
for (const chave of ['fiscal.nfse.liquido.bruto', 'fiscal.nfse.liquido.retencoes', 'fiscal.nfse.liquido.valor']) {
  ok(lista.includes(`chave="${chave}"`), `linha de líquido com "?" ${chave}`)
}
// o botão só quando autorizada e sem financeiro ativo (não retroativo, não em massa)
ok(/status_principal === 'autorizada' && liq/.test(lista), 'bloco de financeiro só para nota autorizada')
ok(/financeiro_ativo \? \(/.test(lista), 'alterna Gerar ↔ Ver/Desfazer pelo financeiro ativo')

// 7) o formulário de receita aceita o prefill estendido (vencimento vazio+obrigatório, quadro, nº doc, competência)
const form = readFileSync(join(raiz, 'src', 'components', 'financeiro', 'NovaReceitaForm.tsx'), 'utf8')
ok(/numeroDocumento\?: string; categoriaCodigo\?: string; dataCompetencia\?: string; dataRecebimento\?: string/.test(form), 'prefill estendido no initial')
ok(/initial\?\.cabecalho/.test(form), 'quadro (cabecalho) renderizado')
ok(/initial\?\.vencimentoHint/.test(form), 'dica de vencimento renderizada')
ok(/onSucesso\?: \(receitaId: string, todosIds\?: string\[\]\) => void/.test(form), 'onSucesso devolve todas as parcelas (vínculo da nota precisa da soma)')

if (falhas) { console.error(`\n✗ check-nfse-vincular-financeiro: ${falhas} falha(s)`); process.exit(1) }
console.log('\n✓ check-nfse-vincular-financeiro — NFS-e → financeiro pelo líquido (tela + vínculo), sem tocar pedido/estorno.')
