// Manuais do produto (CEO 03/12). O TEXTO vive só no .md em src/content/manuais/<arquivo> — para atualizar um manual,
// edite apenas o .md (nada de texto de manual dentro de .tsx). Este catálogo só diz qual arquivo pertence a qual tela;
// a rota /api/manuais/[slug] serve SÓ os slugs daqui (lista fechada) e exige o mesmo acesso da tela dona.
export type ManualInfo = {
  /** arquivo dentro de src/content/manuais */
  arquivo: string
  /** rota da tela dona: quem não pode abrir a tela, não lê o manual */
  rotaTela: string
  /** página inteira do manual (herda a permissão da tela pelo prefixo da rota) */
  rotaPagina: string
  titulo: string
  /** nome do arquivo baixado em "Baixar Word/Markdown" */
  nomeDownload: string
}

export const MANUAIS = {
  permutas: {
    arquivo: 'permutas.md',
    rotaTela: '/dashboard/gestao-empresarial/permutas',
    rotaPagina: '/dashboard/gestao-empresarial/permutas/manual',
    titulo: 'Manual de Permutas',
    nomeDownload: 'Manual-de-Permutas.md',
  },
} as const satisfies Record<string, ManualInfo>

export type SlugManual = keyof typeof MANUAIS

export const ehSlugManual = (s: string): s is SlugManual => Object.prototype.hasOwnProperty.call(MANUAIS, s)
