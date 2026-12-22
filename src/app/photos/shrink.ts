import { InjectionToken } from '@angular/core';

/** The long edge photos are shrunk to, and their JPEG quality (owner, 2026-12-21). */
export const LONG_EDGE = 2000;
const QUALITY = 0.8;

export type Shrunk = { blob: Blob; width: number; height: number };

/**
 * Turns a camera or library image upright and redraws it at most `longEdge` px on its long side as
 * JPEG. Redrawing drops EXIF, so location and camera details never leave the device.
 */
export async function shrink(file: Blob, longEdge = LONG_EDGE): Promise<Shrunk> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const scale = Math.min(1, longEdge / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser can’t shrink photos.');
    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', QUALITY));
    if (!blob) throw new Error('The photo couldn’t be saved.');
    return { blob, width, height };
  } finally {
    bitmap.close();
  }
}

/** How PhotosService shrinks a photo; tests replace it, as jsdom can't decode images. */
export const SHRINK = new InjectionToken<(file: Blob) => Promise<Shrunk>>('SHRINK', { factory: () => shrink });
