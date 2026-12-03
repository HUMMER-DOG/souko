// 사진 줄이기(긴 변 1280px / 목록용 480px)와 백업용 변환

export async function decodeImage(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    if (!img.naturalWidth || !img.naturalHeight) throw new Error('Empty image');
    return { img, url };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}

function drawScaled(img, max, quality) {
  const w0 = img.naturalWidth;
  const h0 = img.naturalHeight;
  const s = Math.min(1, max / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * s));
  const h = Math.max(1, Math.round(h0 * s));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => {
      canvas.width = 0; // iPad 메모리 해제
      canvas.height = 0;
      if (b) resolve(b);
      else reject(new Error('toBlob failed'));
    }, 'image/jpeg', quality);
  });
}

export async function processPhoto(file) {
  const { img, url } = await decodeImage(file);
  try {
    const full = await drawScaled(img, 1280, 0.82);
    const thumb = await drawScaled(img, 480, 0.78);
    return { full, thumb };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function makeThumb(blob) {
  const { img, url } = await decodeImage(blob);
  try {
    return await drawScaled(img, 480, 0.78);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const s = String(r.result);
      resolve(s.slice(s.indexOf(',') + 1));
    };
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

export function base64ToBlob(b64, type) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}
