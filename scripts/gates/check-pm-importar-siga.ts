// Gate · PM-J — importador de jobs do SIGA (CEO 02/10). Sem rede.
// Regra do CEO (05/10, blueprint): últimos 180 dias + em aberto; "em aprovação" antigo fica de fora; nada gravado sem prévia; não duplica.
import { readFileSync, readdirSync } from 'node:fs'
import * as XLSX from 'xlsx'
import { adivinharMapa, colunaBriefing, dataSiga, ehCsv, linhasCompletarBriefing, numeroSiga, selecionar, situacaoSiga, textoCsv, tituloSemData } from '../../src/lib/pm/importSiga'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

const cab = ['Nº Job', 'Título do Job', 'Cliente', 'Responsável', 'Status', 'Prazo', 'Data de Criação', 'Tipo de Peça', 'Descrição']
const mapa = adivinharMapa(cab)
ok(mapa.numero === 0 && mapa.titulo === 1 && mapa.cliente === 2 && mapa.responsavel === 3 && mapa.situacao === 4 && mapa.prazo === 5 && mapa.criacao === 6 && mapa.peca === 7 && mapa.briefing === 8, 'reconhece os cabeçalhos comuns do SIGA')
ok(situacaoSiga('Em Aprovação') === 'em_aprovacao' && situacaoSiga('Finalizado') === 'concluida' && situacaoSiga('Aguardando cliente') === 'aguardando'
  && situacaoSiga('Em andamento') === 'em_producao' && situacaoSiga('Cancelado') === 'cancelado' && situacaoSiga('Publicado') === 'publicado' && situacaoSiga('') === 'nao_iniciada', 'situação do SIGA → situação da Pauta')
ok(dataSiga('05/10/2026') === '2026-10-05' && dataSiga('2026-10-05') === '2026-10-05' && dataSiga(46300) !== null && dataSiga('05/10/26') === '2026-10-05' && dataSiga('abc') === null, 'datas dd/mm/aaaa, ISO, Excel e dd/mm/aa')
ok(JSON.stringify(numeroSiga('113223B')) === JSON.stringify({ numero: '113223', rodada: 2 }) && numeroSiga('113223')?.rodada === 0 && numeroSiga('JOB-1') === null, 'número com a letra da rodada')

// PM-Q · regra 00.3 · fatia a: fornecedor e terceiros vêm em colunas próprias do sistema anterior e migram para o job.
{
  const cabFT = ['Nº Job', 'Título', 'Cliente', 'Responsável', 'Status', 'Prazo', 'Criação', 'Peça', 'Briefing', 'Fornecedor', 'Terceiros']
  const mapaFT = adivinharMapa(cabFT)
  ok(mapaFT.fornecedor === 9 && mapaFT.terceiros === 10 && mapaFT.cliente === 2, 'reconhece as colunas Fornecedor e Terceiros sem roubar as demais')
  const rFT = selecionar([
    ['9001', 'Campanha', 'Café Serra Azul', 'Ana', 'Em produção', '', '2026-09-30', 'Post', '', 'Gráfica Boa Vista', 'Freela João'],
  ], mapaFT, '2026-10-02')
  ok(rFT.entra.length === 1 && rFT.entra[0].fornecedor === 'Gráfica Boa Vista' && rFT.entra[0].terceiros === 'Freela João',
    'selecionar carrega fornecedor e terceiros para o job importado')
  // Localiza a migration pelo SUFIXO (não pelo nome com versão fixa): assim a fila de merge pode
  // renumerar o arquivo sozinha quando a versão ficar abaixo da main, sem o gate quebrar (RD-52, pedido do revisor #6403).
  const migFTnome = readdirSync('supabase/migrations').find((f) => f.endsWith('_pm_importar_siga_fornecedor_terceiros.sql'))
  ok(!!migFTnome, 'existe a migration *_pm_importar_siga_fornecedor_terceiros.sql')
  const migFT = readFileSync(`supabase/migrations/${migFTnome}`, 'utf8')
  ok(/ADD COLUMN IF NOT EXISTS fornecedor text/.test(migFT) && /ADD COLUMN IF NOT EXISTS terceiros text/.test(migFT), 'migration adiciona as colunas fornecedor e terceiros (idempotente)')
  ok(/l->>'fornecedor'/.test(migFT) && /l->>'terceiros'/.test(migFT) && /fornecedor, terceiros/.test(migFT), 'função grava fornecedor e terceiros no agency_jobs')
  ok(/REVOKE ALL ON FUNCTION public\.fn_pm_importar_jobs_siga\(uuid, jsonb, boolean\) FROM PUBLIC, anon;/.test(migFT), 'função continua fechada a anônimo')
  ok(readFileSync('src/app/dashboard/pm/importar-sistema-anterior/page.tsx', 'utf8').includes('fornecedor: l.fornecedor, terceiros: l.terceiros'), 'a tela envia fornecedor e terceiros no payload')
}

// PM-Q regra 00.3 · "título sem data": tira a data embutida das pontas/parênteses, preserva miolo e não-datas; idempotente.
ok(tituloSemData('( 01/12) Post feed') === 'Post feed'
  && tituloSemData('05/10/2026 - Campanha dia das mães') === 'Campanha dia das mães'
  && tituloSemData('Banner promo 23/11') === 'Banner promo'
  && tituloSemData('[05/10] Stories') === 'Stories'
  && tituloSemData('Vídeo | 30/09/2026') === 'Vídeo'
  && tituloSemData('Top 10/10 motivos') === 'Top 10/10 motivos'
  && tituloSemData('Peça 99/99') === 'Peça 99/99'
  && tituloSemData(tituloSemData('( 01/12) Post feed')) === 'Post feed',
  'título sem data: remove data embutida nas pontas/parênteses, mantém miolo e não-datas, idempotente')

const hoje = '2026-10-02'
const linhas = [
  ['1001', 'Aberto antigo', 'C', '', 'Em produção', '2026-01-10', '2026-01-02'],      // em aberto: entra (mesmo antigo)
  ['1002', 'Concluído recente', 'C', '', 'Concluído', '2026-09-20', '2026-09-10'],   // recente: entra
  ['1003', 'Concluído antigo', 'C', '', 'Concluído', '2026-01-20', '2026-01-10'],    // fora da janela (>180 dias)
  ['1004', 'Em aprovação antigo', 'C', '', 'Em aprovação', '2026-02-01', '2026-01-15'], // fora (regra do CEO, >180 dias)
  ['1005', 'Em aprovação recente', 'C', '', 'Em aprovação', '2026-09-30', '2026-09-25'], // entra
  ['1006', 'Cancelado', 'C', '', 'Cancelado', '2026-09-30', '2026-09-25'],          // fora
  ['1002', 'Repetido', 'C', '', 'Em produção', '', '2026-09-30'],                     // repetido
  ['', 'sem número', 'C', '', '', '', ''],                                             // sem número
  ['', '', '', '', '', '', ''],                                                        // linha vazia: ignorada
]
const r = selecionar(linhas, mapa, hoje)
ok(r.entra.map((l) => l.numero).join() === '1001,1002,1005', 'entram: em aberto + últimos 180 dias (inclusive em aprovação recente)')
const m = Object.fromEntries(r.fora.map((f) => [f.numero ?? 'x', f.motivo]))
ok(m['1003'] === 'fora_da_janela' && m['1004'] === 'em_aprovacao_antigo' && m['1006'] === 'cancelado' && r.fora.some((f) => f.motivo === 'repetido_na_planilha') && r.fora.some((f) => f.motivo === 'sem_numero') && r.fora.length === 5,
  'ficam de fora: concluído antigo, em aprovação antigo, cancelado, repetido, sem número (linha vazia nem conta)')

// selecionar aplica o "título sem data" no job importado (PM-Q); se o título for só a data, preserva o original.
{
  const mapaT = { numero: 0, titulo: 1, cliente: 2, responsavel: 3, situacao: 4, prazo: 5, criacao: 6 }
  const rT = selecionar([
    ['2001', '( 15/03) Post carrossel', 'C', '', 'Em produção', '', '2026-09-30'],
    ['2002', '05/10/2026', 'C', '', 'Em produção', '', '2026-09-30'],
  ], mapaT, hoje)
  ok(rT.entra.length === 2 && rT.entra[0].titulo === 'Post carrossel' && rT.entra[1].titulo === '05/10/2026',
    'selecionar limpa a data do título e mantém o original quando o título é só a data')
}

const mig = readFileSync('supabase/migrations/20261002270000_pm_importar_jobs_siga.sql', 'utf8')
ok(/PERFORM public\.fn__guarda_empresa\(p_company_id\);/.test(mig) && /fn_acessos_pode_gerir\(p_company_id\)/.test(mig), 'só gestor da empresa importa')
ok(/IF EXISTS \(SELECT 1 FROM agency_jobs WHERE company_id = p_company_id AND numero = v_num\) THEN/.test(mig), 'número que já existe não entra de novo (não duplica)')
ok(/IF p_gravar THEN/.test(mig) && /p_gravar boolean DEFAULT false/.test(mig), 'prévia por padrão; grava só com confirmação')
ok(/jsonb_array_length\(p_linhas\) > 5000/.test(mig), 'limite de 5.000 linhas')
ok(/ARRAY\['siga'\]/.test(mig) && /fn_pm_cliente_garantir\(p_company_id, v_erp\)/.test(mig), 'job importado com etiqueta "siga" e cliente do cadastro')
ok(/REVOKE ALL ON FUNCTION public\.fn_pm_importar_jobs_siga\(uuid, jsonb, boolean\) FROM PUBLIC, anon;/.test(mig), 'nada aberto a anônimo')
ok(!/\b(DELETE\s+FROM|CREATE TABLE|DROP\s+(TABLE|COLUMN|FUNCTION))\b/i.test(mig.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')), 'sem tabela nova e nada apagado')
const tela = readFileSync('src/app/dashboard/pm/importar-sistema-anterior/page.tsx', 'utf8')
ok(/chamar\(false\)/.test(tela) && /disabled=\{ocupado \|\| !conf \|\| !conf\.novos/.test(tela), 'tela: importar só depois de conferir no sistema')
// RD-100: identificador interno renomeado pm.siga.* -> pm.importacao.*; a rota das chaves de ajuda foi
// repontada para /dashboard/pm/importar-sistema-anterior na migration abaixo (os "?" abriam vazios antes).
const migAjuda = readFileSync('supabase/migrations/20261111120040_pm_importacao_ajuda_rota_rd100.sql', 'utf8')
for (const k of ['pm.importacao.arquivo', 'pm.importacao.mapa', 'pm.importacao.previa']) ok(tela.includes(`chave="${k}"`) && migAjuda.includes(`'${k}'`), `"?" ${k}`)
ok(migAjuda.includes("rota  = '/dashboard/pm/importar-sistema-anterior'") && migAjuda.includes("'pm.importacao.historico'"), 'ajuda repontada para a rota nova na migration')
ok(readFileSync('src/app/dashboard/pm/pauta/page.tsx', 'utf8').includes('href="/dashboard/pm/importar-sistema-anterior"'), 'Pauta vazia leva ao importador')

// veredito em produção 02/10 (#1991): o CSV lido como bytes trocava os acentos ("NÂº Job") e o mapa não achava número
// nem título; e a biblioteca lia 05/10/2026 como 10 de maio. CSV vira texto (UTF-8 ou Windows-1252) e as datas ficam texto.
{
  const csv = 'Nº Job,Título do Job,Cliente,Responsável,Status,Prazo,Data de Criação,Tipo de Peça\n24101,Post,Café Serra Azul,,Em produção,05/10/2026,01/10/2026,Post feed'
  const ler = (bytes: Uint8Array) => {
    const wb = XLSX.read(textoCsv(bytes), { type: 'string', raw: true })
    return XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' })
  }
  const utf8 = ler(new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(csv)]))
  const mapa = adivinharMapa((utf8[0] as unknown[]).map(String))
  ok(mapa.numero === 0 && mapa.titulo === 1 && mapa.cliente === 2 && mapa.responsavel === 3 && mapa.peca === 7, 'CSV UTF-8 (com BOM): acentos certos e mapa completo')
  ok(dataSiga(utf8[1][5]) === '2026-10-05', 'CSV: 05/10/2026 é 5 de outubro (não 10 de maio)')
  const win = new Uint8Array([...csv].map((c) => { const k = c.charCodeAt(0); return k < 256 ? k : 63 }))  // Windows-1252 = Latin-1 nesses acentos
  ok(String(ler(win)[0][1]) === 'Título do Job' && String(ler(win)[0][0]) === 'Nº Job', 'CSV Windows-1252 (Excel brasileiro): acentos certos')
  ok(ehCsv('jobs.CSV') && ehCsv('x', 'text/csv') && !ehCsv('jobs.xlsx'), 'reconhece o CSV pelo nome ou tipo')
  const tela = readFileSync('src/app/dashboard/pm/importar-sistema-anterior/page.tsx', 'utf8')
  ok(/ehCsv\(f\.name, f\.type\)/.test(tela) && /XLSX\.read\(textoCsv\(/.test(tela) && /type: "string", raw: true/.test(tela), 'tela lê CSV como texto, sem converter datas')
}

// chamado #14617 (agência piloto): o briefing da planilha não era reconhecido e 409 jobs ficaram sem briefing.
{
  for (const h of ['Briefing do drop', 'Texto', 'Conteúdo', 'Pedido', 'Orientação', 'Descrição do job', 'Drop']) {
    const m14617 = adivinharMapa(['Job', 'Título', h])
    ok(m14617.briefing === 2, `sinônimo de briefing reconhecido: "${h}"`)
  }
  const cab14617 = ['Início', 'Prazo', 'Criado em', 'Job', 'Cliente', 'Título', 'Peça', 'Responsáveis', 'Situação']
  const m14617b = adivinharMapa(cab14617)
  ok(m14617b.briefing == null && colunaBriefing(cab14617, m14617b) === null, 'planilha SEM coluna de briefing: a prévia avisa que nenhuma coluna virou briefing')
  ok(colunaBriefing(['Job', 'Título', 'Briefing do drop'], adivinharMapa(['Job', 'Título', 'Briefing do drop'])) === 'Briefing do drop', 'a prévia mostra qual coluna virou briefing')
  const c = linhasCompletarBriefing([
    ['113541A', 'Carrossel', 'Texto do briefing 1'],
    ['113541', 'Repetido', 'não entra (número repetido)'],
    ['113542', 'Sem briefing', '   '],
    ['JOB-X', 'sem número', 'x'],
    ['', '', ''],
  ], { numero: 0, titulo: 1, briefing: 2 })
  ok(c.linhas.length === 1 && c.linhas[0].numero === '113541' && c.linhas[0].briefing === 'Texto do briefing 1' && c.semBriefing === 1 && c.semNumero === 1,
    'completar: só número + briefing não vazio, número repetido vale a 1ª linha, linha vazia ignorada')
  ok(linhasCompletarBriefing([['1', 'x', 'y']], { numero: 0, titulo: 1 }).linhas.length === 0, 'completar sem coluna de briefing não manda nada')
  const migNome = readdirSync('supabase/migrations').find((f) => f.endsWith('_pm_siga_completar_briefing.sql'))
  ok(!!migNome, 'existe a migration *_pm_siga_completar_briefing.sql')
  const migC = readFileSync(`supabase/migrations/${migNome}`, 'utf8')
  ok(/length\(btrim\(COALESCE\(j\.descricao, ''\)\)\) = 0 AND j\.briefing_id IS NULL\s+-- nunca sobrescreve/.test(migC), 'completar: o UPDATE re-confere briefing vazio (nunca sobrescreve)')
  ok(/IF p_gravar THEN/.test(migC) && /p_gravar boolean DEFAULT false/.test(migC), 'completar: prévia por padrão, grava só com confirmação')
  ok(/'completar_briefing'/.test(migC) && /fn__pm_job_registrar/.test(migC), 'completar: registra quem/quando no histórico e no feed do job')
  ok(/REVOKE ALL ON FUNCTION public\.fn_pm_siga_completar_briefing\(uuid, jsonb, boolean\) FROM PUBLIC, anon;/.test(migC)
    && /REVOKE ALL ON FUNCTION public\.fn_pm_job_briefing_preencher\(uuid, text\) FROM PUBLIC, anon;/.test(migC), 'funções novas fechadas a anônimo')
  ok(/fn__guarda_empresa\(p_company_id\)/.test(migC) && /fn_acessos_pode_gerir\(p_company_id\)/.test(migC), 'completar: só gestor da empresa')
  const telaC = readFileSync('src/app/dashboard/pm/importar-sistema-anterior/page.tsx', 'utf8')
  ok(telaC.includes('fn_pm_siga_completar_briefing') && telaC.includes('data-testid="siga-coluna-briefing"') && telaC.includes('siga-completar-gravar'), 'tela: modo completar + coluna do briefing na prévia')
  ok(readFileSync('src/app/dashboard/pm/pauta/page.tsx', 'utf8').includes('<BriefingFaltando'), 'job sem briefing mostra o aviso com o campo editável')
}

if (falhas) { console.error(`\ncheck-pm-importar-siga: ${falhas} falha(s)`); process.exit(1) }
console.log('\nImportador do SIGA: ok')
