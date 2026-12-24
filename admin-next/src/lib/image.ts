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

// Flyers display at most about 438px wide (main flyer 324-328px at 390px
// viewport, 414-418px at 1440px; Upcoming events view up to ~438px at 1440px).
// 880px gives roughly 2x for dense screens without storing a 1600px photo.
export const FLYER_MAX_WIDTH = 880;

// Resize a flyer to the menu's display width, preserving aspect ratio.
export function resizeFlyerImage(
  file: File,
  maxWidth = FLYER_MAX_WIDTH,
  quality = 0.82,
): Promise<File> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, maxWidth / img.naturalWidth);
      const w = Math.round(img.naturalWidth * scale);
      const h = Math.round(img.naturalHeight * scale);
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d')!.drawImage(img, 0, 0, w, h);
      encodeCanvas(canvas, quality).then(({ blob, format }) => {
        resolve(format === 'webp'
          ? new File([blob], 'flyer.webp', { type: 'image/webp' })
          : new File([blob], 'flyer.jpg', { type: 'image/jpeg' }));
      }).catch(reject);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image load failed')); };
    img.src = url;
  });
}

// Hero venue photo: landscape crop, two sizes for srcset.
// 1 600 px for desktop (stored in restaurants.venue_photo_url).
// 800 px small version stored at venue-photo-sm.{ext} alongside the full size.
export const VENUE_PHOTO_FULL_WIDTH = 1600;
export const VENUE_PHOTO_SM_WIDTH   = 800;

export function resizeVenuePhoto(
  file: File,
  maxWidth: number,
  quality = 0.82,
): Promise<File> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, maxWidth / img.naturalWidth);
      const w = Math.round(img.naturalWidth * scale);
      const h = Math.round(img.naturalHeight * scale);
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d')!.drawImage(img, 0, 0, w, h);
      encodeCanvas(canvas, quality).then(({ blob, format }) => {
        const ext = format === 'webp' ? 'webp' : 'jpg';
        const type = format === 'webp' ? 'image/webp' : 'image/jpeg';
        resolve(new File([blob], `venue-photo.${ext}`, { type }));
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
