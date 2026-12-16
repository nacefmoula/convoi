import { BellOutlined, ClockCircleOutlined, DownOutlined, LogoutOutlined } from '@ant-design/icons';
import { Avatar, Badge, Button, Drawer, Dropdown, Flex, Layout, Menu, type MenuProps } from 'antd';
import { Outlet, useLocation, useNavigate } from 'react-router';
import { logout, useAction, useApi } from '../api';
import { allowed, useCan, useUser } from '../auth';
import { BLUE, ROLES } from '../labels';
import { MENU } from '../menu';
import type { Alert, Page } from '../types';
import AlertList from './AlertList';
import GlobalSearch from './GlobalSearch';

/** Cadre de toutes les pages : menu noir, recherche, cloche d'alertes. */
export default function Shell() {
  const user = useUser();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { run } = useAction();
  const root = `/${pathname.split('/')[1]}`;

  const visible = MENU.map(({ title, entries }) => ({ title, entries: entries.filter((entry) => allowed(user, entry.roles)) }));
  const items = visible.flatMap(({ title, entries }): NonNullable<MenuProps['items']> => {
    const children = entries.flatMap(({ label, icon, path }) => (path ? [{ key: path, icon, label }] : []));
    if (!children.length) return [];
    return title ? [{ type: 'group' as const, key: title, label: title, children }] : children;
  });
  // Rubriques pas encore faites : repliées tout en bas
  const soon = visible.flatMap(({ entries }) => entries.filter(({ path }) => !path));
  if (soon.length) {
    items.push({ type: 'divider' }, {
      key: 'soon',
      icon: <ClockCircleOutlined />,
      label: 'Bientôt disponible',
      children: soon.map(({ label, icon }) => ({ key: label, icon, label, disabled: true })),
    });
  }

  return (
    <Layout style={{ height: '100%' }}>
      <Layout.Sider className="side-menu" width={232} breakpoint="lg" collapsedWidth={64} theme="dark" style={{ overflow: 'auto' }}>
        <img className="menu-logo" src="/logo-convoi-blanc.png" alt="Convoi" />
        <Menu theme="dark" mode="inline" selectedKeys={[root]} items={items} onClick={({ key }) => void navigate(key)} />
      </Layout.Sider>
      <Layout>
        <Layout.Header style={{ display: 'flex', alignItems: 'center', gap: 16, lineHeight: 'normal', borderBottom: '1px solid #eee' }}>
          <GlobalSearch />
          <Flex align="center" gap="middle" style={{ marginLeft: 'auto' }}>
            <AlertBell />
            <Dropdown
              menu={{
                items: [
                  { key: 'email', label: user.email, disabled: true },
                  { key: 'logout', label: 'Se déconnecter', icon: <LogoutOutlined />, onClick: () => void run(logout) },
                ],
              }}
            >
              <Button type="text" style={{ height: 44 }}>
                <Avatar size="small" style={{ background: BLUE }}>{user.firstName[0]}{user.lastName[0]}</Avatar>
                {ROLES[user.role]} <DownOutlined />
              </Button>
            </Dropdown>
          </Flex>
        </Layout.Header>
        <Layout.Content style={{ overflow: 'auto', padding: 24 }}>
          <Outlet />
        </Layout.Content>
      </Layout>
    </Layout>
  );
}

/** Cloche d'alertes. Son volet suit l'adresse (#alertes) : le tableau de bord l'ouvre par un simple lien. */
function AlertBell() {
  const visible = useCan('EXPLOITATION', 'RH', 'PARC');
  const navigate = useNavigate();
  const { pathname, search, hash } = useLocation();
  const { data } = useApi<Page<Alert>>('/alerts', { params: { pageSize: 200 }, enabled: visible, every: 20 });
  if (!visible) return null;
  return (
    <>
      <Badge count={data?.total} size="small">
        <Button shape="circle" icon={<BellOutlined />} aria-label="Alertes" onClick={() => void navigate({ pathname, search, hash: 'alertes' })} />
      </Badge>
      <Drawer title="Alertes ouvertes" size={460} open={hash === '#alertes'} onClose={() => void navigate({ pathname, search }, { replace: true })}>
        <AlertList />
      </Drawer>
    </>
  );
}
