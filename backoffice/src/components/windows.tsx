import { Drawer, Dropdown, Modal, type DrawerProps, type DropdownProps, type MenuProps, type ModalProps } from 'antd';
import { useReturnFocus } from '../focus';

/** Une fenêtre fermée rend le focus à ce qui l'a ouverte (`focus.ts`) : Ant Design perd ce qui était dans un menu « … » ou une ligne disparue. */
export const OWN_FOCUS = { focusTriggerAfterClose: false };

/** Fenêtre, montée à l'ouverture et retirée à la fermeture. */
export const Dialog = ({ open, ...props }: ModalProps) => (open ? <OpenDialog {...props} /> : null);
function OpenDialog(props: ModalProps) {
  useReturnFocus(true);
  return <Modal open focusable={OWN_FOCUS} {...props} />;
}

/** Volet à droite de la page. */
export function SidePanel(props: DrawerProps) {
  const panelRef = useReturnFocus(!!props.open);
  return <Drawer panelRef={panelRef} focusable={OWN_FOCUS} {...props} />;
}

/**
 * Menu d'un bouton (« … », utilisateur). Ouvert, il prend le focus : les flèches y circulent tout de suite. La touche Entrée s'arrête au
 * choix : sinon elle appuierait aussi sur le bouton de la fenêtre que ce choix vient d'ouvrir, et la confirmerait sans l'avoir montrée.
 */
export const ActionMenu = ({ items, children }: { items: MenuProps['items']; children: DropdownProps['children'] }) => (
  <Dropdown trigger={['click']} autoFocus menu={{ items, onClick: ({ domEvent }) => { if (domEvent.type === 'keydown') domEvent.preventDefault(); } }}>
    {children}
  </Dropdown>
);
