import { Avatar, Badge, Breadcrumb, Button, Drawer, Dropdown, Layout, Menu, type MenuProps } from 'antd';
import { Bell, ChevronDown, CircleHelp, Clock, LogOut, PanelLeft } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router';
import { logout, useAction } from '../api';
import { allowed, useCan, useUser } from '../auth';
import { ROLES } from '../labels';
import { MENU } from '../menu';
import { useOnboarding } from '../onboarding';
import { TONES } from '../tokens';
import AlertList from './AlertList';
import AlertSound, { SoundButton } from './AlertSound';
import GlobalSearch from './GlobalSearch';
import SosBanner from './SosBanner';
import { useAlertCenter } from './useAlertCenter';
import { useCounts } from './useCounts';
import Welcome from './Welcome';

const COLLAPSED = 'convoi.menu';

/** Cadre de toutes les pages (DESIGN.md § 7) : menu noir, en-tête, bandeau SOS. */
export default function Shell() {
  const user = useUser();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { run } = useAction();
  const counts = useCounts();
  const [collapsed, setCollapsed] = useState(localStorage.getItem(COLLAPSED) === 'replié');
  const toggle = () => {
    localStorage.setItem(COLLAPSED, collapsed ? 'ouvert' : 'replié');
    setCollapsed(!collapsed);
  };
  const root = `/${pathname.split('/')[1]}`;

  const { save, visit } = useOnboarding(user.id);
  useEffect(() => visit(root)); // sans effet si la page est déjà notée

  const visible = MENU.map(({ title, entries }) => ({ title, entries: entries.filter((entry) => allowed(user, entry.roles)) }));
  const items = visible.flatMap(({ title, entries }): NonNullable<MenuProps['items']> => {
    const children = entries.flatMap(({ label, icon, path, count }) => {
      const waiting = count && counts[count];
      return path ? [{
        key: path,
        icon,
        title: label,
        label: <span className="menu-label">{label}{waiting ? <span className="menu-count" aria-label={`${waiting} en attente`}>{waiting}</span> : null}</span>,
      }] : [];
    });
    if (!children.length) return [];
    return title ? [{ type: 'group' as const, key: title, label: title, children }] : children;
  });
  // Rubriques pas encore faites : repliées tout en bas
  const soon = visible.flatMap(({ entries }) => entries.filter(({ path }) => !path));
  if (soon.length) {
    items.push({ type: 'divider' }, {
      key: 'soon',
      icon: <Clock />,
      label: 'Bientôt',
      children: soon.map(({ label, icon }) => ({ key: label, icon, label, disabled: true })),
    });
  }

  return (
    <Layout style={{ height: '100%' }}>
      <Layout.Sider className="side-menu" theme="dark" width={248} collapsedWidth={72} collapsed={collapsed}
        breakpoint="lg" onBreakpoint={(narrow) => narrow && setCollapsed(true)}>
        <Link to="/" className="menu-logo"><img src="/logo-convoi-blanc.png" alt="Convoi, tableau de bord" /></Link>
        <Menu theme="dark" mode="inline" selectedKeys={[root]} items={items} onClick={({ key }) => void navigate(key)} />
      </Layout.Sider>
      <Layout>
        <Layout.Header className="header">
          <Button type="text" icon={<PanelLeft />} aria-label={collapsed ? 'Ouvrir le menu' : 'Replier le menu'} onClick={toggle} />
          <Trail />
          <span style={{ marginLeft: 'auto' }} />
          <GlobalSearch />
          <SoundButton />
          <AlertBell />
          <Dropdown
            trigger={['click']}
            menu={{
              items: [
                { key: 'email', label: user.email, disabled: true },
                { key: 'welcome', label: "Revoir l'accueil", icon: <CircleHelp />, onClick: () => save({ welcomed: false, folded: false }) },
                { key: 'logout', label: 'Se déconnecter', icon: <LogOut />, onClick: () => void run(logout) },
              ],
            }}
          >
            <Button type="text" style={{ height: 48, paddingInline: 8 }} aria-label="Menu utilisateur">
              <Avatar style={{ ...TONES.blue, fontWeight: 600 }}>{user.firstName[0]}{user.lastName[0]}</Avatar>
              <span className="user-text">
                <span className="user-name">{user.firstName} {user.lastName}</span>
                <span className="muted">{ROLES[user.role]}</span>
              </span>
              <ChevronDown />
            </Button>
          </Dropdown>
        </Layout.Header>
        <SosBanner />
        <AlertSound />
        <Welcome />
        <Layout.Content style={{ overflow: 'auto', padding: 24 }}>
          <Outlet />
        </Layout.Content>
      </Layout>
    </Layout>
  );
}

/** Dernier maillon d'une fiche, selon la rubrique. */
const DETAIL: Record<string, string> = {
  '/conducteurs': 'Fiche conducteur',
  '/camions': 'Fiche camion',
  '/remorques': 'Fiche remorque',
  '/clients': 'Fiche client',
  '/devis': 'Devis',
  '/factures': 'Facture',
};

/** Fil d'Ariane : section, rubrique, fiche. */
function Trail() {
  const { pathname } = useLocation();
  const [, first, detail] = pathname.split('/');
  const root = `/${first}`;
  const group = MENU.find(({ entries }) => entries.some(({ path }) => path === root));
  const entry = group?.entries.find(({ path }) => path === root);
  return (
    <Breadcrumb
      items={[
        ...(group?.title ? [{ title: group.title }] : []),
        ...(entry ? [{ title: detail ? <Link to={root}>{entry.label}</Link> : entry.label }] : []),
        ...(detail ? [{ title: detail.startsWith('nouve') ? 'Création' : DETAIL[root] }] : []),
      ]}
    />
  );
}

/** Cloche d'alertes. Son volet suit l'adresse (#alertes) : le tableau de bord l'ouvre par un simple lien. */
function AlertBell() {
  const visible = useCan('EXPLOITATION', 'RH', 'PARC', 'COMPTA');
  const navigate = useNavigate();
  const { pathname, search, hash } = useLocation();
  // Le compteur compte mes alertes non lues et non supprimées, comme le filtre « Non lues » du volet
  const { unreadCount } = useAlertCenter(visible);
  if (!visible) return null;
  return (
    <>
      <Badge count={unreadCount} size="small">
        <Button shape="circle" icon={<Bell />} aria-label={unreadCount ? `Notifications, ${unreadCount} non lues` : 'Notifications'} onClick={() => void navigate({ pathname, search, hash: 'alertes' })} />
      </Badge>
      <Drawer title="Notifications" size={460} open={hash === '#alertes'} onClose={() => void navigate({ pathname, search }, { replace: true })}>
        <AlertList />
      </Drawer>
    </>
  );
}
