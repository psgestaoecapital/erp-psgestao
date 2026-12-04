// Gate · NFS-e Nacional E0008 (CEO 30/11 10:18) — folga de 1 min na data de emissão.
// FATO (Eng. Chefe, erp_nfse_emitidas): desde 29/11 22h a Sefin Nacional passou a recusar E0008
// ("A data de emissão da DPS não pode ser posterior à data do seu processamento") de forma intermitente
// (a mesma empresa autoriza e recusa no mesmo minuto). Sem mudança no nosso código fiscal. O relógio da
// Sefin pode estar ~1 s atrás e dhEmi igual/maior que o processamento é recusado. Correção: dhEmi recuado 60 s
// (mesma solução que outro ERP aplicou em 29/11). data_competencia NÃO muda. Guarda de meia-noite para não
// gerar E0015. NF-e/NFC-e e ABRASF municipal NÃO são tocados. Base legal: layout/validação da DPS da NFS-e
// Nacional (Ambiente Nacional / Sefin), regra E0008. Sem rede.
import { readFileSync } from 'node:fs'
import { dhEmiNfseNacional, dataBrasil, isoBrasilia } from '../../src/lib/fiscal/dataBrasil'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }
const ler = (p: string) => readFileSync(p, 'utf8')

// ── a) a função pura: recuo de 60 s, no fuso de Brasília ──
// Brasil é UTC-3 constante (sem horário de verão desde 2019): Brasília HH:MM = UTC (HH+3):MM.
const AG_10H = new Date('2026-11-30T13:00:00Z')  // 30/11 10:00:00 em Brasília
const AG_MEIANOITE = new Date('2026-11-30T03:00:30Z')  // 30/11 00:00:30 em Brasília
const AG_2359 = new Date('2026-12-01T02:59:59Z')  // 30/11 23:59:59 em Brasília

ok(dhEmiNfseNacional(AG_10H) === '2026-11-30T09:59:00-03:00', 'a) 10:00:00 → 09:59:00-03:00 (recuo de 60 s)')
ok(dhEmiNfseNacional(AG_MEIANOITE) === '2026-11-30T00:00:00-03:00', 'a) 00:00:30 → 00:00:00-03:00 do MESMO dia (guarda de meia-noite, não gera E0015)')
ok(dhEmiNfseNacional(AG_2359) === '2026-11-30T23:58:59-03:00', 'a) 23:59:59 → 23:58:59-03:00')

// ── b) data_competencia (dataBrasil) é o dia de hoje nos três casos — o recuo é SÓ na emissão ──
ok(dataBrasil(AG_10H) === '2026-11-30' && dataBrasil(AG_MEIANOITE) === '2026-11-30' && dataBrasil(AG_2359) === '2026-11-30',
  'b) data_competencia = 30/11 nos três casos (o recuo não muda a competência)')

// ── c) dhEmi é sempre um instante ANTERIOR ao agora (nunca posterior ao processamento) ──
for (const ag of [AG_10H, AG_2359]) {
  ok(new Date(dhEmiNfseNacional(ag)).getTime() < ag.getTime(), `c) dhEmi < agora (${isoBrasilia(ag)})`)
}
ok(new Date(dhEmiNfseNacional(AG_MEIANOITE)).getTime() < AG_MEIANOITE.getTime(), 'c) dhEmi < agora também no corte da meia-noite')

// ── d) focusnfe.ts (via Focus): a NFS-e Nacional usa dhEmiNfseNacional; NF-e/NFC-e e municipal seguem isoBrasilia ──
const fnfe = ler('src/lib/fiscal/providers/focusnfe.ts')
ok(/data_emissao: dhEmiNfseNacional\(agora\)/.test(fnfe), 'd) buildNacionalNFSePayload usa dhEmiNfseNacional(agora)')
ok((fnfe.match(/data_emissao: isoBrasilia\(/g) ?? []).length >= 3, 'd) os demais caminhos (municipal, NF-e, NFC-e) seguem isoBrasilia — não tocados')
ok(/import \{ dataBrasil, isoBrasilia, dhEmiNfseNacional \} from '\.\.\/dataBrasil'/.test(fnfe), 'd) importa dhEmiNfseNacional da regra única de fuso')

// ── e) edge gov-nfse-emitir (NFS-e Nacional, caminho inalcançável): mesmo recuo + guarda de meia-noite ──
const edge = ler('supabase/functions/gov-nfse-emitir/index.ts')
ok(/- 3 \* 60 \* 60 \* 1000 - 60 \* 1000/.test(edge), 'e) edge: isoBrasilia recua 60 s (- 60 * 1000)')
ok(/diaRecuado !== hojeBR/.test(edge) && /`\$\{hojeBR\}T00:00:00-03:00`/.test(edge), 'e) edge: guarda de meia-noite fixa 00:00:00 do dia da competência')
ok(/data_competencia: dataAtual\(\)/.test(edge), 'e) edge: data_competencia continua o dia de Brasília (não muda)')

if (falhas) { console.error(`\ncheck-nfse-nacional-dhemi-recuo: ${falhas} falha(s)`); process.exit(1) }
console.log('\ncheck-nfse-nacional-dhemi-recuo: ok')
