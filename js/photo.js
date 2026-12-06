// 사진 줄이기 (2.0): 상세용 긴 변 600px(품질 0.7) / 목록용 320px(품질 0.75, 2.0.1부터)
// Firebase 문서 안에 바이트로 저장하므로 작게 만듭니다.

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

export const FULL_PX = 600;
export const THUMB_PX = 320;

export async function processPhoto(file) {
  const { img, url } = await decodeImage(file);
  try {
    const full = await drawScaled(img, FULL_PX, 0.7);
    const thumb = await drawScaled(img, THUMB_PX, 0.75);
    return { full, thumb };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function blobBytes(blob) {
  return new Uint8Array(await blob.arrayBuffer());
}
