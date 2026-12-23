import { decode, type Found } from './decoder';

/** 長い辺の大きさ。小さい画像で読めなければ大きい画像で試す */
const SIZES = [1600, 3200];

export async function readPhoto(file: Blob): Promise<Found[]> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const longest = Math.max(img.naturalWidth, img.naturalHeight);
    for (const size of SIZES) {
      const scale = Math.min(1, size / longest);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext('2d')!;
      // 透明な画像が黒く塗られないよう、先に白で塗る
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const found = await decode(ctx.getImageData(0, 0, canvas.width, canvas.height), 'photo');
      if (found.length > 0 || scale === 1) return found;
    }
    return [];
  } finally {
    URL.revokeObjectURL(url);
  }
}
