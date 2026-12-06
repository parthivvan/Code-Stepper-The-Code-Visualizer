// Server-side render of every panel at every step of every example (no browser needed).
// Catches runtime exceptions in the React components and checks the key visuals appear.
import { createServer } from 'vite'
import { createElement as h } from 'react'
import { renderToString } from 'react-dom/server'

const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' })
const { run } = await server.ssrLoadModule('/src/engine/interpreter.js')
const { EXAMPLES, JAVA_EXAMPLES, PYTHON_EXAMPLES, CPP_EXAMPLES } = await server.ssrLoadModule('/src/examples.js')
const P = await server.ssrLoadModule('/src/panels.jsx')
const DataView = (await server.ssrLoadModule('/src/DataView.jsx')).default

let fails = 0
const check = (name, ok) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`); if (!ok) fails++ }
const seen = {}

const languages = {
  javascript: { name: 'JavaScript', examples: EXAMPLES },
  java: { name: 'Java', examples: JAVA_EXAMPLES },
  python: { name: 'Python', examples: PYTHON_EXAMPLES },
  cpp: { name: 'C++', examples: CPP_EXAMPLES },
}
for (const [language, { name, examples }] of Object.entries(languages)) for (const ex of examples) {
  const r = run(ex.code, undefined, language, ex.javaInput)
  let ok = r.steps.length > 0
  const html = []
  try {
    r.steps.forEach((step, i) => {
      const done = new Set(r.steps.slice(0, i).map((s) => s.line).filter(Boolean))
      const prev = i ? r.steps[i - 1] : null
      html.push(
        renderToString(h(P.Explain, { step, idx: i, total: r.steps.length })),
        renderToString(h(P.CodePanel, { code: ex.code, setCode() {}, step, done, editing: false, languageName: name })),
        renderToString(h(P.VarsPanel, { step })),
        renderToString(h(P.StackPanel, { step })),
        renderToString(h(P.OutputPanel, { step, prev })),
        renderToString(h(DataView, { step, calls: r.calls, idx: i })),
      )
    })
  } catch (e) { ok = false; console.log('   ', e.stack.split('\n').slice(0, 3).join('\n    ')) }
  check(`${ex.id}: all ${r.steps.length} steps render without errors`, ok)
  seen[ex.id] = html.join('\n')
}
renderToString(h(P.CodePanel, { code: 'let a = 1;', setCode() {}, step: null, done: new Set(), editing: true }))

check('bubble: array cells + compare highlight + write highlight rendered', /class="cell /.test(seen.bubble) && /cell cmp/.test(seen.bubble) && /cell  ?wr/.test(seen.bubble))
check('bubble: index pointers (i/j chips) rendered', /class="chip"[^>]*>j</.test(seen.bubble))
check('binary: lo/hi/mid pointer chips rendered', ['lo', 'hi', 'mid'].every((n) => new RegExp(`class="chip"[^>]*>${n}<`).test(seen.binary)))
check('list: linked-list nodes + pointer labels rendered', /class="lnode"/.test(seen.list) && /chip static">curr</.test(seen.list))
check('tree: data tree nodes rendered', /tnode/.test(seen.tree) && /binary tree/.test(seen.tree))
check('factorial: call tree with return values rendered', /Recursion \/ call tree/.test(seen.factorial) && /→ 24/.test(seen.factorial))
check('factorial: "changed" flag shown on variables', /class="row flash"/.test(seen.factorial) && /class="tag">changed/.test(seen.factorial))
check('factorial: stack frames rendered', /class="frame top"/.test(seen.factorial) && /factorial\(\)/.test(seen.factorial))
check('loop: no call tree for a plain loop', !/Recursion \/ call tree/.test(seen.loop))
check('java-bubble: array comparisons and writes render', /cell cmp/.test(seen['java-bubble']) && /cell  ?wr/.test(seen['java-bubble']))
check('java-list: linked-list diagram and current pointer render', /class="lnode"/.test(seen['java-list']) && /chip static">curr</.test(seen['java-list']))
check('java-tree: data tree nodes render', /tnode/.test(seen['java-tree']) && /binary tree/.test(seen['java-tree']))
check('java-factorial: source highlight, recursive frame, and return value render',
  /ln cur ev-call/.test(seen['java-factorial']) && /factorial\(\)/.test(seen['java-factorial']) && /→ 24/.test(seen['java-factorial']))
check('java-subset-xor: ArrayList, backtracking, and method return render',
  /ArrayList · size 2/.test(seen['java-subset-xor']) && /backtrack\(\)/.test(seen['java-subset-xor'])
  && /Return value <code>6<\/code>/.test(seen['java-subset-xor']))
for (const language of ['python', 'cpp']) {
  check(`${language}: collection comparisons, writes and source lines render`,
    /cell cmp/.test(seen[`${language}-bubble`]) && /cell  ?wr/.test(seen[`${language}-bubble`]) && /ln cur ev-cond/.test(seen[`${language}-bubble`]))
  check(`${language}: recursive frames and return values render`, /factorial\(\)/.test(seen[`${language}-factorial`]) && /→ 24/.test(seen[`${language}-factorial`]))
}

await server.close()
console.log(fails ? `\n${fails} FAILED` : '\nAll render checks passed')
process.exit(fails ? 1 : 0)
