import { BellOutlined, DownOutlined, LogoutOutlined } from '@ant-design/icons';
import { Avatar, Badge, Button, Drawer, Dropdown, Flex, Layout, Menu, Typography, type MenuProps } from 'antd';
import { useState } from 'react';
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

  const items = MENU.flatMap(({ title, entries }): NonNullable<MenuProps['items']> => {
    const children = entries.filter((entry) => allowed(user, entry.roles)).map(({ label, icon, path }) => ({
      key: path ?? label,
      icon,
      label,
      disabled: !path,
      title: path ? label : `${label} : pas encore disponible`,
    }));
    if (!children.length) return [];
    return title ? [{ type: 'group' as const, key: title, label: title, children }] : children;
  });

  return (
    <Layout style={{ height: '100%' }}>
      <Layout.Sider width={232} breakpoint="lg" collapsedWidth={64} theme="dark" style={{ overflow: 'auto' }}>
        <div style={{ padding: '18px 20px 10px', whiteSpace: 'nowrap', overflow: 'hidden' }}>
          <Typography.Text strong style={{ color: '#fff', fontSize: 17 }}>Convoi</Typography.Text>
          <br />
          <Typography.Text style={{ color: 'rgba(255,255,255,0.6)', fontSize: 12 }}>Back-office</Typography.Text>
        </div>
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

function AlertBell() {
  const visible = useCan('EXPLOITATION', 'RH', 'PARC');
  const [open, setOpen] = useState(false);
  const { data } = useApi<Page<Alert>>('/alerts', { params: { pageSize: 200 }, enabled: visible, every: 20 });
  if (!visible) return null;
  return (
    <>
      <Badge count={data?.total} size="small">
        <Button shape="circle" icon={<BellOutlined />} aria-label="Alertes" onClick={() => setOpen(true)} />
      </Badge>
      <Drawer title="Alertes ouvertes" size={460} open={open} onClose={() => setOpen(false)}>
        <AlertList onNavigate={() => setOpen(false)} />
      </Drawer>
    </>
  );
}
