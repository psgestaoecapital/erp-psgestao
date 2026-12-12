// Gate (CEO 12/12/2026 09:15) — o gráfico "Verticais rumo a 95%" avança a cada publicação: a linha "Atende: req <id>"
// do corpo da PR vira erp_dev_entrega.atende_req e o gatilho do banco registra a cobertura 'atendido' na publicação.
import { readFileSync, readdirSync } from 'node:fs'
import { atendeDoCorpo } from '../dev/registrar-entrega.mjs'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

const r = atendeDoCorpo('texto\nAtende: req 1A2B3C4D, req #5e6f7a8b\n- **Atende:** req: 0965ec0a-04fe-488b-8db2-335f6cc56f51\nCode: x')
ok(r.length === 3 && r.includes('1a2b3c4d') && r.includes('5e6f7a8b') && r.includes('0965ec0a-04fe-488b-8db2-335f6cc56f51'), 'lê "Atende: req <8 hex>" (e uuid inteiro), em minúsculas, sem repetir')
ok(atendeDoCorpo('Avança: req 1a2b3c4d\ntela 321 · req 1a2b3c4d').length === 0, 'só a linha "Atende:" conta (fatia parcial e título não contam)')
ok(atendeDoCorpo(null).length === 0 && atendeDoCorpo('').length === 0, 'corpo vazio → nada')

const reg = readFileSync('scripts/dev/registrar-entrega.mjs', 'utf8')
ok(/atende_req:\s*atendeDoCorpo\(pr\.body\)/.test(reg), 'registrar-entrega grava atende_req do corpo da PR')
ok(/atende_req/.test(reg) && /gravando sem ela/.test(reg), 'registrar-entrega não quebra se a coluna ainda não existir (antes do deploy-migrations)')

const mig = readdirSync('supabase/migrations').filter((f) => f.endsWith('_dev_entrega_atende_req_cobertura.sql'))
ok(mig.length === 1, 'migration da coluna + gatilho existe')
if (mig.length === 1) {
  const sql = readFileSync(`supabase/migrations/${mig[0]}`, 'utf8')
  ok(/ADD COLUMN IF NOT EXISTS atende_req text\[\]/.test(sql), 'coluna erp_dev_entrega.atende_req')
  ok(/AFTER INSERT OR UPDATE OF atende_req ON public\.erp_dev_entrega/.test(sql), 'gatilho na inserção e quando o atende_req muda')
  ok(/NEW\.evento <> 'publicada'/.test(sql), 'só na publicação')
  ok(/CONTINUE WHEN v_n <> 1/.test(sql), 'prefixo ambíguo é ignorado (nunca chuta o requisito)')
  ok(/= 'atendido';/.test(sql) && /publicada%'\)/.test(sql), 'idempotente: não regrava se já atendido ou se a PR já registrou')
  ok(/EXCEPTION WHEN OTHERS THEN/.test(sql), 'nunca derruba o registro da entrega')
  ok(/REVOKE ALL ON FUNCTION public\.fn__dev_entrega_cobertura_publicada\(\) FROM PUBLIC, anon, authenticated/.test(sql), 'função do gatilho sem EXECUTE público')
}
const ag = readFileSync('AGENTS.md', 'utf8')
ok(/Atende: req/.test(ag), 'AGENTS.md ensina a linha "Atende: req <id>"')

if (falhas) { console.error(`check-aneis-avancam-publicacao: ${falhas} falha(s)`); process.exit(1) }
console.log('check-aneis-avancam-publicacao: OK')
