'use client'

// src/components/ponto/AvisoPontoEC141.tsx
//
// Aviso legal no ponto/escala — RD-107 (cumprimento legal primeiro, nunca induzir a erro).
// Norma: EC 141/2026, Portaria MTE 2.041/2026 (DOU extra) e Decreto 13.173/2026.
// A partir de 16/12/2026 valem regras novas de jornada e repouso. O ERP ainda NÃO aplica
// essas regras no cálculo do ponto/escala — por isso o aviso fica VISÍVEL na tela, dizendo
// o que o sistema ainda não calcula e o que o cliente deve conferir. Nenhum valor é calculado
// nem apurado automaticamente (RD-107, item 2: regra legal não confirmada nunca é aplicada em
// silêncio).
//
// RD-107 §2 (regra legal é PARÂMETRO com base legal, nunca número cravado no código): os valores
// exibidos (jornada semanal máxima, nº/duração dos repousos, data-corte do banco de horas) são LIDOS
// da tabela legal global erp_param_jornada_legal (fundação publicada na PR #8733), vigentes na data de
// início da regra (16/12/2026). Assim a tela = o banco (RD-38) e, quando a vigência mudar (ex.: 40h a
// partir de 16/12/2027), o aviso acompanha sem recompilar. Se a leitura falhar, cai no texto legal
// padrão — o aviso NUNCA some (RD-107: nunca calcular/induzir em silêncio).
//
// RD-106: cores só por var(--ps-…) (sem hex cravado); ícone de biblioteca (sem emoji);
// fonte/tamanho herdados dos tokens da tela.
// RD-100: sem nome de sistema de terceiro.

import { useEffect, useState } from 'react'
import { ShieldAlert } from 'lucide-react'
import { supabase } from '@/lib/supabase'

// Data de início da regra nova (EC 141 / Portaria 2.041 / Decreto 13.173).
const INICIO_REGRA = '2026-12-16'

type ParamRow = {
  chave: string
  valor_num: number | null
  valor_texto: string | null
  unidade: string | null
}

// Formata a data-corte do banco de horas (valor_texto = 'YYYY-MM-DD') em dd/mm/aaaa, sem fuso.
function dataBR(iso: string | null | undefined): string {
  if (!iso) return '15/12/2026'
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso
}

export function AvisoPontoEC141() {
  // Valores legais vigentes na data de início da regra, lidos do banco (RD-107 §2).
  const [params, setParams] = useState<Record<string, ParamRow> | null>(null)

  useEffect(() => {
    let vivo = true
    void (async () => {
      const chaves = [
        'jornada_semanal_max_horas',
        'repousos_semanais_qtd',
        'repouso_semanal_horas',
        'banco_horas_quitacao_corte',
      ]
      const { data, error } = await supabase
        .from('erp_param_jornada_legal')
        .select('chave, valor_num, valor_texto, unidade, vigencia_inicio, vigencia_fim')
        .in('chave', chaves)
        .lte('vigencia_inicio', INICIO_REGRA)
        .or(`vigencia_fim.is.null,vigencia_fim.gte.${INICIO_REGRA}`)
        .order('vigencia_inicio', { ascending: false })
      if (!vivo) return
      if (error || !data || data.length === 0) {
        setParams(null) // mantém o fallback de texto — aviso nunca some
        return
      }
      // A vigência mais recente que cobre a data vence (primeira por chave na ordem desc).
      const porChave: Record<string, ParamRow> = {}
      for (const r of data as ParamRow[]) {
        if (!(r.chave in porChave)) porChave[r.chave] = r
      }
      setParams(porChave)
    })()
    return () => {
      vivo = false
    }
  }, [])

  // Monta a frase dos limites a partir do banco; na ausência, usa o texto legal padrão.
  const jornada = params?.jornada_semanal_max_horas?.valor_num ?? 42
  const repousosQtd = params?.repousos_semanais_qtd?.valor_num ?? 2
  const repousoHoras = params?.repouso_semanal_horas?.valor_num ?? 24
  const corteBanco = dataBR(params?.banco_horas_quitacao_corte?.valor_texto)

  const repousosTxt = repousosQtd === 1 ? 'um repouso semanal' : `${repousosQtd} repousos semanais`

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
        jornada média de até {jornada}h por semana no mês, {repousosTxt} de {repousoHoras}h, perda do descanso
        semanal remunerado só por falta injustificada na semana inteira e apuração do saldo do banco
        de horas em {corteBanco}. O sistema ainda <strong>não aplica essas regras automaticamente</strong> no
        cálculo do ponto, da escala e do banco de horas — confira manualmente com o seu RH/contador.
        Nenhum valor é calculado ou lançado em silêncio; os pontos marcados “a confirmar” aguardam a
        definição da regra pelo seu RH.
      </span>
    </div>
  )
}
