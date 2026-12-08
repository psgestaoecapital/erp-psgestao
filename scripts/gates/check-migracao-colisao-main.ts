// Gate (incidente 30/11 10:01 · #6775 × #6801) — barrar versão de migration já usada por um ARQUIVO da main.
//
// Defeito: o check_migrations de cada PR comparava só com o ledger e com os arquivos da PRÓPRIA branch. Duas PRs
// prontas ao mesmo tempo, com a MESMA versão (20261202060045, que já era de pm_pauta_ajuda_pecas_finais), passaram
// as duas; o deploy-migrations da main ficou vermelho e todo o pipeline de migration parou (conserto: #6838).
//
// Conserto provado aqui (regra 4, pura e testável — colisoesComMain):
//   (1) migration local cuja versão já existe num ARQUIVO da main, com OUTRO nome → é barrada ("renumere").
//   (2) o MESMO arquivo já na main (migration mergeada, inalterada) NÃO é colisão (mesmo nome de arquivo).
//   (3) versão nova, que não existe em nenhum arquivo da main → passa.
//   (4) renumeração (versão nova; a antiga continua na main com outro nome) → passa (sem falso positivo).
// Sem rede, sem banco, sem git: só a função pura com entradas fabricadas.
import { colisoesComMain, type Local } from '../check-migration-versions'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

// Reconstituição do incidente: a main já tem o arquivo pm_pauta com a versão; a 2ª PR fictícia reusa a MESMA versão.
const mainFiles: Local[] = [
  { arquivo: '20261202060045_pm_pauta_ajuda_pecas_finais.sql', version: '20261202060045', name: 'pm_pauta_ajuda_pecas_finais' },
  { arquivo: '20261201140030_outra_coisa.sql', version: '20261201140030', name: 'outra_coisa' },
]

// (1) duas PRs fictícias com a MESMA versão da main, nome diferente → as duas são barradas.
const pr1: Local[] = [{ arquivo: '20261202060045_pm_feature_x.sql', version: '20261202060045', name: 'pm_feature_x' }]
const pr2: Local[] = [{ arquivo: '20261202060045_pm_feature_y.sql', version: '20261202060045', name: 'pm_feature_y' }]
const p1 = colisoesComMain(pr1, mainFiles)
const p2 = colisoesComMain(pr2, mainFiles)
ok(p1.length === 1 && /já usada na main por 20261202060045_pm_pauta/.test(p1[0]), 'PR 1 com versão já usada na main é barrada, citando o arquivo da main')
ok(p2.length === 1 && /renumere 20261202060045_pm_feature_y/.test(p2[0]), 'PR 2 (mesma versão) também é barrada, com instrução de renumerar')

// (2) o MESMO arquivo já na main (nada mudou) NÃO é colisão.
const mergeadaInalterada: Local[] = [{ arquivo: '20261202060045_pm_pauta_ajuda_pecas_finais.sql', version: '20261202060045', name: 'pm_pauta_ajuda_pecas_finais' }]
ok(colisoesComMain(mergeadaInalterada, mainFiles).length === 0, 'arquivo idêntico já na main (mergeado, inalterado) não é colisão')

// (3) versão nova, inédita → passa.
const nova: Local[] = [{ arquivo: '20261203120045_pm_feature_nova.sql', version: '20261203120045', name: 'pm_feature_nova' }]
ok(colisoesComMain(nova, mainFiles).length === 0, 'versão inédita (não existe em nenhum arquivo da main) passa')

// (4) renumeração: a versão nova não está na main; a antiga continua na main com outro nome → sem falso positivo.
const renumerada: Local[] = [{ arquivo: '20261203120045_pm_pauta_ajuda_pecas_finais.sql', version: '20261203120045', name: 'pm_pauta_ajuda_pecas_finais' }]
ok(colisoesComMain(renumerada, mainFiles).length === 0, 'renumeração (versão nova) não colide com a antiga da main')

// (5) main vazia (primeiro deploy) → nunca falha.
ok(colisoesComMain(pr1, []).length === 0, 'main sem arquivos de migration → sem colisão')

// (6) conserto de colisão JÁ na main (02/12 · #7288 × pm_prod5x): a main tem 2 arquivos na mesma versão; a PR renomeia
// um e mantém o outro inalterado. O que ficou é idêntico a um arquivo da main (não é colisão nova), mesmo não sendo o
// primeiro da lista; um TERCEIRO arquivo novo nessa versão continua barrado.
const mainDup: Local[] = [
  { arquivo: '20261203230045_pm_cobranca_etapa_estornar_cancela_ge.sql', version: '20261203230045', name: 'pm_cobranca_etapa_estornar_cancela_ge' },
  { arquivo: '20261203230045_pm_prod5x_ajuda_rd95.sql', version: '20261203230045', name: 'pm_prod5x_ajuda_rd95' },
]
const conserto: Local[] = [
  { arquivo: '20261203230045_pm_prod5x_ajuda_rd95.sql', version: '20261203230045', name: 'pm_prod5x_ajuda_rd95' },
  { arquivo: '20261204080045_pm_cobranca_etapa_estornar_cancela_ge.sql', version: '20261204080045', name: 'pm_cobranca_etapa_estornar_cancela_ge' },
]
ok(colisoesComMain(conserto, mainDup).length === 0, 'conserto: arquivo mantido idêntico a um dos duplicados da main não é colisão')
const terceiro: Local[] = [{ arquivo: '20261203230045_outra_coisa.sql', version: '20261203230045', name: 'outra_coisa' }]
ok(colisoesComMain(terceiro, mainDup).length === 1, 'um terceiro arquivo novo na versão duplicada continua barrado')

if (falhas) { console.error(`\ncheck-migracao-colisao-main: ${falhas} falha(s)`); process.exit(1) }
console.log('\ncheck-migracao-colisao-main: ok')
