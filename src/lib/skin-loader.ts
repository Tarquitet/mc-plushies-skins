import * as THREE from 'three';

/** Una skin cargada: textura para el visor + blob/dimensiones para exportar. */
export interface SkinAsset {
  id: string;
  name: string;
  url: string;
  texture: THREE.Texture;
  blob: Blob;
  width: number;
  height: number;
}

const MINOTAR = 'https://minotar.net/skin/';

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image-load-failed'));
    img.src = src;
  });
}

/**
 * Normaliza cualquier skin (64×32 legacy, 64×64, HD) a un canvas CUADRADO.
 * Un canvas cuadrado garantiza que las UVs en "espacio 64" (v = y/64)
 * funcionen para cualquier resolución. Legacy: mitad inferior vacía y
 * miembros izquierdos reusan regiones derechas (como vanilla).
 */
export function normalizeSkinCanvas(img: HTMLImageElement): HTMLCanvasElement {
  const size = Math.max(img.width, img.height);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas-2d-unavailable');
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, 0, 0);
  return canvas;
}

export function createSkinTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Descarga la skin oficial por nombre (fetch → blob: usable en ZIP y canvas). */
export async function loadSkinFromName(name: string): Promise<SkinAsset> {
  const res = await fetch(MINOTAR + encodeURIComponent(name));
  if (!res.ok) throw new Error('skin-not-found');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const img = await loadImage(url);
  return buildAsset(name, img, blob, url);
}

export async function loadSkinFromFile(file: File): Promise<SkinAsset> {
  const url = URL.createObjectURL(file);
  const img = await loadImage(url);
  const base = file.name.replace(/\.png$/i, '') || 'skin';
  return buildAsset(base, img, file, url);
}

function buildAsset(name: string, img: HTMLImageElement, blob: Blob, url: string): SkinAsset {
  const canvas = normalizeSkinCanvas(img);
  return {
    id: `${name}-${Date.now()}`,
    name,
    url,
    texture: createSkinTexture(canvas),
    blob,
    width: img.width,
    height: img.height,
  };
}