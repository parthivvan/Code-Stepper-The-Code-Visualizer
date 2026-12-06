// Headless checks of the execution engine (no browser needed): npm test
import { run } from '../src/engine/interpreter.js'
import { EXAMPLES, JAVA_EXAMPLES, PYTHON_EXAMPLES, CPP_EXAMPLES } from '../src/examples.js'
import { explainSource } from '../src/source-explain.js'
import { ARRAY_LIMIT, SOURCE_LIMIT, TRACE_LIMIT } from '../src/engine/limits.js'

let fails = 0
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${extra}`); if (!ok) fails++ }
const ex = (id) => EXAMPLES.find((e) => e.id === id).code
const last = (r) => r.steps[r.steps.length - 1]

let r = run(ex('factorial'))
check('factorial: done, prints 24', r.status === 'done' && last(r).output.join() === '24', `(${r.steps.length} steps)`)
check('factorial: stack grows to 5 frames (global + 4)', Math.max(...r.steps.map((s) => s.frames.length)) === 5)
check('factorial: stack shrinks back to 1', last(r).frames.length === 1)
check('factorial: every step has an explanation', r.steps.every((s) => s.explanation && s.explanation.length > 3))

r = run(ex('fib'))
check('fib(4): prints 3, 9 calls', r.status === 'done' && last(r).output[0] === '3' && r.calls.length === 9, `(calls=${r.calls.length})`)

r = run(ex('bubble'))
const arrId = Object.keys(last(r).heap).find((k) => last(r).heap[k].kind === 'array')
const finalArr = last(r).heap[arrId].items.map((v) => v.v).join(',')
check('bubble: sorted result [1..5]', r.status === 'done' && finalArr === '1,2,3,4,5', finalArr)
check('bubble: compare highlights emitted', r.steps.some((s) => s.highlights.length === 2))
check('bubble: array writes appear in changed', r.steps.some((s) => s.changed.some((c) => c.k === 'heap')))
console.log('      bubble sample:', r.steps.slice(4, 10).map((s) => s.explanation))

r = run(ex('binary'))
check('binary search: finds index 5', r.status === 'done' && last(r).output[0] === '5')

r = run(ex('list'))
check('list reverse: head.value becomes 3', r.status === 'done' && last(r).output[0] === '3')

r = run(ex('tree'))
check('tree in-order: prints 1,2,3', r.status === 'done' && last(r).output.join() === '1,2,3')

r = run(ex('loop'))
check('loop: prints Sum is 15', last(r).output[0] === 'Sum is 15')
console.log('      loop sample:', r.steps.slice(1, 6).map((s) => s.explanation))

r = run(ex('infinite'))
check('infinite loop: stops with status limit', r.status === 'limit' && /infinite loop/.test(r.message), `(${r.steps.length} steps)`)
r = run('while(true){}')
check('empty-body infinite loop also stops', r.status === 'limit')
r = run('function f(){ return f(); }\nf();')
check('runaway recursion: readable error', r.status === 'error' && /call stack/.test(r.message), r.message.slice(0, 50))

r = run('let x = ;')
check('syntax error: readable message + line', r.status === 'syntax' && r.line === 1 && r.message.length > 0, `"${r.message}" line ${r.line}`)
r = run('let a = 1;\nconsole.log(b);')
check('runtime error: ReferenceError with line 2', r.status === 'error' && r.line === 2 && /not defined/.test(r.message))
r = run('const c = 1;\nc = 2;')
check('const reassignment error', r.status === 'error' && /constant/.test(r.message))
r = run('class A {}')
check('unsupported syntax: clear message', r.status === 'error' && /Unsupported/.test(r.message))
r = run('const o = {}; console.log(o.constructor);')
check('sandbox: o.constructor is undefined, not Object', last(r).output[0] === 'undefined')
r = run('console.log(typeof process, typeof require);')
check('sandbox: no access to host globals', last(r).output[0] === '"undefined" "undefined"' || last(r).output[0] === 'undefined undefined')

const java = (code, limit, input) => run(code, limit, 'java', input)
for (const [id, expected] of [
  ['java-factorial', '24'], ['java-bubble', '[1, 2, 3, 4, 5]'], ['java-list', '3'], ['java-tree', '1|2|3'],
]) {
  const example = JAVA_EXAMPLES.find((e) => e.id === id)
  r = java(example.code)
  check(`${example.id}: produces expected output`, r.status === 'done' && last(r).output.join('|') === expected, r.message)
}

const main = (body) => `class Main {
  public static void main(String[] args) {
    ${body}
  }
}`
r = java(main(`int[][] matrix = new int[2][2];
    matrix[0][1] = -5 / 2;
    double fraction = 5.0 / 2;
    System.out.print(matrix[0][1]);
    System.out.println(", " + fraction);`))
check('java: fixed-size arrays, integer division, doubles, and print', r.status === 'done' && last(r).output.join('|') === '-2, 2.5', r.message)
check('java: steps refer to the original source lines', r.steps.some((s) => s.event === 'line' && s.line === 4 && s.explanation.includes('matrix[0][1]')))
r = java(main('int[] nums = new int[2];\n    nums[2] = 7;'))
check('java: out-of-bounds write points to the failing source line', r.status === 'error' && r.line === 4 && /ArrayIndexOutOfBoundsException/.test(r.message))
r = java(main('int value = ;'))
check('java: syntax errors keep the Java source line', r.status === 'syntax' && r.line === 3 && !r.steps.length)
r = java(main('while (true) {}'), 20)
check('java: infinite loop respects the shared step limit', r.status === 'limit' && r.steps.length === 20)

const xor = JAVA_EXAMPLES.find((e) => e.id === 'java-subset-xor')
r = java(xor.code, undefined, xor.javaInput)
check('java: Solution method runs without main and returns 6', r.status === 'done' && last(r).returned === '6', r.message)
const listSnapshots = r.steps.flatMap((s) => Object.entries(s.heap).filter(([, item]) => item.label === 'ArrayList'))
check('java: ArrayList mutations preserve identity across recursive calls',
  new Set(listSnapshots.map(([id]) => id)).size === 1 && listSnapshots.some(([, item]) => item.items.length === 2)
  && listSnapshots.at(-1)?.[1].items.length === 0)
check('java: enhanced for exposes the iteration variable on the original line',
  r.steps.some((s) => s.event === 'cond' && s.line === 10 && s.frames.at(-1).locals.x?.v === '3'))
r = java(xor.code, undefined, { method: 'Solution.subsetXORSum', args: '[[5, 1, 6]]' })
check('java: explicit method and a different argument return 28', r.status === 'done' && last(r).returned === '28')
r = java(xor.code, undefined, { args: '[[]]' })
check('java: empty array argument returns 0', r.status === 'done' && last(r).returned === '0')
r = java(xor.code, undefined, { args: '[[1.5]]' })
check('java: wrong argument type keeps the editor open', r.status === 'syntax' && /int/.test(r.message))
r = java(main('int sum = 0;\n    for (int x : new int[]{1, 2, 3}) { if (x == 2) continue; sum += x; }\n    System.out.println(sum);'))
check('java: enhanced for accepts arrays and continue', r.status === 'done' && last(r).output[0] === '4', r.message)

for (const [language, examples, sorted] of [
  ['python', PYTHON_EXAMPLES, '[1, 2, 3, 4, 5]'], ['cpp', CPP_EXAMPLES, '1 2 3 4 5'],
]) {
  for (const [algorithm, expected] of [['factorial', '24'], ['bubble', sorted], ['binary', '5']]) {
    const example = examples.find((e) => e.id === `${language}-${algorithm}`)
    r = run(example.code, undefined, language)
    check(`${example.id}: expected console output`, r.status === 'done' && last(r).output.join('|') === expected, r.message)
    if (algorithm === 'bubble') {
      check(`${example.id}: comparisons and writes are traced`,
        r.steps.some((step) => step.highlights.length === 2) && r.steps.some((step) => step.changed.some((change) => change.k === 'heap')))
    }
  }
}
r = run('nums = [1, 2]\nnums[0], nums[1] = nums[1], nums[0]\nprint(nums[-1], -5 // 2, -5 % 2)', undefined, 'python')
check('python: swaps, negative indexing, floor division and modulo', r.status === 'done' && last(r).output[0] === '1 -3 1', r.message)
r = run('if True:\nprint(1)', undefined, 'python')
check('python: missing indentation reports line 2', r.status === 'syntax' && r.line === 2)
r = run('nums = []\nprint(nums[0])', undefined, 'python')
check('python: index error reports line 2', r.status === 'error' && r.line === 2 && /IndexError/.test(r.message))
r = run('while True:\n    pass', 20, 'python')
check('python: infinite loop reaches shared limit', r.status === 'limit' && r.steps.length === 20)
r = run(`#include <iostream>
#include <vector>
void byValue(std::vector<int> values) { values[0] = 7; }
void byReference(std::vector<int>& values) { values.push_back(3); }
int main() {
  int zeros[3] = {1};
  std::vector<int> values{2};
  byValue(values);
  byReference(values);
  std::cout << values[0] << values[1] << zeros[2] << " " << -5 / 2;
}`, undefined, 'cpp')
check('cpp: vector parameter copying, vector references, fixed arrays and integer division',
  r.status === 'done' && last(r).output[0] === '230 -2', r.message)
r = run('#include <iostream>\nint main() {\n  int nums[1] = {7};\n  std::cout << nums[1];\n}', undefined, 'cpp')
check('cpp: bounds error points to the original line', r.status === 'error' && r.line === 4)
r = run('int main() { for (;;) {} }', 20, 'cpp')
check('cpp: infinite loop reaches shared limit', r.status === 'limit')

const updateCode = 'let i = 4;\ni += 1;\nconsole.log(i);'
r = run(updateCode)
const update = r.detail.entries.filter((entry) => entry.kind && entry.span.line === 2)
check('detail: a compound assignment reads, calculates, then writes',
  update.map((entry) => entry.kind).join() === 'read,literal,evaluate,write'
  && update.map((entry) => updateCode.slice(entry.span.start, entry.span.end)).join() === 'i,1,+=,i'
  && update[2].operands.join() === '4,1' && update[2].result === '5'
  && r.detail.states[update[3].state].frames[0].locals.i.v === '5'
  && r.steps[update[0].step].frames[0].locals.i.v === '4')

for (const [language, code] of [
  ['javascript', 'let i = 4;\nif (false && missing()) i = 9;\ni += 1;\nconsole.log(i);'],
  ['java', 'class Main { static void main(String[] args) { int i = 4;\nif (false && i > 0) i = 9;\ni += 1;\nSystem.out.println(i); } }'],
  ['python', 'i = 4\nif False and missing(): i = 9\ni += 1\nprint(i)'],
  ['cpp', 'int main() { int i = 4;\nif (false && i > 0) i = 9;\ni += 1;\nstd::cout << i; }'],
]) {
  r = run(code, undefined, language)
  const lastDetail = r.detail?.entries.at(-1)
  check(`${language}: details preserve execution order, skip the right operand and retain output`,
    r.status === 'done' && last(r).output[0] === '5' && lastDetail?.step === last(r).index
    && r.detail.entries.some((entry) => entry.kind === 'branch' && /Short-circuit/.test(entry.explanation))
    && !r.detail.entries.some((entry) => entry.kind === 'write' && entry.result === '9'))
}
r = java(xor.code, undefined, xor.javaInput)
check('java detail: recursive list writes and bound parameters appear',
  last(r).returned === '6' && r.detail.entries.some((entry) => entry.kind === 'bind' && entry.explanation.includes('al'))
  && r.detail.entries.some((entry) => entry.kind === 'write' && entry.explanation.includes('al.remove'))
  && r.detail.entries.some((entry) => entry.kind === 'evaluate' && entry.explanation.includes('^')))
r = run('let a = [];\na[0].foo;', undefined, 'javascript')
check('detail: failed member access carries the source span',
  r.status === 'error' && last(r).line === 2 && last(r).span?.start === 17)
r = run('let i = 0; while (i < 9000) { i = (i + 1) + 0 + 0 + 0 + 0; }', 1800)
check('detail: hitting the detail budget preserves standard steps',
  r.status === 'limit' && r.detail.truncated && r.steps.length === 1800 && r.detail.entries.at(-1).step < 1799)
const sourceNotes = explainSource('if False:\n    x //= 2 # skipped\n\n    x = x + 1', 'python')
check('source: indentation, repeated identifiers, comments and blank lines have distinct entries',
  sourceNotes[1].indent === 4 && sourceNotes[1].tokens.some((token) => token.text === '//=')
  && sourceNotes[1].tokens.at(-1).kind === 'comment' && sourceNotes[2].tokens.length === 0
  && sourceNotes[3].tokens.filter((token) => token.text === 'x').length === 2)

r = run(' '.repeat(SOURCE_LIMIT + 1))
check('production: oversized source is rejected before parsing', r.status === 'syntax' && r.steps.length === 0)
r = run('// line\n'.repeat(4000))
check('production: very tall source is rejected before parsing', r.status === 'syntax' && /4,000 lines/.test(r.message))
r = run(`let values = [1, 2];\nvalues.length = ${ARRAY_LIMIT + 1};`)
check('production: oversized array growth stops with the preceding trace intact',
  r.status === 'limit' && /array/.test(r.message) && last(r).heap[last(r).frames[0].locals.values.id].items.length === 2)
r = run('let text = "#"; for (let i = 0; i < 16; i++) text += text; for (let i = 0; i < 1000; i++) {}')
check('production: standard trace has a serialized size cap',
  r.status === 'limit' && /16 MiB/.test(r.message) && Buffer.byteLength(JSON.stringify(r.steps)) <= TRACE_LIMIT + 1)
r = run('let xs = [1, [2, 3], null]; console.log(xs.join("|"), "a,b".split(",").length, Number([7]));')
check('production: bounded native helpers preserve common behavior', r.status === 'done' && last(r).output[0] === '1|2,3| 2 7')

console.log(fails ? `\n${fails} FAILED` : '\nAll engine checks passed')
process.exit(fails ? 1 : 0)
