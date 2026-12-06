// A browser interpreter that records an execution trace from parsed source.
import { parse } from 'acorn'
import { parseJava, parseCpp } from './java-parser.js'
import { javaRuntime } from './java-runtime.js'
import { parsePython } from './python-parser.js'
import { pythonRuntime } from './python-runtime.js'
import { createDetailTrace, operationName, sourceSpan } from './detail.js'
import { ARRAY_LIMIT, OUTPUT_LIMIT, SOURCE_LIMIT, TEXT_LIMIT, TRACE_LIMIT, sourceProblem } from './limits.js'

export const STEP_LIMIT = 2000
const DEPTH_LIMIT = 150
const OP_LIMIT = 400000
const encoder = new TextEncoder()

class Scope {
  constructor(parent) { this.vars = new Map(); this.consts = new Set(); this.parent = parent }
  find(name) { for (let s = this; s; s = s.parent) if (s.vars.has(name)) return s; return null }
}
class Fn { constructor(name, node, scope) { this.name = name; this.node = node; this.scope = scope } }
class Native { constructor(f, name) { this.f = f; this.name = name } }
class Stop extends Error {
  constructor(kind, message, line) { super(message); this.kind = kind; this.line = line }
}

const ARRAY_METHODS = new Set(['push', 'pop', 'shift', 'unshift', 'slice', 'indexOf', 'includes', 'join', 'concat', 'reverse'])
const STRING_METHODS = new Set(['charAt', 'indexOf', 'includes', 'slice', 'substring', 'toUpperCase', 'toLowerCase', 'split', 'trim'])
const isIndex = (k) => typeof k === 'number' || /^\d+$/.test(String(k))

const MathObj = Object.create(null)
for (const k of Object.getOwnPropertyNames(Math)) {
  MathObj[k] = typeof Math[k] === 'function' ? new Native(Math[k], 'Math.' + k) : Math[k]
}

function binop(op, a, b) {
  switch (op) {
    case '+': return a + b
    case '-': return a - b
    case '*': return a * b
    case '/': return a / b
    case '%': return a % b
    case '**': return a ** b
    case '==': return a == b // eslint-disable-line eqeqeq
    case '!=': return a != b // eslint-disable-line eqeqeq
    case '===': return a === b
    case '!==': return a !== b
    case '<': return a < b
    case '<=': return a <= b
    case '>': return a > b
    case '>=': return a >= b
    case '&': return a & b
    case '|': return a | b
    case '^': return a ^ b
    case '<<': return a << b
    case '>>': return a >> b
    case '>>>': return a >>> b
    default: throw new Stop('error', `The operator "${op}" is not supported yet`)
  }
}

export function run(code, limit = STEP_LIMIT, language = 'javascript', javaInput) {
  const problem = sourceProblem(code)
  if (problem) return { steps: [], calls: [], status: 'syntax', message: problem, line: null }
  if (!['javascript', 'java', 'python', 'cpp'].includes(language)) {
    return { steps: [], calls: [], status: 'syntax', message: 'Select a supported language before running the code.', line: null }
  }
  const method = javaInput?.method ?? ''
  const argsText = javaInput?.args ?? ''
  if (language === 'java' && (typeof method !== 'string' || typeof argsText !== 'string' || argsText.length > SOURCE_LIMIT || method.length > 256)) {
    return { steps: [], calls: [], status: 'syntax', message: 'Java method inputs exceed the size limit.', line: null }
  }
  const isCpp = language === 'cpp'
  const isPython = language === 'python'
  let ast
  try {
    if (language === 'java') ast = parseJava(code, javaInput)
    else if (isCpp) ast = parseCpp(code)
    else if (isPython) ast = parsePython(code)
    else ast = parse(code, { ecmaVersion: 2022, locations: true })
  } catch (e) {
    return {
      steps: [], calls: [], status: 'syntax',
      message: String(e.message).replace(/\s*\(\d+:\d+\)$/, ''),
      line: e.loc ? e.loc.line : null,
    }
  }

  const steps = [], calls = [], output = [], frames = [], callStack = []
  const ids = new WeakMap()
  let idSeq = 0, frameSeq = 0, ops = 0, callCount = 0
  let lastBin = null, lastAssign = null, lastPrint = null, reads = [], openOutputLine = false, returned
  let failedNode
  let traceBytes = 0, outputSize = 0
  const detail = createDetailTrace((prev) => {
    try { return snapshot(prev) }
    catch (error) { if (error instanceof Stop && error.kind === 'limit') return null; throw error }
  })

  const idOf = (o) => { if (!ids.has(o)) ids.set(o, ++idSeq); return ids.get(o) }
  const cur = () => frames[frames.length - 1]
  const src = (n) => {
    const t = code.slice(n.start, n.end).replace(/\s+/g, ' ')
    return t.length > 50 ? t.slice(0, 47) + '…' : t
  }
  const unsupported = (n) => {
    const name = { java: 'Java', cpp: 'C++', python: 'Python' }[language] ?? 'JavaScript'
    throw new Stop('error', `Unsupported syntax: ${n.type}. This visualizer supports a subset of ${name}.`, n.loc.start.line)
  }
  const fail = (msg, n) => { throw new Stop('error', msg, n && n.loc ? n.loc.start.line : null) }
  const tick = () => { if (++ops > OP_LIMIT) throw new Stop('limit') }
  function boundValue(value) {
    if (Array.isArray(value) && value.length > ARRAY_LIMIT) {
      throw new Stop('limit', 'An array exceeded the 10,000-item limit.')
    }
    if (typeof value === 'string' && value.length > TEXT_LIMIT) {
      throw new Stop('limit', 'A string exceeded the 131,072-character limit.')
    }
    return value
  }
  function writeOutput(text, newline = true) {
    if (outputSize + text.length + 1 > OUTPUT_LIMIT) throw new Stop('limit', 'Program output reached the 256 Ki-character limit.')
    outputSize += text.length + 1
    if (openOutputLine) output[output.length - 1] += text
    else output.push(text)
    openOutputLine = !newline
    lastPrint = text
  }
  function writeValues(values) {
    let size = 0
    const strings = values.map((value) => {
      const text = typeof value === 'string' ? value : fmt(value)
      size += text.length + 1
      if (size > OUTPUT_LIMIT - outputSize) throw new Stop('limit', 'Program output reached the 256 Ki-character limit.')
      return text
    })
    writeOutput(strings.join(' '))
  }
  function binary(operator, left, right) {
    const loose = operator === '==' || operator === '!='
    const canCoerce = operator !== '===' && operator !== '!==' &&
      (!loose || (typeof left !== 'object' || typeof right !== 'object'))
    if (canCoerce) {
      if (Array.isArray(left)) left = joinArray(left)
      if (Array.isArray(right)) right = joinArray(right)
    }
    return boundValue(binop(operator, left, right))
  }
  const java = language === 'java' || isCpp ? javaRuntime(ast, {
    scope: (parent) => new Scope(parent), fail, tick, binop: binary, describe: src,
    readIndex: (array, index) => reads.push({ id: idOf(array), idx: index }),
    print: writeOutput,
    boundValue,
    call: (method, scope, args, node, receiver, showReturn) =>
      callFn(new Fn(method.id.name, method, scope), args, node, receiver, showReturn),
    assignments: (assignment) => { lastAssign = assignment },
    detail: record,
    detailValue: recordValue,
    detailFailure: (n) => { failedNode ??= n },
    comparisons: (comparison) => { lastBin = comparison },
    staticField: (className, field, value) => {
      emit('line', field.loc.start.line, `Initialize ${className}.${field.id.name} to ${fmt(value)}`, false, false, field.id)
    },
  }) : null
  const python = isPython ? pythonRuntime({
    fail, tick, format: fmt,
    native: (f, name) => new Native(f, name),
    readIndex: (array, index) => reads.push({ id: idOf(array), idx: index }),
    print: writeValues,
  }) : null

  function fmt(v, depth = 0) {
    if (v === null) return isPython ? 'None' : 'null'
    if (isPython && typeof v === 'boolean') return v ? 'True' : 'False'
    if (v === undefined) return 'undefined'
    if (v instanceof Fn) return `function ${v.name}`
    if (v instanceof Native) return 'built-in function'
    if (typeof v === 'string') return JSON.stringify(v)
    if (Array.isArray(v)) {
      if (depth > 1) return '[…]'
      return '[' + v.slice(0, 8).map((x) => fmt(x, depth + 1)).join(', ') + (v.length > 8 ? ', …' : '') + ']'
    }
    if (typeof v === 'object') {
      if (depth > 1) return '{…}'
      return '{' + Object.entries(v).slice(0, 5).map(([k, x]) => `${k}: ${fmt(x, depth + 1)}`).join(', ') + '}'
    }
    return String(v)
  }

  function record(kind, node, explanation, { operands, result, hasResult = false, mutates = false, operator, highlight } = {}) {
    if (!detail.enabled) return
    const span = sourceSpan(node, code, operator)
    if (!span) return
    const short = (value) => fmt(value).slice(0, 200)
    detail.operation({
      kind, span, explanation,
      ...(operands ? { operands: operands.map(short) } : {}),
      ...(hasResult ? { result: short(result) } : {}),
      ...(highlight ? { highlight } : {}),
    }, cur()?.cur, mutates)
  }

  function recordValue(node, value, highlight) {
    if (!detail.enabled) return
    const options = { result: value, hasResult: true }
    if (node.type === 'Literal') record('literal', node, `Use the literal ${fmt(value).slice(0, 100)}.`, options)
    else if (node.type === 'Identifier') record('read', node, `Read the value of ${node.name}.`, options)
    else if (node.type === 'MemberExpression') {
      record('read', node, `Read ${src(node)}.`, { ...options, highlight })
    } else if (node.type === 'CallExpression') record('result', node.callee, `Receive the result of ${src(node.callee)}.`, options)
    else if (['ArrayExpression', 'ObjectExpression', 'JavaArray', 'CppFixedArray', 'JavaNew', 'TemplateLiteral', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node.type)) {
      record('literal', node, `Build the value for ${src(node)}.`, options)
    }
  }

  function recordCalculation(node, operator, operands, result) {
    record('evaluate', node, `${operationName(operator, node.type === 'UnaryExpression')} uses ${operands.map((v) => fmt(v).slice(0, 100)).join(' and ')}.`,
      { operands, result, hasResult: true, operator: node.operator })
    return result
  }

  function recordWrite(node, target, old, value) {
    record('write', node, `Store ${fmt(value).slice(0, 100)} in ${target}.`,
      { operands: old === undefined ? undefined : [old], result: value, hasResult: true, mutates: true })
  }

  // ---------- snapshots ----------
  function snapshot(prev, compare = false) {
    const heap = {}
    let entries = 0, textSize = 0
    function accountText(text) {
      textSize += text.length
      if (textSize > 512 * 1024) throw new Stop('limit', 'A single trace snapshot held too much text.')
    }
    const val = (v, depth = 0) => {
      if (++entries > 20000) throw new Stop('limit', 'A trace snapshot exceeded 20,000 tracked values.')
      boundValue(v)
      if (v instanceof Fn) return { t: 'fn', v: 'ƒ ' + v.name }
      if (v instanceof Native) return { t: 'fn', v: 'ƒ built-in' }
      if (v === null) return { t: 'null', v: fmt(v) }
      if (v === undefined) return { t: 'undef', v: 'undefined' }
      if (typeof v === 'object') {
        const id = idOf(v)
        const kind = Array.isArray(v) ? 'array' : 'object'
        if (!(id in heap)) {
          if (depth > 128) throw new Stop('limit', 'A traced data structure exceeded 128 levels of nesting.')
          heap[id] = { kind, items: kind === 'array' ? [] : {} }
          if (java?.isArrayList(v)) heap[id].label = isCpp ? 'vector' : 'ArrayList'
          if (kind === 'array') for (let i = 0; i < v.length; i++) heap[id].items.push(val(v[i], depth + 1))
          else for (const k of Object.keys(v)) {
            accountText(k)
            Object.defineProperty(heap[id].items, k, { value: val(v[k], depth + 1), enumerable: true })
          }
        }
        return { t: 'ref', id, kind }
      }
      if (typeof v === 'string') { accountText(v); return { t: 'str', v: JSON.stringify(v) } }
      if (typeof v === 'number') return { t: 'num', v: String(v) }
      return { t: 'bool', v: fmt(v) }
    }
    const localsOf = (f) => {
      const chain = []
      for (let s = f.cur; s; s = s.parent) { chain.push(s); if (s === f.scope) break }
      const out = Object.create(null)
      for (const s of chain.reverse()) for (const [k, v] of s.vars) {
        if (!(v instanceof Fn) && !(isPython && v === undefined)) { accountText(k); out[k] = val(v) }
      }
      return out
    }
    const fr = frames.map((f) => ({ id: f.id, fn: f.fn, callLine: f.callLine, locals: localsOf(f) }))

    const changed = []
    if (prev) {
      for (const f of fr) {
        const pf = prev.frames.find((x) => x.id === f.id)
        for (const k of Object.keys(f.locals)) {
          if (!pf || JSON.stringify(pf.locals[k]) !== JSON.stringify(f.locals[k])) changed.push({ k: 'var', frame: f.id, name: k })
        }
      }
      for (const id of Object.keys(heap)) {
        const ph = prev.heap[id]
        for (const key of Object.keys(heap[id].items)) {
          if (!ph || JSON.stringify(ph.items[key]) !== JSON.stringify(heap[id].items[key])) changed.push({ k: 'heap', id: Number(id), key })
        }
      }
    }
    const highlights = compare ? reads.map((r) => ({ id: r.id, idx: r.idx, role: 'compare' })) : []
    return {
      frames: fr, heap,
      output: output.slice(), changed, highlights,
      ...(returned === undefined ? {} : { returned }),
      active: callStack.length ? callStack[callStack.length - 1] : null,
    }
  }

  function emit(event, line, explanation, compare = false, force = false, node = null) {
    if (!force && steps.length >= limit) throw new Stop('limit')
    const span = sourceSpan(node, code)
    const value = { index: steps.length, event, line, explanation, ...snapshot(steps.at(-1), compare), ...(span ? { span } : {}) }
    const size = encoder.encode(JSON.stringify(value)).length + 1
    if (traceBytes + size > TRACE_LIMIT) throw new Stop('limit', 'The recorded trace reached its 16 MiB limit.')
    traceBytes += size
    steps.push(value)
    detail.checkpoint(value.index, value, cur()?.cur)
  }

  // ---------- scopes & variables ----------
  function declare(kind, name, v, sc) {
    const target = kind === 'var' ? cur().scope : sc
    target.vars.set(name, v)
    if (kind === 'const') target.consts.add(name)
  }
  function lookup(n, sc) {
    const s = sc.find(n.name)
    if (s) {
      const value = s.vars.get(n.name)
      if (isPython && value === undefined) fail(`UnboundLocalError: ${n.name} has not been assigned.`, n)
      return value
    }
    if (!isPython && n.name === 'undefined') return undefined
    if (n.name in globals) return globals[n.name]
    return fail(`${isPython ? 'NameError' : 'ReferenceError'}: ${n.name} is not defined`, n)
  }

  const consoleObj = Object.create(null)
  consoleObj.log = new Native((...a) => writeValues(a), 'console.log')
  const globals = Object.create(null)
  if (python) {
    for (const [name, builtin] of Object.entries(python.builtins)) globals[name] = new Native(builtin, name)
  } else Object.assign(globals, {
    Math: MathObj, console: consoleObj, Infinity, NaN,
    parseInt: new Native((value, radix) => parseInt(primitive(value), primitive(radix))),
    parseFloat: new Native((value) => parseFloat(primitive(value))),
    Number: new Native((...args) => args.length ? Number(primitive(args[0])) : 0),
    String: new Native((...args) => args.length ? String(primitive(args[0])) : ''),
    isNaN: new Native((value) => isNaN(primitive(value))),
  })

  // ---------- member access ----------
  function joinArray(array, separator = ',') {
    const chunks = [], seen = new Set()
    let length = 0
    function append(text) {
      length += text.length
      if (length > TEXT_LIMIT) throw new Stop('limit', 'Array text exceeded the 131,072-character limit.')
      if (text) chunks.push(text)
    }
    function walk(items, joiner, depth) {
      if (seen.has(items)) return
      if (depth > 128) throw new Stop('limit', 'An array exceeded 128 levels of nesting.')
      seen.add(items)
      for (let i = 0; i < items.length; i++) {
        tick()
        if (i) append(joiner)
        const value = items[i]
        if (Array.isArray(value)) walk(value, ',', depth + 1)
        else if (value !== undefined && value !== null) append(String(value))
      }
      seen.delete(items)
    }
    walk(array, separator, 0)
    return chunks.join('')
  }
  const primitive = (value) => Array.isArray(value) ? joinArray(value) : value

  function arrayMethod(array, name, args) {
    if (name === 'join') return joinArray(array, args[0] === undefined ? ',' : String(primitive(args[0])))
    const growth = name === 'concat' ? args.reduce((total, value) => total + (Array.isArray(value) ? value.length : 1), 0)
      : name === 'push' || name === 'unshift' ? args.length : 0
    if (array.length + growth > ARRAY_LIMIT) throw new Stop('limit', 'This operation would grow an array beyond 10,000 items.')
    return Array.prototype[name].apply(array, name === 'slice' ? args.map(primitive) : args)
  }

  function getMember(obj, key) {
    if (obj === null || obj === undefined) throw new Stop('error', `TypeError: Cannot read properties of ${obj} (reading '${String(key)}')`)
    if (Array.isArray(obj)) {
      if (key === 'length') return obj.length
      if (isIndex(key)) { reads.push({ id: idOf(obj), idx: Number(key) }); return Object.hasOwn(obj, key) ? obj[key] : undefined }
      if (ARRAY_METHODS.has(key)) return new Native((...a) => arrayMethod(obj, key, a), key)
      return Object.hasOwn(obj, key) ? obj[key] : undefined
    }
    if (typeof obj === 'string') {
      if (key === 'length') return obj.length
      if (isIndex(key)) return obj[key]
      if (STRING_METHODS.has(key)) return new Native((...args) => {
        const values = args.map(primitive)
        if (key === 'split') return obj.split(values[0], Math.min(values[1] === undefined ? ARRAY_LIMIT + 1 : values[1] >>> 0, ARRAY_LIMIT + 1))
        return String.prototype[key].apply(obj, values)
      }, key)
      return undefined
    }
    if (obj instanceof Fn || obj instanceof Native) return undefined
    if (obj === MathObj) {
      const value = MathObj[key]
      return value instanceof Native ? new Native((...args) => value.f(...args.map(primitive)), value.name) : value
    }
    if (typeof obj === 'object') return Object.hasOwn(obj, key) ? obj[key] : undefined
    return undefined
  }
  function checkWrite(obj, key, value) {
    if (obj === null || obj === undefined) throw new Stop('error', `TypeError: Cannot set properties of ${obj} (setting '${String(key)}')`)
    if (typeof obj !== 'object') throw new Stop('error', `TypeError: Cannot set a property on a ${typeof obj}`)
    if (obj === MathObj || obj === consoleObj) throw new Stop('error', 'Built-in objects cannot be changed.')
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') throw new Stop('error', `Setting "${key}" is not allowed here`)
    if (Array.isArray(obj)) {
      if ((key === 'length' && Number(primitive(value)) > ARRAY_LIMIT) ||
          (/^(0|[1-9]\d*)$/.test(key) && Number(key) >= ARRAY_LIMIT && Number(key) < 4294967295)) {
        throw new Stop('limit', 'This write would grow the array beyond 10,000 items.')
      }
    }
  }
  const keyOf = (t, sc) => (t.computed ? ev(t.property, sc) : t.property.name)
  const jsKey = (t, sc) => boundValue(String(primitive(keyOf(t, sc))))
  const nameOf = (t, key) => (t.computed ? `${src(t.object)}[${key}]` : `${src(t.object)}.${key}`)

  function pythonTarget(target, sc) {
    if (target.type === 'Identifier') {
      const text = target.name
      return { text, get: () => sc.vars.get(text), set: (value) => sc.vars.set(text, value) }
    }
    const object = ev(target.object, sc), key = ev(target.property, sc)
    return { text: nameOf(target, key), ...python.subscript(object, key, target) }
  }

  function pythonAssign(n, sc) {
    if (n.operator === '=') {
      const value = ev(n.right, sc)
      const ref = pythonTarget(n.left, sc)
      const old = n.left.type === 'Identifier' ? ref.get() : undefined
      ref.set(value)
      lastAssign = { text: ref.text, old, nw: value }
      recordWrite(n.left, ref.text, old, value)
      return value
    }
    const ref = pythonTarget(n.left, sc)
    const old = ref.get()
    if (old === undefined) fail(`UnboundLocalError: ${ref.text} has not been assigned.`, n.left)
    recordValue(n.left, old)
    const right = ev(n.right, sc)
    const beforeCalculation = Array.isArray(old) ? old.slice() : old
    const value = python.binary(n.operator.slice(0, -1), old, right, n, true)
    record('evaluate', n, `${operationName(n.operator.slice(0, -1))} combines the current value and the right side.`, {
      operator: n.operator, operands: [beforeCalculation, right], result: value, hasResult: true,
      mutates: old === value && Array.isArray(old),
    })
    ref.set(value)
    lastAssign = { text: ref.text, old: old === value && Array.isArray(old) ? undefined : old, nw: value }
    recordWrite(n.left, ref.text, lastAssign.old, value)
    return value
  }

  // ---------- expressions ----------
  function ev(n, sc) {
    if (java) return java.evaluate(n, sc)
    try {
      const value = boundValue(evaluate(n, sc))
      if (n.type !== 'MemberExpression') recordValue(n, value)
      return value
    } catch (e) {
      failedNode ??= n
      throw e
    }
  }

  function evaluate(n, sc) {
    tick()
    switch (n.type) {
      case 'Literal':
        if (n.regex || typeof n.value === 'bigint') unsupported(n)
        return n.value
      case 'Identifier': return lookup(n, sc)
      case 'TemplateLiteral': {
        let s = ''
        n.quasis.forEach((q, i) => {
          s = boundValue(s + q.value.cooked)
          if (i < n.expressions.length) { const v = ev(n.expressions[i], sc); s = boundValue(s + (typeof v === 'string' ? v : fmt(v))) }
        })
        return s
      }
      case 'BinaryExpression': {
        const l = ev(n.left, sc), r = ev(n.right, sc)
        const v = python ? python.binary(n.operator, l, r, n) : binary(n.operator, l, r)
        lastBin = { l, r, op: n.operator }
        return recordCalculation(n, n.operator, [l, r], v)
      }
      case 'PythonCompare': {
        let l = ev(n.operands[0], sc)
        for (let i = 0; i < n.operators.length; i++) {
          const op = n.operators[i], r = ev(n.operands[i + 1], sc)
          lastBin = { l, r, op }
          const result = python.binary(op, l, r, n)
          recordCalculation({ ...n, left: n.operands[i], right: n.operands[i + 1], operator: op }, op, [l, r], result)
          if (!result) {
            if (i + 1 < n.operators.length) record('branch', n.operands[i + 2], 'Skip the remaining comparisons because this comparison is false.')
            return false
          }
          l = r
        }
        return true
      }
      case 'PythonUnpackAssignment': {
        let values = n.values.map((value) => ev(value, sc))
        if (values.length === 1) {
          const seq = python.iterable(values[0], n.values[0])
          if (seq.length() !== n.targets.length) fail('Wrong number of values for unpacking assignment.', n)
          values = Array.from({ length: seq.length() }, (_, i) => seq.get(i))
        }
        if (values.length !== n.targets.length) fail('Wrong number of values for unpacking assignment.', n)
        n.targets.forEach((target, index) => {
          const ref = pythonTarget(target, sc)
          ref.set(values[index])
          recordWrite(target, ref.text, undefined, values[index])
        })
        lastAssign = { text: n.targets.map(src).join(', '), old: undefined, nw: values }
        return null
      }
      case 'LogicalExpression': {
        const l = ev(n.left, sc)
        const truth = python ? python.truth(l) : Boolean(l)
        const evaluateRight = n.operator === 'and' || n.operator === '&&' ? truth
          : n.operator === 'or' || n.operator === '||' ? !truth : l === null || l === undefined
        record('branch', n, evaluateRight ? 'The left side requires evaluating the right side.'
          : 'Short-circuit: the left side determines the result. Skip the right side.',
        { operator: n.operator, operands: [l], result: l, hasResult: !evaluateRight })
        return evaluateRight ? ev(n.right, sc) : l
      }
      case 'UnaryExpression': {
        if (n.operator === 'typeof' && n.argument.type === 'Identifier' && !sc.find(n.argument.name) && !(n.argument.name in globals)) return 'undefined'
        const v = ev(n.argument, sc)
        if (python) {
          const result = n.operator === 'not' ? !python.truth(v) : n.operator === '~'
            ? Number(~BigInt(python.integer(v, n))) : python.binary(n.operator, 0, v, n)
          return recordCalculation(n, n.operator, [v], result)
        }
        let result
        switch (n.operator) {
          case '-': result = -primitive(v); break
          case '+': result = +primitive(v); break
          case '!': result = !v; break
          case '~': result = ~primitive(v); break
          case 'void': break
          case 'typeof': result = v instanceof Fn || v instanceof Native ? 'function' : v === null ? 'object' : typeof v; break
          default: return unsupported(n)
        }
        return recordCalculation(n, n.operator, [v], result)
      }
      case 'ConditionalExpression': {
        const condition = ev(n.test, sc)
        record('branch', n.test, condition ? 'Choose the true expression.' : 'Choose the false expression.', { operands: [condition] })
        return ev(condition ? n.consequent : n.alternate, sc)
      }
      case 'SequenceExpression': { let v; for (const e of n.expressions) v = ev(e, sc); return v }
      case 'ArrayExpression':
        if (python) python.reserve(n.elements.length, n)
        return n.elements.map((e) => { if (!e || e.type === 'SpreadElement') unsupported(e || n); return ev(e, sc) })
      case 'ObjectExpression': {
        if (python) python.reserve(n.properties.length, n)
        const o = Object.create(null)
        for (const p of n.properties) {
          if (p.type !== 'Property' || p.kind !== 'init' || p.method) unsupported(p)
          const key = p.computed ? boundValue(String(primitive(ev(p.key, sc)))) : p.key.type === 'Identifier' ? p.key.name : p.key.value
          o[key] = ev(p.value, sc)
        }
        return o
      }
      case 'FunctionExpression':
      case 'ArrowFunctionExpression':
        return new Fn((n.id && n.id.name) || 'anonymous', n, sc)
      case 'MemberExpression': {
        const object = ev(n.object, sc), key = python ? keyOf(n, sc) : jsKey(n, sc)
        const count = reads.length
        const value = python ? (n.computed ? python.subscript(object, key, n).get() : python.attribute(object, key, n))
          : getMember(object, key)
        recordValue(n, value, reads.length > count ? reads.at(-1) : undefined)
        return value
      }
      case 'CallExpression': {
        const f = ev(n.callee, sc)
        const args = n.arguments.map((a, i) => {
          if (a.type === 'SpreadElement') unsupported(a)
          const value = ev(a, sc)
          record('argument', a, `Use this value as argument ${i + 1}.`, { result: value, hasResult: true })
          return value
        })
        if (f instanceof Native) {
          try {
            const previousPrint = lastPrint
            const value = boundValue(f.f(...args))
            const prints = previousPrint !== lastPrint || f.name === 'print' || f.name === 'console.log'
            const mutates = prints || ['push', 'pop', 'shift', 'unshift', 'reverse', 'append'].includes(f.name)
            record(prints ? 'output' : mutates ? 'write' : 'invoke', n.callee,
              prints ? `Write ${fmt(lastPrint).slice(0, 100)} to the output.` : `Run the built-in ${src(n.callee)}.`,
              { operands: args, result: value, hasResult: true, mutates })
            return value
          }
          catch (error) {
            if (python && error instanceof Stop && error.line === null) error.line = n.loc.start.line
            throw error
          }
        }
        if (!(f instanceof Fn)) return fail(`TypeError: ${src(n.callee)} is not a function`, n)
        return callFn(f, args, n)
      }
      case 'UpdateExpression': {
        const d = n.operator === '++' ? 1 : -1
        const t = n.argument
        if (t.type === 'Identifier') {
          const s = sc.find(t.name)
          if (!s) return fail(`ReferenceError: ${t.name} is not defined`, t)
          if (s.consts.has(t.name)) return fail('TypeError: Assignment to constant variable.', t)
          const old = s.vars.get(t.name)
          recordValue(t, old)
          const nw = recordCalculation(n, n.operator, [old], binary('+', old, d))
          s.vars.set(t.name, nw); lastAssign = { text: t.name, old, nw }
          recordWrite(t, t.name, old, nw)
          return n.prefix ? nw : old
        }
        if (t.type === 'MemberExpression') {
          const obj = ev(t.object, sc), key = jsKey(t, sc)
          checkWrite(obj, key)
          const old = getMember(obj, key)
          recordValue(t, old)
          const nw = recordCalculation(n, n.operator, [old], binary('+', old, d))
          if (key === 'length' && Array.isArray(obj)) checkWrite(obj, key, nw)
          obj[key] = nw; lastAssign = { text: nameOf(t, key), old, nw }
          recordWrite(t, lastAssign.text, old, nw)
          return n.prefix ? nw : old
        }
        return unsupported(t)
      }
      case 'AssignmentExpression': {
        if (python) return pythonAssign(n, sc)
        const t = n.left, op = n.operator
        if (t.type === 'Identifier') {
          const s = sc.find(t.name)
          if (!s) return fail(`ReferenceError: ${t.name} is not defined`, t)
          const old = s.vars.get(t.name)
          if (op !== '=') recordValue(t, old)
          const right = ev(n.right, sc)
          const nw = op === '=' ? right : recordCalculation(n, op.slice(0, -1), [old, right], binary(op.slice(0, -1), old, right))
          if (s.consts.has(t.name)) return fail('TypeError: Assignment to constant variable.', t)
          if (nw instanceof Fn && nw.name === 'anonymous') nw.name = t.name
          s.vars.set(t.name, nw); lastAssign = { text: t.name, old, nw }
          recordWrite(t, t.name, old, nw)
          return nw
        }
        if (t.type === 'MemberExpression') {
          const obj = ev(t.object, sc), key = jsKey(t, sc)
          checkWrite(obj, key)
          const old = Object.hasOwn(obj, key) ? obj[key] : undefined
          if (op !== '=') recordValue(t, old)
          const right = ev(n.right, sc)
          const nw = op === '=' ? right : recordCalculation(n, op.slice(0, -1), [old, right], binary(op.slice(0, -1), old, right))
          if (key === 'length' && Array.isArray(obj)) checkWrite(obj, key, nw)
          obj[key] = nw; lastAssign = { text: nameOf(t, key), old, nw }
          recordWrite(t, lastAssign.text, old, nw)
          return nw
        }
        return unsupported(t)
      }
      default: return unsupported(n)
    }
  }

  // ---------- function calls ----------
  function pythonLocals(node, scope) {
    if (node.type === 'FunctionDeclaration') scope.vars.set(node.id.name, undefined)
    else if (node.type === 'ExpressionStatement' && node.expression.type === 'AssignmentExpression' && node.expression.left.type === 'Identifier') {
      scope.vars.set(node.expression.left.name, undefined)
    } else if (node.type === 'ExpressionStatement' && node.expression.type === 'PythonUnpackAssignment') {
      for (const target of node.expression.targets) if (target.type === 'Identifier') scope.vars.set(target.name, undefined)
    } else if (node.type === 'BlockStatement') node.body.forEach((statement) => pythonLocals(statement, scope))
    else if (node.type === 'IfStatement') {
      pythonLocals(node.consequent, scope)
      if (node.alternate) pythonLocals(node.alternate, scope)
    } else if (node.type === 'WhileStatement' || node.type === 'PythonForStatement') {
      if (node.id) scope.vars.set(node.id.name, undefined)
      pythonLocals(node.body, scope)
    }
  }

  function callFn(f, args, node, receiver, showReturn) {
    if (frames.length > DEPTH_LIMIT) {
      throw new Stop('error', 'RangeError: Maximum call stack size exceeded. A function keeps calling itself without stopping (missing base case?).', node.loc.start.line)
    }
    const frame = { id: ++frameSeq, fn: f.name, callLine: node.loc.start.line, scope: null, cur: null, returnType: f.node.javaType }
    const scope = new Scope(f.scope)
    frame.scope = frame.cur = scope
    const bound = []
    if (python) {
      if (f.node.params.length !== args.length) fail(`${f.name}() expects ${f.node.params.length} arguments.`, node)
      pythonLocals(f.node.body, scope)
    }
    if (java) java.prepareCall(f.node, scope, args, receiver)
    f.node.params.forEach((p, i) => {
      let name, v = args[i]
      if (p.type === 'Identifier') name = p.name
      else if (p.type === 'AssignmentPattern' && p.left.type === 'Identifier') { name = p.left.name; if (v === undefined) v = ev(p.right, scope) }
      else unsupported(p)
      if (!java) scope.vars.set(name, v)
      bound.push(`${name} = ${fmt(v)}`)
    })
    const label = `${f.name}(${args.map((a) => fmt(a)).join(', ')})`
    callCount++
    const callId = calls.length
    calls.push({ id: callId, parent: callStack.length ? callStack[callStack.length - 1] : null, label, startStep: steps.length, endStep: null, ret: null })
    frames.push(frame); callStack.push(callId)
    emit('call', f.node.loc.start.line, `Call ${label}: a new frame is pushed onto the call stack${bound.length ? ' with ' + bound.join(', ') : ''}`, false, false, f.node.id)
    for (const p of f.node.params) {
      const id = p.type === 'AssignmentPattern' ? p.left : p
      record('bind', id, `The new frame has a parameter named ${id.name}.`, { result: scope.vars.get(id.name), hasResult: true })
    }
    let ret, line, returnNode
    if (f.node.body.type !== 'BlockStatement') { ret = ev(f.node.body, scope); line = f.node.body.loc.start.line }
    else {
      const c = execBody(f.node.body.body, scope)
      if (c && c.type === 'return') { ret = c.value; line = c.line; returnNode = c.node }
      else {
        if (isCpp && f.node === ast.entry.method) ret = 0
        else if (java && f.node.javaType !== 'void') fail(`${f.name}() must return a value.`, f.node)
        if (python) ret = null
        if (java && c) fail(`${c.type} must be inside a loop.`, f.node)
        line = f.node.body.loc.end.line
      }
    }
    frames.pop(); callStack.pop()
    const isVoid = java && f.node.javaType === 'void'
    if (showReturn && !isVoid) returned = fmt(ret)
    calls[callId].endStep = steps.length; calls[callId].ret = isVoid ? 'void' : fmt(ret)
    emit('return', line, isVoid ? `${label} finishes and its frame is popped off the call stack`
      : `${label} returns ${fmt(ret)}; its frame is popped off the call stack`, false, false, returnNode)
    lastAssign = null; lastPrint = null
    return ret
  }

  // ---------- statements ----------
  const describeAssign = (a) => (a.old === undefined ? `${a.text} is set to ${fmt(a.nw)}` : `${a.text} becomes ${fmt(a.nw)} (was ${fmt(a.old)})`)

  function test(node, sc) {
    reads = []; lastBin = null
    if (java) return java.bool(node, sc)
    const value = ev(node, sc)
    return python ? python.truth(value) : !!value
  }
  function condText(node, t) {
    const word = t ? 'true' : 'false'
    if (node.type === 'Literal') return `the condition is always ${word}`
    if ((node.type === 'BinaryExpression' || node.type === 'PythonCompare') && lastBin) return `${src(node)} → ${fmt(lastBin.l)} ${lastBin.op} ${fmt(lastBin.r)} is ${word}`
    return `${src(node)} is ${word}`
  }
  function exprStep(expr, sc, line) {
    lastAssign = null; lastPrint = null
    const c0 = callCount
    ev(expr, sc)
    if (lastAssign) emit('line', line, describeAssign(lastAssign), false, false, expr)
    else if (lastPrint !== null) emit('line', line, `Print ${JSON.stringify(lastPrint)} to the console`, false, false, expr)
    else if (callCount === c0) emit('line', line, `Run ${src(expr)}`, false, false, expr)
  }
  function execBody(body, scope) {
    const fr = cur(), prev = fr.cur
    fr.cur = scope
    try {
      if (!python) for (const s of body) if (s.type === 'FunctionDeclaration') scope.vars.set(s.id.name, new Fn(s.id.name, s, scope))
      for (const s of body) { const c = exec(s, scope); if (c) return c }
    } finally { fr.cur = prev }
    return undefined
  }
  function loopCompletion(c) { // returns 'break' | 'continue' | completion to propagate | undefined
    if (!c) return undefined
    return c.type === 'break' ? 'break' : c.type === 'continue' ? 'continue' : c
  }

  function exec(n, sc) {
    tick()
    const line = n.loc.start.line
    switch (n.type) {
      case 'FunctionDeclaration':
        if (python) { sc.vars.set(n.id.name, new Fn(n.id.name, n, sc)); emit('line', line, `Define ${n.id.name}()`, false, false, n.id) }
        return undefined
      case 'EmptyStatement':
        record('evaluate', n, 'This empty statement performs no action.')
        return undefined
      case 'BlockStatement': return execBody(n.body, python ? sc : new Scope(sc))
      case 'VariableDeclaration': {
        const parts = []
        for (const d of n.declarations) {
          if (d.id.type !== 'Identifier') unsupported(d.id)
          const v = java ? java.declare(d, sc, n.kind === 'const') : d.init ? ev(d.init, sc) : undefined
          if (v instanceof Fn && v.name === 'anonymous') v.name = d.id.name
          if (!java) declare(n.kind, d.id.name, v, sc)
          record('write', d.id, d.init ? `Declare ${d.id.name} and store its initial value.` : `Declare ${d.id.name} without an initial value.`,
            { result: v, hasResult: Boolean(d.init), mutates: true })
          parts.push(v instanceof Fn ? `${d.id.name} as a function`
            : !d.init ? `${d.id.name} (no value yet, so it is undefined)` : `${d.id.name} and set it to ${fmt(v)}`)
        }
        emit('line', line, `Declare ${parts.join('; ')}`, false, false, n)
        return undefined
      }
      case 'ExpressionStatement': exprStep(n.expression, sc, line); return undefined
      case 'CppOutputStatement':
        java.output(n, sc)
        emit('line', line, `Write to the console with ${src(n)}`, false, false, n)
        return undefined
      case 'ReturnStatement': {
        const value = java ? java.ret(n, sc, cur().returnType) : n.argument ? ev(n.argument, sc) : python ? null : undefined
        record('result', n, n.argument ? 'Pass this value back to the caller.' : 'Leave the function without an explicit value.',
          { result: value, hasResult: Boolean(n.argument) })
        return { type: 'return', value, line, node: n }
      }
      case 'BreakStatement': emit('line', line, 'break: leave the loop immediately', false, false, n); return { type: 'break' }
      case 'ContinueStatement': emit('line', line, 'continue: skip to the next loop iteration', false, false, n); return { type: 'continue' }
      case 'IfStatement': {
        const t = test(n.test, sc)
        emit('cond', n.test.loc.start.line,
          `Check ${condText(n.test, t)}, so ${t ? 'run the if branch' : n.alternate ? 'run the else branch' : 'skip the if branch'}`, true, false, n.test)
        if (t) return exec(n.consequent, sc)
        return n.alternate ? exec(n.alternate, sc) : undefined
      }
      case 'WhileStatement':
        for (;;) {
          const t = test(n.test, sc)
          emit('cond', n.test.loc.start.line, `Check ${condText(n.test, t)}, so ${t ? 'run the loop body' : 'the loop ends'}`, true, false, n.test)
          if (!t) return undefined
          const r = loopCompletion(exec(n.body, sc))
          if (r === 'break') return undefined
          if (r && r !== 'continue') return r
        }
      case 'ForStatement': {
        const fs = new Scope(sc), fr = cur(), prev = fr.cur
        fr.cur = fs
        try {
          if (n.init) { if (n.init.type === 'VariableDeclaration') exec(n.init, fs); else exprStep(n.init, fs, n.init.loc.start.line) }
          for (;;) {
            if (n.test) {
              const t = test(n.test, fs)
              emit('cond', n.test.loc.start.line, `Check ${condText(n.test, t)}, so ${t ? 'run the loop body' : 'the loop ends'}`, true, false, n.test)
              if (!t) return undefined
            }
            const r = loopCompletion(exec(n.body, fs))
            if (r === 'break') return undefined
            if (r && r !== 'continue') return r
            if (n.update) exprStep(n.update, fs, n.update.loc.start.line)
          }
        } finally { fr.cur = prev }
      }
      case 'PythonForStatement': case 'ForEachStatement': {
        const iterable = python?.iterable(ev(n.collection, sc), n.collection)
        const next = python ? (index) => index < iterable.length() ? { value: iterable.get(index) } : null : java.iterable(n.collection, sc)
        const fr = cur()
        const previous = fr.cur
        try {
          for (let index = 0; ; index++) {
            const item = next(index)
            if (!item) {
              fr.cur = previous
              emit('cond', line, `No more elements in ${src(n.collection)}, so the loop ends`, false, false, n.collection)
              return undefined
            }
            const iteration = python ? sc : new Scope(sc)
            fr.cur = iteration
            const value = python ? item.value : java.iterationVariable(n, iteration, item)
            if (python) sc.vars.set(n.id.name, value)
            record('write', n.id, `Bind item ${index + 1} from ${src(n.collection)} to ${n.id.name}.`,
              { result: value, hasResult: true, mutates: true })
            emit('cond', line, `Take the next element from ${src(n.collection)} and set ${n.id.name} to ${fmt(value)}`, false, false, n.id)
            const completion = loopCompletion(exec(n.body, iteration))
            if (completion === 'break') return undefined
            if (completion && completion !== 'continue') return completion
          }
        } finally { fr.cur = previous }
      }
      default: return unsupported(n)
    }
  }

  // ---------- run ----------
  const gScope = new Scope(null)
  frames.push({ id: 0, fn: 'global', callLine: 0, scope: gScope, cur: gScope })
  let status = 'done', message = '', line = null
  try {
    const args = java?.entryArgs()
    emit('start', null, 'Press Play or Next to run the code one step at a time.')
    if (java) java.start(cur(), args)
    else execBody(ast.body, gScope)
    emit('end', null, 'The program finished.', false, true)
  } catch (e) {
    if (java && !steps.length && e instanceof Stop && e.kind === 'error') {
      return { steps: [], calls: [], status: 'syntax', message: e.message, line: e.line }
    }
    const lastLine = steps.length ? steps[steps.length - 1].line : null
    if (e instanceof Stop && e.kind === 'limit') {
      status = 'limit'
      message = e.message || `Stopped after ${steps.length} steps. This looks like an infinite loop (or a very long program). Check your loop condition.`
    } else {
      status = 'error'
      message = e instanceof Stop || e instanceof Error ? e.message : String(e)
      line = (e instanceof Stop && e.line) || failedNode?.loc.start.line || lastLine
      try { emit('error', line ?? failedNode?.loc.start.line, `Error: ${message}`, false, true, failedNode) } catch { /* ignore */ }
    }
  }
  return { steps, calls, status, message, line, limit, detail: detail.result() }
}
