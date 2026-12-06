import { useEffect, useMemo, useRef } from 'react'
import Icon from './Icon.jsx'
import { colorLine } from './source.js'

// Human-readable text for a value from the trace (refs are looked up in the heap).
export function fmtVal(v, heap, depth = 0) {
  if (v.t !== 'ref') return v.v
  const o = heap[v.id]
  if (!o) return '…'
  if (o.kind === 'array') {
    if (depth > 1) return '[…]'
    return '[' + o.items.slice(0, 10).map((x) => fmtVal(x, heap, depth + 1)).join(', ') + (o.items.length > 10 ? ', …' : '') + ']'
  }
  if (depth > 1) return '{…}'
  const e = Object.entries(o.items)
  return '{' + e.slice(0, 4).map(([k, x]) => `${k}: ${fmtVal(x, heap, depth + 1)}`).join(', ') + (e.length > 4 ? ', …' : '') + '}'
}

export const EVENTS = {
  start: { label: 'Ready', icon: 'play' },
  line: { label: 'Statement', icon: 'code' },
  cond: { label: 'Condition', icon: 'branch' },
  call: { label: 'Function call', icon: 'down' },
  return: { label: 'Function return', icon: 'up' },
  end: { label: 'Finished', icon: 'check' },
  error: { label: 'Error', icon: 'alert' },
  detail: { label: 'Operation', icon: 'activity' },
}

const OPERATIONS = {
  read: 'Read value', literal: 'Use value', evaluate: 'Evaluate operator', write: 'Store value',
  branch: 'Choose a branch', argument: 'Prepare argument', bind: 'Bind parameter',
  output: 'Write output', invoke: 'Run built-in', result: 'Pass result',
}
export const eventLabel = (step) => OPERATIONS[step.kind] ?? EVENTS[step.event].label

function summarizeChanges(step, prev) {
  if (!prev) return { rows: [], count: 0, hasData: false }
  const rows = []
  let count = 0, hasData = false
  function add(key, name, before, after, data = false) {
    count++
    hasData ||= data
    if (rows.length === 4) return
    const format = (value, snapshot) => typeof value === 'string' ? value : value ? fmtVal(value, snapshot.heap) : null
    rows.push({ key, name, from: format(before, prev), to: format(after, step) })
  }
  const refs = new Map()
  const oldFrames = new Map(prev.frames.map((frame) => [frame.id, frame]))
  const frames = new Map(step.frames.map((frame) => [frame.id, frame]))
  for (const frame of [...step.frames].reverse()) {
    for (const [name, value] of Object.entries(frame.locals)) {
      if (value.t === 'ref' && !refs.has(value.id)) refs.set(value.id, name)
    }
  }
  for (const change of step.changed) {
    if (change.k === 'var') {
      const before = oldFrames.get(change.frame)?.locals[change.name]
      const after = frames.get(change.frame)?.locals[change.name]
      if (JSON.stringify(before) === JSON.stringify(after)) continue
      add(`var:${change.frame}:${change.name}`, change.name, before, after)
      continue
    }
    const object = step.heap[change.id]
    const beforeObject = prev.heap[change.id]
    // A newly visible object is already shown in its variable row.
    if (!beforeObject) continue
    if (JSON.stringify(beforeObject.items[change.key]) === JSON.stringify(object.items[change.key])) continue
    const root = refs.get(change.id) ?? (object.kind === 'array' ? 'Array' : 'Object')
    const name = object.kind === 'array' ? `${root}[${change.key}]` : `${root}.${change.key}`
    add(`heap:${change.id}:${change.key}`, name, beforeObject.items[change.key], object.items[change.key], true)
  }
  for (const [id, frame] of frames) {
    const before = oldFrames.get(id)
    if (!before) continue
    for (const [name, value] of Object.entries(before.locals)) {
      if (!Object.hasOwn(frame.locals, name)) add(`scope:${id}:${name}`, name, value, null)
    }
  }
  for (const [id, object] of Object.entries(step.heap)) {
    const before = prev.heap[id]
    if (object.kind !== 'array' || !before || before.items.length <= object.items.length) continue
    add(`length:${id}`, `${refs.get(Number(id)) ?? 'Array'} length`, String(before.items.length), String(object.items.length), true)
  }
  const beforeOutput = prev.output.at(-1)
  const afterOutput = step.output.at(-1)
  if (step.output.length !== prev.output.length || beforeOutput !== afterOutput) {
    add('output', 'Output', step.output.length === prev.output.length ? JSON.stringify(beforeOutput) : null, JSON.stringify(afterOutput))
  }
  return { rows, count, hasData }
}

export function Explain({ step, idx, total, prev, next, source, onNext, onData, narrating }) {
  const event = EVENTS[step.event]
  const { rows, count, hasData } = summarizeChanges(step, prev)
  const active = step.frames.at(-1)
  return (
    <section className={`panel explain ev-${step.event}`} aria-labelledby="current-step-heading">
      <div className="panel-heading">
        <h2 id="current-step-heading"><Icon name="activity" /> Current step</h2>
        <span className="step-count">{idx + 1} <span>/ {total}</span></span>
      </div>
      <div className="step-summary" aria-live={narrating ? 'off' : 'polite'} aria-atomic="true">
        <div className="step-meta">
          <span className={`badge ev-${step.event}`}><Icon name={event.icon} size={13} />{eventLabel(step)}</span>
          {step.line && <span>Line {step.line}</span>}
          {active.id !== 0 && <code>{active.fn}()</code>}
        </div>
        <p key={idx}>{step.explanation}</p>
        {source?.trim() && <code className="step-source" title={source.trim()}>{source.trim()}</code>}
        {(step.operands?.length > 0 || step.result !== undefined) && <div className="operation-values">
          {step.operands?.length > 0 && <div><span>Inputs</span>{step.operands.map((value, i) => <code key={i}>{value}</code>)}</div>}
          {step.result !== undefined && <div><span>Result</span><code>{step.result}</code></div>}
        </div>}
      </div>
      {count > 0 && (
        <div className="step-changes">
          <div className="change-heading">
            <h3>What changed</h3>
            {hasData && onData && (
              <button className="text-button" onClick={onData}>View data <Icon name="arrow" size={13} /></button>
            )}
          </div>
          <ul>
            {rows.map(({ key, name, from, to }) => (
              <li key={key}>
                <code className="change-name" title={name}>{name}</code>
                <div className="change-values">
                  {from !== null && <code className="value-before" title={from}>{from}</code>}
                  {from !== null && <Icon name="arrow" size={14} />}
                  <code className="value-after" title={to ?? 'Out of scope'}>{to ?? 'Out of scope'}</code>
                </div>
              </li>
            ))}
          </ul>
          {count > rows.length && <span className="muted small">+{count - rows.length} more changes</span>}
        </div>
      )}
      {next && <button className="up-next" onClick={onNext}>
        <span>Next step</span>
        <span>{eventLabel(next)}{next.line ? ` on line ${next.line}` : ''}</span>
        <Icon name="arrow" size={15} />
      </button>}
    </section>
  )
}

export function CodePanel({ code, setCode, step, done, editing, languageName = 'JavaScript', busy = false, children, lineSteps, onLine, errorLine, onEdit, detailMode, onExplain, sourceOpen }) {
  const curRef = useRef(null)
  const lineContainer = useRef(null)
  const gutter = useRef(null)
  const mirror = useRef(null)
  const editor = useRef(null)
  const leaveOnTab = useRef(false)
  const line = step?.line
  useEffect(() => {
    const row = curRef.current
    const view = lineContainer.current
    if (!row || !view) return
    const { top, bottom } = row.getBoundingClientRect()
    const bounds = view.getBoundingClientRect()
    if (top < bounds.top || bottom > bounds.bottom) view.scrollTop += top - bounds.top - view.clientHeight / 3
  }, [line])
  function syncScroll() {
    if (!editor.current || !mirror.current || !gutter.current) return
    const { scrollTop, scrollLeft } = editor.current
    mirror.current.scrollTop = scrollTop
    mirror.current.scrollLeft = scrollLeft
    gutter.current.scrollTop = scrollTop
  }
  const lines = useMemo(() => {
    const offsets = [0]
    for (const match of code.matchAll(/\r\n|[\r\n]/g)) offsets.push(match.index + match[0].length)
    return code.split(/\r\n|[\r\n]/).map((text, i) => ({ tokens: colorLine(text, languageName), offset: offsets[i] }))
  }, [code, languageName])
  function syntaxLine({ tokens, offset }, highlight) {
    if (!tokens.length) return ' '
    return tokens.map(({ text, kind }, i) => {
      const low = highlight ? Math.max(0, highlight.start - offset) : text.length
      const high = highlight ? Math.min(text.length, highlight.end - offset) : 0
      offset += text.length
      if (low < high) return <span className={kind ? `tok-${kind}` : undefined} key={i}>
        {text.slice(0, low)}<mark className="source-operation">{text.slice(low, high)}</mark>{text.slice(high)}
      </span>
      return kind ? <span className={`tok-${kind}`} key={i}>{text}</span> : text
    })
  }
  const explainButton = onExplain && <button className="code-edit" aria-expanded={Boolean(sourceOpen)}
    onClick={() => onExplain(editing ? code.slice(0, editor.current?.selectionStart ?? 0).split(/\r\n|[\r\n]/).length : step?.line)}>
    Explain source
  </button>

  useEffect(() => {
    if (!errorLine || !editor.current) return
    const height = parseFloat(getComputedStyle(editor.current).lineHeight)
    if (Number.isFinite(height)) editor.current.scrollTop = Math.max(0, (errorLine - 3) * height)
    syncScroll()
  }, [errorLine])

  if (editing) {
    return (
      <div className="panel code grow">
        <div className="panel-heading code-heading">
          <h2><Icon name="code" /> Source code</h2>
          <div className="code-actions">{explainButton}<span className="language-label">{languageName}</span></div>
        </div>
        <div className="editor-shell">
          <div className="editor-gutter" ref={gutter} aria-hidden="true">
            {lines.map((_, i) => <div className={i + 1 === errorLine ? 'gutter-error' : undefined} key={i}>{i + 1}</div>)}
          </div>
          <div className="editor-content">
            <div className="editor-mirror" ref={mirror} aria-hidden="true">
              {lines.map((tokens, i) => <div key={i}>{syntaxLine(tokens)}</div>)}
            </div>
            <textarea className="editor" ref={editor} spellCheck={false} value={code} aria-label="Code editor"
              autoCapitalize="off" autoComplete="off" wrap="off" disabled={busy} onScroll={syncScroll}
              onChange={(e) => { setCode(e.target.value); syncScroll() }}
              onBlur={() => { leaveOnTab.current = false }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') leaveOnTab.current = true
                else if (e.key === 'Tab' && !e.shiftKey && !leaveOnTab.current) {
                  e.preventDefault()
                  const t = e.currentTarget, start = t.selectionStart
                  const spaces = languageName === 'Python' ? '    ' : '  '
                  setCode(code.slice(0, start) + spaces + code.slice(t.selectionEnd))
                  requestAnimationFrame(() => { t.selectionStart = t.selectionEnd = start + spaces.length; syncScroll() })
                } else leaveOnTab.current = false
              }}
            />
          </div>
        </div>
        <div className="editor-footer">
          <span>{lines.length} {lines.length === 1 ? 'line' : 'lines'}</span>
          <span><kbd>Tab</kbd> Indent</span>
        </div>
        {children}
      </div>
    )
  }
  const cur = step ? step.line : null
  const isErr = step && step.event === 'error'
  return (
    <div className="panel code grow">
      <div className="panel-heading code-heading">
        <h2><Icon name="code" /> Source code</h2>
        <div className="code-actions">{explainButton}<button className="code-edit" onClick={onEdit}><Icon name="edit" size={14} /> Edit</button></div>
      </div>
      <div className="lines" ref={lineContainer} role="list">
        {lines.map((tokens, i) => {
          const n = i + 1
          const cls = n === cur ? (isErr ? 'err' : `cur ev-${step.event}`) : done.has(n) ? 'done' : ''
          return (
            <div key={n} ref={n === cur ? curRef : null} className={`ln ${cls}`} role="listitem" aria-current={n === cur ? 'location' : undefined}>
              {lineSteps?.has(n)
                ? <button className="no jump-line" title={`Jump to an execution of line ${n}`} aria-label={`Jump to line ${n}`} onClick={() => onLine(n)}>{n}</button>
                : <span className="no">{n}</span>}
              <span className="src">{syntaxLine(tokens, detailMode ? step?.span : null)}</span>
              {n === cur && <span className="arrow"><Icon name="left" size={13} /><span>Current</span></span>}
            </div>
          )
        })}
      </div>
      <div className="editor-footer code-legend" aria-label="Code line states">
        <span className="legend-item"><span className="legend-mark" aria-hidden="true" />Current line</span>
        {lineSteps && <span>Click a line number to jump</span>}
      </div>
    </div>
  )
}

function Rows({ frame, step }) {
  const ch = new Set(step.changed.filter((c) => c.k === 'var').map((c) => `${c.frame}:${c.name}`))
  const names = Object.keys(frame.locals)
  if (!names.length) return <div className="muted small">No variables in this scope yet.</div>
  return names.map((name) => {
    const changed = ch.has(`${frame.id}:${name}`)
    return (
      <div key={changed ? `${name}@${step.index}` : name} className={`row ${changed ? 'flash' : ''}`}>
        <span className="vn">{name}</span><span className="eq">=</span>
        <span className="vv">{fmtVal(frame.locals[name], step.heap)}</span>
        {changed && <span className="tag">changed</span>}
      </div>
    )
  })
}

export function VarsPanel({ step }) {
  const top = step.frames[step.frames.length - 1]
  const groups = top.id === 0 ? [top] : [top, step.frames[0]]
  return (
    <div className="panel state-panel">
      <div className="panel-heading"><h2><Icon name="braces" /> Variables</h2></div>
      {groups.map((f) => (
        <div key={f.id} className="group">
          <div className="gtitle">{f.id === 0 ? 'Global' : `Inside ${f.fn}()`}</div>
          <Rows frame={f} step={step} />
        </div>
      ))}
    </div>
  )
}

export function StackPanel({ step }) {
  const frames = [...step.frames].reverse() // top of the stack first
  return (
    <div className="panel state-panel">
      <div className="panel-heading"><h2><Icon name="layers" /> Call stack</h2><span className="muted small">{frames.length} {frames.length === 1 ? 'frame' : 'frames'}</span></div>
      <div className="stack">
        {frames.map((f, i) => (
          <div key={f.id} className={`frame ${i === 0 ? 'top' : ''}`}>
            <div className="frame-title">
              <div className="fname">{f.id === 0 ? 'Global scope' : `${f.fn}()`}</div>
              {i === 0 && <span className="frame-active">Running</span>}
            </div>
            <div className="fvars">
              {Object.keys(f.locals).length === 0 ? <span className="muted">—</span>
                : Object.entries(f.locals).map(([k, v]) => <span key={k} className="fv">{k} = {fmtVal(v, step.heap)}</span>)}
            </div>
            {f.id !== 0 && <div className="muted small">called from line {f.callLine}</div>}
          </div>
        ))}
      </div>
    </div>
  )
}

export function OutputPanel({ step, prev, open = true, onToggle }) {
  const out = step ? step.output : []
  const previous = prev?.output ?? []
  const fresh = step && (out.length > previous.length || out.at(-1) !== previous.at(-1))
  const returned = step?.returned
  return (
    <div className="panel console">
      <div className="panel-heading">
        <h2><Icon name="terminal" /> Output</h2>
        <div className="output-meta">
          {out.length > 0 && <span>{out.length} {out.length === 1 ? 'line' : 'lines'}</span>}
          {onToggle && <button className="icon-button" title={open ? 'Collapse output' : 'Expand output'}
            aria-label={open ? 'Collapse output' : 'Expand output'} aria-expanded={open} aria-controls="program-output" onClick={onToggle}>
            <Icon name={open ? 'up' : 'down'} size={16} />
          </button>}
        </div>
      </div>
      <div id="program-output" hidden={!open}>
      <div className="out">
        {out.length === 0 && returned === undefined && <span className="muted small">No output yet.</span>}
        {out.map((l, i) => <div key={i} className={fresh && i === out.length - 1 ? 'newline' : ''}>{l}</div>)}
      </div>
      {returned !== undefined && <div className="method-result">Return value <code>{returned}</code></div>}
      </div>
    </div>
  )
}
