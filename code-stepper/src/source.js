const KEYWORDS = new Set((
  'let const var function return if else for while break continue true false null undefined new class ' +
  'public static private protected final void int double boolean bool float auto char long String string ' +
  'import using namespace def elif in and or not True False None print range raise pass'
).split(' '))

// Color the source without interpreting it. The editor and trace display the same text.
const TOKEN = /(?:\/\/.*|\/\*.*?(?:\*\/|$)|#.*)|(?:"(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|`(?:[^`\\]|\\.)*`?)|(?:\b\d[\d.]*\b)|(?:[A-Za-z_$][\w$]*)|(?:[+*%=<>!&|^~/-]+)/g

export function colorLine(line, language) {
  const tokens = []
  let end = 0
  // Floor division and preprocessor directives use different syntax.
  const pattern = language === 'Python'
    ? /#.*|"(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|\b\d[\d.]*\b|[A-Za-z_$][\w$]*|[+*%=<>!&|^~/-]+/g
    : TOKEN
  for (const match of line.matchAll(pattern)) {
    const value = match[0]
    const start = match.index
    if (start > end) tokens.push({ text: line.slice(end, start) })
    end = start + value.length
    let kind
    if (value.startsWith('#')) kind = language === 'C++' ? 'keyword' : 'comment'
    else if (language !== 'Python' && (value.startsWith('//') || value.startsWith('/*'))) kind = 'comment'
    else if (/^["'`]/.test(value)) kind = 'string'
    else if (/^\d/.test(value)) kind = 'number'
    else if (KEYWORDS.has(value)) kind = 'keyword'
    else if (/^\s*\(/.test(line.slice(end)) && /^[A-Za-z_$]/.test(value)) kind = 'function'
    else if (/^[+*%=<>!&|^~/-]/.test(value)) kind = 'operator'
    tokens.push({ text: value, kind })
  }
  if (end < line.length) tokens.push({ text: line.slice(end) })
  return tokens
}
