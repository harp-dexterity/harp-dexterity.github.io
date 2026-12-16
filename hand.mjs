// build_hand.py packs the valid sensor-to-pixel indices, inferno LUT and neutral hand.
export function handRenderer(canvas, bytes) {
  const { width, height } = canvas;
  const pixels = new Uint32Array(bytes, 0, 18000);
  const palette = new Uint8Array(bytes, pixels.byteLength, 256 * 4);
  const base = new Uint8Array(bytes, palette.byteOffset + palette.byteLength);
  if (base.length !== width * height * 4) throw Error('Invalid Sharpa hand template');
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(width, height);
  image.data.set(base);
  ctx.putImageData(image, 0, 0);
  const signal = new Uint8Array(width * height);
  const peaks = new Uint8Array(5);
  // Only the upper half contains sensors. Always restore it, including on backward seeks.
  const end = width * height / 2;
  return (maps, frame) => {
    signal.fill(0, 0, end);
    peaks.fill(0);
    for (let j = 0; j < pixels.length; j++) {
      const value = maps[frame * pixels.length + j];
      if (!value) continue;
      const finger = Math.floor(j / 3600);
      peaks[finger] = Math.max(peaks[finger], value);
      const p = pixels[j];
      if (!p) continue;
      // Same maximum collision rule and 3×3 dilation as compose_talk.hand_frame.
      for (let row = p - width; row <= p + width; row += width) {
        for (let k = row - 1; k <= row + 1; k++) signal[k] = Math.max(signal[k], value);
      }
    }
    image.data.set(base.subarray(0, end * 4));
    for (let p = 0; p < end; p++) {
      if (!signal[p]) continue;
      for (let c = 0; c < 3; c++) {
        const index = p * 4 + c;
        image.data[index] = (245 * palette[signal[p] * 4 + c] + 10 * base[index]) / 255;
      }
      // Keep the signal readable even on translucent edges of the hand.
      image.data[p * 4 + 3] = 255;
    }
    ctx.putImageData(image, 0, 0, 0, 0, width, height / 2);
    return peaks;
  };
}
