import { recording } from './media.mjs?v=students1&rig=3';

const model = 'media/carry-usd.bin';

// Also used by carry's fixed-view fallback, which never needs the binary.
let manifest;
export function rigMetadata() {
  manifest ??= recording('media/carry-usd.json').catch(error => {
    manifest = null;
    throw error;
  });
  return manifest;
}

function byteLength({keys, tracks, materials, meshes}) {
  let words = (keys.at(-1)+1)*tracks*7;
  for (const {tiles,size} of Object.values(materials)) {
    if (tiles) words += 3*tiles*size*size; // Three RGBA8 maps.
  }
  for (const {vertices,indices,material} of meshes) {
    words += vertices*(materials[material].tiles ? 8 : 3) + indices;
  }
  return words*4;
}

// Each independently gzipped part contains four byte planes. Scatter each
// chunk directly into its final position, even when it crosses a plane edge.
function unpack(bytes, offset, chunk) {
  const words = bytes.length / 4;
  let i = 0;
  while (i < chunk.length) {
    const word = offset % words;
    let dest = word*4 + Math.floor(offset/words);
    const end = Math.min(i+words-word, chunk.length);
    offset += end-i;
    for (; i<end; i++, dest+=4) bytes[dest] = chunk[i];
  }
}

async function downloadPart(file, bytes, packed, signal, advance) {
  const response = await fetch(file,{signal,cache:packed ? 'force-cache' : 'default'});
  if (response.status !== 200) throw Error(`USD model: HTTP ${response.status}`);
  // Inspect the payload itself: fetch may already have decoded an HTTP gzip.
  const [probe,stream] = response.body.tee();
  const header = probe.getReader();
  const {value:first} = await header.read();
  const second = first?.length === 1 ? (await header.read()).value?.[0] : first?.[1];
  header.cancel();
  const gzip = first?.[0] === 0x1f && second === 0x8b;
  const body = gzip ? stream.pipeThrough(new DecompressionStream('gzip'),{signal}) : stream;
  const reader = body.getReader();
  let offset = 0;
  for (;;) {
    const {done,value} = await reader.read();
    if (done) break;
    if (offset + value.length > bytes.length) {
      await reader.cancel();
      throw Error('Oversized USD model');
    }
    if (packed) unpack(bytes,offset,value);
    else bytes.set(value,offset);
    offset += value.length;
    advance(value.length);
  }
  if (offset !== bytes.length) throw Error(`Incomplete USD model: ${offset}/${bytes.length}`);
}

async function download(signal, progress) {
  const meta = await rigMetadata();
  signal.throwIfAborted();
  const size = byteLength(meta);
  const parts = meta.parts ?? [{file:model,bytes:size}];
  if (parts.some(p=>p.bytes<=0 || p.bytes%4) || parts.reduce((n,p)=>n+p.bytes,0)!==size) {
    throw Error('Mismatched USD parts');
  }
  const bytes = new Uint8Array(size);
  let received = 0, start = 0;
  function advance(count) {
    received += count;
    progress(Math.floor(received * 100 / size));
  }
  await Promise.all(parts.map(part => {
    const target = bytes.subarray(start,start+part.bytes);
    start += part.bytes;
    return downloadPart(part.file,target,Boolean(meta.parts),signal,advance);
  }));
  signal.throwIfAborted();
  return remember(bytes.buffer);
}

// Only the immutable bytes are shared. Each stage owns its WebGL resources.
// Bridge a quick close/reopen, then let the last live mesh retain the buffer.
let recent, weak, expiry;
function remember(bytes) {
  recent = bytes;
  weak = new WeakRef(bytes);
  clearTimeout(expiry);
  expiry = setTimeout(() => { recent = null; },60000);
  expiry.unref?.();
  return bytes;
}

export const rigBytes = (signal, progress) => sceneAsset(model,signal,progress);

// Coalesce simultaneous readers (including the two halves of a comparison).
// Clip-specific recordings leave the map on completion, not on gallery close.
const pending = new Map();
export async function sceneAsset(path,signal,progress) {
  signal?.throwIfAborted();
  if (path === model) {
    const cached = recent ?? weak?.deref();
    if (cached) {
      progress?.(100);
      return remember(cached);
    }
  }
  if (!pending.has(path)) {
    const controller = new AbortController();
    const entry = {controller,users:0,percent:0,listeners:new Set()};
    // A slow download can take over 30 s. Only abort a stalled stream.
    const timeout = () => controller.abort();
    let timer = setTimeout(timeout,30000);
    function advance(percent) {
      clearTimeout(timer);
      timer = setTimeout(timeout,30000);
      if (percent === entry.percent) return;
      entry.percent = percent;
      for (const listener of entry.listeners) listener(percent);
    }
    const cache = path.includes('?v=') ? 'force-cache' : 'default';
    const load = path === model ? download(controller.signal,advance) : recording(path,controller.signal,cache);
    entry.ready = load.catch(error => {
      // One failed part should stop its siblings and permit a clean retry.
      controller.abort();
      throw error;
    }).finally(() => {
      clearTimeout(timer);
      if (pending.get(path) === entry) pending.delete(path);
    });
    pending.set(path,entry);
  }
  const entry = pending.get(path);
  entry.users++;
  if (progress) {
    entry.listeners.add(progress);
    progress(entry.percent);
  }
  if (!signal) return entry.ready;
  return new Promise((resolve,reject) => {
    function leave() {
      entry.listeners.delete(progress);
      reject(signal.reason);
      if (!--entry.users && pending.get(path) === entry) {
        pending.delete(path);
        entry.controller.abort();
      }
    }
    signal.addEventListener('abort',leave,{once:true});
    entry.ready.then(resolve,reject).finally(() => signal.removeEventListener('abort',leave));
  });
}
