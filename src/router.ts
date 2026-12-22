import type { Route } from './types';

export function parseHash(hash: string): Route {
  const clean = hash.replace(/^#\/?/, '').trim();
  if (!clean || clean === 'camera') return { name: 'camera' };
  if (clean === 'journal') return { name: 'journal' };
  if (clean === 'gateway') return { name: 'gateway', tab: 'summary' };
  if (clean.startsWith('gateway/')) {
    const tab = decodeURIComponent(clean.slice('gateway/'.length));
    return { name: 'gateway', tab: tab || 'summary' };
  }
  if (clean === 'settings') return { name: 'settings' };
  if (clean.startsWith('item/')) {
    const id = decodeURIComponent(clean.slice(5));
    if (id) return { name: 'item', itemId: id };
  }
  return { name: 'camera' };
}

export function navigate(path: string): void {
  const target = path.startsWith('#') ? path : `#/${path.replace(/^\/+/, '')}`;
  if (window.location.hash !== target) {
    window.location.hash = target;
  }
}