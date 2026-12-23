import { h } from '../../core/dom';
import { css, strip, tidy, type Kept, type Resolve } from './docs-page';

/** How a missing picture looks. Shadow roots do not see the app's styles. */
export const GONE = '.gone{display:inline-block;padding:2px 8px;border:1px dashed #b7c3c6;color:#4a5f6b;font-size:13px}';
const BASE = `:host{display:block}
.o{color-scheme:light;background:#fff;max-width:46rem;margin:32px auto;box-shadow:0 1px 3px rgb(13 31 42 / .18)}
.b{color:#14181b;padding:56px 64px;font:17px/1.6 Georgia,"Times New Roman",serif;overflow-wrap:anywhere;position:relative;contain:paint}
.b img,.b svg{max-width:100%;height:auto}.b a{color:#174fa5}.b table{max-width:100%}.b pre{white-space:pre-wrap}
${GONE}
@media (max-width:760px){.o{margin:0;box-shadow:none}.b{padding:24px 20px}}`;

/** Book markup is written as XHTML, where "<a id='x'/>" is complete. HTML would leave it open. */
export const closeTags = (s: string) => s.replace(/<(?!(?:area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr|image|use|path|rect|circle|ellipse|line|polygon|polyline|stop)\b)([a-zA-Z][\w:-]*)\b((?:[^<>"']|"[^"]*"|'[^']*')*)\/>/g, '<$1$2></$1>');

/**
 * Shows a chapter with the book's own styles. The markup goes through clean();
 * the styles live in a shadow root, so they cannot touch the app around it.
 */
export function chapter(html: string, resolve: Resolve, onLink: (ref: string) => void, extra = ''): { node: HTMLElement; kept: Kept } {
  const { doc, kept } = strip(closeTags(html), resolve);
  const styles = [...doc.querySelectorAll('style')].map((s) => s.textContent ?? '').join('\n') + extra;
  const page = h('div', { class: `b ${doc.body.className}`, lang: doc.documentElement.lang || undefined, dir: doc.documentElement.dir || doc.body.dir || undefined });
  page.append(tidy(doc, true));
  for (const i of page.querySelectorAll('img:not([src])')) i.replaceWith(h('span', { class: 'gone' }, i.getAttribute('alt') || 'Picture not in this file'));
  for (const a of page.querySelectorAll<HTMLElement>('[data-to], [data-in]')) {
    const to = (a.dataset.to ?? a.dataset.in)!;
    a.removeAttribute('href');
    if (/^[a-z][\w+.-]*:/i.test(to)) { a.title = to; a.style.textDecoration = 'underline'; continue; }
    a.setAttribute('role', 'link');
    a.tabIndex = 0;
    a.style.cssText = 'cursor:pointer;text-decoration:underline;color:#174fa5';
    a.removeAttribute('title');
    a.addEventListener('click', (e) => { e.preventDefault(); onLink(to); });
    a.addEventListener('keydown', (e) => { if (e.key === 'Enter') onLink(to); });
  }
  const node = h('div');
  const root = node.attachShadow({ mode: 'open' });
  const base = new CSSStyleSheet(), own = new CSSStyleSheet();
  base.replaceSync(BASE);
  own.replaceSync(css(styles, resolve, kept));
  own.disabled = false;
  scope(own.cssRules);
  root.adoptedStyleSheets = [base, own];
  root.append(h('div', { class: 'o' }, page));
  return { node, kept };
}

/** There is no html or body element in here, so point those rules at the page. */
function scope(rules: CSSRuleList): void {
  for (const r of rules) {
    if (r instanceof CSSStyleRule) {
      if (/\b(html|body)\b|:root/i.test(r.selectorText)) r.selectorText = r.selectorText.replace(/(^|[\s,>+~(])(?:html|:root)\s*>?\s*(?=body\b)/gi, '$1').replace(/(^|[\s,>+~(])(html|body|:root)(?![\w-])/gi, '$1.b');
      // A page may not be pinned over the controls or hidden from view.
      if (r.style.position === 'fixed') r.style.position = 'absolute';
    } else if ('cssRules' in r) scope((r as CSSGroupingRule).cssRules);
  }
}
