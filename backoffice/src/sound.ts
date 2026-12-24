import { useSyncExternalStore } from 'react';

/**
 * Son des alertes. Le navigateur interdit tout son avant un clic : à la connexion, on demande donc de l'activer
 * (`ask`). Le choix est gardé dans ce navigateur jusqu'à la déconnexion.
 */
export type SoundState = 'ask' | 'on' | 'muted';

const KEY = 'convoi.son';
const EVENT = 'convoi:son';
const changed = () => window.dispatchEvent(new Event(EVENT));
let context: AudioContext | undefined;

function audio(): AudioContext {
  if (!context) {
    context = new AudioContext();
    context.onstatechange = changed;
    // Après un rechargement, le premier clic dans la page suffit à rétablir le son déjà accepté
    window.addEventListener('pointerdown', () => void (localStorage.getItem(KEY) === 'on' && context?.resume()));
  }
  return context;
}

function read(): SoundState {
  const choice = localStorage.getItem(KEY);
  if (choice === 'muted') return 'muted';
  return choice === 'on' && audio().state === 'running' ? 'on' : 'ask';
}

const subscribe = (notify: () => void) => {
  window.addEventListener(EVENT, notify);
  window.addEventListener('storage', notify);
  return () => {
    window.removeEventListener(EVENT, notify);
    window.removeEventListener('storage', notify);
  };
};

export const useSound = () => useSyncExternalStore(subscribe, read);

/** À appeler dans un clic. Joue le son une fois : on entend que cela marche. */
export async function enableSound() {
  localStorage.setItem(KEY, 'on');
  await audio().resume();
  changed();
  play();
}

export function muteSound() {
  localStorage.setItem(KEY, 'muted');
  changed();
}

/** Déconnexion : la question revient à la connexion suivante. */
export function forgetSound() {
  localStorage.removeItem(KEY);
  changed();
}

/**
 * Session fermée par le serveur sur un poste dont le son était actif : il ne recevra plus les SOS. Il sonne pendant une minute, puis se tait ;
 * il s'arrête dès que quelqu'un touche la page ou se reconnecte.
 */
export function soundClosed(connected: () => boolean) {
  if (read() !== 'on') return;
  ring();
  let left = 4;
  const timer = setInterval(() => {
    if (connected() || --left <= 0) return stop();
    ring();
  }, 15_000);
  const stop = () => {
    clearInterval(timer);
    window.removeEventListener('pointerdown', stop);
    window.removeEventListener('keydown', stop);
  };
  window.addEventListener('pointerdown', stop);
  window.addEventListener('keydown', stop);
}

/** Muet si le son est coupé ou pas encore autorisé. */
export function play() {
  if (read() === 'on') ring();
}

/** Deux notes brèves, les mêmes pour toutes les alertes. */
function ring() {
  const { currentTime, destination } = audio();
  [880, 1175].forEach((frequency, i) => {
    const start = currentTime + i * 0.18;
    const note = audio().createOscillator();
    const volume = audio().createGain();
    note.frequency.value = frequency;
    volume.gain.setValueAtTime(0, start);
    volume.gain.linearRampToValueAtTime(0.4, start + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.001, start + 0.35);
    note.connect(volume).connect(destination);
    note.start(start);
    note.stop(start + 0.36);
  });
}
