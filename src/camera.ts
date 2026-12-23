import { decode, type Found } from './decoder';

/** ライトとピント合わせは標準の型定義にまだ含まれていない */
function capabilitiesOf(track: MediaStreamTrack | undefined): { torch?: boolean; focusMode?: string[] } {
  return (track?.getCapabilities?.() ?? {}) as object;
}

export interface Rect { x: number; y: number; width: number; height: number }

/**
 * 画面上の読み取り枠を、カメラ映像の座標に直す。
 * 映像は object-fit: cover で表示しているので、はみ出した分を考慮する。
 */
export function frameToVideo(
  view: { width: number; height: number },
  frame: Rect,
  video: { width: number; height: number },
): Rect {
  const scale = Math.max(view.width / video.width, view.height / video.height);
  const offsetX = (video.width - view.width / scale) / 2;
  const offsetY = (video.height - view.height / scale) / 2;
  const x = Math.max(0, Math.round(offsetX + frame.x / scale));
  const y = Math.max(0, Math.round(offsetY + frame.y / scale));
  return {
    x,
    y,
    width: Math.min(video.width - x, Math.round(frame.width / scale)),
    height: Math.min(video.height - y, Math.round(frame.height / scale)),
  };
}

export class Camera {
  private stream: MediaStream | null = null;
  private canvas = document.createElement('canvas');
  /** 停止や再開のたびに変わる番号。古い処理の結果を捨てるために使う */
  private session = 0;

  constructor(
    private video: HTMLVideoElement,
    private frame: HTMLElement,
    private onFrame: (found: Found[]) => void,
    private onError: (error: unknown) => void,
  ) {}

  get running(): boolean {
    return this.stream !== null;
  }

  async start(): Promise<void> {
    this.stop();
    const session = this.session;
    if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('no camera API', 'NotSupportedError');
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    });
    if (session !== this.session) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    this.stream = stream;
    const track = stream.getVideoTracks()[0]!;
    track.addEventListener('ended', () => {
      if (session !== this.session) return;
      this.stop();
      this.onError(new DOMException('camera ended', 'NotReadableError'));
    });
    if (capabilitiesOf(track).focusMode?.includes('continuous')) {
      void track
        .applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] })
        .catch(() => undefined);
    }
    this.video.srcObject = stream;
    await this.video.play();
    void this.loop(session);
  }

  stop(): void {
    this.session++;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
  }

  get hasTorch(): boolean {
    return capabilitiesOf(this.stream?.getVideoTracks()[0]).torch === true;
  }

  async setTorch(on: boolean): Promise<void> {
    await this.stream
      ?.getVideoTracks()[0]
      ?.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] });
  }

  private async loop(session: number): Promise<void> {
    try {
      while (session === this.session) {
        const image = this.capture();
        if (image) {
          const found = await decode(image, 'camera');
          if (session !== this.session) return;
          this.onFrame(found);
        }
        // 画面操作が重くならないよう、1回ごとに少し休む
        await new Promise((resolve) => setTimeout(resolve, 40));
      }
    } catch (error) {
      if (session !== this.session) return;
      this.stop();
      this.onError(error);
    }
  }

  private capture(): ImageData | null {
    const { videoWidth, videoHeight } = this.video;
    if (!videoWidth || this.video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return null;
    const view = this.video.getBoundingClientRect();
    const frame = this.frame.getBoundingClientRect();
    const area = frameToVideo(
      view,
      { x: frame.x - view.x, y: frame.y - view.y, width: frame.width, height: frame.height },
      { width: videoWidth, height: videoHeight },
    );
    if (area.width < 1 || area.height < 1) return null;
    this.canvas.width = area.width;
    this.canvas.height = area.height;
    const ctx = this.canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(this.video, area.x, area.y, area.width, area.height, 0, 0, area.width, area.height);
    return ctx.getImageData(0, 0, area.width, area.height);
  }
}
