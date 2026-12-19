import React from 'react';

const URL_TOKEN_REGEX =
  /((?:https?:\/\/|www\.)[^\s<]+|(?:[a-zA-Z0-9-]+\.)+(?:com|org|net|io|app|dev|in|co|edu|gov|me|ai|tv|gg|info|biz|xyz)(?:\/[^\s<]*)?)/gi;

const TRAILING_PUNCT_REGEX = /[.,!?;:)\]}"']+$/;

export function sanitizeExternalHref(rawToken: string): string | null {
  if (!rawToken || typeof rawToken !== 'string') return null;
  const trimmed = rawToken.trim();
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

export function renderTextWithLinks(
  text: string,
  linkClassName = 'underline underline-offset-2 text-sky-300 hover:text-sky-200 break-all'
): React.ReactNode {
  if (!text) return null;
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  URL_TOKEN_REGEX.lastIndex = 0;

  while ((match = URL_TOKEN_REGEX.exec(text)) !== null) {
    const matchIndex = match.index;
    const rawMatched = match[0];

    // Skip if preceded by '@' (email) or word/slash inside an unexpected token
    const prevChar = matchIndex > 0 ? text[matchIndex - 1] : '';
    if (prevChar === '@') {
      continue;
    }

    if (matchIndex > lastIndex) {
      nodes.push(text.slice(lastIndex, matchIndex));
    }

    let urlPart = rawMatched;
    let trailing = '';
    const punctMatch = urlPart.match(TRAILING_PUNCT_REGEX);
    if (punctMatch) {
      // Keep balanced ')' if URL itself contains '('
      const candidateTrailing = punctMatch[0];
      if (candidateTrailing === ')' && urlPart.includes('(')) {
        const openCount = (urlPart.match(/\(/g) || []).length;
        const closeCount = (urlPart.match(/\)/g) || []).length;
        if (openCount >= closeCount) {
          trailing = '';
        } else {
          trailing = candidateTrailing;
          urlPart = urlPart.slice(0, -trailing.length);
        }
      } else {
        trailing = candidateTrailing;
        urlPart = urlPart.slice(0, -trailing.length);
      }
    }

    const safeHref = sanitizeExternalHref(urlPart);
    if (safeHref) {
      nodes.push(
        <a
          key={`link_${matchIndex}_${urlPart}`}
          href={safeHref}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className={linkClassName}
        >
          {urlPart}
        </a>
      );
      if (trailing) {
        nodes.push(trailing);
      }
    } else {
      nodes.push(rawMatched);
    }

    lastIndex = matchIndex + rawMatched.length;
  }

  if (lastIndex === 0) return text;
  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}
