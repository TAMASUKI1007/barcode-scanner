export interface Help {
  title: string;
  sections: { heading?: string; steps?: string[]; text?: string }[];
}

/** カメラを使えない理由に合わせた案内 */
export function cameraHelp(error: unknown): Help {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return {
      title: 'カメラの使用を許可してください',
      sections: [
        {
          heading: 'iPhone（Safari）',
          steps: [
            'アドレス欄の横にあるページメニューのボタンを押す',
            '「…」から「Webサイトの設定」を開き、「カメラ」を「許可」にする',
            'ページを読み込み直して「スキャン開始」を押す',
          ],
        },
        { text: '変わらないときは、iPhoneの「設定」→「アプリ」→「Safari」→「カメラ」を「許可」か「確認」にしてください。' },
        {
          heading: 'Android（Chrome）',
          steps: [
            'アドレス欄の左にあるマークを押す',
            '「権限」を開き、「カメラ」を許可する',
            'ページを読み込み直して「スキャン開始」を押す',
          ],
        },
        { text: '変わらないときは、Androidの「設定」→「アプリ」→「Chrome」→「権限」→「カメラ」を許可してください。' },
        { text: '許可しなくても、「番号を入力」と「写真から読む」は使えます。' },
      ],
    };
  }
  if (name === 'NotSupportedError') {
    return {
      title: 'この画面ではカメラを使えません',
      sections: [{ text: 'LINEなどのアプリの中で開いているときは、SafariかChromeで開き直してください。' }],
    };
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return {
      title: 'カメラが見つかりません',
      sections: [{ text: 'この端末では「番号を入力」か「写真から読む」を使ってください。' }],
    };
  }
  if (name === 'NotReadableError' || name === 'AbortError') {
    return {
      title: 'カメラを起動できませんでした',
      sections: [{ text: 'ほかのアプリがカメラを使っていないか確認して、もう一度「スキャン開始」を押してください。' }],
    };
  }
  return {
    title: '読み取りを始められませんでした',
    sections: [{ text: '通信状態を確認し、ページを読み込み直してから、もう一度「スキャン開始」を押してください。' }],
  };
}
