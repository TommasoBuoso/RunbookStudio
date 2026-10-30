import type { Page } from '@playwright/test';

// file:// media taints Canvas in Edge. Decode the same exported bytes through an origin-local Blob.
export async function videoPixels(page: Page, bytes: Uint8Array, width: number, height: number, time: number) {
  const decoder = await page.context().newPage();
  try { return await decoder.evaluate(async ({ bytes, width, height, time }) => {
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'video/mp4' }));
    const video = document.createElement('video'); video.muted = true;
    document.body.append(video);
    try {
      const loaded = new Promise<void>((accept, reject) => {
        video.onloadeddata = () => accept(); video.onerror = () => reject(new Error('Exported MP4 cannot decode'));
      });
      video.src = url; await loaded;
      const sought = new Promise<void>(accept => { video.onseeked = () => accept(); });
      video.currentTime = time; await sought;
      await video.play();
      await new Promise<void>(accept => video.requestVideoFrameCallback(() => accept()));
      video.pause();
      const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
      const context = canvas.getContext('2d')!; context.drawImage(video, 0, 0, width, height);
      return [...context.getImageData(0, 0, width, height).data];
    } finally { video.removeAttribute('src'); video.load(); video.remove(); URL.revokeObjectURL(url); }
  }, { bytes: [...bytes], width, height, time });
  } finally { await decoder.close(); }
}
