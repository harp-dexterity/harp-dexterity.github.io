// Scene packs of tools/pack_live.py: one gzip file holding the MJCF and its mesh files.
export async function loadScenePack(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const bytes = new Uint8Array(await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  const headerLength = new DataView(bytes.buffer).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + headerLength)));
  const files = new Map();
  let offset = 4 + headerLength;
  for (const [name, size] of header.files) { files.set(name, bytes.subarray(offset, offset + size)); offset += size; }
  if (offset !== bytes.length) throw new Error(`${url}: pack length mismatch`);
  return { xml: header.xml, files };
}

// Write the pack into MuJoCo's file system and compile it.
export function loadModel(mj, pack) {
  mj.FS.mkdirTree("/sim/meshes");
  mj.FS.writeFile("/sim/scene.xml", pack.xml);
  for (const [name, data] of pack.files) mj.FS.writeFile("/sim/meshes/" + name, data);
  return mj.MjModel.mj_loadXML("/sim/scene.xml");
}
