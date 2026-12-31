// Descrive com'è fatta una traccia, senza indirizzi: contenitore, formati, lingue e tempo di partenza.
const name4 = (d, i) => String.fromCharCode(...d.subarray(i, i + 4));
const u32 = (d, i) => ((d[i] << 24) | (d[i + 1] << 16) | (d[i + 2] << 8) | d[i + 3]) >>> 0;
const u64 = (d, i) => u32(d, i) * 2 ** 32 + u32(d, i + 4);

function* boxes(d, start = 0, end = d.length) {
  while (start + 8 <= end) {
    let size = u32(d, start), head = 8;
    if (size === 1) { size = u64(d, start + 8); head = 16; }
    if (size === 0) size = end - start;
    if (size < head) return;
    yield [name4(d, start + 4), start + head, Math.min(end, start + size)];
    start += size;
  }
}
const inside = (d, range, ...path) => path.reduce((r, kind) => { for (const [k, a, b] of boxes(d, ...(r ?? [0, 0]))) if (k === kind) return [a, b]; return null; }, range);

function mp4(init, segment) {
  const tracks = {};
  const moov = inside(init, [0, init.length], 'moov');
  if (!moov) return 'fMP4 senza intestazione';
  for (const [kind, a, b] of boxes(init, ...moov)) {
    if (kind !== 'trak') continue;
    const [t] = inside(init, [a, b], 'tkhd'), [m] = inside(init, [a, b], 'mdia', 'mdhd'), [h] = inside(init, [a, b], 'mdia', 'hdlr'), [s] = inside(init, [a, b], 'mdia', 'minf', 'stbl', 'stsd');
    const long = init[m] === 1, packed = (init[m + (long ? 32 : 20)] << 8) | init[m + (long ? 33 : 21)];
    const elst = inside(init, [a, b], 'edts', 'elst');
    tracks[u32(init, t + (init[t] === 1 ? 20 : 12))] = {
      kind: name4(init, h + 8), codec: name4(init, s + 12), scale: u32(init, m + (long ? 20 : 12)),
      language: String.fromCharCode(...[10, 5, 0].map((shift) => ((packed >> shift) & 31) + 96)), edit: elst ? ' con edit list' : '',
    };
  }
  for (const [kind, a, b] of boxes(segment)) {
    if (kind !== 'moof') continue;
    for (const [k, x, y] of boxes(segment, a, b)) {
      if (k !== 'traf') continue;
      const track = tracks[u32(segment, inside(segment, [x, y], 'tfhd')[0] + 4)], tfdt = inside(segment, [x, y], 'tfdt');
      if (track && tfdt) track.start = (segment[tfdt[0]] === 1 ? u64(segment, tfdt[0] + 4) : u32(segment, tfdt[0] + 4)) / track.scale;
    }
    break;
  }
  return `fMP4: ${Object.entries(tracks).map(([id, t]) => `#${id} ${t.kind} ${t.codec} [${t.language}] parte da ${t.start?.toFixed(3) ?? '?'}${t.edit}`).join('; ')}`;
}

const TYPES = { 0x1b: 'H.264', 0x24: 'HEVC', 0x0f: 'AAC', 0x11: 'AAC-LATM', 0x81: 'AC-3', 0x87: 'E-AC-3', 0x03: 'MP3', 0x04: 'MP3', 0x15: 'ID3', 0x06: 'privato' };
function ts(d) {
  let pmt = 0;
  const streams = {};
  for (let p = 0; p + 188 <= d.length && d[p] === 0x47; p += 188) {
    const pid = ((d[p + 1] & 31) << 8) | d[p + 2], unit = d[p + 1] & 0x40;
    let i = p + 4;
    if (d[p + 3] & 0x20) i += 1 + d[i];
    if (!unit || !(d[p + 3] & 0x10) || i >= p + 188) continue;
    if (pid === 0) { i += 1 + d[i]; pmt = ((d[i + 10] & 31) << 8) | d[i + 11]; }
    else if (pid === pmt) {
      i += 1 + d[i];
      const end = i + 3 + (((d[i + 1] & 15) << 8) | d[i + 2]) - 4;
      for (let q = i + 12 + (((d[i + 10] & 15) << 8) | d[i + 11]); q < end;) {
        const id = ((d[q + 1] & 31) << 8) | d[q + 2], info = ((d[q + 3] & 15) << 8) | d[q + 4];
        let language = '';
        for (let k = q + 5; k < q + 5 + info; k += 2 + d[k + 1]) if (d[k] === 10) language = String.fromCharCode(d[k + 2], d[k + 3], d[k + 4]);
        streams[id] ??= { type: TYPES[d[q]] ?? `tipo ${d[q].toString(16)}`, language };
        q += 5 + info;
      }
    } else if (streams[pid] && streams[pid].start === undefined && d[i] === 0 && d[i + 1] === 0 && d[i + 2] === 1 && d[i + 7] & 0x80) {
      const x = i + 9;
      streams[pid].start = ((d[x] & 14) * 2 ** 29 + ((d[x + 1] << 22) | ((d[x + 2] & 254) << 14) | (d[x + 3] << 7) | (d[x + 4] >> 1))) / 90000;
    }
  }
  return `MPEG-TS: ${Object.values(streams).map((s) => `${s.type} [${s.language || '-'}] parte da ${s.start?.toFixed(3) ?? '?'}`).join('; ')}`;
}

async function bytes(url, range) {
  const response = await fetch(url, { cache: 'no-store', headers: range ? { Range: range } : {} });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

/** @param {string} url playlist di una traccia */
export async function describe(url) {
  try {
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) return `HTTP ${response.status}`;
    const lines = (await response.text()).split(/\r?\n/), base = response.url;
    const durations = lines.filter((l) => l.startsWith('#EXTINF:')).map((l) => Number.parseFloat(l.slice(8)));
    const map = lines.find((l) => l.startsWith('#EXT-X-MAP')), key = lines.find((l) => l.startsWith('#EXT-X-KEY'));
    const first = lines.find((l) => l && !l.startsWith('#'));
    const about = `${durations.length} pezzi, ${durations.reduce((a, b) => a + b, 0).toFixed(1)} s, primi ${durations.slice(0, 3).join('/')}${key ? `, cifrata ${/METHOD=[^,]+/.exec(key)}` : ''}${lines.some((l) => l.startsWith('#EXT-X-DISCONTINUITY')) ? ', con discontinuità' : ''}`;
    if (!first) return about;
    if (key && !key.includes('NONE')) return about;
    const segment = await bytes(new URL(first, base));
    if (map) return `${about}. ${mp4(await bytes(new URL(/URI="([^"]+)"/.exec(map)[1], base), /BYTERANGE="(\d+)(?:@(\d+))?"/.exec(map) ? `bytes=${/@(\d+)/.exec(map)?.[1] ?? 0}-${Number(/@(\d+)/.exec(map)?.[1] ?? 0) + Number(/BYTERANGE="(\d+)/.exec(map)[1]) - 1}` : ''), segment)}`;
    if (segment[0] === 0x47) return `${about}. ${ts(segment)}`;
    return `${about}. Altro: ${[...segment.subarray(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join(' ')}${name4(segment, 0) === 'WEBV' ? ' (WebVTT)' : ''}`;
  } catch (error) {
    return `non si legge: ${error.message}`;
  }
}
