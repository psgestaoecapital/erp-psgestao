// Loading UI da área /dashboard (UP-A2 · CEO 07/12). Next.js renderiza isto enquanto o conteúdo da rota carrega;
// a sidebar e o topo (do layout.tsx) permanecem — só o conteúdo mostra a animação PS, centralizada.
import CarregandoPS from '@/components/comum/CarregandoPS'

export default function DashboardLoading() {
  return (
    <div style={{ minHeight: '60vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--ps-fundo)' }}>
      <CarregandoPS tamanho={72} rotulo="Carregando" mostrarRotulo />
    </div>
  )
}
