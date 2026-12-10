// Aba "Codes" removida (CEO 10/12): a Central agora é só a tela principal (/dashboard/dev, aba "Ao vivo"). A rota antiga
// /dashboard/dev/codes continua existindo em system_screens (RD-50) e REDIRECIONA para a Central — o que o sócio usava
// ("Meu Code", "Conectar a minha Claude", Aprovações dos sócios) vive agora na tela principal.
import { redirect } from 'next/navigation'

export default function CodesRedirect() {
  redirect('/dashboard/dev')
}
