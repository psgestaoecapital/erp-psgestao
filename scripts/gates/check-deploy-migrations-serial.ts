// Gate (Eng. Chefe 11/12) — o deploy-migrations é SERIAL. Em 11/12 10:01Z seis PRs com migration publicaram no mesmo
// minuto, seis deploys rodaram em paralelo (commits diferentes), três aplicaram a mesma migration ao mesmo tempo e a
// fila de travas derrubou a API por ~3 min (PGRST002). O workflow tem de ter concurrency de nível de workflow, com grupo
// fixo e sem cancelar o run em curso (cancelar no meio deixa migration pela metade).
import { readFileSync } from 'node:fs'

const wf = readFileSync('.github/workflows/deploy-migrations.yml', 'utf8')
const falhas: string[] = []
const bloco = wf.match(/^concurrency:\s*\n((?:[ \t]+.*\n)+)/m)
if (!bloco) falhas.push('deploy-migrations.yml sem `concurrency:` no nível do workflow')
else {
  if (!/^\s+group:\s*deploy-migrations-producao\s*$/m.test(bloco[1])) falhas.push('grupo de concorrência tem de ser fixo: deploy-migrations-producao')
  if (!/^\s+cancel-in-progress:\s*false\s*$/m.test(bloco[1])) falhas.push('cancel-in-progress tem de ser false (nunca interromper migration em curso)')
  if (/\$\{\{/.test(bloco[1])) falhas.push('o grupo não pode depender do commit/ref: todos os pushes da main entram na MESMA fila')
}
if (falhas.length) { console.error('check-deploy-migrations-serial: FALHOU\n- ' + falhas.join('\n- ')); process.exit(1) }
console.log('check-deploy-migrations-serial: ok (deploy de migration é um por vez, sem cancelar o que está aplicando)')
