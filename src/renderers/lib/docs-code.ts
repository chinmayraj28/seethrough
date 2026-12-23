import hljs from 'highlight.js/lib/common';
import '../code.css';

/** Colours the code blocks of a cleaned page. */
export function paint(root: ParentNode, fallback = ''): void {
  for (const c of root.querySelectorAll('pre code')) {
    const said = /language-([\w+#-]+)/.exec(c.className)?.[1]?.toLowerCase() ?? fallback;
    colour(c, said);
  }
}
export function colour(el: Element, lang: string): void {
  const text = el.textContent ?? '';
  if (!lang || text.length > 200_000 || !hljs.getLanguage(lang)) return;
  // highlight.js escapes its input, so this only contains its own spans.
  el.innerHTML = hljs.highlight(text, { language: lang, ignoreIllegals: true }).value;
}
