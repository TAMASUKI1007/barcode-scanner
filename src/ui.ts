export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
export const dialog = (id: string) => $<HTMLDialogElement>(id);
export const field = <T extends HTMLElement>(form: HTMLFormElement, name: string) =>
  form.elements.namedItem(name) as unknown as T;

export const dateFormat = new Intl.DateTimeFormat('ja-JP', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});
export const yen = (amount: number) => `${amount.toLocaleString('ja-JP')}円`;

let toastTimer = 0;
export function toast(message: string, keep = false): void {
  const box = $('toast');
  box.textContent = message;
  box.hidden = false;
  clearTimeout(toastTimer);
  if (!keep) toastTimer = window.setTimeout(() => { box.hidden = true; }, Math.max(2500, message.length * 100));
}

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

export function button(className: string, text: string, label: string, onClick: () => void): HTMLButtonElement {
  const node = el('button', className, text);
  node.type = 'button';
  node.setAttribute('aria-label', label);
  node.addEventListener('click', onClick);
  return node;
}
