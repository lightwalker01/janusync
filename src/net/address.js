import dns from 'node:dns';
import { BlockList, isIP, isIPv4 } from 'node:net';
import { say, TextError } from '../lib/i18n.js';

const blocked = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) blocked.addSubnet(address, prefix, 'ipv4');
// Prefissi IPv6 che possono nascondere un indirizzo IPv4, più quelli di documentazione.
for (const [address, prefix] of [['2001::', 32], ['2001:db8::', 32], ['2002::', 16]]) blocked.addSubnet(address, prefix, 'ipv6');

const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');

export function isPublicAddress(address) {
  if (!isIP(address)) return false;
  if (isIPv4(address)) return !blocked.check(address, 'ipv4');
  return globalV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
}

/** Risoluzione DNS che scarta la rete locale. Vale per l'indirizzo a cui ci si collega davvero. */
export function publicLookup(hostname, options, callback) {
  dns.lookup(hostname, { ...options, all: true }, (error, found) => {
    if (error) return callback(error);
    const usable = found.filter(({ address }) => isPublicAddress(address));
    if (!usable.length) return callback(new TextError(say`address is not public`));
    if (options.all) return callback(null, usable);
    return callback(null, usable[0].address, usable[0].family);
  });
}
