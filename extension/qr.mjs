const maxImageBytes = 25 * 1024 * 1024;
const imageSizes = [1600, 2800];

export async function readQr(file) {
  if (
    !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) &&
    (file.type || !/\.(png|jpe?g|webp)$/i.test(file.name))
  ) throw new Error('请选择 PNG、JPEG 或 WebP 格式的图片。');
  if (file.size > maxImageBytes) throw new Error('图片超过 25 MB，请裁剪二维码后重试。');

  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('无法打开图片，请重新选择。');
  }

  const canvas = document.createElement('canvas');
  try {
    const longestEdge = Math.max(bitmap.width, bitmap.height);
    for (const maxEdge of imageSizes) {
      const scale = Math.min(1, maxEdge / longestEdge);
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
      const result = globalThis.jsQR(pixels.data, canvas.width, canvas.height);
      if (result?.data) return result.data;
      if (scale === 1) break;
    }
  } finally {
    bitmap.close();
    canvas.width = 0;
    canvas.height = 0;
  }
  throw new Error('没有识别到二维码，请裁剪图片并保留二维码周围的留白。');
}



export async function renderAccountQr(canvas, { site, account, secret, algorithm, period }) {
  const { default: qrcode } = await import('./vendor/qrcode.mjs');
  const issuer = site.replaceAll(':', '：');
  const name = account.replaceAll(':', '：');
  const encodedIssuer = encodeURIComponent(issuer);
  // An encoded space keeps a dot-only label from being normalized as a path segment.
  const label = name ? encodedIssuer + ':' + encodeURIComponent(name) : encodedIssuer;
  const pathLabel = label === '.' || label === '..' ? label + '%20' : label;
  const query = new URLSearchParams({ secret, algorithm, digits: '6', period: String(period) });
  if (name) query.set('issuer', issuer);

  const qr = qrcode(0, 'M');
  qr.addData('otpauth://totp/' + pathLabel + '?' + query);
  qr.make();
  const modules = qr.getModuleCount();
  const quietZone = 4;
  const size = modules + quietZone * 2;
  const scale = Math.max(1, Math.floor(272 / size));
  canvas.width = canvas.height = size * scale;
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#111';
  for (let row = 0; row < modules; row += 1) {
    for (let column = 0; column < modules; column += 1) {
      if (qr.isDark(row, column)) {
        context.fillRect((column + quietZone) * scale, (row + quietZone) * scale, scale, scale);
      }
    }
  }
}
