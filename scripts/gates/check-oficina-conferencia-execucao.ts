// Gate (SPEC4 Jordana) — Oficina tablet (Gean): OS de execução com conferência + trava do status "Pronta".
// Estático (sem rede/banco). A trava é um GATILHO em erp_os (tabela de todas as oficinas): precisa ficar
// desligada por padrão e só agir onde o parâmetro está ligado e para OS a partir do corte.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }
const raiz = join(__dirname, '..', '..')
const read = (p: string) => readFileSync(join(raiz, p), 'utf8')

// ---------- migration ----------
const migDir = join(raiz, 'supabase', 'migrations')
const migNome = readdirSync(migDir).find((f) => f.endsWith('_oficina_conferencia_execucao_gean.sql'))
ok(!!migNome, 'migration oficina_conferencia_execucao_gean existe')
const mig = migNome ? readFileSync(join(migDir, migNome), 'utf8') : ''
const GEAN = 'a462e13f-0f51-4c54-abe8-4474b591633b'

// (1) parâmetros aditivos, ligados só na Gean
ok(/ADD COLUMN IF NOT EXISTS exige_conferencia_execucao boolean NOT NULL DEFAULT false/.test(mig), 'exige_conferencia_execucao aditivo default false')
ok(/ADD COLUMN IF NOT EXISTS conferencia_execucao_desde timestamptz/.test(mig), 'conferencia_execucao_desde aditivo')
ok(new RegExp(`UPDATE public\\.erp_oficina_parametros[\\s\\S]*?exige_conferencia_execucao = true[\\s\\S]*?conferencia_execucao_desde = COALESCE\\(conferencia_execucao_desde, now\\(\\)\\)[\\s\\S]*?WHERE company_id = '${GEAN}'`).test(mig), 'liga a conferência só na Gean, com corte = agora (idempotente)')

// (2) campos de execução por item + (3) auditoria do master na OS
ok(/ADD COLUMN IF NOT EXISTS executado_em\s+timestamptz/.test(mig) && /ADD COLUMN IF NOT EXISTS executado_por\s+uuid/.test(mig) && /ADD COLUMN IF NOT EXISTS executado_mecanico_nome text/.test(mig), 'item: executado_em/por/mecanico_nome')
ok(/ADD COLUMN IF NOT EXISTS pronta_liberada_por\s+uuid/.test(mig) && /ADD COLUMN IF NOT EXISTS pronta_liberada_por_nome\s+text/.test(mig) && /ADD COLUMN IF NOT EXISTS pronta_liberada_justificativa\s+text/.test(mig) && /ADD COLUMN IF NOT EXISTS pronta_liberada_itens_pendentes jsonb/.test(mig), 'OS: auditoria da liberação (por/nome/just/pendentes)')

// (4) marcar/desmarcar feito
ok(/CREATE OR REPLACE FUNCTION public\.fn_oficina_item_marcar_feito\(/.test(mig), 'recria fn_oficina_item_marcar_feito')
ok(/fn_oficina_item_marcar_feito[\s\S]*?aprovado IS DISTINCT FROM true[\s\S]*?item nao foi aprovado/.test(mig), 'marcar: só item aprovado')
ok(/fn_oficina_item_marcar_feito[\s\S]*?v_item\.executado_em IS NOT NULL[\s\S]*?ja_feito/.test(mig), 'marcar: idempotente')
ok(/fn_oficina_item_marcar_feito[\s\S]*?v_item\.tipo = 'servico'[\s\S]*?status = 'em_andamento'[\s\S]*?fn_oficina_apontamento_concluir/.test(mig), 'marcar serviço: fecha apontamento em andamento (reaproveita concluir)')
ok(/peça: NÃO mexe no estoque/.test(mig), 'marcar peça: não mexe no estoque (comentado) e sem UPDATE de estoque')
ok(!/fn_oficina_item_marcar_feito[\s\S]*?executado_por\s*=\s*auth\.uid\(\)/.test(mig), 'marcar: NUNCA grava o clicker (auth.uid) como executor')
ok(/fn_oficina_item_marcar_feito[\s\S]*?FROM erp_os_mecanico m[\s\S]*?m\.mecanico_id IS NOT NULL/.test(mig), 'marcar: executor resolvido pelo mecânico da OS')
ok(/CREATE OR REPLACE FUNCTION public\.fn_oficina_item_desmarcar_feito\(/.test(mig), 'recria fn_oficina_item_desmarcar_feito')
ok(/fn_oficina_item_desmarcar_feito[\s\S]*?IN \('pronta','entregue','cancelada'\)/.test(mig), 'desmarcar: só enquanto a OS não está pronta/entregue/cancelada')
for (const fn of ['fn_oficina_item_marcar_feito\\(uuid, uuid, uuid, text, uuid\\)', 'fn_oficina_item_desmarcar_feito\\(uuid, uuid, uuid\\)']) {
  ok(new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn} FROM PUBLIC, anon`).test(mig), `${fn.replace(/\\\\/g, '')} REVOKE anon`)
}

// (5) exceção do master
ok(/CREATE OR REPLACE FUNCTION public\.fn_oficina_os_pronta_com_justificativa\(/.test(mig), 'recria fn_oficina_os_pronta_com_justificativa')
ok(/fn_oficina_os_pronta_com_justificativa[\s\S]*?NOT public\.fn_oficina_pode_ver_custo\(p_company_id\)[\s\S]*?Só o responsável \(master\)/.test(mig), 'master: só quem pode ver custo')
ok(/fn_oficina_os_pronta_com_justificativa[\s\S]*?length\(v_just\) < 10/.test(mig), 'master: justificativa mínima de 10')
ok(/fn_oficina_os_pronta_com_justificativa[\s\S]*?pronta_liberada_por = auth\.uid\(\), pronta_liberada_por_nome = v_nome/.test(mig), 'master: registra quem liberou (id + nome)')
ok(/REVOKE ALL ON FUNCTION public\.fn_oficina_os_pronta_com_justificativa\(uuid, uuid, text\) FROM PUBLIC, anon/.test(mig), 'pronta_com_justificativa REVOKE anon')

// (6) gatilho
ok(/CREATE OR REPLACE FUNCTION public\.fn_trg_oficina_conferencia_pronta\(\)\s*\n\s*RETURNS trigger/.test(mig), 'função do gatilho (RETURNS trigger)')
ok(/v_guard := coalesce\(v_exige, false\) AND v_desde IS NOT NULL\s*\n?\s*AND NEW\.created_at IS NOT NULL AND NEW\.created_at >= v_desde/.test(mig), 'gatilho: só com parâmetro on + corte + OS pós-corte')
ok(/NOT EXISTS \(SELECT 1 FROM erp_os_diagnostico_item i[\s\S]*?i\.aprovado IS TRUE\)[\s\S]*?RETURN NEW/.test(mig), 'gatilho: OS sem itens aprovados não bloqueia')
ok(/NEW\.pronta_liberada_em IS DISTINCT FROM OLD\.pronta_liberada_em\s*\n?\s*AND public\.fn_oficina_pode_ver_custo\(NEW\.company_id\)/.test(mig), 'gatilho: reconhece a liberação do master (e só de master)')
ok(/RAISE EXCEPTION 'Faltam % item\(ns\) para marcar como feito\. A OS só fica pronta com todos os itens feitos\.'/.test(mig), 'gatilho: mensagem clara de pendência')
ok(/NEW\.status = 'entregue'[\s\S]*?OLD\.status IS DISTINCT FROM 'pronta'[\s\S]*?RAISE EXCEPTION 'A OS precisa estar Pronta/.test(mig), 'gatilho: recusa ir direto para entregue fora de pronta')
ok(/DROP TRIGGER IF EXISTS trg_oficina_conferencia_pronta ON public\.erp_os/.test(mig) && /CREATE TRIGGER trg_oficina_conferencia_pronta\s*\n\s*BEFORE UPDATE OF status ON public\.erp_os/.test(mig), 'gatilho BEFORE UPDATE OF status em erp_os (idempotente)')

// ajuda
ok(/'oficina\.param\.exige_conferencia_execucao', '\/dashboard\/oficina\/tempario'/.test(mig) && /'oficina\.execucao\.item_feito', '\/dashboard\/oficina\/patio'/.test(mig), 'ajuda RD-95 semeada nas rotas certas')

// ---------- front ----------
const vem = read('src/components/oficina/VisaoExecucaoModal.tsx')
ok(/fn_oficina_item_marcar_feito/.test(vem) && /fn_oficina_item_desmarcar_feito/.test(vem), 'modal: marcar/desmarcar feito')
ok(/fn_oficina_os_pronta_com_justificativa/.test(vem), 'modal: liberar com justificativa (master)')
ok(/\{feitosConf\} de \{totalConf\} feitos/.test(vem), 'modal: contador X de Y feitos')
ok(/Faltam \$\{faltamConf\}/.test(vem), 'modal: "Marcar como pronta" mostra quantos faltam')
ok(/disabled=\{faltamConf > 0 \|\| busy === '__pronta__'\}/.test(vem), 'modal: pronta desabilitada com pendência')
ok(/justTexto\.trim\(\)\.length < 10/.test(vem), 'modal: justificativa exige 10+')
ok(/data-ajuda="oficina\.execucao\.item_feito"/.test(vem), 'modal: "?" na conferência (RD-95)')
ok(/erroAmigavel\(error\)/.test(vem), 'modal: trava do banco chega clara (erroAmigavel)')
ok(!/R\$\s*\{/.test(vem), 'modal: não mostra preço/custo (sem R$)')

const patio = read('src/app/dashboard/oficina/patio/page.tsx')
ok(/import \{ useOficinaModelo \} from '@\/lib\/oficina\/modelo'/.test(patio), 'pátio importa o modelo de atendimento')
ok(/const abrePelaExecucao = isOperator \|\| modeloOficina === 'tablet'/.test(patio), 'pátio: no tablet o card abre a execução')
ok(/onClick=\{\(\) => \(abrePelaExecucao \? setExecOs\(o\) : setCardAberto\(o\)\)\}/.test(patio), 'pátio: tap do card usa abrePelaExecucao')
ok(/erroAmigavel\(error/.test(patio), 'pátio: mover mostra a mensagem do banco (erroAmigavel)')

const temp = read('src/app/dashboard/oficina/tempario/page.tsx')
ok(/data-testid="param-exige-conferencia"/.test(temp), 'painel: toggle de conferência')
ok(/<AjudaCampo chave="oficina\.param\.exige_conferencia_execucao"/.test(temp), 'painel: "?" da conferência (RD-95)')
ok(/exige_conferencia_execucao: exigeConf/.test(temp) && /conferencia_execucao_desde: exigeConf \?/.test(temp), 'painel: grava parâmetro + corte ao ligar')

const card = read('src/components/comum/OrdemServicoCard.tsx')
ok(/import OSExecucaoResumo from '@\/components\/comum\/OSExecucaoResumo'/.test(card) && /<OSExecucaoResumo osId=/.test(card), 'ficha da OS mostra o resumo de execução')
const resumo = read('src/components/comum/OSExecucaoResumo.tsx')
ok(/exige_conferencia_execucao/.test(resumo) && /Execução: \{info\.feitos\} de \{info\.total\} feitos/.test(resumo), 'resumo: X de Y feitos, só com conferência on')
ok(/Liberada como pronta por/.test(resumo), 'resumo: mostra quem liberou + justificativa')

if (falhas) { console.error(`\n✗ check-oficina-conferencia-execucao: ${falhas} falha(s)`); process.exit(1) }
console.log('\n✓ check-oficina-conferencia-execucao — conferência por empresa, trava no banco com exceção do master, OS de execução no tablet.')
