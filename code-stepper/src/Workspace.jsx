import { useEffect, useRef, useState } from 'react'
import Icon from './Icon.jsx'
import { EVENTS, eventLabel, StackPanel, VarsPanel } from './panels.jsx'
import DataView from './DataView.jsx'

const VIEWS = [
  { id: 'state', label: 'State', icon: 'frame' },
  { id: 'data', label: 'Data structures', icon: 'layers' },
  { id: 'activity', label: 'Activity', icon: 'activity' },
]

const PREVIEW = [
  { label: 'Call', line: 'factorial(4)', before: '—', after: '4', text: 'The call creates a frame and sets n to 4.' },
  { label: 'Check', line: 'n <= 1', before: '4', after: '4', text: 'The base case is false, so execution continues.' },
  { label: 'Call', line: 'factorial(n - 1)', before: '4', after: '3', text: 'The recursive call creates a new frame with n = 3.' },
]

export function Starter({ help, onRun, busy }) {
  const [idx, setIdx] = useState(2)
  const item = PREVIEW[idx]
  return (
    <section className="panel starter" aria-labelledby="starter-heading">
      <div className="starter-head">
        <span className="feature-icon"><Icon name="activity" size={22} /></span>
        <div>
          <h2 id="starter-heading">See a step in action</h2>
          <p>A factorial call, broken down</p>
        </div>
      </div>
      <div className="preview">
        <div className="preview-nav" role="group" aria-label="Factorial preview steps">
          {PREVIEW.map((step, i) => (
            <button key={i} className={i === idx ? 'preview-selected' : undefined} aria-pressed={i === idx} onClick={() => setIdx(i)}>
              <span>{i + 1}</span>{step.label}
            </button>
          ))}
        </div>
        <div className="preview-step" aria-live="polite">
          <div className="preview-line"><Icon name={idx === 1 ? 'branch' : 'down'} size={16} /> <code>{item.line}</code></div>
          <div className="preview-values">
            <div><span>{idx === 2 ? 'Caller frame' : 'Before'}</span><code>n <b>{item.before}</b></code></div>
            <Icon name="arrow" size={18} />
            <div><span>In this frame</span><code>n <b>{item.after}</b></code></div>
          </div>
          <p>{item.text}</p>
        </div>
      </div>
      <button className="btn example-action" type="button" onClick={onRun} disabled={busy}>
        <Icon name="play" size={15} /> Run factorial example <Icon name="arrow" size={16} />
      </button>
      <div className="starter-help">{help}</div>
    </section>
  )
}

function Activity({ steps, index, onSeek }) {
  const current = useRef(null)
  const list = useRef(null)
  useEffect(() => {
    if (!current.current || !list.current) return
    const row = current.current.getBoundingClientRect()
    const view = list.current.getBoundingClientRect()
    if (row.top < view.top || row.bottom > view.bottom) list.current.scrollTop += row.top - view.top - 20
  }, [index])
  const from = Math.max(0, Math.min(steps.length - 11, index - 5))
  const window = steps.slice(from, from + 11)
  return (
    <section className="panel activity-panel">
      <div className="panel-heading">
        <h2><Icon name="activity" /> Execution activity</h2>
        <span className="muted small">{from + 1}–{from + window.length} of {steps.length}</span>
      </div>
      <ol className="activity-list" ref={list}>
        {window.map((step, i) => {
          const at = from + i
          const isCurrent = at === index
          return (
            <li key={at}>
              <button ref={isCurrent ? current : null} onClick={() => onSeek(at)} aria-current={isCurrent ? 'step' : undefined}>
                <span className={`event-icon ev-${step.event}`}><Icon name={EVENTS[step.event].icon} size={16} /></span>
                <span className="activity-copy"><strong>{eventLabel(step)}</strong><span>{step.explanation}</span></span>
                <span className="activity-pos">{step.line ? `Line ${step.line}` : `Step ${at + 1}`}</span>
              </button>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

export function Inspector({ view, setView, step, steps, calls, index, onSeek }) {
  const tabs = useRef([])
  return (
    <div className="inspector">
      <div className="inspector-tabs" role="tablist" aria-label="Execution details">
        {VIEWS.map(({ id, label, icon }, i) => (
          <button key={id} id={`view-${id}`} ref={(element) => { tabs.current[i] = element }}
            role="tab" aria-controls="inspector-content" aria-selected={view === id} tabIndex={view === id ? 0 : -1}
            onClick={() => setView(id)} onKeyDown={(e) => {
              const target = { ArrowRight: (i + 1) % VIEWS.length, ArrowLeft: (i + VIEWS.length - 1) % VIEWS.length, Home: 0, End: VIEWS.length - 1 }[e.key]
              if (target === undefined) return
              e.preventDefault()
              setView(VIEWS[target].id)
              tabs.current[target]?.focus()
            }}>
            <Icon name={icon} size={16} />{label}
          </button>
        ))}
      </div>
      <div className="inspector-content" id="inspector-content" role="tabpanel" aria-labelledby={`view-${view}`} tabIndex={0}>
        {view === 'state' && <div className="two"><VarsPanel step={step} /><StackPanel step={step} /></div>}
        {view === 'data' && <DataView step={step} calls={calls} idx={step.index} />}
        {view === 'activity' && <Activity steps={steps} index={index} onSeek={onSeek} />}
      </div>
    </div>
  )
}

export function Shortcuts() {
  const details = useRef(null)
  useEffect(() => {
    function onPointer(e) { if (!details.current?.contains(e.target)) details.current?.removeAttribute('open') }
    document.addEventListener('pointerdown', onPointer)
    return () => document.removeEventListener('pointerdown', onPointer)
  }, [])
  return (
    <details ref={details} className="shortcuts" onKeyDown={(e) => {
      if (e.key === 'Escape') {
        details.current.open = false
        details.current.querySelector('summary')?.focus()
      }
    }}>
      <summary title="Keyboard shortcuts" aria-label="Keyboard shortcuts"><Icon name="keyboard" /><span>Shortcuts</span></summary>
      <div className="shortcut-menu">
        <h2>Keyboard shortcuts</h2>
        <dl>
          <div><dt>Visualize code</dt><dd><kbd>Ctrl / ⌘</kbd> <kbd>Enter</kbd></dd></div>
          <div><dt>Previous / next step</dt><dd><kbd>←</kbd> <kbd>→</kbd></dd></div>
          <div><dt>Play / pause</dt><dd><kbd>Space</kbd></dd></div>
          <div><dt>Move focus out of the editor</dt><dd><kbd>Esc</kbd> <kbd>Tab</kbd></dd></div>
        </dl>
      </div>
    </details>
  )
}
