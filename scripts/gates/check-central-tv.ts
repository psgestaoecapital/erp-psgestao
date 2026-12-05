// Gate — Central de Desenvolvimento em MODO TV (CEO 05/12). Sem rede, sem banco.
// PR-1: topo ao vivo (relógio + cronômetro da última PR), faixa da main, faixa de ação, 4 mostradores e feed.
// Prova: (1) regras puras (limiares do cronômetro, parâmetro na URL, piscar só com crítico recente, texto da autorização);
// (2) a aba "Ao vivo" lê SÓ fn_dev_tv_topo e atualiza a cada 30 s sem recarregar; (3) a função é só leitura, guardada
// por fn_dev_painel_pode_ver e fechada a anon/PUBLIC; (4) cada indicador tem "?" com chave semeada; (5) nada de hex solto.
import { readFileSync, readdirSync } from 'node:fs'
import {
  ATUALIZA_MS, LIMIARES_PADRAO, lerLimiares, mostradoresPiscando, textoMergeAutorizado, tomCronometro, type EventoFeed,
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
const mig = readFileSync('supabase/migrations/20261207120045_dev_central_tv_topo.sql', 'utf8')
const corpo = mig.split('$$')[1] ?? ''
ok(/IF NOT public\.fn_dev_painel_pode_ver\(\) THEN\s+RAISE EXCEPTION/.test(corpo), 'fn_dev_tv_topo guardada por fn_dev_painel_pode_ver')
ok(/SECURITY DEFINER/.test(mig) && /REVOKE ALL ON FUNCTION public\.fn_dev_tv_topo\(text\) FROM PUBLIC, anon;/.test(mig), 'SECURITY DEFINER com REVOKE de PUBLIC/anon')
ok(!/\b(INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|PERFORM)\b/i.test(corpo), 'a função só lê (sem INSERT/UPDATE/DELETE/PERFORM)')
ok(/STABLE/.test(mig), 'função STABLE')

// (4) "?" (RD-95)
const tv = readdirSync('src/components/dev/tv').filter((f) => f.endsWith('.tsx')).map((f) => readFileSync(`src/components/dev/tv/${f}`, 'utf8')).join('\n')
const chaves = [...new Set([...tv.matchAll(/(?:chave|ajuda)="(dev\.tv\.[a-z_.]+)"/g)].map((m) => m[1]))]
const semeadas = (() => { try { return readdirSync('supabase/migrations').filter((f) => /dev_central_tv/.test(f)).map((f) => readFileSync(`supabase/migrations/${f}`, 'utf8')).join('\n') } catch { return mig } })()
ok(chaves.length >= 8, `${chaves.length} chaves de ajuda dev.tv.* na tela`)
for (const c of chaves) ok(semeadas.includes(`'${c}'`), `chave ${c} semeada em erp_ajuda_campo`)

// (5) tokens, nunca hex (RD-106)
ok(!/#[0-9a-fA-F]{3,8}\b/.test(tv.replace(/#\{?[a-z.]+\.pr\}?/g, '').replace(/#\$\{[^}]+\}/g, '').replace(/`#\d+`/g, '')), 'componentes da TV sem cor hex solta (só var(--ps-*))')

if (falhas) { console.error(`\n${falhas} falha(s)`); process.exit(1) }
