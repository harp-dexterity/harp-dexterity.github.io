// Fetch an entire file: the preview server may return 304 for a conditional range.
// The owner decides whether to reuse its blob URL or release it when switching takes.
export async function videoBlob(path, signal = AbortSignal.timeout?.(15000)) {
  const response = await fetch(path, {cache:'no-store', signal});
  if (response.status !== 200) throw Error(`${path}: expected a full file, got ${response.status}`);
  const file = await response.blob();
  if (!file.size) throw Error(`Empty video: ${path}`);
  return file;
}

export async function recording(path, signal = AbortSignal.timeout?.(30000), cache = 'no-store') {
  try {
    const response = await fetch(path, { cache, signal });
    if (response.status !== 200) throw Error(`HTTP ${response.status}`);
    if (path.endsWith('.json')) return await response.json();
    // Fetch already removes HTTP content encodings. Only inflate a gzip payload.
    const bytes = await response.arrayBuffer();
    const header = new Uint8Array(bytes, 0, 2);
    if (header[0] !== 0x1f || header[1] !== 0x8b) return bytes;
    if (!globalThis.DecompressionStream) throw Error('Use a browser with gzip DecompressionStream support');
    const stream = new Response(bytes).body.pipeThrough(new DecompressionStream('gzip'), {signal});
    return await new Response(stream).arrayBuffer();
  } catch (error) {
    throw Error(`${path}: ${error.message}`, { cause: error });
  }
}
