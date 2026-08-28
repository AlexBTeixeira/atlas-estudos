import TabBar from '../components/TabBar.jsx'
import SideRail from '../components/SideRail.jsx'
import TopBar from '../components/TopBar.jsx'
import { useApp } from '../state/store.jsx'
import { AppSwitcher, AppSwitcherBar } from '../hub/AppSwitcher.jsx'
import { PlacesProvider, usePlaces } from './state.jsx'
import Explore from './screens/Explore.jsx'
import MapScreen from './screens/MapScreen.jsx'
import Saved from './screens/Saved.jsx'
import More from './screens/More.jsx'
import PlaceDetail from './screens/PlaceDetail.jsx'
import PlaceForm from './screens/PlaceForm.jsx'
import VisitForm from './screens/VisitForm.jsx'
import Stats from './screens/Stats.jsx'
import Achievements from './screens/Achievements.jsx'
import Gallery from './screens/Gallery.jsx'
import Random from './screens/Random.jsx'
import Nearby from './screens/Nearby.jsx'
import Import from './screens/Import.jsx'
import GoogleSearch from './screens/GoogleSearch.jsx'
import { ListsIndex, ListDetail, ListForm } from './screens/Lists.jsx'
import { CategoriesScreen, CategoryForm } from './screens/Categories.jsx'
import './styles/places.css'

const TABS = [
  { key: 'explore', label: 'Explorar', icon: 'compass' },
  { key: 'map', label: 'Mapa', icon: 'map' },
  { key: 'saved', label: 'Salvos', icon: 'heart' },
  { key: 'more', label: 'Mais', icon: 'grid' }
]

const TAB_SCREENS = { explore: Explore, map: MapScreen, saved: Saved, more: More }

const STACK_SCREENS = {
  place: PlaceDetail,
  'place-form': PlaceForm,
  'visit-form': VisitForm,
  stats: Stats,
  achievements: Achievements,
  gallery: Gallery,
  random: Random,
  nearby: Nearby,
  import: Import,
  'google-search': GoogleSearch,
  lists: ListsIndex,
  list: ListDetail,
  'list-form': ListForm,
  categories: CategoriesScreen,
  'category-form': CategoryForm
}

/**
 * App Lugares.
 *
 * Tem navegação PRÓPRIA — quatro abas que não são as do Estudos. É o ponto da
 * arquitetura de hub: dois apps de verdade dividindo a casca (identidade,
 * sincronização, banco, toasts) sem dividir a navegação, que é onde eles
 * realmente diferem.
 *
 * Carregado por `React.lazy` no `App.jsx`: quem abre o Atlas para estudar não
 * baixa o Leaflet nem nada disto.
 */
export default function PlacesApp() {
  return (
    <PlacesProvider>
      <PlacesShell />
    </PlacesProvider>
  )
}

function PlacesShell() {
  const { tab, setTab, top } = usePlaces()
  const { headerNav } = useApp()
  const TabScreen = TAB_SCREENS[tab] || Explore
  const StackScreen = top ? STACK_SCREENS[top.screen] : null

  return (
    <div className={`app-shell ${headerNav ? 'nav-header' : 'nav-side'}`}>
      {headerNav
        ? <TopBar active={tab} onChange={setTab} tabs={TABS} switcher={<AppSwitcher variant="bar" />} />
        : <SideRail active={tab} onChange={setTab} tabs={TABS} switcher={<AppSwitcher />} footer="Lugares · local-first" />}

      <main className="app-main">
        <AppSwitcherBar />
        {/* A aba fica MONTADA por baixo da pilha: voltar de uma ficha devolve a
            lista na mesma posição de rolagem, em vez de remontar no topo. */}
        <div style={{ display: StackScreen ? 'none' : 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
          <TabScreen />
        </div>
        {StackScreen && (
          <div className="places-stack" key={`${top.screen}:${top.params?.id || ''}`}>
            <StackScreen {...top.params} />
          </div>
        )}
      </main>

      <TabBar active={tab} onChange={setTab} tabs={TABS} />
    </div>
  )
}

/** A trilha lateral do desktop usa a mesma lista de abas. */
export { TABS as PLACES_TABS }
