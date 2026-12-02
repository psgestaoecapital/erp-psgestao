// Gate (Logística PR-L1, CEO 02/12): a operação ao vivo tem mapa Leaflet real (um marcador por veículo), período,
// alertas, Hoje e Apresentar/Ocultar nomes; a RPC de trilha é SECURITY DEFINER com REVOKE anon e lê rastro+paradas+cercas.
// Guarda contra voltar ao iframe de 1 marcador. Só checagem estática (sem rede/banco).
import { readFileSync, existsSync } from 'node:fs'

let falhas = 0
const req = (c: boolean, m: string) => { if (!c) { falhas++; console.error(`✗ ${m}`) } else console.log(`✓ ${m}`) }
const ler = (p: string) => (existsSync(p) ? readFileSync(p, 'utf8') : '')

const MIG = 'supabase/migrations/20261204123000_frota_operacao_trilha.sql'
const PAGE = 'src/app/dashboard/inteligencia/logistica/page.tsx'
const MAPA = 'src/components/frota/FrotaMapa.tsx'

const mig = ler(MIG)
req(mig.length > 0, `migration existe: ${MIG}`)
req(/CREATE OR REPLACE FUNCTION public\.fn_frota_operacao_trilha\([\s\S]*?SECURITY DEFINER/.test(mig), 'fn_frota_operacao_trilha: SECURITY DEFINER')
req(/REVOKE ALL ON FUNCTION public\.fn_frota_operacao_trilha\(/.test(mig), 'fn_frota_operacao_trilha: REVOKE anon no arquivo')
req(/get_user_company_ids\(\)/.test(mig), 'trilha: guarda de empresa (get_user_company_ids)')
req(/frota_rastreio_ponto/.test(mig) && /frota_parada/.test(mig) && /frota_cerca/.test(mig), 'trilha: lê rastro + paradas + cercas')

const mapa = ler(MAPA)
req(mapa.length > 0, `componente do mapa existe: ${MAPA}`)
req(/cdnjs\.cloudflare\.com\/ajax\/libs\/leaflet/.test(mapa), 'FrotaMapa carrega o Leaflet do CDN (RD-42 custo zero)')
req(/tile\.openstreetmap\.org/.test(mapa), 'FrotaMapa usa tiles do OpenStreetMap')
req(/L\.marker\(/.test(mapa) && /onSelectRef\.current/.test(mapa), 'FrotaMapa: marcador por veículo, clicável')
req(/L\.polyline\(/.test(mapa) && /paradas/.test(mapa), 'FrotaMapa: rastro + paradas')

const page = ler(PAGE)
req(/import FrotaMapa/.test(page) && /<FrotaMapa/.test(page), 'tela usa o FrotaMapa')
req(!/openstreetmap\.org\/export\/embed\.html/.test(page), 'tela NÃO usa mais o iframe de 1 marcador')
req(/setAba\('operacao'\)/.test(page) && /BI Logística/.test(page), 'tela tem abas Operação | BI Logística')
req(/PERIODOS/.test(page) && /Mês anterior/.test(page), 'tela tem o cabeçalho de período')
req(/data-testid="log-op-alertas"/.test(page) && /data-testid="log-op-hoje"/.test(page), 'tela tem Alertas do dia e Hoje')
req(/setApresentar/.test(page) && /setOcultarNomes/.test(page), 'tela tem Apresentar e Ocultar nomes')
req(/rpc\('fn_frota_operacao_trilha'/.test(page), 'tela busca o rastro pela RPC de trilha')
req(!/mês anterior \{brl\(v\.custo_rateado_mes_ant\)/.test(page), 'cartão NÃO mostra mais o "mês anterior R$" (média rateada)')

if (falhas) { console.error(`\n${falhas} verificação(ões) da operação de logística (L1) falharam.`); process.exit(1) }
console.log('✓ PR-L1 operação de logística: mapa Leaflet + período + alertas + Hoje + Apresentar + RPC trilha OK')
