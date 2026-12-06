import { tokenizer } from 'acorn'

const notes = {
  let: 'Declares a block-scoped variable that can be reassigned.',
  const: 'Declares a binding that cannot be reassigned.',
  final: 'Prevents reassignment of a variable or parameter.',
  var: 'Declares a variable. Its type or scope depends on the language.',
  auto: 'Lets C++ infer the type from the initializer.',
  function: 'Introduces a function definition.',
  def: 'Defines a Python function.',
  class: 'Introduces a type that groups fields and methods.',
  if: 'Checks a condition before choosing whether to run a block.',
  elif: 'Checks another condition if earlier conditions were false.',
  else: 'Runs this branch when the preceding condition is false.',
  while: 'Repeats the body while its condition is true.',
  for: 'Starts a loop that walks through values or repeats a set of operations.',
  return: 'Ends the function and hands its result back to the caller.',
  break: 'Leaves the nearest loop immediately.',
  continue: 'Skips the rest of the current iteration.',
  pass: 'Provides an empty Python statement.',
  int: 'Specifies an integer type in Java and C++.',
  double: 'Specifies a floating-point number type.',
  boolean: 'Specifies a true-or-false value in Java.',
  bool: 'Specifies a true-or-false value in C++.',
  void: 'Specifies that the function does not return a value.',
  String: 'Names Java’s string type.',
  string: 'Names a C++ string type.',
  static: 'Declares a member with class-level scope in Java or static storage or linkage in C++, depending on context.',
  public: 'Makes a Java class or member publicly accessible.',
  private: 'Restricts access to a class member.',
  protected: 'Grants restricted access based on the class hierarchy.',
  new: 'Creates a new object or array.',
  this: 'Refers to the current instance.',
  import: 'Makes names from another package or module available in the source.',
  using: 'Introduces names from another C++ scope for use here.',
  namespace: 'Names a scope that groups C++ declarations.',
  '#include': 'Includes declarations from the named C++ header.',
  '=': 'Assigns the value on the right to the target on the left.',
  '+': 'Adds numeric values or combines compatible sequences or strings.',
  '-': 'Subtracts two values or negates one value.',
  '*': 'Multiplies values. In Python it can also repeat a sequence.',
  '%': 'Computes a remainder or modulo result.',
  '**': 'Raises a number to a power.',
  '//': 'Divides and rounds the result down.',
  '==': 'Checks equality.',
  '!=': 'Checks inequality.',
  '===': 'Checks equality without converting the operands’ types.',
  '!==': 'Checks inequality without converting the operands’ types.',
  '<': 'Compares values or opens a type argument or header name.',
  '>': 'Compares values or closes a type argument or header name.',
  '<=': 'Checks whether the left value is less than or equal to the right value.',
  '>=': 'Checks whether the left value is greater than or equal to the right value.',
  and: 'Checks the right side only when the left side is true.',
  or: 'Checks the right side only when the left side is false.',
  not: 'Reverses the truth of the following expression.',
  '&&': 'Checks the right side only when the left side is true.',
  '||': 'Checks the right side only when the left side is false.',
  '??': 'Uses the right side when the left side is null or undefined.',
  '!': 'Reverses the truth of the following expression.',
  '^': 'Computes bitwise exclusive OR.',
  '|': 'Computes bitwise OR.',
  '&': 'Computes bitwise AND or marks a C++ reference in a declaration.',
  '~': 'Inverts the bits of the operand.',
  '++': 'Increases the target by one. The position determines which value the expression returns.',
  '--': 'Decreases the target by one. The position determines which value the expression returns.',
  '<<': 'Shifts bits left, or sends a value to a C++ output stream.',
  '>>': 'Shifts bits right.',
  '>>>': 'Shifts bits right and fills the new leading bits with zero.',
  '=>': 'Separates arrow-function parameters from the body.',
  '(': 'Opens an argument list, parameter list, or expression group.',
  ')': 'Closes an argument list, parameter list, or expression group.',
  '[': 'Opens an index, array type, or collection literal.',
  ']': 'Closes an index, array type, or collection literal.',
  '{': 'Opens a block, object, or collection initializer.',
  '}': 'Closes a block, object, or collection initializer.',
  '.': 'Accesses a member of the value on the left.',
  '::': 'Looks up a C++ name in the scope on the left.',
  ',': 'Separates items, parameters, or expressions.',
  ';': 'Ends a statement or separates parts of a loop header.',
  ':': 'Starts a Python block or separates parts of a declaration or expression.',
  '?': 'Begins the two possible results of a conditional expression.',
  in: 'Iterates over a collection in a Python loop or tests membership in an expression.',
  is: 'Tests whether two Python references point to the same object.',
}

const TOKEN = /\r\n|[\r\n]|[^\S\r\n]+|\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\r\n]*|#[^\r\n]*|"(?:[^"\\\r\n]|\\.)*"?|'(?:[^'\\\r\n]|\\.)*'?|\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?[dD]?|[A-Za-z_$][\w$]*|(?:>>>=|===|!==|>>>|<<=|>>=|\*\*=|\/\/=|\*\*|\/\/|::|=>|\?\?|&&|\|\||\+\+|--|<<|>>|[+=<>!%*\/^&|-]=)|[^\s]/gy
const PY_TOKEN = new RegExp(TOKEN.source.replace('|\\/\\*[\\s\\S]*?(?:\\*\\/|$)|\\/\\/[^\\r\\n]*', ''), 'gy')
const CPP_TOKEN = new RegExp(TOKEN.source.replace('#[^\\r\\n]*', '#[ \\t]*[A-Za-z_]\\w*'), 'gy')
const identifier = /^[A-Za-z_$][\w$]*$/
const builtins = {
  javascript: {
    console: 'Provides the standard console object.',
    log: 'On console, prints its arguments to the output.',
    Math: 'Groups common numeric functions and constants.',
  },
  java: {
    System: 'Names the Java class that provides standard output.',
    out: 'Refers to the standard output stream on System.',
    println: 'Writes a value and ends the output line.',
    print: 'Writes a value without ending the output line.',
    ArrayList: 'Names a list that can grow or shrink.',
    Integer: 'Names the wrapper type for Java integers.',
  },
  python: {
    print: 'Normally writes its arguments to the output.',
    range: 'Normally creates a sequence of integers without storing every item.',
    len: 'Normally returns the number of items or characters in a value.',
    list: 'Names Python’s mutable sequence type.',
    append: 'On a list, adds one item at the end.',
    pop: 'On a list, removes and returns an item.',
  },
  cpp: {
    std: 'Names the namespace used by the C++ standard library.',
    cout: 'Names the standard output stream.',
    endl: 'Ends the current output line and flushes the stream.',
    vector: 'Names a collection that can grow or shrink.',
    push_back: 'On a vector, adds an element at the end.',
    pop_back: 'On a vector, removes the last element.',
  },
}

function lexicalTokens(code, language) {
  if (language === 'javascript') {
    try {
      const found = []
      const scanner = tokenizer(code, {
        ecmaVersion: 2022,
        onComment: (_block, _text, start, end) => found.push({ start, end, kind: 'comment' }),
      })
      for (const token of scanner) {
        const type = token.type.label
        found.push({ start: token.start, end: token.end,
          kind: ['string', 'template', 'num', 'regexp', 'bigint'].includes(type) ? 'literal' : undefined })
      }
      return found.sort((a, b) => a.start - b.start)
    } catch { /* Keep source inspection available for incomplete drafts. */ }
  }
  const pattern = language === 'python' ? PY_TOKEN : language === 'cpp' ? CPP_TOKEN : TOKEN
  return Array.from(code.matchAll(pattern), (match) => {
    const text = match[0]
    const kind = /^\s+$/.test(text) ? 'space' : (language !== 'python' && /^\/[/\*]/.test(text)) ||
      (language !== 'cpp' && text.startsWith('#')) ? 'comment' : /^["'\d]/.test(text) ? 'literal' : undefined
    return { start: match.index, end: match.index + text.length, kind }
  }).filter((token) => token.kind !== 'space')
}

export function explainSource(code, language) {
  const lines = code.split(/\r\n|[\r\n]/).map((text) => ({ text, tokens: [] }))
  const offsets = [0]
  for (const match of code.matchAll(/\r\n|[\r\n]/g)) offsets.push(match.index + match[0].length)
  const tokens = lexicalTokens(code, language)
  let line = 0
  tokens.forEach((token, index) => {
    while (offsets[line + 1] <= token.start) line++
    const text = code.slice(token.start, token.end)
    const previous = tokens[index - 1]
    const next = tokens[index + 1]
    const before = previous && code.slice(previous.start, previous.end)
    const after = next && code.slice(next.start, next.end)
    let kind = token.kind
    let meaning
    if (kind === 'comment') meaning = 'A note for readers. The program does not execute this text.'
    else if (kind === 'literal' || /^(true|false|null|undefined|True|False|None)$/.test(text)) {
      kind = 'literal'
      meaning = /^["'`]/.test(text) ? 'A piece of text written directly in the source.' : 'A value written directly in the source.'
    } else if (text.startsWith('#') && language === 'cpp') {
      kind = 'directive'
      meaning = /^#\s*include$/.test(text) ? notes['#include'] : 'A C++ preprocessor directive.'
    } else if (text === 'int' && language === 'python') {
      kind = 'identifier'
      meaning = 'Names Python’s integer type.'
    } else if (text === 'var' && language === 'java') {
      kind = 'keyword'
      meaning = 'Lets Java infer the local variable’s type from its initializer.'
    } else if (text === 'var' && language === 'javascript') {
      kind = 'keyword'
      meaning = 'Declares a variable scoped to its enclosing function or script.'
    } else if (text === '/') {
      kind = 'operator'
      meaning = language === 'java' || language === 'cpp' ? 'Divides two values. Integer operands discard the fractional part.'
        : 'Divides the left value by the right value.'
    } else if (Object.hasOwn(notes, text)) {
      kind = identifier.test(text) ? 'keyword' : 'symbol'
      meaning = notes[text]
    } else if (/^(?:\*\*|\/\/|<<|>>|[+*\/%^&|<>-])=$/.test(text)) {
      kind = 'operator'
      meaning = 'Applies the operation to the current value and assigns the result back to the same target.'
    } else if (identifier.test(text)) {
      kind = 'identifier'
      if (['function', 'def', 'class'].includes(before)) meaning = `Names the ${before === 'class' ? 'class' : 'function'} being defined here.`
      else if (['let', 'const', 'var', 'int', 'double', 'bool', 'boolean', 'auto', 'String'].includes(before)) {
        meaning = `Names the ${after === '(' ? 'function' : 'variable or parameter'} declared here.`
      } else if (Object.hasOwn(builtins[language] ?? {}, text)) {
        meaning = builtins[language][text]
      } else if (before === '.' || before === '::') meaning = 'Names the member being accessed.'
      else if (after === '(') meaning = 'Names the function used at this position.'
      else meaning = 'Names a value or binding used by the surrounding expression.'
    } else {
      kind = 'symbol'
      meaning = 'This symbol is part of the surrounding source syntax.'
    }
    for (let i = line; i < lines.length && offsets[i] < token.end; i++) {
      const start = Math.max(offsets[i], token.start)
      const end = Math.min(offsets[i] + lines[i].text.length, token.end)
      if (start < end) lines[i].tokens.push({ start, end, text: code.slice(start, end), kind, meaning })
    }
  })
  return lines.map((item) => {
    const indent = item.text.match(/^[\t ]*/)[0].length
    const first = item.tokens[0]
    let summary = 'The tokens below explain how this line fits into the surrounding code.'
    if (!first) summary = 'A blank line separates nearby code.'
    else if (first.kind === 'directive' || first.kind === 'comment' || ['if', 'elif', 'else', 'for', 'while', 'return', 'class', 'def', 'function'].includes(first.text)) summary = first.meaning
    else if (item.tokens.some((token) => token.text === '=' || (token.kind === 'operator' && token.text.endsWith('=')))) {
      summary = 'This line stores or updates a value.'
    } else if (first.kind === 'keyword') summary = first.meaning
    return { ...item, summary, indent: language === 'python' ? indent : 0 }
  })
}
