/**
 * Pine 源码的轻量语法高亮与复制。
 *
 * 不引入高亮库：Pine 的常用 token 就这几类，按正则切分已经够用，也不会把
 * 一份新依赖带进插件包。
 *
 * @module dsh-invest-indicator/client/picker/code
 */

import { useState, type ReactElement, type ReactNode } from 'react';

const KEYWORDS = new Set([
  'indicator', 'strategy', 'library', 'import', 'export', 'var', 'varip',
  'if', 'else', 'for', 'to', 'by', 'while', 'switch', 'and', 'or', 'not',
  'true', 'false', 'na', 'plot', 'plotshape', 'plotchar', 'plotarrow',
  'hline', 'fill', 'bgcolor', 'barcolor', 'alertcondition', 'input',
  'ta', 'math', 'request', 'str', 'array', 'matrix', 'map', 'table',
  'color', 'timeframe', 'syminfo', 'time', 'open', 'high', 'low', 'close',
  'volume', 'bar_index', 'last_bar_index', 'long', 'short', 'strategy',
]);

const TOKEN = /(\/\/[^\n]*|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*\b)/g;

/** 把源码切成 span。 */
export function highlightPine(source: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let index = 0;
  for (const match of source.matchAll(TOKEN)) {
    const at = match.index ?? 0;
    if (at > last) out.push(source.slice(last, at));
    const token = match[0];
    let className: string | undefined;
    if (token.startsWith('//')) className = 'tok-comment';
    else if (token.startsWith('"') || token.startsWith("'")) className = 'tok-string';
    else if (/^\d/.test(token)) className = 'tok-number';
    else if (KEYWORDS.has(token)) className = 'tok-keyword';
    out.push(className === undefined
      ? token
      : <span key={`t${index}`} className={className}>{token}</span>);
    last = at + token.length;
    index += 1;
  }
  if (last < source.length) out.push(source.slice(last));
  return out;
}

/** 带复制按钮的源码块。 */
export function PineCode({ source, copyLabel, copiedLabel }: {
  source: string;
  copyLabel: string;
  copiedLabel: string;
}): ReactElement {
  const [copied, setCopied] = useState(false);
  const copy = (): void => {
    void (async () => {
      try {
        await navigator.clipboard.writeText(source);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      } catch {
        // 剪贴板不可用时保持原文可选中。
      }
    })();
  };
  return (
    <div className="dsh-invest-indicator-pine">
      <button type="button" className="dsh-invest-indicator-copy" onClick={copy}>
        {copied ? copiedLabel : copyLabel}
      </button>
      <pre><code>{highlightPine(source)}</code></pre>
    </div>
  );
}
