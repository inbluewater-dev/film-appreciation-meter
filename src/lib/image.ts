// 활동지 사진 준비 — 크기를 줄이고, 이름 칸이 있는 위쪽을 검게 가린 뒤에만 AI로 보낸다.
import type { ImagePart } from './ai/core';

const MAX_SIDE = 1600;

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`사진을 열지 못했습니다: ${file.name}. JPG나 PNG로 다시 저장해 주세요.`));
    };
    img.src = url;
  });
}

/** 줄이고 위쪽 maskTopPercent%를 가린 JPEG(data URL) */
export async function prepareImage(file: File, maskTopPercent: number): Promise<string> {
  const img = await loadImage(file);
  const k = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * k));
  const h = Math.max(1, Math.round(img.naturalHeight * k));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (!g) throw new Error('이 브라우저에서는 사진을 처리할 수 없습니다.');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, w, h);
  g.drawImage(img, 0, 0, w, h);
  g.fillStyle = '#111';
  g.fillRect(0, 0, w, Math.round((h * Math.max(0, Math.min(60, maskTopPercent))) / 100));
  return c.toDataURL('image/jpeg', 0.85);
}

export const toPart = (dataUrl: string): ImagePart => ({ mimeType: 'image/jpeg', data: dataUrl.slice(dataUrl.indexOf(',') + 1) });
