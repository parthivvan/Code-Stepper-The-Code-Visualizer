const TOKEN = /\r\n|\r|\n|[ \t]+|#[^\r\n]*|"(?:[^"\\\r\n]|\\[^\r\n])*"|'(?:[^'\\\r\n]|\\[^\r\n])*'|(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?|[A-Za-z_][\w]*|(?:\*\*|\/\/|<<|>>|[+*\/%<>=!&|^-])=|\*\*|\/\/|<<|>>|[()[\]{},.:;=+*\/%<>!&|^~-]/y
const KEYWORDS = new Set('and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield'.split(' '))
const COMPARE = new Set(['==', '!=', '<', '<=', '>', '>=', 'is', 'is not', 'in', 'not in'])
const RANK = new Map([
  ['or', 1], ['and', 2], ['== != < <= > >= is in', 4], ['|', 5], ['^', 6], ['&', 7],
  ['<< >>', 8], ['+ -', 9], ['* / // %', 10], ['**', 12],
].flatMap(([operators, rank]) => operators.split(' ').map((op) => [op, rank])))
const ASSIGN = new Set(['=', '+=', '-=', '*=', '/=', '//=', '%=', '**=', '&=', '|=', '^=', '<<=', '>>='])

function syntax(token, message) {
  const error = new SyntaxError(message)
  error.loc = token.loc.start
  throw error
}

function tokenize(code) {
  const tokens = []
  const indents = [0], brackets = []
  const matching = { ')': '(', ']': '[', '}': '{' }
  let offset = 0, line = 1, indent = 0, beginning = true, logicalLine = false
  const token = (value, start, end) => ({ value, start, end, loc: { start: { line }, end: { line } } })
  while (offset < code.length) {
    TOKEN.lastIndex = offset
    const value = TOKEN.exec(code)?.[0]
    if (!value) syntax(token('', offset, offset), `Unsupported Python token "${code[offset]}".`)
    const next = token(value, offset, TOKEN.lastIndex)
    offset = TOKEN.lastIndex
    if (/^[\r\n]/.test(value)) {
      if (!brackets.length && logicalLine) { tokens.push({ ...next, value: '<newline>' }); logicalLine = false }
      line++
      indent = 0
      beginning = true
    } else if (/^[ \t]/.test(value)) {
      if (beginning && !brackets.length && value.includes('\t')) syntax(next, 'Indent Python blocks with spaces.')
      if (beginning) indent = value.length
    } else if (!value.startsWith('#')) {
      if (beginning && !brackets.length) {
        if (indent > indents.at(-1)) {
          indents.push(indent)
          tokens.push({ ...next, value: '<indent>' })
        }
        while (indent < indents.at(-1)) {
          indents.pop()
          tokens.push({ ...next, value: '<dedent>' })
        }
        if (indent !== indents.at(-1)) syntax(next, 'Indentation does not match an outer block.')
      }
      if (['(', '[', '{'].includes(value)) brackets.push(next)
      if (Object.hasOwn(matching, value) && brackets.pop()?.value !== matching[value]) syntax(next, `Unmatched "${value}".`)
      tokens.push(next)
      beginning = false
      logicalLine = true
    }
  }
  if (brackets.length) syntax(brackets.at(-1), 'Unclosed bracket in Python source.')
  if (logicalLine) tokens.push(token('<newline>', offset, offset))
  for (let i = 1; i < indents.length; i++) tokens.push(token('<dedent>', offset, offset))
  tokens.push(token('<end>', offset, offset))
  return tokens
}

export function parsePython(code) {
  const tokens = tokenize(code)
  let pos = 0, loopDepth = 0, inFunction = false
  const peek = (ahead = 0) => tokens[pos + ahead]?.value
  const at = (value) => peek() === value
  const take = () => tokens[pos++]
  const accept = (value) => at(value) && take()
  const error = (message) => syntax(tokens[Math.min(pos, tokens.length - 1)], message)
  const expect = (value) => accept(value) || error(`Expected ${value === '<newline>' ? 'end of line' : '"' + value + '"'}, found "${peek()}".`)
  const node = (type, start, fields = {}, end = tokens[pos - 1]) => ({
    type, start: start.start, end: end.end, loc: { start: start.loc.start, end: end.loc.end }, ...fields,
  })

  function identifier() {
    if (!/^[A-Za-z_]\w*$/.test(peek() ?? '') || KEYWORDS.has(peek())) error(`Expected a Python identifier, found "${peek()}".`)
    const start = take()
    return node('Identifier', start, { name: start.value })
  }

  function list(end, read) {
    const items = []
    while (!at(end)) {
      items.push(read())
      if (!accept(',')) break
    }
    expect(end)
    return items
  }

  function atom() {
    const start = tokens[pos]
    let value
    if (accept('(')) {
      const inner = expression()
      expect(')')
      return { ...inner, parenthesized: true, start: start.start, end: tokens[pos - 1].end, loc: { start: start.loc.start, end: tokens[pos - 1].loc.end } }
    }
    if (accept('[')) return node('ArrayExpression', start, { elements: list(']', expression) })
    if (accept('{')) {
      const properties = list('}', () => {
        const key = expression()
        expect(':')
        const value = expression()
        if (key.type !== 'Literal' || typeof key.value !== 'string') syntax(key, 'Dictionary keys must be string literals in this visualizer.')
        return node('Property', key, { key, value, computed: true, kind: 'init' })
      })
      return node('ObjectExpression', start, { properties })
    }
    if (['True', 'False', 'None'].includes(peek())) value = { True: true, False: false, None: null }[take().value]
    else if (/^(?:\d|\.\d)/.test(peek())) value = Number(take().value)
    else if (peek()?.startsWith('"') || peek()?.startsWith("'")) {
      const raw = take().value.slice(1, -1)
      const escapes = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', "'": "'", '"': '"', '\\': '\\' }
      value = raw.replace(/\\(.)/g, (_, char) => Object.hasOwn(escapes, char) ? escapes[char] : '\\' + char)
    } else return identifier()
    return node('Literal', start, { value })
  }

  function unary() {
    const start = tokens[pos]
    if (['not', '+', '-', '~'].includes(peek())) {
      const operator = take().value
      return node('UnaryExpression', start, { operator, argument: expression(operator === 'not' ? 4 : 11) })
    }
    let value = atom()
    for (;;) {
      if (accept('.')) value = node('MemberExpression', start, { object: value, property: identifier(), computed: false })
      else if (accept('[')) {
        const property = expression()
        expect(']')
        value = node('MemberExpression', start, { object: value, property, computed: true })
      } else if (accept('(')) value = node('CallExpression', start, { callee: value, arguments: list(')', expression) })
      else return value
    }
  }

  function expression(min = 1) {
    let left = unary()
    for (;;) {
      const rank = at('not') && peek(1) === 'in' ? 4 : RANK.get(peek())
      if (!rank || rank < min) return left
      let operator = take().value
      if (operator === 'not') { expect('in'); operator = 'not in' }
      else if (operator === 'is' && accept('not')) operator = 'is not'
      const right = expression(operator === '**' ? 11 : rank + 1)
      if (COMPARE.has(operator)) {
        left = left.type === 'PythonCompare' && !left.parenthesized
          ? node('PythonCompare', left, { operands: [...left.operands, right], operators: [...left.operators, operator] })
          : node('PythonCompare', left, { operands: [left, right], operators: [operator] })
      } else {
        left = node(rank <= 2 ? 'LogicalExpression' : 'BinaryExpression', left, { left, right, operator })
      }
    }
  }

  function assignmentTarget(target) {
    if (!['Identifier', 'MemberExpression'].includes(target.type)) syntax(target, 'Expected an assignable Python variable or subscript.')
    if (target.type === 'MemberExpression' && !target.computed) syntax(target, 'Assignment to attributes is unsupported.')
    return target
  }

  function simple() {
    const start = tokens[pos]
    if (accept('pass')) return node('EmptyStatement', start)
    if (accept('return')) {
      if (!inFunction) syntax(start, 'return must be inside a function.')
      return node('ReturnStatement', start, { argument: at('<newline>') || at(';') ? null : expression() })
    }
    if (at('break') || at('continue')) {
      const type = take().value === 'break' ? 'BreakStatement' : 'ContinueStatement'
      if (!loopDepth) syntax(start, 'break and continue must be inside a loop.')
      return node(type, start)
    }
    let value = expression()
    if (at(',')) {
      const targets = [assignmentTarget(value)]
      while (accept(',')) targets.push(assignmentTarget(expression()))
      expect('=')
      const values = [expression()]
      while (accept(',')) values.push(expression())
      value = node('PythonUnpackAssignment', value, { targets, values })
      return node('ExpressionStatement', start, { expression: value })
    }
    if (ASSIGN.has(peek())) {
      const operator = take().value
      value = node('AssignmentExpression', value, { operator, left: assignmentTarget(value), right: expression() })
    }
    return node('ExpressionStatement', start, { expression: value })
  }

  function simpleLine() {
    const body = [simple()]
    while (accept(';') && !at('<newline>')) body.push(simple())
    expect('<newline>')
    return body
  }

  function suite() {
    const start = expect(':')
    if (!accept('<newline>')) {
      const body = simpleLine()
      return node('BlockStatement', body[0], { body }, body.at(-1))
    }
    expect('<indent>')
    const body = []
    while (!at('<dedent>')) body.push(...statement())
    take()
    return node('BlockStatement', start, { body }, body.at(-1))
  }

  function branch(start) {
    const test = expression()
    const consequent = suite()
    const next = accept('elif')
    const alternate = next ? branch(next) : accept('else') ? suite() : null
    return node('IfStatement', start, { test, consequent, alternate }, alternate ?? consequent)
  }

  function loopSuite() {
    loopDepth++
    const body = suite()
    loopDepth--
    return body
  }

  function statement() {
    const start = tokens[pos]
    if (accept('if')) return [branch(start)]
    if (accept('while')) {
      const test = expression()
      const body = loopSuite()
      return [node('WhileStatement', start, { test, body }, body)]
    }
    if (accept('for')) {
      const id = identifier()
      expect('in')
      const collection = expression()
      const body = loopSuite()
      return [node('PythonForStatement', start, { id, collection, body }, body)]
    }
    if (accept('def')) {
      const id = identifier()
      expect('(')
      const params = list(')', identifier)
      if (new Set(params.map((param) => param.name)).size !== params.length) syntax(id, 'Duplicate parameter.')
      const previous = { inFunction, loopDepth }
      inFunction = true
      loopDepth = 0
      const body = suite()
      inFunction = previous.inFunction
      loopDepth = previous.loopDepth
      return [node('FunctionDeclaration', start, { id, params, body }, body)]
    }
    if (at('<indent>')) error('Unexpected indentation.')
    return simpleLine()
  }

  const body = []
  while (!at('<end>')) body.push(...statement())
  return { body }
}
