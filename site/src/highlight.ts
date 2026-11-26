// A small TypeScript highlighter for the site's code blocks.
const KEYWORDS = new Set('import export from const let var function return async await new if else for of in while type interface extends class default as true false null undefined void typeof'.split(' '));

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function highlight(src: string): string {
  const re = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`)|(\b\d+(?:\.\d+)?(?:e-?\d+)?\b)|([A-Za-z_$][\w$]*)(\s*\()?|([{}()[\];,.:=+\-*/<>!?&|]+)/g;
  let out = '';
  let last = 0;
  for (let m: RegExpExecArray | null; (m = re.exec(src)); ) {
    out += esc(src.slice(last, m.index));
    last = re.lastIndex;
    const [all, comment, str, num, word, call, punct] = m;
    if (comment) out += `<span class="tk-c">${esc(comment)}</span>`;
    else if (str) out += `<span class="tk-s">${esc(str)}</span>`;
    else if (num) out += `<span class="tk-n">${num}</span>`;
    else if (word) {
      if (KEYWORDS.has(word)) out += `<span class="tk-k">${word}</span>`;
      else if (call) out += `<span class="tk-f">${word}</span>`;
      else if (/^[A-Z]/.test(word)) out += `<span class="tk-t">${word}</span>`;
      else out += esc(word);
      if (call) out += esc(call);
    } else if (punct) out += `<span class="tk-p">${esc(punct)}</span>`;
    else out += esc(all);
  }
  return out + esc(src.slice(last));
}

/** Highlight every <pre class="code" data-lang="ts"> on the page. */
export function highlightAll(root: ParentNode = document) {
  root.querySelectorAll<HTMLElement>('pre.code[data-lang="ts"]').forEach((el) => {
    el.innerHTML = highlight(el.textContent ?? '');
  });
}
