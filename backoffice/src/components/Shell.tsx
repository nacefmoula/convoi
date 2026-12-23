import { Avatar, Badge, Breadcrumb, Button, Drawer, Dropdown, Layout, Menu, type MenuProps } from 'antd';
import { Bell, BookOpen, Check, ChevronDown, ChevronRight, CircleHelp, Clock, KeyRound, LogOut, Monitor, Moon, PanelLeft, Sun } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router';
import { logout, useAction } from '../api';
import { allowed, useCan, useUser } from '../auth';
import { ROLES } from '../labels';
import { MENU } from '../menu';
import { useOnboarding } from '../onboarding';
import { Logo, useThemeChoice, type ThemeChoice } from '../theme';
import { TONES } from '../tokens';
import AlertList from './AlertList';
import AlertSound, { SoundButton } from './AlertSound';
import GlobalSearch from './GlobalSearch';
import { ToolsGuide } from './PageGuide';
import PasswordModal from './PasswordModal';
import ConnectionBanner from './ConnectionBanner';
import SosBanner from './SosBanner';
import { useAlertCenter } from './useAlertCenter';
import { useCounts } from './useCounts';
import Welcome from './Welcome';

const COLLAPSED = 'convoi.menu';
/** Groupes du menu repliés par l'utilisateur. */
const FOLDED = 'convoi.menu.groupes';
const readFolded = (): string[] => {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(FOLDED) ?? '[]');
    return Array.isArray(saved) ? saved.filter((title) => typeof title === 'string') : [];
  } catch {
    return [];
  }
};

const THEMES: { key: ThemeChoice; label: string; icon: ReactNode }[] = [
  { key: 'auto', label: 'Automatique', icon: <Monitor /> },
  { key: 'light', label: 'Clair', icon: <Sun /> },
  { key: 'dark', label: 'Sombre', icon: <Moon /> },
];

/** Cadre de toutes les pages (DESIGN.md § 7) : menu translucide à groupes repliables, en-tête, bandeau SOS. */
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
  const { choice, choose } = useThemeChoice();

  const [password, setPassword] = useState(false);
  const [folded, setFolded] = useState(readFolded);
  const fold = (titles: string[]) => {
    localStorage.setItem(FOLDED, JSON.stringify(titles));
    setFolded(titles);
  };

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
    if (!title) return children;
    // Menu réduit aux icônes : les groupes ne se replient pas, un filet les sépare
    if (collapsed) return [{ type: 'group' as const, key: title, label: title, children }];
    const waiting = folded.includes(title) ? entries.reduce((sum, { count }) => sum + ((count && counts[count]) || 0), 0) : 0;
    return [{
      key: title,
      label: <span className="menu-label">{title}{waiting ? <span className="menu-count" aria-label={`${waiting} en attente`}>{waiting}</span> : null}</span>,
      children,
    }];
  });
  const titles = [...visible.flatMap(({ title }) => title ?? []), 'soon'];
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
    <Layout className="frame">
      <Layout.Sider className="side-menu" theme="light" width={240} collapsedWidth={72} collapsed={collapsed}
        breakpoint="lg" onBreakpoint={(narrow) => narrow && setCollapsed(true)}>
        <Link to="/" className="menu-logo"><Logo alt="Convoi, tableau de bord" /></Link>
        <Menu mode="inline" selectedKeys={[root]} items={items} onClick={({ key }) => void navigate(key)}
          expandIcon={<ChevronRight className="menu-chevron" aria-hidden />}
          {...(collapsed ? {} : {
            openKeys: titles.filter((title) => !folded.includes(title)),
            onOpenChange: (open: string[]) => fold(titles.filter((title) => !open.includes(title))),
          })} />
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
                { key: 'tools', label: 'Guide de mes outils', icon: <BookOpen />, onClick: () => void navigate({ hash: 'outils' }) },
                { key: 'welcome', label: "Revoir l'accueil", icon: <CircleHelp />, onClick: () => save({ welcomed: false, folded: false }) },
                { type: 'divider' },
                {
                  type: 'group', key: 'theme', label: 'Apparence',
                  children: THEMES.map(({ key, label, icon }) => ({
                    key, icon, onClick: () => choose(key),
                    label: <span className="menu-label">{label}{choice === key && <Check aria-label="choisi" />}</span>,
                  })),
                },
                { type: 'divider' },
                { key: 'password', label: 'Changer mon mot de passe', icon: <KeyRound />, onClick: () => setPassword(true) },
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
        <PasswordModal open={password} onClose={() => setPassword(false)} />
        <ConnectionBanner />
        <SosBanner />
        <AlertSound />
        <Welcome />
        <ToolsGuide />
        <Layout.Content style={{ overflow: 'auto', padding: '16px 24px 24px' }}>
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
      <Badge count={unreadCount} size="small" color="var(--blue)" offset={[-6, 6]}>
        <Button type="text" shape="circle" icon={<Bell />} aria-label={unreadCount ? `Notifications, ${unreadCount} non lues` : 'Notifications'} onClick={() => void navigate({ pathname, search, hash: 'alertes' })} />
      </Badge>
      <Drawer title="Notifications" size={460} open={hash === '#alertes'} onClose={() => void navigate({ pathname, search }, { replace: true })}>
        <AlertList />
      </Drawer>
    </>
  );
}
