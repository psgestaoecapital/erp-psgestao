// Gate — Central de Desenvolvimento em MODO TV (CEO 05/12). Sem rede, sem banco.
// PR-1: topo ao vivo (relógio + cronômetro da última PR), faixa da main, faixa de ação, 4 mostradores e feed.
// Prova: (1) regras puras (limiares do cronômetro, parâmetro na URL, piscar só com crítico recente, texto da autorização);
// (2) a aba "Ao vivo" lê SÓ fn_dev_tv_topo e atualiza a cada 30 s sem recarregar; (3) a função é só leitura, guardada
// por fn_dev_painel_pode_ver e fechada a anon/PUBLIC; (4) cada indicador tem "?" com chave semeada; (5) nada de hex solto.
import { readFileSync, readdirSync } from 'node:fs'
import {
  ATUALIZA_MS, JANELA_PUB_PADRAO, LIMIARES_PADRAO, META_ESSENCIAIS, empilhar, empilharVertical, lerLimiares, mostradoresPiscando, rotuloEixo,
  TV_3_COLUNAS_PX, alertasTv, textoMergeAutorizado, textoPrazo, tomAbertas, tomCronometro, tomEstado, type EventoFeed, type Publicacoes, type Prazo, type Topo,
} from '../../src/lib/dev/centralTv'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

// (1) regras puras
ok(LIMIARES_PADRAO.verde === 15 && LIMIARES_PADRAO.amarelo === 45, 'limiares padrão 15/45 min')
ok(tomCronometro(15) === 'verde' && tomCronometro(15.1) === 'amarelo' && tomCronometro(45) === 'amarelo' && tomCronometro(46) === 'vermelho', 'cronômetro: verde ≤15 · amarelo 15–45 · vermelho >45')
ok(tomCronometro(null) === 'neutro', 'sem publicação → neutro (não inventa cor)')
ok(lerLimiares('?verde=10&amarelo=30').verde === 10 && lerLimiares('?verde=10&amarelo=30').amarelo === 30, 'limiares em parâmetro (?verde=&amarelo=)')
ok(lerLimiares('?verde=abc').verde === 15 && lerLimiares('?verde=50&amarelo=20').amarelo === 50, 'parâmetro inválido cai no padrão; amarelo nunca abaixo do verde')
ok(ATUALIZA_MS === 30_000, 'atualização automática a cada 30 s')
const agora = new Date('2026-12-05T12:00:00Z').getTime()
const ev = (min: number, critico: boolean, ligado: EventoFeed['ligado']): EventoFeed => ({ tipo: 'x', em: new Date(agora - min * 60000).toISOString(), titulo: 't', detalhe: null, critico, ligado })
const p = mostradoresPiscando([ev(5, true, 'main'), ev(90, true, 'chamados'), ev(1, false, 'fila')], agora)
ok(p.has('main') && !p.has('chamados') && !p.has('fila'), 'pisca só o mostrador ligado a evento CRÍTICO recente (30 min)')
ok(textoMergeAutorizado(7791, 'de4bda68003304f2bdf65d37bbb81075014b6f0a') === 'MERGE AUTORIZADO #7791 — gilberto-revisor · patch-id de4bda68003304f2bdf65d37bbb81075014b6f0a', 'texto pronto para colar no formato oficial (regra c)')

// (2) tela
const pagina = readFileSync('src/app/dashboard/dev/page.tsx', 'utf8')
ok(/view==='aovivo' && <div[^>]*><CentralAoVivo\/>/.test(pagina), 'aba "Ao vivo" montada na Central de Desenvolvimento')
const central = readFileSync('src/components/dev/tv/CentralAoVivo.tsx', 'utf8')
ok(central.includes("rpc('fn_dev_tv_topo'"), 'a aba lê fn_dev_tv_topo')
ok(/setInterval\([\s\S]{0,200}ATUALIZA_MS/.test(central) && !/location\.reload/.test(central), 'atualiza por intervalo, sem recarregar a página')
ok(!/\.(insert|update|upsert|delete)\(/.test(central), 'a aba não grava nada')

// (3) função de leitura
const mig = readFileSync('supabase/migrations/20261207113045_dev_central_tv_topo.sql', 'utf8')
const corpo = mig.split('$$')[1] ?? ''
ok(/IF NOT public\.fn_dev_painel_pode_ver\(\) THEN\s+RAISE EXCEPTION/.test(corpo), 'fn_dev_tv_topo guardada por fn_dev_painel_pode_ver')
ok(/SECURITY DEFINER/.test(mig) && /REVOKE ALL ON FUNCTION public\.fn_dev_tv_topo\(text\) FROM PUBLIC, anon;/.test(mig), 'SECURITY DEFINER com REVOKE de PUBLIC/anon')
ok(!/\b(INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|PERFORM)\b/i.test(corpo), 'a função só lê (sem INSERT/UPDATE/DELETE/PERFORM)')
ok(/STABLE/.test(mig), 'função STABLE')

// (4) "?" (RD-95)
const tv = readdirSync('src/components/dev/tv').filter((f) => f.endsWith('.tsx')).map((f) => readFileSync(`src/components/dev/tv/${f}`, 'utf8')).join('\n')
const chaves = [...new Set([...tv.matchAll(/(?:chave|ajuda|ajudaChave)="(dev\.tv\.[a-z_.]+)"/g)].map((m) => m[1]))]
const semeadas = (() => { try { return readdirSync('supabase/migrations').filter((f) => /dev_central_tv/.test(f)).map((f) => readFileSync(`supabase/migrations/${f}`, 'utf8')).join('\n') } catch { return mig } })()
ok(chaves.length >= 17, `${chaves.length} chaves de ajuda dev.tv.* na tela`)
for (const c of chaves) ok(semeadas.includes(`'${c}'`), `chave ${c} semeada em erp_ajuda_campo`)

// (5) tokens, nunca hex (RD-106)
ok(!/#[0-9a-fA-F]{3,8}\b/.test(tv.replace(/#\{?[a-z.]+\.pr\}?/g, '').replace(/#\$\{[^}]+\}/g, '').replace(/`#\d+`/g, '')), 'componentes da TV sem cor hex solta (só var(--ps-*))')

// (6) PR-2 · gráficos (fn_dev_tv_publicacoes / fn_dev_tv_graficos)
ok(JANELA_PUB_PADRAO === '30d', 'gráfico de publicações abre em 30 dias (exigência do CEO)')
ok(META_ESSENCIAIS === 95, 'meta de essenciais 95%')
ok(tomAbertas(10, 10) === 'amarelo' && tomAbertas(11, 10) === 'vermelho' && tomAbertas(3, 10) === 'verde', 'barra do Code: vermelho só ACIMA do limite de 10')
ok(tomEstado('parado', false) === 'vermelho' && tomEstado('rodando', true) === 'neutro', 'Code parado = vermelho; pausado = neutro')
ok(textoPrazo(-3) === 'venceu há 3 d' && textoPrazo(0) === 'vence hoje' && textoPrazo(9) === 'faltam 9 dias', 'contagem regressiva do prazo legal')
ok(rotuloEixo('2026-12-05') === '05/12' && rotuloEixo('2026-12-05T14') === '14h', 'eixo por dia (dd/mm) e por hora (HHh)')
const pub: Publicacoes = { ok: true, gerado_em: '', janela: '30d', por_hora: false, codes: ['a', 'b', 'c'], verticais: ['P&M', 'Hub'], total_publicadas: 6, total_abertas: 2,
  serie: [{ rotulo: '2026-12-05', abertas: 2, publicadas: 6, por_code: { a: 3, b: 2, c: 1 }, por_vertical: { 'P&M': 4, Hub: 2 } }] }
const e = empilhar(pub, { a: 'Dev A' }, 2)
ok(e.series.map((x) => x.nome).join(',') === 'Dev A,b,outros' && e.linhas[0].__outros === 1 && e.linhas[0].a === 3, 'empilhado por Code soma o resto em "outros" sem perder publicação')
const empVert = empilharVertical(pub)
ok(empVert.series.map((x) => x.chave).join(',') === 'P&M,Hub' && empVert.linhas[0]['P&M'] === 4 && empVert.linhas[0].Hub === 2, 'empilhado por vertical usa a ordem do banco (por volume) e os valores por balde')
ok(central.includes("'fn_dev_tv_graficos'") && central.includes("'fn_dev_tv_publicacoes'"), 'os gráficos leem fn_dev_tv_graficos e fn_dev_tv_publicacoes')
const mig2 = readFileSync('supabase/migrations/20261207114045_dev_central_tv_graficos.sql', 'utf8')
const corpos2 = mig2.split('$$').filter((_, i) => i % 2 === 1)
ok(corpos2.length === 2 && corpos2.every((c) => /IF NOT public\.fn_dev_painel_pode_ver\(\) THEN\s+RAISE EXCEPTION/.test(c)), 'as duas funções de gráfico guardadas por fn_dev_painel_pode_ver')
ok(corpos2.every((c) => !/\b(INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|PERFORM)\b/i.test(c)), 'funções de gráfico só leem')
ok(/REVOKE ALL ON FUNCTION public\.fn_dev_tv_publicacoes\(text\) FROM PUBLIC, anon;/.test(mig2) && /REVOKE ALL ON FUNCTION public\.fn_dev_tv_graficos\(\) FROM PUBLIC, anon;/.test(mig2), 'REVOKE de PUBLIC/anon nas duas')
ok((mig2.match(/STABLE/g) ?? []).length >= 2 && (mig2.match(/SECURITY DEFINER/g) ?? []).length >= 2, 'STABLE e SECURITY DEFINER nas duas')
ok(/from 'recharts'/.test(tv), 'gráficos com a biblioteca do repo (recharts)')

// (7) PR-3 · modo TV e limpeza
const topoVerde = { main: { atual: { verde: true, desde: null, spec_falha: null } }, feed: [] } as unknown as Topo
const topoVerm = { main: { atual: { verde: false, desde: new Date(agora - 72 * 60000).toISOString(), spec_falha: 'e2e/x.spec.ts:1' } },
  feed: [ev(10, true, 'chamados'), ev(10, false, 'chamados')].map((e, i) => ({ ...e, tipo: i === 0 ? 'chamado_novo' : 'chamado_respondido', titulo: `Chamado #${i}` })) } as unknown as Topo
const prazo = (dias: number, prioridade: string): Prazo => ({ titulo: 'lei', prioridade, data: '2026-12-10', dias })
ok(alertasTv(topoVerde, [prazo(30, 'critica'), prazo(3, 'alta')], agora).length === 0, 'sem alerta quando main verde, sem chamado urgente e lei crítica longe (alta não pulsa)')
const al = alertasTv(topoVerm, [prazo(-3, 'critica'), prazo(9, 'critica')], agora)
ok(al.map((a) => a.tipo).join(',') === 'main,chamado,lei', 'pulsa: main vermelha, chamado urgente e lei crítica')
ok(al[0].titulo.includes('1 h 12') && al[0].detalhe === 'e2e/x.spec.ts:1', 'main vermelha diz há quanto tempo e o teste que falhou')
ok(al[1].titulo.startsWith('1 chamado urgente') && al[2].titulo.startsWith('2 leis críticas') && (al[2].detalhe ?? '').startsWith('faltam 9 dias'), 'conta só chamado novo crítico; lei mostra a próxima que vence')
ok(TV_3_COLUNAS_PX === 1600 && central.includes('@media (min-width: 1600px)') && /\.tv-colunas \{ display: grid; grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1\.35fr\) minmax\(0, 1fr\)/.test(central), '3 colunas a partir de 1600 px')
ok(/\.tv-colunas \{ display: flex; flex-direction: column/.test(central), 'empilhado abaixo de 1600 px (celular)')
const area = readFileSync('src/components/dev/tv/AreaTecnica.tsx', 'utf8')
ok(/<details/.test(area) && !/<details[^>]*\bopen\b/.test(area) && /\{aberta && \(/.test(area), 'área técnica recolhida e só carrega depois de aberta')
for (const b of ['SaudeEsteira', 'ProximasPublicacoes', 'InfraMapa', 'GraficosHistoricoCodes']) ok(area.includes(`<${b}`), `área técnica reaproveita ${b}`)
ok(central.includes('<AreaTecnica />') && central.includes('<AlertasTv alertas={alertas} />'), 'alertas e área técnica montados no painel')
const fluxo = readFileSync('src/components/dev/FluxoVivo.tsx', 'utf8')
ok(!/Constru[ií]do|Auditado|gold buttons/.test(pagina.replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\/.*$/gm, '')), 'saíram "Construído (estimado)" e "Auditado (gold buttons)" da Central')
ok(!/Notas das telas|fn_codes_qualidade_vertical/.test(fluxo), 'saiu o cartão de Notas PDCA do Fluxo ao vivo')
ok(!/Publicadas: <b>|merges_24h\} publicadas/.test(fluxo), 'sem contagem repetida de publicadas fora do painel Ao vivo')

if (falhas) { console.error(`\n${falhas} falha(s)`); process.exit(1) }
