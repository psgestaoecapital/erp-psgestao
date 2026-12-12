// Gate · fluxo do job (chamados #14616 + #14618 + #14615 da agência piloto da P&M). Sem rede.
// #14616 etapas do job com nomes próprios (mesmo rótulo na Pauta, no job, no kanban e nos filtros);
// #14618 botões diretos por etapa, voltar só com motivo; #14615 Alterar com histórico antes → depois e aviso ao responsável.
import { readFileSync, readdirSync } from 'node:fs'
import { acoesEtapaJob, etapaJobPm, etapasAnteriores, etapasJobPm, statusPm } from '../../src/lib/pmStatus'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

// #14616 — vocabulário do JOB
ok(etapasJobPm().map((e) => e.rotulo).join(' · ') === 'Não iniciado · Em produção · Em aprovação · Concluído · Publicado', 'as 5 etapas do job, na ordem')
ok(etapaJobPm('nao_iniciada').rotulo === 'Não iniciado' && etapaJobPm('em_producao').rotulo === 'Em produção'
  && etapaJobPm('em_aprovacao').rotulo === 'Em aprovação' && etapaJobPm('aguardando_aprovacao').rotulo === 'Em aprovação'
  && etapaJobPm('concluida').rotulo === 'Concluído' && etapaJobPm('publicado').rotulo === 'Publicado', 'status reais → etapa do job')
ok(etapaJobPm('aguardando').rotulo === 'Aguardando' && etapaJobPm('xyz').etapa === 'sem_etapa', 'pausa "Aguardando" tem nome próprio; desconhecido não vira etapa')
ok(statusPm('em_producao').rotulo === 'Em andamento' && statusPm('nao_iniciada').rotulo === 'Novo', 'vocabulário GERAL da P&M continua igual')

// #14618 — botões por etapa e voltar
const rot = (s: string) => acoesEtapaJob(s).map((a) => `${a.rotulo}>${a.para}`).join(' | ')
ok(rot('nao_iniciada') === 'Iniciar produção>em_producao', 'Não iniciado → [Iniciar produção]')
ok(rot('em_producao') === 'Enviar para aprovação>em_aprovacao', 'Em produção → [Enviar para aprovação]')
ok(rot('em_aprovacao') === 'Aprovado · Concluir>concluida | Marcar como publicado>publicado', 'Em aprovação → [Aprovado · Concluir] [Marcar como publicado]')
ok(rot('concluida') === 'Marcar como publicado>publicado' && rot('publicado') === '', 'Concluído → [Marcar como publicado]; Publicado sem avanço')
ok(etapasAnteriores('publicado').length === 4 && etapasAnteriores('nao_iniciada').length === 0 && etapasAnteriores('aguardando').map((e) => e.etapa).join() === 'nao_iniciado',
  'voltar: só para etapas anteriores')

const nome = readdirSync('supabase/migrations').find((f) => f.endsWith('_pm_job_etapas_alterar.sql'))
ok(!!nome, 'existe a migration *_pm_job_etapas_alterar.sql')
const mig = readFileSync(`supabase/migrations/${nome}`, 'utf8')
const cod = mig.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')
for (const [st, r] of [['nao_iniciada', 'Não iniciado'], ['em_producao', 'Em produção'], ['em_aprovacao', 'Em aprovação'], ['concluida', 'Concluído'], ['publicado', 'Publicado']])
  ok(new RegExp(`WHEN '${st}' THEN '${r}'`).test(cod), `banco e tela com o mesmo rótulo: ${st} → ${r}`)
ok(/motivo_obrigatorio/.test(cod) && /IF v_para < v_de AND \(v_motivo IS NULL OR length\(v_motivo\) < 3\)/.test(cod), 'voltar etapa sem motivo é recusado')
ok(/v_r := public\.fn_pm_job_mover_status\(p_job_id, p_status\);/.test(cod), 'mudar etapa reusa fn_pm_job_mover_status (auditoria, gatilhos e comissão iguais)')
ok(/SET decisao = 'aprovado', decidido_em = now\(\), decidido_por = auth\.uid\(\), decisao_origem = 'interna'/.test(cod) && /SET aprovacao_origem = 'interno'/.test(cod),
  'aprovado/publicado pela agência fecha a aprovação aberta MARCADA como interna (não parece aprovação do cliente)')
ok(/IF j\.status = 'em_aprovacao' AND v_para < 3 THEN/.test(cod) && /SET decisao = 'cancelada'[^;]*decisao_motivo = left\(v_motivo, 1000\)/.test(cod)
  && /CHECK \(decisao IN \('aprovado', 'ajustar', 'vencido', 'cancelada'\)\)/.test(cod), 'voltar de Em aprovação cancela a aprovação aberta com o motivo')
// revisor #8284 (bloqueante): o UPDATE do job só grava o que veio em p_campos — o gatilho do post recalcula o prazo
for (const c of ['titulo', 'data_prazo', 'responsavel_id'])
  ok(new RegExp(`= CASE WHEN p_campos \\? '${c}' THEN`).test(cod), `Alterar: ${c} só é gravado quando veio no pedido`)
ok(!/SET titulo = v_titulo, data_prazo = v_prazo/.test(cod) && /CASE WHEN NOT v_tem_post AND p_campos \? 'data_publicacao' THEN v_pub/.test(cod)
  && /texto_arte = CASE WHEN p_campos \? 'texto_arte' THEN v_txt ELSE texto_arte END/.test(cod), 'Alterar: nada de reescrever campo que não veio (job e post)')
ok(/REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public\.agency_job_alteracao FROM authenticated, anon;/.test(cod), 'histórico de alterações sem escrita direta para authenticated/anon')
ok(!/\b(Ana|Bruno)\b/.test(mig), 'LGPD: sem nome de pessoa nos exemplos de ajuda')
ok(/UPDATE agency_job_status_hist SET motivo/.test(cod) && /fn__pm_job_registrar/.test(cod), 'quem/quando/motivo no histórico e no feed do job')
ok(/IF j\.status = 'publicado' THEN/.test(cod) && /job_publicado/.test(cod), 'Alterar: até Publicado')
ok(/INSERT INTO public\.agency_job_alteracao/.test(cod) && /'antes'/.test(cod) && /'depois'/.test(cod), 'Alterar: histórico antes → depois')
ok(/INSERT INTO public\.erp_notificacao_usuario/.test(cod) && /'pm_job_responsavel'/.test(cod) && /v_resp IS DISTINCT FROM v_uid/.test(cod), 'Alterar: avisa o novo responsável (não a si mesmo)')
ok(/user_companies uc WHERE uc\.company_id = j\.company_id/.test(cod), 'Alterar: responsável só da equipe da empresa')
ok(/fn_pm_so_produtor\(j\.company_id\)/.test(cod), 'Alterar: quem só produz não altera o lançamento')
ok(/ENABLE ROW LEVEL SECURITY/.test(cod) && /REVOKE ALL ON TABLE public\.agency_job_alteracao FROM anon, PUBLIC;/.test(cod) && !/FOR (INSERT|UPDATE|DELETE|ALL)/.test(cod),
  'histórico de alterações: RLS ligada, sem anônimo e sem escrita direta')
for (const f of ['fn_pm_job_etapa_mudar(uuid, text, text)', 'fn_pm_job_alterar(uuid, jsonb)', 'fn_pm_job_lancamento(uuid)', 'fn_pm_etapa_job_rotulo(text)'])
  ok(cod.includes(`REVOKE ALL ON FUNCTION public.${f} FROM PUBLIC, anon;`), `${f} fechada a anônimo`)
ok(!/\b(DELETE\s+FROM|DROP\s+(TABLE|COLUMN|FUNCTION))\b/i.test(cod), 'nada é apagado')

// telas
const jf = readFileSync('src/components/pm/JobFluxo.tsx', 'utf8')
ok(/"fn_pm_job_etapa_mudar"/.test(jf) && /acoesEtapaJob\(estado\.status\)/.test(jf) && /data-testid="job-form-voltar"/.test(jf) && /p_motivo: motivoVolta/.test(jf),
  'job aberto: botões por etapa + voltar com motivo')
const pauta = readFileSync('src/app/dashboard/pm/pauta/page.tsx', 'utf8')
ok(/etapaJobPm\(valor\)/.test(pauta) && /vocab="job"/.test(pauta) && /<JobAlterar /.test(pauta) && /<JobHistorico /.test(pauta) && /aberto\.status !== "publicado"/.test(pauta),
  'Pauta: abas/filtro/selo com as etapas do job, [Alterar] até Publicado e histórico')
const prod = readFileSync('src/app/dashboard/producao/page.tsx', 'utf8')
ok(/etapaJobPm\('nao_iniciada'\)\.rotulo/.test(prod) && /etapaJobPm\(j\.status\)\.etapa !== fEst/.test(prod) && /vocab="job"/.test(prod), 'Produção: kanban, filtro e selo com as etapas do job')
ok(/<Modal largo titulo=\{editId \? 'Editar job' : 'Novo job'\}/.test(prod) && /href=\{`\/dashboard\/pm\/pauta\?job=\$\{editId\}`\}/.test(prod), '#12649: job de Produção › Jobs abre em tela maior e leva ao job completo')
const alt = readFileSync('src/components/pm/JobAlterar.tsx', 'utf8')
for (const k of ['titulo', 'prazo', 'data_publicacao', 'texto_arte', 'legenda', 'responsavel'])
  ok(alt.includes(`ajuda="pm.job.alterar.${k}"`) && mig.includes(`'pm.job.alterar.${k}'`), `"?" pm.job.alterar.${k} na tela e no banco`)

if (falhas) { console.error(`\ncheck-pm-job-etapas-alterar: ${falhas} falha(s)`); process.exit(1) }
console.log('\nFluxo do job (etapas, botões, Alterar): ok')
