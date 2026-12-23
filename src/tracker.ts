/** 枠から外れたとみなすまでの時間と、その間に必要な読み取り回数 */
const GONE_MS = 1000;
const GONE_FRAMES = 3;
/** 1回目の読み取りが有効な時間 */
const STREAK_MS = 1000;

/**
 * カメラの連続読み取りから「確定」を決める。
 * - 同じ値が2回続けて読めたら確定
 * - 確定したコードは、枠から外れるまで再び確定しない
 */
export class ScanTracker {
  private candidate: { code: string; at: number } | null = null;
  private held = new Map<string, { lastSeen: number; missed: number }>();

  /**
   * @param visible 今の画像で読めたコード（中心に近い順）
   * @returns 確定したコード。なければ null
   */
  update(visible: string[], now: number): string | null {
    for (const [code, state] of this.held) {
      if (visible.includes(code)) {
        state.lastSeen = now;
        state.missed = 0;
      } else if (++state.missed >= GONE_FRAMES && now - state.lastSeen >= GONE_MS) {
        this.held.delete(code);
      }
    }

    const nearest = visible[0];
    if (nearest === undefined) return null;
    if (this.held.has(nearest)) {
      this.candidate = null;
      return null;
    }
    if (this.candidate?.code === nearest && now - this.candidate.at <= STREAK_MS) {
      this.candidate = null;
      this.held.set(nearest, { lastSeen: now, missed: 0 });
      return nearest;
    }
    this.candidate = { code: nearest, at: now };
    return null;
  }

  /** 画面を離れて戻ったとき、置いたままのコードを数え直さないようにする */
  resume(now: number): void {
    this.candidate = null;
    for (const state of this.held.values()) {
      state.lastSeen = now;
      state.missed = 0;
    }
  }
}
