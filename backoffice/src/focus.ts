/**
 * Au clavier comme au lecteur d'écran, le focus ne se perd pas. À la fermeture d'une fenêtre, d'un volet ou d'une confirmation, on
 * repart de ce qui l'a ouvert ; depuis un menu « … », c'est le bouton « … » (l'entrée du menu a disparu avec lui). Si la ligne ou le
 * bouton a disparu (élément supprimé ou traité), c'est ce qui a pris sa place, sinon une commande du même bloc, sinon le titre de la page.
 */
import { useLayoutEffect, useRef } from 'react';

/** Listes passagères : elles se ferment au clic, on garde ce qui les a ouvertes. */
const PASSING = '.ant-dropdown, .ant-select-dropdown, .ant-picker-dropdown, .ant-popover, .ant-message, .ant-notification';
const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/** Un élément et son rang parmi ses voisins, notés à l'ouverture : l'élément supprimé ne les connaît plus. */
interface Step {
  node: Element;
  rank: number;
}
type Trail = Step[];

/** De l'élément jusqu'au bas de la page. */
export function trailOf(start: Element | null): Trail {
  const trail: Trail = [];
  for (let node = start; node; node = node.parentElement) trail.push({ node, rank: node.parentElement ? [...node.parentElement.children].indexOf(node) : 0 });
  return trail;
}

/** Donne le focus ; `false` si l'élément est masqué, inactif ou retiré de la page. */
const take = (node: Element): boolean => {
  (node as HTMLElement).focus();
  return document.activeElement === node;
};
const takeIn = (block: Element): boolean => (block.matches(FOCUSABLE) && take(block)) || [...block.querySelectorAll(FOCUSABLE)].some(take);

/** Rend le focus à l'élément de départ, sinon à l'endroit le plus proche qui reste ; `false` s'il ne reste que le cadre de la page. */
export function giveBack(trail: Trail): boolean {
  if (!trail.length) return false;
  if (trail[0].node.isConnected && take(trail[0].node)) return true;
  for (let i = 1; i < trail.length; i++) {
    const { node } = trail[i];
    if (!node.isConnected) continue;
    if (node.matches('main, body')) return false;
    const next = node.children[Math.min(trail[i - 1].rank, node.children.length - 1)];
    if ((next && takeIn(next)) || takeIn(node)) return true;
  }
  return false;
}

/** Dernier recours : le titre de la page, pour repartir du haut du contenu. */
function toTitle() {
  const main = document.querySelector('main');
  const target = main?.querySelector<HTMLElement>('h1') ?? main;
  if (!target) return;
  target.tabIndex = -1;
  target.focus();
}

/** Dernière commande utilisée, au clavier ou à la souris (Safari ne donne pas le focus à un bouton cliqué), et la page où elle était. */
let last: Trail = [];
let place = '';
/** Ce qui a le focus, liste passagère comprise ; `null` si rien ne l'a, ou si son retrait est déjà traité. */
let held: Element | null = null;
/** Fenêtres ouvertes, de la première à la dernière, avec ce qui a ouvert chacune. */
const opened: Trail[] = [];

/** Le bouton, le lien ou le champ utilisé en dernier. */
export const lastCommand = (): Element | undefined => last[0]?.node;

function note(target: EventTarget | null) {
  if (!(target instanceof Element) || target.closest(PASSING)) return;
  const command = target.closest(FOCUSABLE);
  if (!command) return;
  last = trailOf(command);
  place = location.pathname;
}

/**
 * Ce qui avait le focus vient d'être retiré ou masqué (ligne supprimée, bouton « Valider » d'une demande traitée, menu refermé) : le
 * navigateur repart alors du haut de la page. On reprend au plus près ; si la page a changé, à son titre. Un clic dans le vide retire
 * aussi le focus, mais sans rien retirer de la page : c'est un choix, on n'y touche pas.
 */
export function recoverFocus() {
  const active = document.activeElement;
  if (!held || (active && active !== document.body) || (held.isConnected && held.checkVisibility())) return;
  held = null;
  if (place === location.pathname && giveBack(last)) return;
  // Une fenêtre qui se ferme n'est pas dans la page : `rememberFocus` s'en charge
  if (last.some(({ node }) => node.matches('main'))) toTitle();
}

/** À lancer une fois, au démarrage de l'application. */
export function watchFocus() {
  document.addEventListener('focusin', ({ target }) => {
    note(target);
    held = target instanceof Element ? target : null;
  }, true);
  document.addEventListener('pointerdown', ({ target }) => note(target), true);
  document.addEventListener('focusout', () => requestAnimationFrame(recoverFocus), true);
  new MutationObserver(recoverFocus).observe(document.body, { childList: true, subtree: true });
}

/** Note ce qui ouvre une fenêtre ; la fonction renvoyée est à appeler à sa fermeture (`closing` : son cadre, s'il est encore affiché). */
export function rememberFocus() {
  const trail = last;
  // La fenêtre peut s'ouvrir depuis une autre, qui se ferme en même temps : on repart alors de ce qui avait ouvert la première
  const trails = [trail, ...[...opened].reverse()];
  opened.push(trail);
  return (closing?: Element | null): number => {
    opened.splice(opened.indexOf(trail), 1);
    return window.setTimeout(() => {
      const active = document.activeElement;
      // Un volet donne d'abord le focus à son enveloppe, autour de son cadre
      const lost = !active || active === document.body || (closing?.closest('.ant-drawer') ?? closing)?.contains(active);
      if (lost && !trails.some(giveBack)) toTitle(); // sinon déjà ailleurs : une autre fenêtre s'est ouverte
    });
  };
}

/** Fenêtre ou volet : rend le focus quand `open` repasse à faux, ou quand il est retiré. La référence renvoyée se pose sur son cadre. */
export function useReturnFocus(open: boolean) {
  const panel = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (!open) return;
    clearTimeout(timer.current); // React monte deux fois en développement
    const close = rememberFocus();
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps -- le cadre n'existe qu'une fois le volet ouvert : on le lit à la fermeture
      timer.current = close(panel.current);
    };
  }, [open]);
  return panel;
}
