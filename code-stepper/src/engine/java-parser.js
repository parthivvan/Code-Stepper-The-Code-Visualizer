// Parse the Java subset into the statement and expression nodes used by the stepper.
const TOKEN = /\s+|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|"(?:[^"\\\r\n]|\\[^\r\n])*"|(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?[dD]?|[A-Za-z_$][\w$]*|>>>=|<<=|>>=|>>>|<<|>>|\+\+|--|[+*/%<>=!&|^-]=|&&|\|\||[{}()[\];,.?:+*/%<>=!&|^~-]/y
const CPP_TOKEN = /#[^\r\n]*|::|'(?:[^'\\\r\n]|\\[^\r\n])'/y
const NAME = /^[A-Za-z_$][\w$]*$/
const MODIFIERS = new Set(['public', 'private', 'protected', 'static', 'final'])
export const INTEGER_LIST = 'ArrayList<Integer>'
const RESERVED = new Set(('abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public record return short static super switch synchronized this throw throws transient try var void volatile while true false null').split(' '))
const PRIORITY = new Map([
  ['= += -= *= /= %= &= |= ^= <<= >>= >>>=', 1], ['||', 3], ['&&', 4], ['|', 5],
  ['^', 6], ['&', 7], ['== !=', 8], ['< <= > >=', 9], ['<< >> >>>', 10],
  ['+ -', 11], ['* / %', 12],
].flatMap(([ops, rank]) => ops.split(' ').map((op) => [op, rank])))

function syntax(token, message) {
  const error = new SyntaxError(message)
  error.loc = token.loc.start
  throw error
}

function tokenize(code, cpp) {
  const tokens = []
  let offset = 0
  let line = 1
  while (offset < code.length) {
    TOKEN.lastIndex = offset
    CPP_TOKEN.lastIndex = offset
    const extra = cpp ? CPP_TOKEN.exec(code)?.[0] : undefined
    const value = extra ?? TOKEN.exec(code)?.[0]
    const loc = { start: { line }, end: { line } }
    if (!value || (code.startsWith('/*', offset) && value === '/')) {
      syntax({ loc }, `Unsupported or incomplete ${cpp ? 'C++' : 'Java'} token "${code[offset]}".`)
    }
    line += value.match(/\r\n|\r|\n/g)?.length ?? 0
    loc.end.line = line
    const end = offset + value.length
    if (cpp && value.startsWith('#')) {
      if (!/^#\s*include\s*<(?:iostream|vector|string|cmath|algorithm|bits\/stdc\+\+\.h)>\s*(?:\/\/.*)?$/.test(value)) {
        syntax({ loc }, 'Unsupported C++ preprocessor directive or header.')
      }
    } else if (!/^(?:\s|\/\/|\/\*)/.test(value)) tokens.push({ value, start: offset, end, loc })
    offset = end
  }
  tokens.push({ value: '<end of code>', start: offset, end: offset, loc: { start: { line }, end: { line } } })
  return tokens
}

export function parseJava(code, { method: requestedMethod = '', args: input = '' } = {}) {
  return parseTyped(code, false, requestedMethod, input)
}

export function parseCpp(code) {
  return parseTyped(code, true)
}

function parseTyped(code, cpp, requestedMethod, input) {
  const tokens = tokenize(code, cpp)
  let pos = 0
  const peek = (ahead = 0) => tokens[pos + ahead]?.value
  const take = () => tokens[pos++]
  const at = (value) => peek() === value
  const accept = (value) => at(value) && take()
  const error = (message) => syntax(tokens[Math.min(pos, tokens.length - 1)], message)
  const expect = (value) => accept(value) || error(`Expected "${value}", found "${peek()}".`)
  const node = (type, start, fields = {}, end = tokens[pos - 1]) => ({
    type, start: start.start, end: end.end, loc: { start: start.loc.start, end: end.loc.end }, ...fields,
  })

  const isName = (value) => NAME.test(value ?? '') && !RESERVED.has(value)
  function identifier() {
    if (!isName(peek())) error(`Expected an identifier, found "${peek()}".`)
    const token = take()
    return node('Identifier', token, { name: token.value })
  }

  function dimensions(javaType) {
    while (at('[') && peek(1) === ']') {
      pos += 2
      javaType += '[]'
    }
    return javaType
  }

  function readType(allowVoid = false, allowDiamond = false) {
    if (allowVoid && accept('void')) return 'void'
    if (['int', 'double', 'boolean', 'var'].includes(peek())) return dimensions(take().value)
    if (cpp && at('bool')) { take(); return 'boolean' }
    if (cpp && at('auto')) { take(); return 'var' }
    if (cpp && at('std') && peek(1) === '::') pos += 2
    const name = identifier().name
    if (cpp && name === 'string') return 'String'
    if (cpp && name === 'vector') {
      expect('<'); expect('int'); expect('>')
      return INTEGER_LIST
    }
    if (name === 'ArrayList' && accept('<')) {
      if (!(allowDiamond && at('>'))) expect('Integer')
      expect('>')
      return dimensions(INTEGER_LIST)
    }
    return dimensions(name)
  }

  function list(end, read, trailing = false) {
    const items = []
    while (!at(end)) {
      items.push(read())
      if (!accept(',')) break
      if (!trailing && at(end)) error('Expected another item after the comma.')
    }
    expect(end)
    return items
  }

  function initializer(javaType) {
    const start = accept('{')
    if (!start) return expression()
    if (!javaType.endsWith('[]') && !(cpp && javaType === INTEGER_LIST)) error('An array initializer needs an array or vector type.')
    const elements = list('}', () => initializer(javaType === INTEGER_LIST ? 'int' : javaType.slice(0, -2)), true)
    return node('JavaArray', start, { javaType, elements })
  }

  function primary() {
    const start = tokens[pos]
    if (accept('(')) {
      if (['int', 'double'].includes(peek()) && peek(1) === ')') {
        const javaType = take().value
        take()
        return node('JavaCast', start, { javaType, argument: unary() })
      }
      const inner = expression()
      expect(')')
      return { ...inner, start: start.start, end: tokens[pos - 1].end, loc: { start: start.loc.start, end: tokens[pos - 1].loc.end } }
    }
    if (accept('new')) {
      const javaType = readType(false, true)
      if (javaType.endsWith('[]') && at('{')) {
        const array = initializer(javaType)
        return { ...array, start: start.start, loc: { start: start.loc.start, end: array.loc.end } }
      }
      if (accept('[')) {
        if (javaType.endsWith('[]')) error('A sized dimension must come before empty brackets.')
        const sizes = [expression()]
        expect(']')
        let arrayType = javaType + '[]'
        let unsized = false
        while (accept('[')) {
          if (at(']')) unsized = true
          else {
            if (unsized) error('A sized dimension must come before empty brackets.')
            sizes.push(expression())
          }
          expect(']')
          arrayType += '[]'
        }
        return node('JavaArray', start, { javaType: arrayType, sizes })
      }
      if (javaType.endsWith('[]')) error('Expected an array initializer after the empty brackets.')
      expect('(')
      return node('JavaNew', start, { javaType, arguments: list(')', expression) })
    }
    if (accept('this')) return node('Identifier', start, { name: 'this' })
    if (cpp && at('std') && peek(1) === '::') {
      pos += 2
      const id = identifier()
      return node('Identifier', start, { name: id.name })
    }
    if (cpp && peek().startsWith("'")) {
      const raw = take().value.slice(1, -1)
      let value
      try { value = raw === "\\'" ? "'" : JSON.parse('"' + (raw === '"' ? '\\"' : raw) + '"') }
      catch { syntax(start, 'Unsupported C++ character escape.') }
      return node('Literal', start, { value: value.charCodeAt(0), javaType: 'int', character: value })
    }
    if (['true', 'false', 'null'].includes(peek())) {
      const raw = take().value
      return node('Literal', start, { value: JSON.parse(raw), javaType: raw === 'null' ? 'null' : 'boolean' })
    }
    if (/^(?:\d|\.\d)/.test(peek())) {
      const raw = take().value
      const javaType = /[.eEdD]/.test(raw) ? 'double' : 'int'
      const value = Number(raw.replace(/[dD]$/, ''))
      if (javaType === 'int' && (/^0\d/.test(raw) || value > 2147483648)) syntax(start, 'Only decimal int literals in range are supported.')
      return node('Literal', start, { value, javaType })
    }
    if (peek().startsWith('"')) {
      const raw = take().value
      let value
      try { value = JSON.parse(raw) } catch { syntax(start, 'Unsupported escape in the Java string.') }
      return node('Literal', start, { value, javaType: 'String' })
    }
    return identifier()
  }

  function unary() {
    const start = tokens[pos]
    if (['+', '-', '!', '~', '++', '--'].includes(peek())) {
      const operator = take().value
      const type = ['++', '--'].includes(operator) ? 'UpdateExpression' : 'UnaryExpression'
      return node(type, start, { operator, prefix: true, argument: unary() })
    }
    let result = primary()
    for (;;) {
      if (accept('.')) result = node('MemberExpression', start, { object: result, property: identifier(), computed: false })
      else if (accept('[')) {
        const property = expression()
        expect(']')
        result = node('MemberExpression', start, { object: result, property, computed: true })
      } else if (accept('(')) result = node('CallExpression', start, { callee: result, arguments: list(')', expression) })
      else break
    }
    if (at('++') || at('--')) result = node('UpdateExpression', start, { operator: take().value, prefix: false, argument: result })
    return result
  }

  function expression(min = 1) {
    let left = unary()
    for (;;) {
      if (min <= 2 && accept('?')) {
        const consequent = expression()
        expect(':')
        left = node('ConditionalExpression', left, { test: left, consequent, alternate: expression(2) })
        continue
      }
      const rank = PRIORITY.get(peek())
      if (!rank || rank < min) return left
      const operator = take().value
      const right = expression(rank === 1 ? rank : rank + 1)
      const type = rank === 1 ? 'AssignmentExpression' : rank <= 4 ? 'LogicalExpression' : 'BinaryExpression'
      if (rank === 1 && !['Identifier', 'MemberExpression'].includes(left.type)) syntax(left, 'Expected an assignable variable or field.')
      left = node(type, left, { operator, left, right })
    }
  }

  function declarations(start, javaType, first, kind) {
    const declarations = []
    let id = first
    do {
      if (declarations.length) id = identifier()
      let type = dimensions(javaType)
      let size
      if (cpp && accept('[')) {
        size = expression()
        expect(']')
        type += '[]'
      }
      let init = accept('=') || (cpp && at('{')) ? initializer(type) : null
      if (cpp && type === INTEGER_LIST && !init) init = node('JavaArray', id, { javaType: type, elements: [] })
      if (size) {
        if (init && init.type !== 'JavaArray') error('Use a brace initializer for a fixed-size array.')
        init = node('CppFixedArray', id, { javaType: type, size, elements: init?.elements ?? [], hasInitializer: Boolean(init) })
      }
      if (type === 'var' && !init) error(`An ${cpp ? 'auto' : 'inferred'} declaration needs an initializer.`)
      declarations.push(node('VariableDeclarator', id, { id, init, javaType: type }))
    } while (accept(','))
    return node('VariableDeclaration', start, { kind, declarations })
  }

  function localDeclaration() {
    let i = at('final') || (cpp && at('const')) ? 1 : 0
    if (cpp && peek(i) === 'std' && peek(i + 1) === '::') i += 2
    if (!['int', 'double', 'boolean', 'var'].includes(peek(i)) && !isName(peek(i))) return false
    if (peek(i) === 'ArrayList' && peek(i + 1) === '<' && peek(i + 2) === 'Integer' && peek(i + 3) === '>') i += 3
    if (cpp && peek(i) === 'vector' && peek(i + 1) === '<' && peek(i + 2) === 'int' && peek(i + 3) === '>') i += 3
    i++
    while (peek(i) === '[' && peek(i + 1) === ']') i += 2
    return isName(peek(i))
  }

  function local() {
    const start = tokens[pos]
    const kind = accept(cpp ? 'const' : 'final') ? 'const' : 'let'
    return declarations(start, readType(), identifier(), kind)
  }

  function block() {
    const start = expect('{')
    const body = []
    while (!at('}')) body.push(statement())
    take()
    return node('BlockStatement', start, { body })
  }

  function condition() {
    expect('(')
    const test = expression()
    expect(')')
    return test
  }

  function sequence(end) {
    const start = tokens[pos]
    const expressions = list(end, expression)
    return expressions.length > 1 ? node('SequenceExpression', start, { expressions }) : expressions[0] ?? null
  }

  function statement() {
    const start = tokens[pos]
    const streamOffset = cpp && at('std') && peek(1) === '::' ? 2 : 0
    if (cpp && peek(streamOffset) === 'cout' && peek(streamOffset + 1) === '<<') {
      pos += streamOffset + 1
      const items = []
      while (accept('<<')) items.push(expression(11))
      expect(';')
      return node('CppOutputStatement', start, { items })
    }
    if (at('{')) return block()
    if (accept(';')) return node('EmptyStatement', start)
    if (accept('if')) {
      const test = condition()
      const consequent = statement()
      const alternate = accept('else') ? statement() : null
      return node('IfStatement', start, { test, consequent, alternate })
    }
    if (accept('while')) return node('WhileStatement', start, { test: condition(), body: statement() })
    if (accept('for')) {
      expect('(')
      let init
      if (localDeclaration()) {
        const lhs = tokens[pos]
        const kind = accept(cpp ? 'const' : 'final') ? 'const' : 'let'
        const javaType = readType()
        const id = identifier()
        const previous = pos
        const elementType = dimensions(javaType)
        if (accept(':')) {
          const collection = expression()
          expect(')')
          return node('ForEachStatement', start, { id, javaType: elementType, kind, collection, body: statement() })
        }
        pos = previous
        init = declarations(lhs, javaType, id, kind)
        expect(';')
      } else init = sequence(';')
      const test = at(';') ? null : expression()
      expect(';')
      const update = sequence(')')
      return node('ForStatement', start, { init, test, update, body: statement() })
    }
    if (accept('return')) {
      const argument = at(';') ? null : expression()
      expect(';')
      return node('ReturnStatement', start, { argument })
    }
    if (at('break') || at('continue')) {
      const type = take().value === 'break' ? 'BreakStatement' : 'ContinueStatement'
      expect(';')
      return node(type, start)
    }
    const declaration = localDeclaration()
    const result = declaration ? local() : expression()
    expect(';')
    return declaration ? result : node('ExpressionStatement', start, { expression: result })
  }

  const classes = new Map()
  function functionNode(start, id, javaType, isStatic, isPublic) {
    const params = list(')', () => {
      const constant = Boolean(accept(cpp ? 'const' : 'final'))
      const type = readType()
      const byRef = cpp && Boolean(accept('&'))
      const param = identifier()
      if (byRef && type !== INTEGER_LIST) syntax(param, 'Only vector<int> reference parameters are supported.')
      return { ...param, javaType: dimensions(type), constant, byRef }
    })
    return node('FunctionDeclaration', start, { id, javaType, params, body: block(), isStatic, isPublic })
  }

  if (cpp) {
    const cls = { name: '<program>', fields: new Map(), methods: new Map(), constructorNode: null }
    classes.set(cls.name, cls)
    while (!at('<end of code>')) {
      if (accept('using')) { expect('namespace'); expect('std'); expect(';'); continue }
      if (accept(';')) continue
      const start = tokens[pos]
      const constant = Boolean(accept('const'))
      accept('static')
      const javaType = readType(true)
      const id = identifier()
      if (accept('(')) {
        if (cls.methods.has(id.name)) syntax(id, 'C++ overloads are unsupported.')
        cls.methods.set(id.name, functionNode(start, id, javaType, true, true))
      } else {
        const field = declarations(start, javaType, id, constant ? 'const' : 'let')
        expect(';')
        for (const declaration of field.declarations) cls.fields.set(declaration.id.name, { ...declaration, isStatic: true, kind: field.kind })
      }
    }
    const method = cls.methods.get('main')
    if (!method || method.params.length || method.javaType !== 'int') syntax(tokens[0], 'Add an int main() entry point.')
    return { classes, entry: { cls, method, isMain: true }, utilities: new Set(), cpp: true }
  }

  function classDeclaration(start, nested = false) {
    expect('class')
    const id = identifier()
    const name = id.name
    if (classes.has(name)) syntax(id, `Duplicate class ${name}.`)
    const cls = { name, fields: new Map(), methods: new Map(), constructorNode: null, nested }
    classes.set(name, cls)
    expect('{')
    while (!accept('}')) {
      if (accept(';')) continue
      const memberStart = tokens[pos]
      const modifiers = new Set()
      while (MODIFIERS.has(peek())) modifiers.add(take().value)
      if (at('class') && !nested) { classDeclaration(memberStart, true); continue }
      const constructor = at(name) && peek(1) === '('
      const javaType = constructor ? name : readType(true)
      const member = identifier()
      const isStatic = modifiers.has('static')
      if (accept('(')) {
        const fn = functionNode(memberStart, member, constructor ? 'void' : javaType, isStatic, modifiers.has('public'))
        if (constructor) {
          if (cls.constructorNode) syntax(member, 'Constructor overloading is unsupported.')
          cls.constructorNode = fn
        } else {
          if (cls.methods.has(member.name)) syntax(member, 'Method overloading is unsupported.')
          cls.methods.set(member.name, fn)
        }
      } else {
        if (javaType === 'void' || javaType === 'var') syntax(member, 'A field needs an explicit value type.')
        const field = declarations(memberStart, javaType, member, modifiers.has('final') ? 'const' : 'let')
        expect(';')
        for (const declaration of field.declarations) {
          if (cls.fields.has(declaration.id.name)) syntax(member, 'Duplicate field.')
          cls.fields.set(declaration.id.name, { ...declaration, isStatic, kind: field.kind })
        }
      }
    }
    cls.node = node('JavaClass', start, { id })
  }

  const utilities = new Set()
  while (accept('import')) {
    expect('java'); expect('.'); expect('util'); expect('.')
    if (accept('*')) { utilities.add('Arrays'); utilities.add('ArrayList') }
    else {
      const imported = identifier()
      if (!['Arrays', 'ArrayList'].includes(imported.name)) syntax(imported, `Unsupported import java.util.${imported.name}.`)
      utilities.add(imported.name)
    }
    expect(';')
  }
  while (!at('<end of code>')) {
    const start = tokens[pos]
    while (MODIFIERS.has(peek())) take()
    classDeclaration(start)
  }
  const entries = [...classes.values()].filter((cls) => {
    const method = cls.methods.get('main')
    return method?.isStatic && method.javaType === 'void' && method.params.length === 1 && method.params[0].javaType === 'String[]'
  })
  const name = requestedMethod.trim()
  if (!name && entries.length) {
    if (entries.length > 1) syntax(tokens[0], 'Found multiple main methods. Enter the method you want to visualize.')
    const cls = entries[0]
    return { classes, entry: { cls, method: cls.methods.get('main'), isMain: true }, utilities }
  }
  const topLevel = [...classes.values()].filter((cls) => !cls.nested)
  const solution = topLevel.find((cls) => cls.name === 'Solution')
  const parts = name ? name.split('.') : []
  if (parts.length > 2 || parts.some((part) => !isName(part))) syntax(tokens[0], 'Enter a method name or ClassName.methodName.')
  const [className, methodName] = parts.length === 2 ? parts : ['', name]
  const candidates = className ? topLevel.filter((cls) => cls.name === className) : solution ? [solution] : topLevel
  const targets = candidates.flatMap((cls) => {
    const method = methodName ? cls.methods.get(methodName) : [...cls.methods.values()].find((m) => m.isPublic)
    return method ? [{ cls, method }] : []
  })
  if (targets.length !== 1) {
    syntax(tokens[0], name ? `Could not identify one Java method named "${name}". Try ClassName.methodName.`
      : 'Add static void main(String[] args), or enter a method to visualize.')
  }
  const entry = targets[0]
  let args
  try { args = input.trim() ? JSON.parse(input) : [] }
  catch { syntax(entry.method, 'Enter method arguments as a JSON array, such as [[1, 3]] for one int[] argument.') }
  if (!Array.isArray(args) || args.length !== entry.method.params.length) {
    const params = entry.method.params.map((param) => `${param.javaType} ${param.name}`).join(', ')
    syntax(entry.method, `Enter ${entry.method.params.length} argument(s) as a JSON array for ${entry.method.id.name}(${params}).`)
  }
  return { classes, entry: { ...entry, args }, utilities }
}
