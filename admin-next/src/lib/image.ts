// Canvas-based image utilities for upload preprocessing.

type EncodedImage = { blob: Blob; format: 'webp' | 'jpeg' };

// Try WebP first; if the browser cannot encode it (older Safari/WebKit either
// returns null or silently hands back PNG), re-encode as JPEG so callers can
// name and label the upload with the real format.
function encodeCanvas(canvas: HTMLCanvasElement, quality: number): Promise<EncodedImage> {
  return new Promise((resolve, reject) => {
    const toJpeg = () => {
      canvas.toBlob(
        jpeg => {
          if (!jpeg) { reject(new Error('resize failed')); return; }
          resolve({ blob: jpeg, format: 'jpeg' });
        },
        'image/jpeg',
        quality,
      );
    };
    canvas.toBlob(
      webp => {
        if (webp && webp.type === 'image/webp') {
          resolve({ blob: webp, format: 'webp' });
          return;
        }
        toJpeg();
      },
      'image/webp',
      quality,
    );
  });
}

export function resizeImage(
  file: File,
  maxW: number,
  maxH: number,
  quality = 0.82,
): Promise<File> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, maxW / img.naturalWidth, maxH / img.naturalHeight);
      const w = Math.round(img.naturalWidth * scale);
      const h = Math.round(img.naturalHeight * scale);
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d')!.drawImage(img, 0, 0, w, h);
      canvas.toBlob(
        blob => {
          if (!blob) { reject(new Error('resize failed')); return; }
          resolve(new File([blob], 'image.jpg', { type: 'image/jpeg' }));
        },
        'image/jpeg',
        quality,
      );
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image load failed')); };
    img.src = url;
  });
}

// Resize to WebP, scaling so the longest edge is at most maxLongEdge px.
export function resizeToWebP(
  file: File,
  maxLongEdge = 1600,
  quality = 0.82,
): Promise<File> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, maxLongEdge / img.naturalWidth, maxLongEdge / img.naturalHeight);
      const w = Math.round(img.naturalWidth * scale);
      const h = Math.round(img.naturalHeight * scale);
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d')!.drawImage(img, 0, 0, w, h);
      encodeCanvas(canvas, quality).then(({ blob, format }) => {
        resolve(format === 'webp'
          ? new File([blob], 'slide.webp', { type: 'image/webp' })
          : new File([blob], 'slide.jpg', { type: 'image/jpeg' }));
      }).catch(reject);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image load failed')); };
    img.src = url;
  });
}

// Center-crop to a square and resize to `size` px, encoding as WebP.
// Item thumbnails are 96px WebP (38px display slot, ~2.5x for dense screens).
export function resizeSquareToWebP(
  file: File,
  size = 96,
  quality = 0.72,
): Promise<File> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const sx = Math.round((img.naturalWidth - side) / 2);
      const sy = Math.round((img.naturalHeight - side) / 2);
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      canvas.getContext('2d')!.drawImage(img, sx, sy, side, side, 0, 0, size, size);
      encodeCanvas(canvas, quality).then(({ blob, format }) => {
        resolve(format === 'webp'
          ? new File([blob], 'thumb.webp', { type: 'image/webp' })
          : new File([blob], 'thumb.jpg', { type: 'image/jpeg' }));
      }).catch(reject);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image load failed')); };
    img.src = url;
  });
}
