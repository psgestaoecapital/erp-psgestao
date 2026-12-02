// #1944 · data e hora das notas (NF-e, NFC-e e NFS-e) no fuso de Brasília — UMA regra só (RD-71).
// Antes, parte dos envios usava new Date().toISOString() (UTC): nota emitida depois das 21h de Brasília saía com o dia
// seguinte (data de emissão/competência). Aqui o relógio é o de America/Sao_Paulo, com o deslocamento real do fuso
// (Intl), nunca "−3 h" fixo no código.

const FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})

function partes(d: Date) {
  const p: Record<string, string> = {}
  for (const x of FMT.formatToParts(d)) p[x.type] = x.value
  return p
}

// AAAA-MM-DD do dia em Brasília (data de competência; vigências do dia).
export function dataBrasil(d: Date = new Date()): string {
  const p = partes(d)
  return `${p.year}-${p.month}-${p.day}`
}

// AAAA-MM-DDTHH:MM:SS-03:00 — o mesmo instante, escrito no horário de Brasília com o deslocamento do fuso.
export function isoBrasilia(d: Date = new Date()): string {
  const p = partes(d)
  const local = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second)
  const minutos = Math.round((local - Math.floor(d.getTime() / 1000) * 1000) / 60000)
  const sinal = minutos <= 0 ? '-' : '+'
  const abs = Math.abs(minutos)
  const off = `${sinal}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}${off}`
}

// dhEmi da NFS-e Nacional (DPS) — recuo de 60 s (CEO 30/11, E0008).
// A Sefin Nacional recusa E0008 ("A data de emissão da DPS não pode ser posterior à data do seu processamento")
// de forma intermitente: o relógio dela pode estar até ~1 s atrás e dhEmi igual/maior que o processamento é
// recusado. Folga de 1 minuto resolve (mesma correção que outro ERP aplicou em 29/11).
// data_competencia NÃO muda (continua o dia de Brasília, dataBrasil(agora)); só a hora de EMISSÃO recua.
// Se o recuo cruzar a meia-noite de Brasília, fixa 00:00:00 do MESMO dia (o da competência) para não gerar
// E0015 (dhEmi em dia diferente da competência). Vale SÓ para a NFS-e Nacional — NF-e/NFC-e e ABRASF municipal
// seguem em isoBrasilia(agora).
export function dhEmiNfseNacional(agora: Date = new Date()): string {
  const recuado = new Date(agora.getTime() - 60_000)
  if (dataBrasil(recuado) !== dataBrasil(agora)) {
    // cruzou a meia-noite: fixa o início do dia de hoje em Brasília, com o mesmo offset do fuso.
    const off = isoBrasilia(agora).slice(19)
    return `${dataBrasil(agora)}T00:00:00${off}`
  }
  return isoBrasilia(recuado)
}
