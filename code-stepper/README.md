# Code Stepper

Paste JavaScript, Java, Python or C++, press **Visualize**, then step through it forward *and backward* while the app shows
the current line, variables, call stack, console output, arrays, linked lists, trees and the recursion
call tree. Everything runs in your browser. There is no backend, no account and no AI: every
explanation sentence is generated from the execution trace.

## Run it

Use Node.js 22.12 or newer.

```bash
npm ci          # install from the lockfile
npm run dev     # one start command, then open the URL it prints (http://localhost:5173)
```

Other commands: `npm run build` (production build into `dist/`), `npm run preview` (serve the build),
`npm test` (headless engine tests + server-side render of every panel at every step).

## Production release

Run `npm ci` and `npm run check` before publishing. The check runs the engine and rendering tests,
builds `dist/`, and tests the shipped assets and worker. Use `npm run preview` to inspect the
build locally.

Publish the contents of `dist/` to an HTTPS static host. The same build can be served at the
domain root or under a directory with a trailing slash. Give `index.html` a revalidation policy
and cache the hashed files in `assets/` as immutable. Deploy them together so the page, worker,
and source inspector all load from the same release.

## Using it

* Choose a language, load an example or paste your own code, and press **Visualize**.
  Switching languages keeps each draft until you reload the page.
* **Play / Pause / Next / Prev / Reset**, a **Speed** slider, and a **timeline** you can drag to any step.
* **Standard** follows statements. **Detail** steps through reads, operations and writes within each statement.
* **Explain source** describes any line and its tokens, including comments and code that did not run.
* **Audio** enables optional sound effects and narrated playback. Narration uses an on-device English voice when available and waits for each explanation.
  Going backward works because the whole trace is recorded first and the UI just moves an index.
* The sentence at the top says what just happened. The highlighted code line is the one that just ran.
  Earlier lines are dimmed.
* Turn **Animations** off for no motion at all (instant updates). Animation length follows the speed slider.
* **Edit code** returns to the editor.

## How it works

```
src/engine/interpreter.js   walks statements and records snapshots for all four languages
src/engine/java-parser.js   parses the Java and C++ subsets and retains source locations
src/engine/java-runtime.js  evaluates Java and C++ expressions and typed collections
src/engine/python-parser.js parses indented Python source into statements and expressions
src/engine/python-runtime.js evaluates Python operations, built-ins, and collections
src/engine/worker.js        runs the interpreter in a Web Worker (off the main thread, sandboxed)
src/App.jsx                 state (trace + current step index), controls, layout
src/panels.jsx              code, variables, call stack, output, explanation panels
src/DataView.jsx            arrays (with i/j/lo/hi/mid pointers), linked lists, trees, call tree
src/examples.js             built-in snippets
scripts/                    test-engine.mjs, test-render.mjs
```

All four languages are parsed into syntax trees and interpreted inside a Web Worker. JavaScript
uses Acorn. The other languages use the app's parsers and require no local runtime or compiler.
Execution is limited to **2,000 steps**, a call depth of 150, and five seconds on the worker.
The editor accepts up to 131,072 characters and 4,000 lines. Standard traces use a 16 MiB
recording budget and Detail uses an additional 4 MiB or 10,000 operations. Runs can be
cancelled while recording. Execution limits preserve the trace recorded so far when available.

### Trace format (one step)

```ts
{
  index, line, event,           // event: start | line | cond | call | return | end | error
  explanation,                  // plain-English sentence, generated from the event
  frames: [{ id, fn, callLine, locals: { name: Value } }],   // call stack, bottom -> top
  heap:   { [id]: { kind: 'array' | 'object', items } },     // arrays/objects referenced by { t:'ref', id }
  changed:    [{ k:'var', frame, name } | { k:'heap', id, key }], // what differs from the previous step
  highlights: [{ id, idx, role:'compare' }],                     // array cells read by an if/loop condition
  output: string[],             // console lines so far
  active: callId | null         // which call is running (drives the call tree)
}
```

## Add a new example

Open `src/examples.js` and append `{ id: 'my-id', title: 'Shown in the menu', code: `...` }` to the
`EXAMPLES` array for JavaScript or the corresponding `JAVA_EXAMPLES`, `PYTHON_EXAMPLES`, or
`CPP_EXAMPLES` array. It appears in the dropdown automatically.

## Supported Python

Use spaces for indentation. Supported features include functions defined with `def`, recursion,
`if/elif/else`, `while`, `for`, lists, dictionaries with string keys, unpacking assignments,
negative indexing, and the `print`, `range`, `len` and `list` built-ins. Lists support `append`
and `pop`. Python numbers use browser numeric precision. Classes, imports, comprehensions and
interactive input require a full Python environment.

## Supported C++

Start with `int main()`. Supported features include free functions, recursion, `if/else`,
`while`, ordinary and range-based `for`, numeric and string values, fixed arrays,
`std::vector<int>` and `std::cout`. Vectors support indexing, `size`, `push_back`, `pop_back`,
and pass-by-reference parameters. The interpreter recognizes common standard header includes
and `using namespace std;`. Classes, pointers, general templates, macros and interactive input
require a full C++ environment.

## Supported Java

Run a class with `static void main(String[] args)`, or run a single method from a coding challenge.
With no `main`, the visualizer uses the first public method in `Solution`, or you can enter a
method name such as `Solution.subsetXORSum`. Provide the arguments as a JSON array in parameter
order. For one `int[]` parameter, use `[[1, 3]]`. The returned value appears in **Output**.
Instance methods start on a new object using its no-argument constructor.

Supported programs include
`int`, `double`, `boolean`, `String`, typed arrays, local `var`, `if/else`, `for`, `while`,
recursive methods, and simple classes with fields and constructors. The linked-list and tree
examples show how the existing diagrams use fields named `next`, `left`, and `right`.

Enhanced `for` works with arrays and `ArrayList<Integer>`. Integer lists support
`new ArrayList<>()`, `add(value)`, `get(index)`, `remove(index)`, and `size()`. The
**Backtracking: subset XOR sum** example uses a shared list to show how recursion adds and removes
elements. Coding-challenge snippets can use `ArrayList` without an import.

Use `System.out.print` or `System.out.println` for output, `String.equals` for text comparison,
and `java.util.Arrays` for `toString` and numeric `sort`. The interpreter also includes common
`Math` operations such as `abs`, `min`, `max`, and `sqrt`.

Java support is an educational subset. Inheritance, general-purpose generics, overloads, exceptions,
interactive input, and general Java libraries require a full Java environment.

## Supported JavaScript (v1)

`let/const/var`, function declarations/expressions/arrow functions (including recursion and default
parameters), `if/else`, `for`, `while`, `break/continue/return`, arithmetic/comparison/logical operators,
template strings, arrays and plain objects (`{ value: 1, next: null }`), `push/pop/shift/unshift/slice/
indexOf/includes/join/concat/reverse`, string basics, `Math.*`, `console.log`.

**Not supported yet** (you get a clear "Unsupported syntax" message): classes, `new`, destructuring,
spread, `do…while`, `for…of/in`, `switch`, `try/catch`, `throw`, getters/setters, async, regex, `this`.
