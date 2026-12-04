-- Indústria (CEO 30/11, FRIOESTE): ajuda de campo ("?", RD-95) dos 3 campos da API do sistema de manutenção
-- no cartão da Central de Conectores (id interno 'produttivo'): e-mail de login + Device Token + Authentication Token.
-- Só texto novo, aditivo e idempotente: nenhuma linha existente é alterada, nenhuma tabela de conector
-- (erp_credencial, vault) é tocada. RD-100: texto visível ao cliente diz "sistema de manutenção".
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
VALUES
  ('conectores.produttivo_login', '/dashboard/conectores', 'Central de Conectores', 'E-mail de login (usuário administrador)',
   'Copie em Configurações > Integrações > Outras, no sistema de manutenção: o e-mail do usuário administrador que gerou os tokens da API.',
   'Identifica a conta administradora usada pela integração do sistema de manutenção. É guardado por empresa junto com os dois tokens.',
   'O e-mail do administrador da conta no sistema de manutenção.',
   'Usar o e-mail de um usuário comum (sem perfil de administrador): a API recusa a leitura das ordens de serviço.',
   'industria', 60),
  ('conectores.produttivo_device_token', '/dashboard/conectores', 'Central de Conectores', 'Device Token',
   'Copie em Configurações > Integrações > Outras, no sistema de manutenção: o Device Token da API.',
   'Fica só no Vault (cofre criptografado) e autentica a leitura das ordens de serviço do sistema de manutenção, junto com o Authentication Token.',
   'O Device Token exibido na área de integrações do sistema de manutenção.',
   'Colar espaço no fim do token: o acesso é recusado. Se o token for regerado no sistema de manutenção, salve de novo aqui.',
   'industria', 70),
  ('conectores.produttivo_auth_token', '/dashboard/conectores', 'Central de Conectores', 'Authentication Token',
   'Copie em Configurações > Integrações > Outras, no sistema de manutenção: o Authentication Token da API.',
   'Fica só no Vault e, junto com o Device Token, autentica a sincronização das ordens de serviço do sistema de manutenção.',
   'O Authentication Token exibido na área de integrações do sistema de manutenção.',
   'Trocar o Device Token pelo Authentication Token (ou vice-versa): os dois são necessários e nos campos certos.',
   'industria', 80)
ON CONFLICT (chave) DO NOTHING;
