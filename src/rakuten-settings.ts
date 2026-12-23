import { searchRakuten, type RakutenKeys } from './lookup';
import { $, dialog, field, toast } from './ui';

const STORAGE_KEY = 'rakuten-keys';

/** キーは公開リポジトリに入れず、この端末にだけ置く */
export function loadRakutenKeys(): RakutenKeys | null {
  const saved = localStorage.getItem(STORAGE_KEY);
  return saved ? (JSON.parse(saved) as RakutenKeys) : null;
}

export function setUpRakuten(): void {
  const form = $<HTMLFormElement>('rakuten-form');
  const input = (name: keyof RakutenKeys) => field<HTMLInputElement>(form, name);
  const error = $('rakuten-error');
  const showState = () => {
    const ready = loadRakutenKeys() !== null;
    $('rakuten-state').textContent = ready ? '楽天のキーは設定済みです。' : '楽天のキーは未設定です。';
    $('rakuten-remove').hidden = !ready;
  };
  showState();

  $('open-rakuten').addEventListener('click', () => {
    const keys = loadRakutenKeys();
    input('applicationId').value = keys?.applicationId ?? '';
    input('accessKey').value = keys?.accessKey ?? '';
    error.textContent = '';
    dialog('rakuten-dialog').showModal();
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const keys = { applicationId: input('applicationId').value.trim(), accessKey: input('accessKey').value.trim() };
    if (!keys.applicationId || !keys.accessKey) {
      error.textContent = '2つとも入力してください。';
      return;
    }
    error.textContent = '確かめています…';
    try {
      await searchRakuten('4900000000016', keys);
    } catch (reason) {
      console.warn(reason);
      error.textContent = `楽天につながりませんでした（${reason instanceof Error ? reason.message : '不明'}）。2つのキーと、アプリの許可サイトを確認してください。`;
      return;
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(keys));
    showState();
    dialog('rakuten-dialog').close();
    toast('楽天のキーを保存しました。');
  });

  $('rakuten-remove').addEventListener('click', () => {
    localStorage.removeItem(STORAGE_KEY);
    showState();
    dialog('rakuten-dialog').close();
    toast('楽天のキーを消しました。');
  });
}
