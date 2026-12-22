// Known aliases only: untrusted network names never become asset URLs or SVG IDs.
const aliases = new Map();
for (const [id, names] of Object.entries({
  netflix: ['Netflix'],
  hbo: ['HBO', 'HBO (US)'],
  max: ['Max'],
  hbomax: ['HBO Max'],
  disney: ['Disney+', 'Disney Plus'],
  appletv: ['Apple TV', 'Apple TV+', 'Apple TV Plus'],
  prime: ['Prime Video', 'Amazon', 'Amazon Prime', 'Amazon Prime Video'],
  hulu: ['Hulu'],
  paramount: ['Paramount+', 'Paramount Plus'],
  paramountshowtime: ['Paramount+ with Showtime'],
  showtime: ['Showtime'],
  bbc: ['BBC', 'BBC One', 'BBC Two', 'BBC Three', 'BBC Four', 'BBC America'],
  abc: ['ABC', 'ABC (US)'],
  abcau: ['ABC TV', 'ABC (AU)', 'ABC Australia'],
  amc: ['AMC', 'AMC+'],
  cbs: ['CBS'],
  fox: ['FOX', 'FOX (US)'],
  cbc: ['CBC', 'CBC Television'],
  pbs: ['PBS'],
  nbc: ['NBC'],
  peacock: ['Peacock', 'Peacock Premium'],
  cw: ['The CW', 'CW'],
  hallmark: ['Hallmark', 'Hallmark Channel', 'Hallmark+'],
  history: ['History', 'History Channel', 'HISTORY'],
  sky: ['Sky', 'Sky Arts', 'Sky Atlantic', 'Sky One', 'Sky Max'],
  alibi: ['Alibi', 'U&Alibi'],
  usa: ['USA', 'USA Network', 'USA Network (CA)'],
  five: ['5', 'Channel 5', 'Five'],
  discovery: ['Discovery', 'Discovery Channel', 'Discovery+'],
  crunchyroll: ['Crunchyroll'],
  fx: ['FX', 'FXX']
})) {
  for (const name of names) aliases.set(name.toLowerCase(), id);
}

export function networkBrand(name) {
  const label = typeof name === 'string' ? name.trim() : '';
  return {
    label,
    id: aliases.get(label.toLowerCase()) || null,
    initials: label.split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(0, 2)
      .map(word => [...word][0]).join('').toUpperCase() || 'TV'
  };
}
