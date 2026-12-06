-- RD-106 (CEO 28/11) — Personalização de cores por usuário. A preferência do usuário ganha um jsonb `cores` com os
-- overrides pessoais (fundo, icone, destaque, graficos[]) sobre o padrão de tela PS (ui_padrao_tela). Salva uma vez,
-- edita depois. O ThemeApplier mescla: padrão vigente (fn_ui_padrao_vigente) + cores do usuário → variáveis --ps-*.
--
-- ADITIVA (RD-55): só acrescenta uma coluna nullable; não toca dado existente, RLS, financeiro nem fiscal. A RLS da
-- tabela (cada usuário só a própria linha) já cobre a coluna nova — nada a alterar nas policies.
-- Base legal (RD-104): decisão de produto/UX do CEO (RD-106, tier lei). Sem impacto fiscal/tributário.
-- Faixa de migration :45 (desenvolvedor_4_g). Acima da última da main. Independente da ui_padrao_tela.
--
-- NÃO afeta: o semáforo (fixo) nem documentos cliente-facing (seguem a marca PS). `cores` NULL = usa o padrão PS.

ALTER TABLE public.erp_usuario_preferencia
  ADD COLUMN IF NOT EXISTS cores jsonb;

COMMENT ON COLUMN public.erp_usuario_preferencia.cores IS
  'RD-106: overrides pessoais de cor sobre o padrão de tela PS (fundo, icone, destaque, graficos[]). NULL = padrão PS. Semáforo e documentos cliente-facing nunca mudam.';

-- RD-95: "?" das novas opções da tela Aparência (cores personalizadas + voltar ao padrão). Textos no banco.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, status)
VALUES
  ('configuracoes.aparencia.cores', '/dashboard/configuracoes/aparencia', 'Aparência', 'Cores do seu painel',
   'Escolha um preset pronto ou uma cor livre para o destaque, os ícones e as séries dos gráficos.',
   'Personaliza as cores do SEU painel sobre o padrão da PS. É só para você — não muda nada para os outros usuários, para a empresa nem para os documentos enviados ao cliente.',
   'Preset "Espresso" ou uma cor livre como #1E6F52.',
   'Achar que muda os dados, os relatórios ou os documentos do cliente — muda apenas as cores do seu painel.', 5, 'publicado'),
  ('configuracoes.aparencia.contraste', '/dashboard/configuracoes/aparencia', 'Aparência', 'Contraste (legibilidade)',
   'Nada a preencher — é um aviso.',
   'Ao escolher uma cor livre, o sistema confere o contraste (WCAG AA). Se o texto ficar ilegível, a cor é bloqueada e o motivo é explicado — para ninguém montar um painel que não dá para ler.',
   'Um amarelo muito claro sobre fundo branco é recusado e explicado.',
   'Insistir numa cor de baixo contraste — o padrão AA protege a leitura.', 6, 'publicado'),
  ('configuracoes.aparencia.voltar_padrao', '/dashboard/configuracoes/aparencia', 'Aparência', 'Voltar ao padrão PS',
   'Nada a preencher — é um botão.',
   'Remove todas as suas personalizações de cor e volta ao padrão de tela da PS (fundo branco e as cores da marca).',
   'Um clique devolve o painel ao visual padrão.',
   'Achar que apaga dados — só limpa as suas preferências de cor.', 7, 'publicado')
ON CONFLICT (chave) DO NOTHING;
