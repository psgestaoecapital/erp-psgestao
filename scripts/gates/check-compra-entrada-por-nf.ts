// Gate (pedido Jordana) — Compras: a entrada de estoque sai da tela e passa a ser SÓ pela NF de compra, e a NF é
// vinculada à compra. A tela de Compras não dá mais entrada de estoque; o servidor recusa a entrada por compra.
// Checagem estática (sem rede/banco). NÃO altera fn_nfe_recebida_dar_entrada_estoque nem fn_nfe_recebida_gerar_pagar.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

const raiz = join(__dirname, '..', '..')
const migDir = join(raiz, 'supabase', 'migrations')
const migNome = readdirSync(migDir).find((f) => f.endsWith('_compra_entrada_por_nf.sql'))
ok(!!migNome, 'migration compra_entrada_por_nf existe')
const mig = migNome ? readFileSync(join(migDir, migNome), 'utf8') : ''
const MSG = 'A entrada de estoque é feita pela nota fiscal de compra (Documentos Recebidos).'

// (2) trava: as duas funções de "receber por compra" recusam, mantendo a assinatura
ok(/CREATE OR REPLACE FUNCTION public\.fn_compra_receber\(p_compra_id uuid, p_local_id uuid[\s\S]*?RAISE EXCEPTION '[^']*nota fiscal de compra/i.test(mig), 'fn_compra_receber recusa (entrada só pela NF)')
ok(/CREATE OR REPLACE FUNCTION public\.receber_compra\(p_compra_id uuid, p_user_id uuid[\s\S]*?RAISE EXCEPTION '[^']*nota fiscal de compra/i.test(mig), 'receber_compra recusa (entrada só pela NF)')
ok(mig.includes(MSG), 'mensagem de recusa exata')
// a trava não pode mais mexer em estoque
ok(!/fn_compra_receber[\s\S]*?erp_estoque_movimentacoes/i.test(mig), 'fn_compra_receber não movimenta estoque')

// (3) vincular / desvincular / candidatas — SECURITY DEFINER + guarda + REVOKE anon + GRANT
for (const fn of ['fn_compra_vincular_nfe', 'fn_compra_desvincular_nfe', 'fn_compra_nfe_candidatas']) {
  ok(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\(`).test(mig), `define ${fn}`)
  ok(new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\([^)]*\\) FROM PUBLIC, anon`).test(mig), `${fn} · REVOKE anon`)
  ok(new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${fn}\\([^)]*\\) TO authenticated, service_role`).test(mig), `${fn} · GRANT authenticated`)
}
ok((mig.match(/PERFORM public\.fn__guarda_empresa/g) || []).length >= 4, 'guarda de empresa nas funções que gravam/leem por compra')
// vincular: recusa NF de outra compra / compra cancelada / compra com entrada antiga; aviso de valor; grava pedido_compra_id
for (const e of ['nfe_ja_vinculada', 'compra_cancelada', 'compra_com_entrada_antiga']) ok(mig.includes(`'${e}'`), `vincular recusa: ${e}`)
ok(/pedido_compra_id = p_compra_id/.test(mig), 'vincular grava pedido_compra_id na NF')
ok(/nf_numero = v_n\.numero, nf_chave = v_n\.chave_acesso/.test(mig), 'vincular preenche nf_numero/nf_chave na compra')
// desvincular só sem entrada de estoque
ok(/estoque_status,'pendente'\) IN \('parcial','completo'\)/.test(mig), 'desvincular bloqueado quando a NF já deu entrada')

// (5)+(6) trigger aditivo: a compra acompanha a NF (estoque + financeiro), sem rebaixar
ok(/CREATE TRIGGER trg_compra_segue_nfe[\s\S]*ON public\.erp_nfe_recebidas/.test(mig), 'trigger trg_compra_segue_nfe')
ok(/RETURNS trigger[\s\S]*?REVOKE ALL ON FUNCTION public\.fn_compra_segue_nfe\(\) FROM PUBLIC, anon/.test(mig), 'fn_compra_segue_nfe · trigger + REVOKE anon')
ok(/estoque_status = 'completo'[\s\S]*?'recebida_total'/.test(mig), 'estoque completo → compra recebida_total')
ok(/estoque_status = 'parcial'[\s\S]*?'recebida_parcial'/.test(mig), 'estoque parcial → recebida_parcial')
ok(/lancado_pagar[\s\S]*?titulos_gerados = true/.test(mig), 'lancado_pagar → titulos_gerados')
ok(/status IN \('aberta','aguardando_entrega','recebida_parcial'\) THEN 'recebida_total'/.test(mig), 'não rebaixa recebida_total')

// (6) gerar_titulos recusa quando há NF vinculada (ambas as funções)
ok((mig.match(/NF vinculada — as contas a pagar nascem da nota fiscal/g) || []).length >= 2, 'fn_compra_gerar_titulos e gerar_titulos_compra recusam com NF vinculada')

// não altera as funções da NF-e
ok(!/CREATE OR REPLACE FUNCTION public\.fn_nfe_recebida_dar_entrada_estoque\(/.test(mig), 'não altera fn_nfe_recebida_dar_entrada_estoque')
ok(!/CREATE OR REPLACE FUNCTION public\.fn_nfe_recebida_gerar_pagar\(/.test(mig), 'não altera fn_nfe_recebida_gerar_pagar')

// ajuda "?" (RD-95)
for (const k of ['commerce.compras.vincular_nfe', 'commerce.compras.nfe_candidata', 'commerce.compras.nfe_estoque', 'commerce.compras.nfe_desvincular', 'commerce.compras.nfe_entrada_link'])
  ok(mig.includes(`'${k}'`), `ajuda semeada: ${k}`)

// (1) tela de Compras: botão "Receber (atualiza estoque)" SAIU; painel de vínculo entrou
const tela = readFileSync(join(raiz, 'src', 'app', 'dashboard', 'commerce', 'compras', 'page.tsx'), 'utf8')
ok(!/atualiza estoque/i.test(tela), 'botão "Receber (atualiza estoque)" removido')
ok(!tela.includes('commerce-receber'), 'data-testid commerce-receber removido')
ok(!/rpc\('fn_compra_receber'/.test(tela), 'tela não chama mais fn_compra_receber')
ok(!/Receber esta compra\?/.test(tela), 'confirmação "Receber esta compra?" removida')
ok(/function PainelVincularNF/.test(tela), 'painel Vincular NF presente')
ok(/rpc\('fn_compra_vincular_nfe'/.test(tela) && /rpc\('fn_compra_desvincular_nfe'/.test(tela) && /rpc\('fn_compra_nfe_candidatas'/.test(tela), 'tela usa vincular/desvincular/candidatas')
for (const t of ['compra-vincular-nfe', 'compra-desvincular-nfe', 'compra-entrada-nf-link'])
  ok(tela.includes(`data-testid="${t}"`), `ação ${t}`)
ok(/dashboard\/compras\/documentos-recebidos/.test(tela), 'link "Dar entrada na NF" → Documentos Recebidos')

if (falhas) { console.error(`\n✗ check-compra-entrada-por-nf: ${falhas} falha(s)`); process.exit(1) }
console.log('\n✓ check-compra-entrada-por-nf — entrada de estoque só pela NF; NF vinculada à compra; sem tocar as funções da NF-e.')
