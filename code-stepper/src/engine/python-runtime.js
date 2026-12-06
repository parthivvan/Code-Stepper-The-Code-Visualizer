class Range {
  constructor(start, stop, step) {
    this.start = start
    this.stop = stop
    this.step = step
    this.length = Math.max(0, Math.ceil((stop - start) / step))
  }
}

const dictionary = (value) => value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === null
const numeric = (value) => typeof value === 'number' || typeof value === 'boolean'
const MAX_ITEMS = 10000

export function pythonRuntime({ fail, tick, native, readIndex, print, format }) {
  let allocated = 0
  function reserve(size, n) {
    allocated += size
    if (allocated > MAX_ITEMS) fail(`Python collections exceeded the limit of ${MAX_ITEMS} items per run.`, n)
  }

  function truth(value) {
    if (Array.isArray(value) || value instanceof Range) return value.length !== 0
    if (dictionary(value)) return Object.keys(value).length !== 0
    return Boolean(value)
  }

  function iterable(value, n) {
    if (value instanceof Range) {
      return { length: () => value.length, get: (i) => value.start + i * value.step }
    }
    const items = typeof value === 'string' ? Array.from(value) : dictionary(value) ? Object.keys(value) : value
    if (!Array.isArray(items)) fail('Expected a Python list, range, dictionary, or string.', n)
    return { length: () => items.length, get: (i) => items[i] }
  }

  function equal(a, b, n, depth = 0) {
    tick()
    if (a === b) return true
    if (numeric(a) && numeric(b)) return Number(a) === Number(b)
    if (depth > 100) fail('Python comparison exceeded the recursion limit.', n)
    if (Array.isArray(a) && Array.isArray(b)) {
      return a.length === b.length && a.every((item, index) => equal(item, b[index], n, depth + 1))
    }
    if (dictionary(a) && dictionary(b)) {
      const keys = Object.keys(a)
      return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && equal(a[key], b[key], n, depth + 1))
    }
    return false
  }

  function binary(op, a, b, n, inPlace = false) {
    if (op === '==' || op === '!=') return equal(a, b, n) === (op === '==')
    if (op === 'is' || op === 'is not') return (a === b) === (op === 'is')
    if (op === 'in' || op === 'not in') {
      let found
      if (typeof b === 'string' && typeof a === 'string') found = b.includes(a)
      else if (dictionary(b)) found = typeof a === 'string' && Object.hasOwn(b, a)
      else if (b instanceof Range) {
        const index = numeric(a) ? (Number(a) - b.start) / b.step : NaN
        found = Number.isInteger(index) && index >= 0 && index < b.length
      } else if (Array.isArray(b)) found = b.some((item) => equal(item, a, n))
      else return fail('Unsupported operands for Python membership test.', n)
      return found === (op === 'in')
    }
    if (op === '+' && Array.isArray(a) && Array.isArray(b)) {
      reserve(inPlace ? b.length : a.length + b.length, n)
      if (inPlace) { a.push(...b); return a }
      return a.concat(b)
    }
    if (op === '+' && typeof a === 'string' && typeof b === 'string') {
      reserve(a.length + b.length, n)
      return a + b
    }
    if (op === '*' && (typeof a === 'string' || typeof b === 'string')) {
      const text = typeof a === 'string' ? a : b
      const count = Math.max(0, integer(typeof a === 'string' ? b : a, n))
      if (!text || !count) return ''
      reserve(text.length * count, n)
      return text.repeat(count)
    }
    if (op === '*' && (Array.isArray(a) || Array.isArray(b))) {
      const items = Array.isArray(a) ? a : b
      const count = Math.max(0, integer(Array.isArray(a) ? b : a, n))
      const length = items.length * count
      reserve(length, n)
      const repeated = Array.from({ length }, (_, index) => items[index % items.length])
      if (inPlace && items === a) { a.splice(0, a.length, ...repeated); return a }
      return repeated
    }
    const ordered = ['<', '<=', '>', '>='].includes(op)
    if (!(numeric(a) && numeric(b)) && !(ordered && typeof a === 'string' && typeof b === 'string')) {
      return fail(`Unsupported operands for Python operator ${op}.`, n)
    }
    if (numeric(a) && numeric(b)) { a = Number(a); b = Number(b) }
    if (['/', '//', '%'].includes(op) && b === 0) fail('ZeroDivisionError: division by zero.', n)
    switch (op) {
      case '+': return a + b
      case '-': return a - b
      case '*': return a * b
      case '/': return a / b
      case '//': return Math.floor(a / b)
      case '%': {
        const remainder = a % b
        return remainder && (remainder < 0) !== (b < 0) ? remainder + b : remainder || 0
      }
      case '**': {
        if (a === 0 && b < 0) fail('ZeroDivisionError: zero cannot be raised to a negative power.', n)
        const value = a ** b
        if (!Number.isFinite(value)) fail('Python exponentiation exceeded the supported numeric range.', n)
        return value
      }
      case '<': return a < b
      case '<=': return a <= b
      case '>': return a > b
      case '>=': return a >= b
      case '&': return Number(BigInt(integer(a, n)) & BigInt(integer(b, n)))
      case '|': return Number(BigInt(integer(a, n)) | BigInt(integer(b, n)))
      case '^': return Number(BigInt(integer(a, n)) ^ BigInt(integer(b, n)))
      case '<<': case '>>': {
        const shift = integer(b, n)
        if (shift < 0 || shift > 53) fail('Unsupported Python shift count.', n)
        const value = BigInt(integer(a, n))
        return integer(Number(op === '<<' ? value << BigInt(shift) : value >> BigInt(shift)), n)
      }
      default: return fail(`Unsupported Python operator ${op}.`, n)
    }
  }

  function integer(value, n) {
    if (!numeric(value) || !Number.isSafeInteger(Number(value))) fail('Expected a Python integer within the supported numeric range.', n)
    return Number(value)
  }

  function indexOf(key, length, n) {
    const i = integer(key, n)
    const index = i < 0 ? length + i : i
    if (index < 0 || index >= length) fail('IndexError: Python index out of range.', n)
    return index
  }

  function subscript(value, key, n) {
    if (Array.isArray(value)) {
      const i = indexOf(key, value.length, n)
      return { get: () => { readIndex(value, i); return value[i] }, set: (item) => { value[i] = item } }
    }
    if (dictionary(value) && typeof key === 'string') {
      return {
        get: () => Object.hasOwn(value, key) ? value[key] : fail(`KeyError: ${format(key)}.`, n),
        set: (item) => { if (!Object.hasOwn(value, key)) reserve(1, n); value[key] = item },
      }
    }
    if (typeof value === 'string' || value instanceof Range) {
      const seq = iterable(value, n)
      const i = indexOf(key, seq.length(), n)
      return { get: () => seq.get(i), set: () => fail('Python strings and ranges are immutable.', n) }
    }
    return fail('Unsupported Python subscript.', n)
  }

  function attribute(value, name, n) {
    if (Array.isArray(value) && name === 'append') return native((...args) => {
      if (args.length !== 1) fail('list.append() expects one argument.', n)
      reserve(1, n)
      value.push(args[0])
      return null
    }, name)
    if (Array.isArray(value) && name === 'pop') return native((...args) => {
      if (args.length > 1) fail('list.pop() expects at most one argument.', n)
      return value.splice(indexOf(args.length ? args[0] : -1, value.length, n), 1)[0]
    }, name)
    return fail(`Unsupported Python attribute: ${name}.`, n)
  }

  const builtins = {
    print: (...args) => {
      print(args)
      return null
    },
    range: (...args) => {
      if (args.length < 1 || args.length > 3) fail('range() expects one to three integer arguments.')
      const values = args.map((value) => integer(value))
      const [start, stop, step = 1] = values.length === 1 ? [0, values[0]] : values
      if (!step) fail('ValueError: range() step cannot be zero.')
      return new Range(start, stop, step)
    },
    len: (...args) => {
      if (args.length !== 1) fail('len() expects one argument.')
      return iterable(args[0]).length()
    },
    list: (...args) => {
      if (!args.length) return []
      if (args.length !== 1) fail('list() expects at most one argument.')
      const seq = iterable(args[0])
      reserve(seq.length())
      return Array.from({ length: seq.length() }, (_, i) => seq.get(i))
    },
  }

  return { binary, truth, iterable, subscript, attribute, reserve, builtins, integer }
}
