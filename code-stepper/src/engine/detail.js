const MAX_OPERATIONS = 10000
const MAX_BYTES = 4 * 1024 * 1024
const encoder = new TextEncoder()
const bytes = (value) => encoder.encode(JSON.stringify(value)).length
const names = {
  '+': 'Addition', '-': 'Subtraction', '*': 'Multiplication', '/': 'Division', '//': 'Floor division',
  '%': 'Remainder', '**': 'Exponentiation', '<': 'Less-than comparison', '<=': 'Less-than-or-equal comparison',
  '>': 'Greater-than comparison', '>=': 'Greater-than-or-equal comparison', '==': 'Equality comparison',
  '!=': 'Inequality comparison', '===': 'Strict equality comparison', '!==': 'Strict inequality comparison',
  '^': 'Bitwise XOR', '|': 'Bitwise OR', '&': 'Bitwise AND', '~': 'Bitwise complement',
  '<<': 'Left shift', '>>': 'Right shift', '>>>': 'Unsigned right shift', '++': 'Increment', '--': 'Decrement',
  '!': 'Logical negation', not: 'Logical negation', in: 'Membership test', 'not in': 'Non-membership test',
  is: 'Identity test', 'is not': 'Non-identity test', typeof: 'Type check',
}

export function operationName(operator, unary = false) {
  if (unary && operator === '-') return 'Numeric negation (-)'
  if (unary && operator === '+') return 'Unary plus (+)'
  return Object.hasOwn(names, operator) ? `${names[operator]} (${operator})` : `Operator ${operator}`
}

export function createDetailTrace(snapshot) {
  const entries = [], states = []
  let size = 0, operations = 0, truncated = false
  let step = -1, state = null, stateIndex = null, scope = null

  return {
    get enabled() { return !truncated },
    checkpoint(index, value, currentScope) {
      if (truncated) return
      const entry = { step: index }
      size += bytes(entry) + 1
      if (size > MAX_BYTES) { truncated = true; return }
      entries.push(entry)
      step = index
      state = value
      stateIndex = null
      scope = currentScope
    },
    operation(item, currentScope, mutates) {
      if (truncated || step < 0) return
      if (operations >= MAX_OPERATIONS) { truncated = true; return }
      const fresh = mutates || scope !== currentScope
      const nextState = fresh ? snapshot(state) : null
      if (fresh && !nextState) { truncated = true; return }
      const entry = { ...item, step, state: fresh ? states.length : stateIndex, fresh }
      size += bytes(entry) + 1 + (fresh ? bytes(nextState) + 1 : 0)
      if (size > MAX_BYTES) { truncated = true; return }
      if (fresh) {
        states.push(nextState)
        state = nextState
        stateIndex = entry.state
        scope = currentScope
      }
      operations++
      entries.push(entry)
    },
    result() { return { entries, states, truncated } },
  }
}

export function sourceSpan(node, code, operator) {
  if (!Number.isInteger(node?.start) || !Number.isInteger(node.end)) return null
  let { start, end } = node
  if (operator) {
    const left = node.left ?? (node.prefix === false ? node.argument : null)
    const right = node.right ?? (node.prefix === false ? null : node.argument)
    const offset = left?.end ?? start
    const gap = code.slice(offset, right?.start ?? end)
    const floorDivision = operator === '//' || operator === '//='
    const masked = gap.replace(floorDivision ? /#[^\r\n]*/g : /\/\*[\s\S]*?\*\/|(?:\/\/|#)[^\r\n]*/g,
      (comment) => ' '.repeat(comment.length))
    const pattern = operator === 'not in' ? /\bnot\s+in\b/ : operator === 'is not' ? /\bis\s+not\b/ : null
    const match = pattern?.exec(masked)
    const at = pattern ? (match?.index ?? -1) : masked.indexOf(operator)
    if (at >= 0) { start = offset + at; end = start + (match?.[0].length ?? operator.length) }
  } else if (node.type === 'MemberExpression' && !node.computed) {
    start = node.property.start
    end = node.property.end
  }
  const line = start === node.start ? node.loc.start.line
    : node.loc.start.line + (code.slice(node.start, start).match(/\r\n|[\r\n]/g)?.length ?? 0)
  return { start, end, line }
}
