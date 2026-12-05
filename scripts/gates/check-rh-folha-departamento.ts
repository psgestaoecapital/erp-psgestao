// Gate (CEO 02/12) — PASSO 5 da folha do Domínio (RH): sugestão do SETOR a partir do
// cargo do recibo, para a primeira carga do mapa de departamento. Prova sem rede e sem
// banco, com dados SINTÉTICOS. Spec: docs/handoff/CODE_MANUAL_rh_folha_pdf_dominio.md
import { sugerirSetorPorCargo } from '../../src/lib/folha/departamento'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }

// 1) Exemplo da spec: setor entre parênteses no fim do cargo.
ok(sugerirSetorPorCargo('OPERADOR DE MAQUINAS E EQUIPAMENTOS(DESOSSA)') === 'Desossa', '"…(DESOSSA)" → "Desossa"')

// 2) Setor com conectivo: Title Case respeita "e".
ok(sugerirSetorPorCargo('AUXILIAR (CORTE E EMBALAGEM)') === 'Corte e Embalagem', '"(CORTE E EMBALAGEM)" → "Corte e Embalagem"')

// 3) Espaço antes do parêntese e no fim.
ok(sugerirSetorPorCargo('ENCARREGADO (EXPEDICAO) ') === 'Expedicao', 'espaços ao redor não atrapalham')

// 4) Sem parêntese → null (RH nomeia; não chutamos pelo cargo inteiro).
ok(sugerirSetorPorCargo('MOTORISTA DE CAMINHAO') === null, 'cargo sem parêntese → null')

// 5) Parêntese vazio ou no meio não conta como setor do fim.
ok(sugerirSetorPorCargo('OPERADOR () ') === null, 'parêntese vazio → null')
ok(sugerirSetorPorCargo('OPERADOR (DESOSSA) JUNIOR') === null, 'parêntese fora do fim → null')

// 6) Entrada vazia/nula não quebra.
ok(sugerirSetorPorCargo('') === null && sugerirSetorPorCargo(null) === null, 'vazio/nulo → null')

if (falhas) { console.error(`\ncheck-rh-folha-departamento: ${falhas} falha(s)`); process.exit(1) }
console.log('\nSugestão de setor pelo cargo (RH folha PDF): ok')
