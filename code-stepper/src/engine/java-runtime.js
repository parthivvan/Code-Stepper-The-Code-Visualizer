const arrayType = (type) => type?.endsWith('[]')
const numeric = (type) => type === 'int' || type === 'double'
const typed = (value, type) => ({ value, type })
const defaultValue = (type) => numeric(type) ? 0 : type === 'boolean' ? false : null
const MAX_ARRAY_CELLS = 10000

export function javaRuntime(program, { scope, fail, tick, readIndex, print, call, binop, describe, assignments, comparisons, staticField, detail, detailValue, detailFailure, boundValue }) {
  const instances = new WeakMap()
  const lists = new WeakMap()
  const classes = new Map()
  const bindings = new WeakMap()
  let arrayCells = 0
  const types = (sc) => {
    if (!bindings.has(sc)) bindings.set(sc, new Map())
    return bindings.get(sc)
  }
  const validType = (type) => ['int', 'double', 'boolean', 'String', INTEGER_LIST].includes(type) ||
    program.classes.has(type) || (arrayType(type) && validType(type.slice(0, -2)))

  function convert(item, type, n) {
    if (!validType(type)) fail(`Unsupported Java type: ${type}.`, n)
    if (item.type === type || (type === 'double' && item.type === 'int')) return item.value
    if (program.cpp && type === 'boolean' && numeric(item.type)) return Boolean(item.value)
    if (program.cpp && type === 'int' && item.type === 'double') return cast(item, 'int', n).value
    if (item.type === 'null' && !numeric(type) && type !== 'boolean') return null
    return fail(`Cannot use a value of type ${item.type} as ${type}.`, n)
  }

  function bind(sc, name, item, type, constant, n) {
    const value = type === 'var' ? convert(item, item.type, n) : convert(item, type, n)
    types(sc).set(name, type === 'var' ? item.type : type)
    sc.vars.set(name, value)
    if (constant) sc.consts.add(name)
    return value
  }

  function vectorCopy(value, n) {
    reserveArray(value.length, n)
    const copy = value.slice()
    lists.set(copy, 0)
    return copy
  }

  function getClass(cls, frame) {
    if (classes.has(cls)) return classes.get(cls)
    const sc = scope(null)
    sc.javaClass = cls
    classes.set(cls, sc)
    if (frame) frame.scope = frame.cur = sc
    for (const [name, field] of cls.fields) {
      if (!field.isStatic) continue
      types(sc).set(name, field.javaType)
      sc.vars.set(name, defaultValue(field.javaType))
    }
    for (const [name, field] of cls.fields) {
      if (!field.isStatic) continue
      if (field.init) {
        const value = convert(evaluate(field.init, sc), field.javaType, field)
        sc.vars.set(name, value)
        staticField(cls.name, field, value)
      }
      if (field.kind === 'const') sc.consts.add(name)
    }
    return sc
  }

  function variable(sc, name) {
    return {
      type: types(sc).get(name), constant: sc.consts.has(name),
      get: () => sc.vars.get(name), set: (value) => sc.vars.set(name, value),
    }
  }

  function variableOwner(sc, name) {
    for (let s = sc; s; s = s.parent) {
      if (s.javaClass) return { cls: s.javaClass, receiver: sc.find('this')?.vars.get('this') }
      if (s.vars.has(name)) return { local: s }
    }
    return {}
  }

  function fieldReference(cls, receiver, name) {
    const field = cls.fields.get(name)
    if (!field) return null
    if (field.isStatic) return variable(getClass(cls), name)
    if (!receiver) return null
    return {
      type: field.javaType, constant: field.kind === 'const',
      get: () => receiver[name], set: (value) => { receiver[name] = value },
    }
  }

  function identifierReference(n, sc) {
    const { local, cls, receiver } = variableOwner(sc, n.name)
    return local ? variable(local, n.name) : cls ? fieldReference(cls, receiver, n.name) : null
  }

  function memberReference(n, sc) {
    const { value, type } = evaluate(n.object, sc)
    if (value === null) fail('NullPointerException: Cannot access a member on null.', n)
    if (arrayType(type)) {
      if (!n.computed && n.property.name === 'length') return { type: 'int', constant: true, get: () => value.length }
      if (n.computed) {
        const index = convert(evaluate(n.property, sc), 'int', n.property)
        if (index < 0 || index >= value.length) {
          fail(program.cpp ? `Index ${index} is outside an array of length ${value.length}.`
            : `ArrayIndexOutOfBoundsException: Index ${index}, length ${value.length}.`, n)
        }
        return {
          type: type.slice(0, -2),
          get: () => { readIndex(value, index); return value[index] },
          set: (item) => { value[index] = item },
        }
      }
    }
    if (program.cpp && type === INTEGER_LIST && n.computed) {
      const index = listIndex(value, evaluate(n.property, sc), n)
      return {
        type: 'int', constant: isConstIdentifier(n.object, sc),
        get: () => { readIndex(value, index); return value[index] },
        set: (item) => { value[index] = item },
      }
    }
    if (!n.computed && type === 'class') return fieldReference(value, null, n.property.name)
    if (!n.computed && instances.has(value)) return fieldReference(instances.get(value), value, n.property.name)
    return null
  }

  function isConstIdentifier(n, sc) {
    return n.type === 'Identifier' && identifierReference(n, sc)?.constant
  }

  function readReference(ref, n) {
    if (!ref) fail(`Unknown Java variable or field: ${describe(n)}.`, n)
    const value = ref.get()
    if (value === undefined) fail(`${describe(n)} has not been initialized.`, n)
    return typed(value, ref.type)
  }

  function arithmetic(operator, left, right, n) {
    const a = left.value
    const b = right.value
    const bothNumeric = numeric(left.type) && numeric(right.type)
    if (operator === '==' || operator === '!=') {
      if (!program.cpp && left.type === 'String' && right.type === 'String' && a !== null && b !== null) {
        fail('Use String.equals() to compare text in the visualizer.', n)
      }
      return typed(operator === '==' ? a === b : a !== b, 'boolean')
    }
    if (operator === '+' && (left.type === 'String' || right.type === 'String')) {
      return typed(display(left) + display(right), 'String')
    }
    if (['&', '|', '^'].includes(operator) && left.type === 'boolean' && right.type === 'boolean') {
      return typed(Boolean(binop(operator, a, b)), 'boolean')
    }
    if (!bothNumeric) return fail(`Operator ${operator} needs numeric operands.`, n)
    if (['<', '<=', '>', '>='].includes(operator)) return typed(binop(operator, a, b), 'boolean')
    if (['&', '|', '^', '<<', '>>', '>>>'].includes(operator)) {
      if (left.type !== 'int' || right.type !== 'int') fail(`Operator ${operator} needs int operands.`, n)
      return typed(binop(operator, a, b) | 0, 'int')
    }
    if (left.type === 'double' || right.type === 'double') return typed(binop(operator, a, b), 'double')
    if ((operator === '/' || operator === '%') && b === 0) fail('ArithmeticException: / by zero.', n)
    return typed(operator === '*' ? Math.imul(a, b) : binop(operator, a, b) | 0, 'int')
  }

  function cast(item, type, n) {
    if (!numeric(item.type)) return fail(`Cannot cast ${item.type} to ${type}.`, n)
    if (type === 'double') return typed(item.value, 'double')
    return typed(Math.max(-2147483648, Math.min(2147483647, item.value)) | 0, 'int')
  }

  function display(item) {
    if (item.value === null) return 'null'
    if (item.type === INTEGER_LIST) return '[' + item.value.join(', ') + ']'
    if (arrayType(item.type)) return arrayText(item)
    if (instances.has(item.value)) return item.type
    if (item.type === 'double' && Number.isInteger(item.value)) return `${item.value}.0`
    return String(item.value)
  }

  function arrayText(item) {
    const elementType = item.type.slice(0, -2)
    return '[' + item.value.map((value) => display(typed(value, elementType))).join(', ') + ']'
  }

  function reserveArray(size, n) {
    arrayCells += Math.max(1, size)
    if (arrayCells > MAX_ARRAY_CELLS) fail(`Java arrays exceeded the limit of ${MAX_ARRAY_CELLS} cells per run.`, n)
  }

  function createArray(n, sc) {
    if (!validType(n.javaType)) fail(`Unsupported Java type: ${n.javaType}.`, n)
    if (n.elements) {
      if (program.cpp && n.javaType === INTEGER_LIST) {
        reserveArray(n.elements.length, n)
        const vector = n.elements.map((element) => convert(evaluate(element, sc), 'int', element))
        lists.set(vector, 0)
        return vector
      }
      reserveArray(n.elements.length, n)
      return n.elements.map((element) => convert(evaluate(element, sc), n.javaType.slice(0, -2), element))
    }
    const sizes = n.sizes.map((size) => {
      const length = convert(evaluate(size, sc), 'int', size)
      if (length < 0) fail(`NegativeArraySizeException: ${length}.`, size)
      return length
    })
    function allocate(type, dimension) {
      const size = sizes[dimension]
      if (size === undefined) return defaultValue(type)
      reserveArray(size, n)
      return Array.from({ length: size }, () => allocate(type.slice(0, -2), dimension + 1))
    }
    return allocate(n.javaType, 0)
  }

  function fixedArray(n, sc) {
    const length = convert(evaluate(n.size, sc), 'int', n.size)
    if (length <= 0 || n.elements.length > length) fail('Invalid size or initializer for fixed-size array.', n)
    reserveArray(length, n)
    const type = n.javaType.slice(0, -2)
    const values = n.elements.map((item) => convert(evaluate(item, sc), type, item))
    values.length = length
    return values.fill(n.hasInitializer || sc.javaClass ? defaultValue(type) : undefined, n.elements.length)
  }

  function construct(cls, args, n) {
    const classScope = getClass(cls)
    const object = Object.create(null)
    instances.set(object, cls)
    const initScope = scope(classScope)
    bind(initScope, 'this', typed(object, cls.name), cls.name, true, n)
    for (const [name, field] of cls.fields) {
      if (!field.isStatic) object[name] = defaultValue(field.javaType)
    }
    for (const [name, field] of cls.fields) {
      if (!field.isStatic && field.init) object[name] = convert(evaluate(field.init, initScope), field.javaType, field)
    }
    if (cls.constructorNode) invoke(cls, cls.constructorNode, object, args, n)
    else if (args.length) fail(`${cls.name}() takes no arguments.`, n)
    return object
  }

  function createObject(n, sc) {
    const args = n.arguments.map((arg) => evaluate(arg, sc))
    if (n.javaType === INTEGER_LIST) {
      if (args.length) fail('Use the no-argument ArrayList constructor.', n)
      const list = []
      lists.set(list, 0)
      return list
    }
    const cls = program.classes.get(n.javaType)
    if (!cls) fail(`Unsupported Java class: ${n.javaType}.`, n)
    return construct(cls, args, n)
  }

  function listCall(list, name, args, n) {
    if (!args.length && name === 'size') return typed(list.length, 'int')
    if (args.length === 1 && name === 'add') {
      const value = convert(args[0], 'int', n)
      reserveArray(1, n)
      list.push(value)
      lists.set(list, lists.get(list) + 1)
      return typed(true, 'boolean')
    }
    if (args.length === 1 && (name === 'get' || name === 'remove')) {
      const index = listIndex(list, args[0], n)
      if (name === 'get') {
        readIndex(list, index)
        return typed(list[index], 'int')
      }
      lists.set(list, lists.get(list) + 1)
      return typed(list.splice(index, 1)[0], 'int')
    }
    return fail(`Unsupported ArrayList call: ${name}().`, n)
  }

  function listIndex(list, argument, n) {
    const index = convert(argument, 'int', n)
    if (index < 0 || index >= list.length) fail(`Index ${index} is outside a collection of size ${list.length}.`, n)
    return index
  }

  function vectorCall(base, name, args, n, owner, sc) {
    if (!args.length && name === 'size') return typed(base.length, 'int')
    if (!args.length && name === 'empty') return typed(base.length === 0, 'boolean')
    if (!args.length && name === 'back') return listCall(base, 'get', [typed(base.length - 1, 'int')], n)
    if (name === 'at') return listCall(base, 'get', args, n)
    if (isConstIdentifier(owner, sc)) fail('Cannot modify a const vector.', n)
    if (name === 'push_back' && args.length === 1) {
      listCall(base, 'add', args, n)
      return typed(undefined, 'void')
    }
    if (name === 'pop_back' && !args.length) {
      listCall(base, 'remove', [typed(base.length - 1, 'int')], n)
      return typed(undefined, 'void')
    }
    return fail(`Unsupported vector call: ${name}().`, n)
  }

  function invoke(cls, method, receiver, args, n, showReturn = false) {
    if (method.params.length !== args.length) fail(`${method.id.name}() expects ${method.params.length} arguments.`, n)
    const values = method.params.map((param, i) => {
      const value = convert(args[i], param.javaType, n)
      return program.cpp && param.javaType === INTEGER_LIST && !param.byRef ? vectorCopy(value, n) : value
    })
    const result = call(method, getClass(cls), values, n, receiver, showReturn)
    return typed(result, method === cls.constructorNode ? 'void' : method.javaType)
  }

  function builtin(owner, name, args, n) {
    if (owner === 'System.out' && (name === 'println' || name === 'print') &&
      (args.length === 1 || (args.length === 0 && name === 'println'))) {
      print(args.length ? display(args[0]) : '', name === 'println')
      return typed(undefined, 'void')
    }
    if (owner === 'Math') {
      const arity = { abs: 1, min: 2, max: 2, floor: 1, ceil: 1, sqrt: 1, pow: 2 }
      if (Object.hasOwn(arity, name) && args.length === arity[name] && args.every((arg) => numeric(arg.type))) {
        const type = ['abs', 'min', 'max'].includes(name) && args.every((arg) => arg.type === 'int') ? 'int' : 'double'
        const value = Math[name](...args.map((arg) => arg.value))
        return typed(type === 'int' ? value | 0 : value, type)
      }
    }
    if (owner === 'Arrays' && program.utilities.has('Arrays') && args.length === 1 && arrayType(args[0].type)) {
      if (name === 'toString') return typed(display(args[0]), 'String')
      if (name === 'sort' && numeric(args[0].type.slice(0, -2)) && args[0].value !== null) {
        args[0].value.sort((a, b) => a - b)
        return typed(undefined, 'void')
      }
    }
    return fail(`Unsupported Java call: ${owner}.${name}().`, n)
  }

  function methodCall(n, sc) {
    const target = n.callee
    const argumentsOf = () => n.arguments.map((arg, index) => {
      const item = evaluate(arg, sc)
      detail('argument', arg, `Use this value as argument ${index + 1}.`, { result: item.value, hasResult: true })
      return item
    })
    const builtIn = (invoke, kind = 'invoke') => {
      const args = argumentsOf()
      const item = invoke(args)
      detail(kind, target, kind === 'output' ? 'Write the value to the output.' : `Run ${describe(target)}.`,
        { operands: args.map((arg) => arg.value), result: item.value, hasResult: item.type !== 'void',
          mutates: kind === 'output' || kind === 'write' })
      return item
    }
    if (target.type === 'Identifier') {
      const { cls, receiver } = variableOwner(sc, target.name)
      const method = cls?.methods.get(target.name)
      if (!method || (!method.isStatic && !receiver)) return fail(`Unknown Java method: ${target.name}().`, n)
      return invoke(cls, method, method.isStatic ? null : receiver, argumentsOf(), n)
    }
    if (target.type !== 'MemberExpression' || target.computed) return fail('Expected a Java method name.', target)
    const name = target.property.name
    const owner = target.object
    if (owner.type === 'MemberExpression' && !owner.computed && owner.object.type === 'Identifier' &&
      owner.object.name === 'System' && owner.property.name === 'out' && !identifierReference(owner.object, sc)) {
      return builtIn((args) => builtin('System.out', name, args, n), 'output')
    }
    const base = evaluate(owner, sc)
    if (base.type === 'library') return builtIn((args) => builtin(base.value, name, args, n), name === 'sort' ? 'write' : 'invoke')
    if (base.type === INTEGER_LIST && base.value !== null) {
      return builtIn((args) => program.cpp ? vectorCall(base.value, name, args, n, owner, sc) : listCall(base.value, name, args, n),
        ['add', 'remove', 'push_back', 'pop_back'].includes(name) ? 'write' : 'invoke')
    }
    const args = argumentsOf()
    if (base.value === null) return fail('NullPointerException: Cannot call a method on null.', n)
    if (base.type === 'String') {
      if (name === 'length' && !args.length) return typed(base.value.length, 'int')
      if (name === 'equals' && args.length === 1) return typed(base.value === args[0].value, 'boolean')
    }
    const cls = base.type === 'class' ? base.value : instances.get(base.value)
    const method = cls?.methods.get(name)
    if (!method || (!method.isStatic && base.type === 'class')) return fail(`Unknown Java method: ${name}().`, n)
    return invoke(cls, method, method.isStatic ? null : base.value, args, n)
  }

  function update(n, sc, record) {
    const target = n.type === 'UpdateExpression' ? n.argument : n.left
    const ref = target.type === 'Identifier' ? identifierReference(target, sc)
      : target.type === 'MemberExpression' ? memberReference(target, sc) : null
    if (!ref) return fail(`Unknown or invalid Java assignment target: ${describe(target)}.`, target)
    if (ref.constant) return fail(`Cannot assign to final value ${describe(target)}.`, target)
    const old = ref.get()
    let next
    if (n.operator === '=') next = evaluate(n.right, sc)
    else {
      const left = readReference(ref, target)
      detailValue(target, left.value)
      const increment = n.type === 'UpdateExpression'
      const right = increment ? typed(1, 'int') : evaluate(n.right, sc)
      const operator = increment ? n.operator[0] : n.operator.slice(0, -1)
      next = arithmetic(operator, left, right, n)
      detail('evaluate', n, `${operationName(operator)} combines the current value and the right side.`,
        { operands: [left.value, right.value], result: next.value, hasResult: true, operator: n.operator })
      if (ref.type === 'int' && next.type === 'double') next = cast(next, 'int', n)
    }
    const value = convert(next, ref.type, n)
    if (program.cpp && ref.type === INTEGER_LIST && old) {
      const previous = old.slice()
      if (old !== value) {
        reserveArray(value.length, n)
        old.splice(0, old.length, ...value)
        lists.set(old, lists.get(old) + 1)
      }
      record({ text: describe(target), old: previous, nw: old })
      detail('write', target, `Update ${describe(target)}.`, { operands: [previous], result: old, hasResult: true, mutates: true })
      return typed(old, ref.type)
    }
    ref.set(value)
    record({ text: describe(target), old, nw: value })
    detail('write', target, `Store the result in ${describe(target)}.`, { operands: old === undefined ? undefined : [old], result: value, hasResult: true, mutates: true })
    return typed(n.prefix === false ? old : value, ref.type)
  }

  function bool(n, sc) {
    return convert(evaluate(n, sc), 'boolean', n)
  }
  function evaluate(n, sc) {
    try {
      const item = evaluateNode(n, sc)
      if (item.type === 'String') boundValue(item.value)
      detailValue(n, item.type === 'class' ? item.value.name : item.value)
      return item
    } catch (error) {
      detailFailure(n)
      throw error
    }
  }

  function evaluateNode(n, sc) {
    tick()
    switch (n.type) {
      case 'Literal':
        if (n.javaType === 'int' && n.value > 2147483647) fail('Java int literal is out of range.', n)
        return typed(n.value, n.javaType)
      case 'Identifier': {
        const ref = identifierReference(n, sc)
        if (ref) return readReference(ref, n)
        if (program.classes.has(n.name)) return typed(program.classes.get(n.name), 'class')
        if (n.name === 'Math' || program.utilities.has(n.name)) return typed(n.name, 'library')
        return readReference(null, n)
      }
      case 'MemberExpression': return readReference(memberReference(n, sc), n)
      case 'JavaArray': return typed(createArray(n, sc), n.javaType)
      case 'CppFixedArray': return typed(fixedArray(n, sc), n.javaType)
      case 'JavaNew': return typed(createObject(n, sc), n.javaType)
      case 'JavaCast': {
        const input = evaluate(n.argument, sc)
        const item = cast(input, n.javaType, n)
        detail('evaluate', n, `Convert the value to ${n.javaType}.`, { operands: [input.value], result: item.value, hasResult: true })
        return item
      }
      case 'CallExpression': return methodCall(n, sc)
      case 'AssignmentExpression': case 'UpdateExpression': return update(n, sc, assignments)
      case 'ConditionalExpression': {
        const condition = bool(n.test, sc)
        detail('branch', n.test, condition ? 'Choose the true expression.' : 'Choose the false expression.', { operands: [condition] })
        return evaluate(condition ? n.consequent : n.alternate, sc)
      }
      case 'SequenceExpression': {
        let item
        for (const expression of n.expressions) item = evaluate(expression, sc)
        return item
      }
      case 'LogicalExpression': {
        const left = bool(n.left, sc)
        const useRight = n.operator === '&&' ? left : !left
        detail('branch', n, useRight ? 'Evaluate the right side to finish the condition.'
          : 'Short-circuit: the left side determines the result. Skip the right side.',
        { operator: n.operator, operands: [left], result: left, hasResult: !useRight })
        return typed(useRight ? bool(n.right, sc) : left, 'boolean')
      }
      case 'BinaryExpression': {
        const left = evaluate(n.left, sc)
        const right = evaluate(n.right, sc)
        const result = arithmetic(n.operator, left, right, n)
        comparisons({ l: left.value, r: right.value, op: n.operator })
        detail('evaluate', n, `${operationName(n.operator)} uses the two operands.`,
          { operands: [left.value, right.value], result: result.value, hasResult: true, operator: n.operator })
        return result
      }
      case 'UnaryExpression': {
        if (n.operator === '!') {
          const value = bool(n.argument, sc)
          detail('evaluate', n, 'Invert the truth value.', { operands: [value], result: !value, hasResult: true, operator: '!' })
          return typed(!value, 'boolean')
        }
        if (n.operator === '-' && n.argument.type === 'Literal' && n.argument.javaType === 'int' && n.argument.value === 2147483648) {
          return typed(-2147483648, 'int')
        }
        const item = evaluate(n.argument, sc)
        if (!numeric(item.type)) return fail(`Operator ${n.operator} needs a numeric operand.`, n)
        const value = n.operator === '~' ? ~convert(item, 'int', n) : n.operator === '-' ? -item.value : item.value
        const result = item.type === 'int' ? value | 0 : value
        detail('evaluate', n, `${operationName(n.operator, true)} uses the operand.`, { operands: [item.value], result, hasResult: true, operator: n.operator })
        return typed(result, item.type)
      }
      default: return fail(`Unsupported Java expression: ${n.type}.`, n)
    }
  }

  function fromInput(value, type, n) {
    if (value === null) return typed(convert(typed(null, 'null'), type, n), type)
    if (Array.isArray(value) && (arrayType(type) || type === INTEGER_LIST)) {
      const elementType = type === INTEGER_LIST ? 'int' : type.slice(0, -2)
      reserveArray(value.length, n)
      const items = value.map((item) => fromInput(item, elementType, n).value)
      if (type === INTEGER_LIST) lists.set(items, 0)
      return typed(items, type)
    }
    if (type === 'int' && Number.isInteger(value) && value >= -2147483648 && value <= 2147483647 ||
        type === 'double' && Number.isFinite(value) ||
        type === 'String' && typeof value === 'string' ||
        type === 'boolean' && typeof value === 'boolean') return typed(value, type)
    return fail(`Expected JSON input matching ${type} for "${n.name}".`, n)
  }

  return {
    entryArgs() {
      const { method, isMain, args } = program.entry
      if (program.cpp) return []
      return isMain ? [typed([], 'String[]')] : method.params.map((param, index) => fromInput(args[index], param.javaType, param))
    },
    start(frame, args) {
      const { cls, method, isMain } = program.entry
      getClass(cls, frame)
      const receiver = method.isStatic ? null : construct(cls, [], method)
      invoke(cls, method, receiver, args, method, !isMain)
    },
    isArrayList: (value) => lists.has(value),
    output(n, sc) {
      for (const item of n.items) {
        if (item.type === 'Identifier' && item.name === 'endl') {
          print('', true)
          detail('output', item, 'End the output line.', { mutates: true })
          continue
        }
        const result = evaluate(item, sc)
        if (!['String', 'int', 'double', 'boolean'].includes(result.type)) fail('cout supports strings, numbers and booleans.', item)
        const text = item.character ?? (result.type === 'boolean' ? String(Number(result.value)) : String(result.value))
        const lines = text.split('\n')
        lines.forEach((line, i) => { if (line || i < lines.length - 1) print(line, i < lines.length - 1) })
        detail('output', item, 'Send this value to the output stream.', { operands: [result.value], mutates: true })
      }
    },
    iterable(n, sc) {
      const { value, type } = evaluate(n, sc)
      if (value === null) fail('NullPointerException: Cannot iterate over null.', n)
      if (!arrayType(type) && type !== INTEGER_LIST) fail('Enhanced for needs an array or ArrayList<Integer>.', n)
      const modificationCount = lists.get(value)
      const elementType = type === INTEGER_LIST ? 'int' : type.slice(0, -2)
      return (index) => {
        if (lists.get(value) !== modificationCount) fail('ConcurrentModificationException: ArrayList changed during iteration.', n)
        return index < value.length ? typed(value[index], elementType) : null
      }
    },
    iterationVariable(n, sc, item) {
      const type = n.javaType === 'var' ? item.type : n.javaType
      return bind(sc, n.id.name, item, type, n.kind === 'const', n.id)
    },
    evaluate: (n, sc) => evaluate(n, sc).value,
    bool,
    declare(n, sc, constant) {
      if (n.init) {
        const item = evaluate(n.init, sc)
        if (program.cpp && item.type === INTEGER_LIST && n.init.type !== 'JavaArray') item.value = vectorCopy(item.value, n)
        return bind(sc, n.id.name, item, n.javaType, constant, n)
      }
      if (!validType(n.javaType)) fail(`Unsupported Java type: ${n.javaType}.`, n)
      types(sc).set(n.id.name, n.javaType)
      sc.vars.set(n.id.name, undefined)
      if (constant) sc.consts.add(n.id.name)
      return undefined
    },
    prepareCall(fn, sc, args, receiver) {
      if (receiver) {
        types(sc).set('this', instances.get(receiver).name)
        sc.vars.set('this', receiver)
        sc.consts.add('this')
      }
      fn.params.forEach((p, i) => {
        types(sc).set(p.name, p.javaType)
        sc.vars.set(p.name, args[i])
        if (p.constant) sc.consts.add(p.name)
      })
    },
    ret(n, sc, type) {
      const item = n.argument ? evaluate(n.argument, sc) : typed(undefined, 'void')
      if (type === 'void' && item.type === 'void') return undefined
      return convert(item, type, n)
    },
  }
}
import { INTEGER_LIST } from './java-parser.js'
import { operationName } from './detail.js'

