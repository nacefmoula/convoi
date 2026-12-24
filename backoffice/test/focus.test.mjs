// Fenêtre fermée : le focus revient à ce qui l'a ouverte, ou à l'endroit le plus proche si la ligne a disparu.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { giveBack, recoverFocus, trailOf, watchFocus } from '../src/focus.ts';

/** Élément minimal : ce dont `focus.ts` se sert, sans navigateur. */
class Element {
  constructor(tag, ...children) {
    this.tag = tag;
    this.children = children;
    this.parentElement = null;
    for (const child of children) child.parentElement = this;
  }
  get isConnected() {
    return this === page || !!this.parentElement?.isConnected;
  }
  matches(selector) {
    return selector.split(',').some((part) => part.trim().split(/[[:]/)[0] === this.tag);
  }
  querySelectorAll(selector) {
    return this.children.flatMap((child) => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]);
  }
  closest(selector) {
    return this.matches(selector) ? this : (this.parentElement?.closest(selector) ?? null);
  }
  checkVisibility() {
    return !this.hidden;
  }
  focus() {
    if (!this.isConnected || this.disabled) return;
    document.activeElement = this;
    listeners.focusin?.({ target: this });
  }
  remove() {
    const { children } = this.parentElement;
    children.splice(children.indexOf(this), 1);
    this.parentElement = null;
  }
}
const el = (tag, ...children) => new Element(tag, ...children);

let page, add, title, rows, listeners;
const row = () => el('tr', el('td'), el('td', el('button'), el('button')));
const menuOf = (line) => line.children[1].children[1]; // le bouton « … », en fin de ligne
beforeEach(() => {
  add = el('button');
  rows = [row(), row(), row()];
  title = el('h1');
  page = el('body', el('nav', el('button')), el('main', el('header', title, add), el('section', el('table', ...rows))));
  listeners = {};
  globalThis.document = {
    activeElement: page, body: page, addEventListener: (name, then) => (listeners[name] = then),
    querySelector: () => ({ ...page.children[1], querySelector: () => title }),
  };
  globalThis.location = { pathname: '/clients' };
  globalThis.Element = Element;
  globalThis.MutationObserver = class {
    observe() {}
  };
});

test('le bouton qui a ouvert la fenêtre est toujours là : il reprend le focus', () => {
  assert.equal(giveBack(trailOf(menuOf(rows[1]))), true);
  assert.equal(document.activeElement, menuOf(rows[1]));
});

test('ligne supprimée : le focus va à celle qui a pris sa place', () => {
  const trail = trailOf(menuOf(rows[1]));
  rows[1].remove();
  assert.equal(giveBack(trail), true);
  assert.ok(rows[2].children[1].children.includes(document.activeElement));
});

test('dernière ligne supprimée : la nouvelle dernière ligne', () => {
  const trail = trailOf(menuOf(rows[2]));
  rows[2].remove();
  assert.equal(giveBack(trail), true);
  assert.ok(rows[1].children[1].children.includes(document.activeElement));
});

test('bouton devenu inactif : la commande voisine, pas le haut de la page', () => {
  const trail = trailOf(menuOf(rows[0]));
  menuOf(rows[0]).disabled = true;
  assert.equal(giveBack(trail), true);
  assert.equal(document.activeElement, rows[0].children[1].children[0]);
});

test('plus aucune ligne : rien à reprendre dans le bloc, c’est au titre de la page', () => {
  const trail = trailOf(menuOf(rows[0]));
  for (const line of rows) line.remove();
  assert.equal(giveBack(trail), false);
  assert.equal(document.activeElement, page); // surtout pas une commande sans rapport (menu, en-tête)
});

/** Le navigateur rend le focus à la page quand l'élément qui l'avait disparaît. */
const lose = () => {
  document.activeElement = page;
  recoverFocus();
};

test('bouton retiré par une action (demande traitée) : la commande voisine prend le focus', () => {
  watchFocus();
  menuOf(rows[0]).focus();
  menuOf(rows[0]).remove();
  lose();
  assert.equal(document.activeElement, rows[0].children[1].children[0]);
});

test('clic dans le vide : rien n’a disparu, le focus n’est pas ramené', () => {
  watchFocus();
  add.focus();
  lose();
  assert.equal(document.activeElement, page);
});

test('page quittée depuis un lien : le focus va au titre de la nouvelle page, pas à la première commande venue', () => {
  watchFocus();
  menuOf(rows[0]).focus();
  rows[0].remove();
  location.pathname = '/clients/1';
  lose();
  assert.equal(document.activeElement, title);
});
