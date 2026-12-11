'use client'

// src/components/ponto/AvisoPontoEC141.tsx
//
// Aviso legal no ponto/escala — RD-107 (cumprimento legal primeiro, nunca induzir a erro).
// Norma: EC 141/2026, Portaria MTE 2.041/2026 (DOU extra) e Decreto 13.173/2026.
// A partir de 16/12/2026 valem regras novas de jornada e repouso. O ERP ainda NÃO aplica
// essas regras no cálculo do ponto/escala — por isso o aviso fica VISÍVEL na tela, dizendo
// o que o sistema ainda não calcula e o que o cliente deve conferir. Nenhum valor é calculado
// nem apurado automaticamente (RD-107, item 2: regra legal não confirmada nunca é aplicada em
// silêncio). A base legal fica citada no próprio texto do aviso.
//
// RD-106: cores só por var(--ps-…) (sem hex cravado); ícone de biblioteca (sem emoji);
// fonte/tamanho herdados dos tokens da tela.
// RD-100: sem nome de sistema de terceiro.

import { ShieldAlert } from 'lucide-react'

export function AvisoPontoEC141() {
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
      data-testid="ponto-aviso-ec141"
    >
      <ShieldAlert style={{ width: 16, height: 16, flexShrink: 0, marginTop: 2 }} aria-hidden />
      <span>
        <strong>Nova regra de jornada e repouso a partir de 16/12/2026 (EC 141/2026, Portaria MTE 2.041/2026, Decreto 13.173/2026):</strong>{' '}
        jornada média de até 42h por semana no mês, dois repousos semanais de 24h, perda do descanso
        semanal remunerado só por falta injustificada na semana inteira e apuração do saldo do banco
        de horas em 15/12/2026. O sistema ainda <strong>não aplica essas regras automaticamente</strong> no
        cálculo do ponto, da escala e do banco de horas — confira manualmente com o seu RH/contador.
        Nenhum valor é calculado ou lançado em silêncio; os pontos marcados “a confirmar” aguardam a
        definição da regra pelo seu RH.
      </span>
    </div>
  )
}
