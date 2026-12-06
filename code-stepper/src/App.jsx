import { useState, useEffect, useMemo, useRef, useCallback, lazy, Suspense } from 'react'
import { EXAMPLES, JAVA_EXAMPLES, PYTHON_EXAMPLES, CPP_EXAMPLES } from './examples.js'
import { CodePanel, OutputPanel, Explain } from './panels.jsx'
import { Inspector, Starter, Shortcuts } from './Workspace.jsx'
import Icon from './Icon.jsx'
import { cueForStep, useTraceAudio } from './audio.js'
import { sourceProblem } from './engine/limits.js'
import { startWorker } from './run-worker.js'
import ErrorBoundary from './ErrorBoundary.jsx'

const SourceInspector = lazy(() => import('./SourceInspector.jsx'))

function SourceStudy({ onClose, ...props }) {
  const unavailable = <div className="panel" role="alert">
    <p>Source explanations could not be loaded. Reload the page to try again.</p>
    <button className="btn" onClick={onClose}>Close</button>
  </div>
  return (
    <ErrorBoundary fallback={unavailable}>
      <Suspense fallback={<div className="panel" role="status">Loading source explanations…</div>}>
        <SourceInspector {...props} onClose={onClose} />
      </Suspense>
    </ErrorBoundary>
  )
}

const LANGUAGES = {
  javascript: { name: 'JavaScript', examples: EXAMPLES, initial: 1 },
  java: { name: 'Java', examples: JAVA_EXAMPLES, initial: 0 },
  python: { name: 'Python', examples: PYTHON_EXAMPLES, initial: 0 },
  cpp: { name: 'C++', examples: CPP_EXAMPLES, initial: 0 },
}

const HELP = {
  javascript: <>Use functions, loops, arrays, plain objects and <code>console.log</code>.</>,
  java: <>Run a <code>main</code> program or a <code>Solution</code> method. For one <code>int[]</code> argument, enter <code>[[1, 3]]</code>.</>,
  python: <>Use indented blocks, <code>def</code>, <code>for</code> with <code>range</code> or a list, and <code>print</code>.</>,
  cpp: <>Start with <code>int main()</code>. Use functions, arrays, <code>std::vector&lt;int&gt;</code> and <code>std::cout</code>.</>,
}

export default function App() {
  const [language, setLanguage] = useState('javascript')
  const [drafts, setDrafts] = useState(() => Object.fromEntries(Object.entries(LANGUAGES).map(
    ([id, { examples, initial }]) => [id, examples[initial].code],
  )))
  const [javaInput, setJavaInput] = useState({ method: '', args: '' })
  const [run, setRun] = useState(null)
  const [idx, setIdx] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(5)
  const [anim, setAnim] = useState(true)
  const [busy, setBusy] = useState(false)
  const [syntaxErr, setSyntaxErr] = useState(null)
  const [runNotice, setRunNotice] = useState('')
  const [view, setView] = useState('state')
  const [outputOpen, setOutputOpen] = useState(true)
  const [detailMode, setDetailMode] = useState(false)
  const [sourceLine, setSourceLine] = useState(null)
  const [audioOpen, setAudioOpen] = useState(false)
  const audio = useTraceAudio()
  const { speak, cue, narration } = audio
  const quietSeek = useRef(false)
  const lastCued = useRef(null)
  const workerRef = useRef(null)

  const isJava = language === 'java'
  const { name: languageName, examples, initial } = LANGUAGES[language]
  const result = run?.trace
  const code = run?.source ?? drafts[language]
  const detailedSteps = useMemo(() => result?.detail?.entries.map((entry) => {
    const checkpoint = result.steps[entry.step]
    if (!entry.kind) return checkpoint
    const state = entry.state === null ? checkpoint : result.detail.states[entry.state]
    return {
      ...state, ...entry, index: entry.step, event: 'detail', line: entry.span.line,
      changed: entry.fresh ? state.changed : [],
      highlights: entry.highlight ? [{ ...entry.highlight, role: 'compare' }] : [],
    }
  }), [result])
  const steps = detailMode ? detailedSteps : result?.steps
  const step = steps?.[idx]
  const last = steps ? steps.length - 1 : 0
  const delay = 1900 - speed * 180
  const playbackDelay = useRef(delay)
  const dur = anim ? Math.max(120, Math.min(420, Math.round(delay * 0.55))) : 0

  const setCode = (value) => {
    const problem = sourceProblem(value)
    if (problem) { setSyntaxErr({ message: problem }); return }
    setSyntaxErr(null)
    setRunNotice('')
    setDrafts((previous) => ({ ...previous, [language]: value }))
  }

  const visualize = useCallback((source = code, input = javaInput) => {
    if (workerRef.current || !source.trim()) return
    const problem = sourceProblem(source)
    if (problem) { setSyntaxErr({ message: problem }); return }
    setPlaying(false); setSyntaxErr(null); setRunNotice(''); setBusy(true)
    const finish = () => { workerRef.current = null; setBusy(false) }
    const fail = (message) => { finish(); setSyntaxErr({ message }) }
    try {
      workerRef.current = startWorker({ code: source, language, javaInput: isJava ? input : undefined }, {
        onTrace(trace) {
          finish()
          if (!trace.steps.length) { setSyntaxErr(trace); return }
          setRun({ trace, source }); setIdx(0); setView('state'); setOutputOpen(true); setDetailMode(false); setSourceLine(null)
        },
        onFailure: fail,
      })
    } catch {
      fail('This browser could not start the execution worker. Reload the page and try again.')
    }
  }, [code, language, isJava, javaInput])

  const cancelRun = () => {
    if (!workerRef.current?.()) return
    workerRef.current = null
    setBusy(false)
    setRunNotice('Run cancelled. Your code is ready to edit.')
  }
  useEffect(() => () => workerRef.current?.(), [])
  useEffect(() => {
    function pauseInBackground() { if (document.hidden) setPlaying(false) }
    document.addEventListener('visibilitychange', pauseInBackground)
    return () => document.removeEventListener('visibilitychange', pauseInBackground)
  }, [])
  useEffect(() => { playbackDelay.current = delay }, [delay])
  useEffect(() => {
    if (!playing || !step) return undefined
    if (idx >= last && !narration) { setPlaying(false); return undefined }
    let delayDone = false, speechDone = false
    function advance() {
      if (!delayDone || !speechDone) return
      if (idx >= last) setPlaying(false)
      else setIdx(idx + 1)
    }
    const timer = setTimeout(() => { delayDone = true; advance() }, idx >= last ? 0 : playbackDelay.current)
    const spoken = [step.line ? `Line ${step.line}.` : '', step.explanation,
      step.result === undefined ? '' : `Result: ${step.result}.`].filter(Boolean).join(' ')
    const cancelSpeech = speak(spoken, () => { speechDone = true; advance() })
    return () => { clearTimeout(timer); cancelSpeech?.() }
  }, [playing, idx, step, last, speak, narration])

  useEffect(() => {
    if (!step || lastCued.current === step) return
    lastCued.current = step
    const muted = quietSeek.current || (playing && narration)
    quietSeek.current = false
    if (!muted) cue(cueForStep(step))
  }, [step, playing, narration, cue])

  const go = useCallback((index, silent = false) => {
    quietSeek.current = silent && index !== idx
    setPlaying(false)
    setIdx(Math.max(0, Math.min(last, index)))
  }, [idx, last])
  const play = useCallback(() => {
    if (playing) setPlaying(false)
    else if (last) { if (idx >= last) setIdx(0); setPlaying(true) }
  }, [idx, last, playing])
  const edit = () => { setPlaying(false); setRun(null); setIdx(0); setDetailMode(false); setSourceLine(null); setRunNotice('') }
  const changeMode = (detailed) => {
    if (detailed === detailMode || !detailedSteps?.length) return
    setPlaying(false)
    quietSeek.current = false
    if (detailed) {
      const matching = detailedSteps.indexOf(step)
      const target = matching < 0 ? detailedSteps.length - 1 : matching
      lastCued.current = detailedSteps[target]
      setIdx(target)
    } else {
      lastCued.current = result.steps[step.index]
      setIdx(step.index)
    }
    setDetailMode(detailed)
  }
  const explainLine = (line) => setSourceLine((current) => current === null ? (line || 1) : null)
  const pickLanguage = (value) => { setLanguage(value); setSyntaxErr(null); edit() }
  const pickExample = (id) => {
    const example = examples.find((e) => e.id === id)
    if (!example) return
    setCode(example.code)
    if (isJava) setJavaInput(example.javaInput ?? { method: '', args: '' })
    edit()
  }

  const done = useMemo(() => {
    const lines = new Set()
    if (steps) for (let i = 0; i < idx; i++) if (steps[i].line) lines.add(steps[i].line)
    return lines
  }, [steps, idx])
  const lineSteps = useMemo(() => {
    const byLine = new Map()
    steps?.forEach((item, index) => {
      if (!item.line) return
      if (!byLine.has(item.line)) byLine.set(item.line, [])
      byLine.get(item.line).push(index)
    })
    return byLine
  }, [steps])

  useEffect(() => {
    function onKey(e) {
      if (e.defaultPrevented || e.isComposing || e.altKey || e.target.closest?.('[role="tab"], .shortcuts')) return
      if (!step && (e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault()
        visualize()
        return
      }
      if (!step || e.ctrlKey || e.metaKey || e.target.closest?.('input, textarea, select, [contenteditable="true"], .cells-scroll, .treewrap')) return
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        go(idx + (e.key === 'ArrowLeft' ? -1 : 1))
      } else if (e.code === 'Space' && !e.target.closest?.('button, a, summary')) {
        e.preventDefault()
        if (!e.repeat) play()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [go, idx, play, step, visualize])

  const sample = examples[initial]
  const activeLine = step?.span && detailMode ? code.slice(step.span.start, step.span.end)
    : step?.line ? code.split(/\r\n|[\r\n]/)[step.line - 1] : null
  const detailEnded = detailMode && result?.detail?.truncated && idx === last
  let status = { kind: 'idle', text: 'Paused' }
  if (step?.event === 'error') status = { kind: 'error', text: 'Stopped on error' }
  else if (detailEnded) status = { kind: 'warning', text: 'Detail limit reached' }
  else if (idx === last && result?.status === 'limit') status = { kind: 'warning', text: 'Execution limit reached' }
  else if (idx === last) status = { kind: 'complete', text: 'Trace complete' }
  else if (playing) status = { kind: 'playing', text: 'Playing' }

  return (
    <div className={step ? 'app tracing' : 'app'} data-anim={anim ? 'on' : 'off'} style={{ '--dur': dur + 'ms' }}>
      <header className="top">
        <div className="top-inner">
          <div className="brand">
            <span className="brand-mark"><Icon name="braces" size={20} /></span>
            <span>Code<span className="wordmark-accent"> Stepper</span></span>
          </div>
          <div className="top-actions">
            <div className="trace-audio">
              <button className="btn audio-button" aria-expanded={audioOpen} aria-controls="trace-audio-settings"
                onClick={() => setAudioOpen(!audioOpen)}>Audio{(audio.effects || narration) && <span className="audio-on" aria-label="enabled" />}</button>
              {audioOpen && <div className="panel trace-audio-menu" id="trace-audio-settings">
                <label><input type="checkbox" checked={audio.effects} onChange={(e) => audio.toggleEffects(e.target.checked)} /> Sound effects</label>
                <label><input type="checkbox" checked={narration} disabled={!audio.canNarrate}
                  onChange={(e) => audio.toggleNarration(e.target.checked)} /> Narrate playback</label>
                <p className="muted small" role="status">{audio.notice || (!audio.canNarrate ? 'Narration needs an on-device English voice.' : 'Narration waits for each explanation before advancing.')}</p>
              </div>}
            </div>
            <Shortcuts />
            <label className="chk" title="Turn animation on or off">
              <input type="checkbox" aria-label="Animations" checked={anim} onChange={(e) => setAnim(e.target.checked)} />
              <span className="switch-track" aria-hidden="true" />
              <span>Animations</span>
            </label>
          </div>
        </div>
      </header>

      <main className="workspace">
        <div className="intro">
          <div>
            <h1>{step ? 'Execution trace' : 'Follow your code.'}</h1>
            <p>{step ? 'See the line that ran and what changed at each step.' : 'Run a snippet and see what changes, one line at a time.'}</p>
          </div>
          {step && <div className={'playback-status is-' + status.kind} role="status">
            <span className="status-dot" aria-hidden="true" />{status.text}
          </div>}
        </div>

        <div className="setup" role="group" aria-label="Code setup">
          <label className="setup-field">
            <span>Language</span>
            <select aria-label="Language" value={language} disabled={busy} onChange={(e) => pickLanguage(e.target.value)}>
              {Object.entries(LANGUAGES).map(([id, { name }]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <label className="setup-field">
            <span>Example</span>
            <select aria-label="Example snippets" value="" disabled={busy} onChange={(e) => pickExample(e.target.value)}>
              <option value="" disabled>Load a snippet…</option>
              {examples.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
            </select>
          </label>
          {step && <div className="step-mode" role="group" aria-label="Step detail">
            <button className="btn" aria-pressed={!detailMode} onClick={() => changeMode(false)}>Standard</button>
            <button className="btn" aria-pressed={detailMode} disabled={!detailedSteps?.length} onClick={() => changeMode(true)}>Detail</button>
          </div>}
          {step ? <button className="btn run-button" onClick={edit}><Icon name="edit" /> Edit code</button>
            : busy ? <button className="btn run-button" onClick={cancelRun}>Cancel run</button>
              : <button className="btn primary run-button" onClick={() => visualize()} disabled={!code.trim()}>
                <Icon name="play" size={16} />Visualize
              </button>}
        </div>

        {syntaxErr && <div className="banner err" role="alert"><Icon name="alert" /><span><b>Can’t run this code</b> {syntaxErr.message}{syntaxErr.line ? ' (line ' + syntaxErr.line + ')' : ''}</span></div>}
        {(busy || runNotice) && <div className="banner run-notice" role="status">{busy ? 'Recording the trace…' : runNotice}</div>}
        {result?.status === 'limit' && <div className="banner warn" role="alert"><Icon name="alert" /><span><b>Execution limit reached</b> {result.message}</span></div>}
        {result?.status === 'error' && <div className="banner err" role="alert"><Icon name="alert" /><span><b>Runtime error</b> {result.message}{result.line ? ' (line ' + result.line + ')' : ''}</span></div>}
        {detailEnded && <div className="banner warn" role="status"><Icon name="alert" /><span>Detail recording ended here. Use Standard to continue through the recorded execution.</span></div>}

        <div className="main">
          {step && <div className="current-column">
            <Explain step={step} idx={idx} total={steps.length} prev={steps[idx - 1]} next={steps[idx + 1]}
              source={activeLine} narrating={playing && narration} onNext={() => go(idx + 1)} onData={() => setView('data')} />
          </div>}
          <div className="source-column">
            <CodePanel code={code} setCode={setCode} step={step} done={done} editing={!result} languageName={languageName}
              busy={busy} errorLine={syntaxErr?.line} lineSteps={lineSteps} onLine={(line) => {
                const matches = lineSteps.get(line)
                go(matches.find((at) => at > idx) ?? matches[0])
              }} onEdit={edit} detailMode={detailMode} onExplain={explainLine} sourceOpen={sourceLine !== null}>
              {isJava && !result && (
                <div className="java-inputs">
                  <label>Method name <span className="muted">(optional)</span>
                    <input value={javaInput.method} placeholder="Auto-detect" title="Leave blank to auto-detect the entry point" disabled={busy}
                      onChange={(e) => { setJavaInput({ ...javaInput, method: e.target.value }); setSyntaxErr(null) }} />
                  </label>
                  <label>Method arguments <span className="muted">(JSON)</span>
                    <input value={javaInput.args} placeholder="e.g. [[1, 3]]" title="Supply arguments in parameter order" disabled={busy}
                      spellCheck={false} onChange={(e) => { setJavaInput({ ...javaInput, args: e.target.value }); setSyntaxErr(null) }} />
                  </label>
                </div>
              )}
            </CodePanel>
            {step && <OutputPanel step={step} prev={steps[idx - 1]} open={outputOpen} onToggle={() => setOutputOpen(!outputOpen)} />}
          </div>
          {step
            ? <div className="trace-inspection">
              {sourceLine !== null && <SourceStudy code={code} language={language} line={sourceLine} setLine={setSourceLine}
                step={step} onClose={() => setSourceLine(null)} />}
              <Inspector view={view} setView={setView} step={step} steps={steps} calls={result.calls} index={idx} onSeek={go} />
            </div>
            : sourceLine !== null ? <div className="source-study"><SourceStudy code={code} language={language} line={sourceLine}
              setLine={setSourceLine} onClose={() => setSourceLine(null)} /></div>
              : <Starter help={HELP[language]} onRun={() => visualize(sample.code, sample.javaInput ?? {})} busy={busy} />}
        </div>
      </main>

      {step && <footer className="playback"><div className="controls">
        <div className="control-actions" role="group" aria-label="Step controls">
          <button className="btn reset-button" onClick={() => go(0, true)} disabled={idx === 0 && !playing} title="Reset" aria-label="Reset"><Icon name="reset" size={17} /></button>
          <button className="btn" onClick={() => go(idx - 1)} disabled={idx === 0}><Icon name="left" size={17} /> Prev</button>
          <button className="btn primary play-button" onClick={play} disabled={!last}>
            <Icon name={playing ? 'pause' : 'play'} size={15} />{playing ? 'Pause' : 'Play'}
          </button>
          <button className="btn" onClick={() => go(idx + 1)} disabled={idx === last}>Next <Icon name="right" size={17} /></button>
        </div>
        <label className="slide timeline">
          <span><b>Timeline</b><span>Step {idx + 1} of {last + 1}</span></span>
          <input type="range" min="0" max={last} value={idx} disabled={!last} onChange={(e) => go(Number(e.target.value), true)}
            aria-label="Timeline" aria-valuetext={'Step ' + (idx + 1) + ' of ' + (last + 1)} style={{ '--progress': (last ? (idx * 100) / last : 0) + '%' }} />
        </label>
        <label className="slide speed"><span><b>Speed</b><span>{(delay / 1000).toFixed(2)} s / step</span></span>
          <input type="range" min="1" max="10" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}
            aria-label="Playback speed" aria-valuetext={(delay / 1000).toFixed(2) + ' seconds per step'} />
        </label>
      </div></footer>}
    </div>
  )
}
