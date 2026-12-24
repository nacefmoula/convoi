import { isIPv6 } from 'node:net';

/**
 * Réseau d'une adresse IP, pour compter les essais : l'adresse entière en IPv4, les 64 premiers bits en IPv6.
 * Un abonné IPv6 dispose d'un /64 entier (des milliards d'adresses) : les compter une par une ne limiterait rien.
 */
export function networkOf(ip: string | null | undefined): string {
  if (!ip) return 'inconnu';
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip); // IPv4 vue par une prise IPv6
  if (mapped) return mapped[1];
  const [address] = ip.split('%'); // fe80::1%eth0
  if (!isIPv6(address)) return address;
  const [head, tail] = address.toLowerCase().split('::');
  const start = head ? head.split(':') : [];
  const end = tail ? tail.split(':') : [];
  const groups = tail === undefined ? start : [...start, ...Array<string>(Math.max(0, 8 - start.length - end.length)).fill('0'), ...end];
  return `${groups.slice(0, 4).map((g) => Number.parseInt(g, 16).toString(16)).join(':')}::/64`;
}
