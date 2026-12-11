'use client'

// src/components/frota/AvisoRepousoMotorista2141.tsx
//
// Aviso legal na Frota/Ponto do motorista — RD-107 (cumprimento legal primeiro, nunca induzir a erro).
// Norma: Portaria MTE 2.141/2026 (DOU extra 03/12/2026), que aplica a EC 141/2026 aos regimes especiais
// (motoristas profissionais em viagens de longa distância, arts. 235-A a 235-G da CLT).
//
// A Portaria permite, por CCT/ACT, apurar e DIFERIR por CICLO o repouso de quem fica mais de 7 dias
// consecutivos fora da base, com fruição logo após o retorno e sem compensar saldos entre ciclos; o
// repouso do art. 235-D é preservado (sem fracionar nem acumular) e só o segundo repouso pode ser diferido.
// O ERP ainda NÃO controla saldo de repousos devidos/concedidos/pendentes por ciclo, nem alerta a fruição
// no retorno, nem bloqueia o acúmulo/fracionamento — por isso o aviso fica VISÍVEL, dizendo o que o sistema
// ainda não faz e o que o cliente deve conferir. Nenhum valor é apurado em silêncio (RD-107, item 2); a
// base legal fica citada no próprio texto.
//
// RD-106: cores só por var(--ps-…) (sem hex cravado); ícone de biblioteca (sem emoji).
// RD-100: sem nome de sistema de terceiro.

import { ShieldAlert } from 'lucide-react'

export function AvisoRepousoMotorista2141() {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: 8,
        borderRadius: 10,
        padding: '10px 14px',
        marginBottom: 14,
        fontSize: 'var(--ps-fs-xs)',
        lineHeight: 1.5,
        background: 'color-mix(in srgb, var(--ps-amarelo) 16%, var(--ps-superficie))',
        color: 'color-mix(in srgb, var(--ps-amarelo), var(--ps-texto) 55%)',
      }}
      data-testid="frota-aviso-motorista-2141"
    >
      <ShieldAlert style={{ width: 16, height: 16, flexShrink: 0, marginTop: 2 }} aria-hidden />
      <span>
        <strong>Repouso diferido por ciclo de motoristas de longa distância (Portaria MTE 2.141/2026, EC 141/2026, arts. 235-A a 235-G da CLT):</strong>{' '}
        para o motorista que fica mais de 7 dias consecutivos fora da base, a CCT/ACT pode apurar e diferir o
        repouso por ciclo, com fruição logo após o retorno e sem compensar saldos entre ciclos; o repouso
        semanal do art. 235-D é preservado, sem fracionar nem acumular. O sistema ainda{' '}
        <strong>não controla o saldo de repousos devidos, concedidos e pendentes por ciclo</strong>, não
        alerta a fruição imediata no retorno e não bloqueia o acúmulo/fracionamento — confira manualmente com
        o seu RH/contador e a sua CCT/ACT. Nenhum valor é apurado em silêncio. Exigível em 16/12/2026 para
        quem tiver CCT com diferimento.
      </span>
    </div>
  )
}
