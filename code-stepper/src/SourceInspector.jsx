import { useMemo, useState } from 'react'
import { explainSource } from './source-explain.js'
import Icon from './Icon.jsx'

export default function SourceInspector({ code, language, line, setLine, step, onClose }) {
  const lines = useMemo(() => explainSource(code, language), [code, language])
  const [selected, setSelected] = useState(null)
  const currentLine = Math.max(1, Math.min(lines.length, line))
  const item = lines[currentLine - 1]
  const token = item.tokens.find((entry) => entry.start === selected) ?? item.tokens[0]
  const matches = token && step?.span?.start < token.end && step.span.end > token.start
  return (
    <section className="panel source-inspector" aria-label="Explain source">
      <div className="panel-heading">
        <h2><Icon name="code" /> Explain source</h2>
        <button className="text-button" onClick={onClose}>Close</button>
      </div>
      <div className="source-inspector-nav">
        <button className="btn" aria-label="Previous source line" disabled={currentLine === 1} onClick={() => setLine(currentLine - 1)}><Icon name="left" size={14} /></button>
        <label>Line <input type="number" min="1" max={lines.length} value={currentLine}
          onChange={(event) => setLine(Number(event.target.value) || 1)} /></label>
        <button className="btn" aria-label="Next source line" disabled={currentLine === lines.length} onClick={() => setLine(currentLine + 1)}><Icon name="right" size={14} /></button>
      </div>
      <pre>{item.text || ' '}</pre>
      <p>{item.summary}</p>
      {item.indent > 0 && <p>This indentation places the line within a Python block.</p>}
      {item.tokens.length > 0 && <>
        <div className="source-tokens" role="group" aria-label="Source tokens">
          {item.tokens.map((entry) => <button key={entry.start} aria-pressed={token === entry}
            onClick={() => setSelected(entry.start)}>{entry.text}</button>)}
        </div>
        <div className="token-explanation" aria-live="polite">
          <strong>{token.kind}</strong>
          <p>{token.meaning}</p>
          {matches && step.kind && <p><b>Current operation</b> {step.explanation}{step.result !== undefined && <> Result <code>{step.result}</code></>}</p>}
        </div>
      </>}
    </section>
  )
}
