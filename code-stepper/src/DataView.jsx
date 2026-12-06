import { fmtVal } from './panels.jsx'
import Icon from './Icon.jsx'
import { useEffect, useRef, useState } from 'react'

const PTR_NAME = /^(i|j|k|lo|hi|low|high|mid|left|right|l|r|start|end|idx|index|min|max|pivot|p)$/
const PITCH = 56 // cell width 52 + gap 4

const short = (v) => (v.t === 'ref' ? (v.kind === 'array' ? '[…]' : '{…}') : v.v)

// ---------- arrays ----------
function ArrayView({ id, names, items, label, ptrs, outside, hl, changed, stepIdx }) {
  const viewport = useRef(null)
  const [visible, setVisible] = useState({ width: 600, left: 0 })
  const windowed = items.length > 64
  function measure() {
    const element = viewport.current
    if (!element) return
    const width = element.clientWidth || 600
    const left = element.scrollLeft
    setVisible((previous) => previous.width === width && previous.left === left ? previous : { width, left })
  }
  useEffect(() => {
    if (!windowed) return undefined
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(viewport.current)
    return () => observer.disconnect()
  }, [windowed])
  const first = windowed ? Math.max(0, Math.min(items.length - 1, Math.floor(visible.left / PITCH) - 2)) : 0
  const last = windowed ? Math.min(items.length, first + Math.ceil(visible.width / PITCH) + 5) : items.length
  const compare = new Set(hl.filter((h) => h.id === id).map((h) => h.idx))
  const wrote = new Set(changed.filter((c) => c.k === 'heap' && c.id === id).map((c) => Number(c.key)))
  const chips = []
  const rows = {}
  Object.entries(ptrs).forEach(([i, ns]) => {
    if (i < 0 || i >= items.length) return
    ns.forEach((name) => { rows[i] = (rows[i] || 0); chips.push({ name, idx: Number(i), row: rows[i]++ }) })
  })
  const maxRow = chips.reduce((m, c) => Math.max(m, c.row + 1), 0)
  return (
    <div className="viz">
      <div className="vtitle">{names.join(' / ')} <span className="muted small">{label ? `${label} · size ${items.length}` : `array · length ${items.length}`}</span>
        {outside.length > 0 && <span className="muted small"> · outside: {outside.join(', ')}</span>}
      </div>
      <div className="cells-scroll" ref={viewport} onScroll={windowed ? measure : undefined} tabIndex={windowed ? 0 : undefined}
        aria-label={windowed ? `${names.join(' / ')} items, scroll to inspect more` : undefined}>
        <div className="cells" style={{ width: Math.max(items.length, 1) * PITCH, height: 66 + maxRow * 20 }}>
          {items.length === 0 && <span className="muted small">(empty)</span>}
          {items.slice(first, last).map((v, offset) => {
            const i = first + offset
            return (
              <div className="cellwrap" key={i} style={{ left: i * PITCH }}>
                <div key={wrote.has(i) ? `w${stepIdx}` : 'n'} className={`cell ${compare.has(i) ? 'cmp' : ''} ${wrote.has(i) ? 'wr' : ''}`}>{short(v)}</div>
                <div className="idx">{i}</div>
              </div>
            )
          })}
          {chips.filter((c) => c.idx >= first && c.idx < last).map((c) => (
            <span key={c.name} className="chip" style={{ left: c.idx * PITCH, top: 64 + c.row * 20 }}>{c.name}</span>
          ))}
        </div>
      </div>
    </div>
  )
}

// ---------- linked lists ----------
function chainOf(heap, id) {
  const chain = []
  const seen = new Set()
  let cur = { t: 'ref', id }
  while (cur && cur.t === 'ref' && !seen.has(cur.id) && chain.length < 25 && heap[cur.id] && heap[cur.id].kind === 'object') {
    seen.add(cur.id); chain.push(cur.id)
    cur = heap[cur.id].items.next
  }
  const tail = cur && cur.t === 'ref' && seen.has(cur.id) ? 'cycle' : cur && cur.t === 'ref' ? '…' : 'null'
  return { chain, tail }
}
function nodeLabel(o) {
  for (const k of ['value', 'val', 'data', 'key']) if (o.items[k]) return short(o.items[k])
  const k = Object.keys(o.items).find((x) => x !== 'next')
  return k ? short(o.items[k]) : ''
}
function ListView({ rootId, names, heap, refVars, changed, stepIdx }) {
  const { chain, tail } = chainOf(heap, rootId)
  const wrote = new Set(changed.filter((c) => c.k === 'heap').map((c) => c.id))
  return (
    <div className="viz">
      <div className="vtitle">{names.join(' / ')} <span className="muted small">linked list</span></div>
      <div className="list">
        {chain.map((nid) => (
          <div className="lnode" key={nid}>
            <div key={wrote.has(nid) ? `w${stepIdx}` : 'n'} className={`box ${wrote.has(nid) ? 'wr' : ''}`}>
              <span className="val">{nodeLabel(heap[nid])}</span><span className="nx">next</span>
            </div>
            <div className="lptrs">{(refVars[nid] || []).map((n) => <span key={n} className="chip static">{n}</span>)}</div>
            <span className="arrowr">→</span>
          </div>
        ))}
        <div className="nullbox">{tail}</div>
      </div>
    </div>
  )
}

// ---------- trees (data trees and the recursion call tree) ----------
function layoutTree(root) {
  let leaf = 0, maxD = 0
  const nodes = [], edges = []
  const walk = (n, d) => {
    maxD = Math.max(maxD, d)
    n.kids.forEach((k) => walk(k, d + 1))
    n.x = n.kids.length ? (n.kids[0].x + n.kids[n.kids.length - 1].x) / 2 : leaf++
    n.y = d
    nodes.push(n)
    n.kids.forEach((k) => edges.push([n, k]))
  }
  walk(root, 0)
  return { nodes, edges, w: Math.max(leaf, 1), h: maxD + 1 }
}
function TreeSvg({ root, stepIdx }) {
  const SX = 74, SY = 62, PAD = 36
  const { nodes, edges, w, h } = layoutTree(root)
  const X = (n) => PAD + n.x * SX, Y = (n) => 24 + n.y * SY
  return (
    <div className="treewrap">
      <svg width={PAD * 2 + (w - 1) * SX} height={h * SY + 30} role="img" aria-label="tree diagram">
        {edges.map(([a, b], i) => <line key={i} x1={X(a)} y1={Y(a) + 14} x2={X(b)} y2={Y(b) - 14} className="edge" />)}
        {nodes.map((n) => (
          <g key={n.key} className={`tnode ${n.cls || ''}`} transform={`translate(${X(n)},${Y(n)})`}>
            <rect x={-32} y={-14} width={64} height={28} rx={14} key={n.flash ? `f${stepIdx}` : 'n'} className="tbox" />
            <text y={4} textAnchor="middle" className="tlabel">{n.label}</text>
            {n.sub && <text y={30} textAnchor="middle" className="tsub">{n.sub}</text>}
          </g>
        ))}
      </svg>
    </div>
  )
}

function buildDataTree(heap, id, refVars, changed, depth, seen, side) {
  const o = heap[id]
  if (!o || o.kind !== 'object' || seen.has(id) || depth > 5) return null
  seen.add(id)
  const kids = ['left', 'right'].map((k) => o.items[k]).filter((v) => v && v.t === 'ref')
    .map((v) => buildDataTree(heap, v.id, refVars, changed, depth + 1, seen))
    .filter(Boolean)
  return {
    key: id, label: nodeLabel(o), kids, sub: (refVars[id] || []).join(', '),
    cls: (refVars[id] || []).length ? 'active' : '', flash: changed.some((c) => c.k === 'heap' && c.id === id),
  }
}

function CallTree({ calls, step, idx }) {
  const visible = calls.filter((c) => c.startStep <= idx)
  const byParent = {}
  visible.forEach((c) => { (byParent[c.parent === null ? 'root' : c.parent] ||= []).push(c) })
  const mk = (c) => ({
    key: 'c' + c.id, label: c.label.length > 11 ? c.label.slice(0, 10) + '…' : c.label,
    sub: c.endStep !== null && c.endStep <= idx ? '→ ' + c.ret : '',
    cls: step.active === c.id ? 'active' : c.endStep !== null && c.endStep <= idx ? 'done' : '',
    flash: step.active === c.id && step.event === 'call',
    kids: (byParent[c.id] || []).map(mk),
  })
  const root = { key: 'root', label: 'global', cls: step.active === null ? 'active' : 'done', kids: (byParent.root || []).map(mk) }
  return (
    <div className="viz">
      <div className="vtitle">Recursion / call tree</div>
      <div className="data-legend">
        <span className="legend-item"><span className="legend-mark compare" aria-hidden="true" />Running now</span>
        <span className="legend-item"><span className="legend-mark changed" aria-hidden="true" />Finished; return value shown below</span>
      </div>
      <TreeSvg root={root} stepIdx={idx} />
    </div>
  )
}

// ---------- the panel ----------
export default function DataView({ step, calls, idx }) {
  const { frames, heap, changed, highlights } = step
  const top = frames[frames.length - 1]
  const scopes = top.id === 0 ? [top] : [top, frames[0]]

  const roots = new Map()
  const refVars = {}
  const ptrs = {}, ptrSeen = new Set(), outside = []
  for (const f of scopes) {
    for (const [name, v] of Object.entries(f.locals)) {
      if (v.t === 'ref') {
        (refVars[v.id] = refVars[v.id] || []).includes(name) || refVars[v.id].push(name)
        if (!roots.has(v.id)) roots.set(v.id, { id: v.id, names: [] })
        if (!roots.get(v.id).names.includes(name)) roots.get(v.id).names.push(name)
      } else if (v.t === 'num' && PTR_NAME.test(name) && /^-?\d+$/.test(v.v) && !ptrSeen.has(name)) {
        ptrSeen.add(name); (ptrs[Number(v.v)] = ptrs[Number(v.v)] || []).push(name)
      }
    }
  }
  const arrays = [], listRoots = [], treeRoots = []
  for (const r of roots.values()) {
    const o = heap[r.id]
    if (!o) continue
    if (o.kind === 'array') arrays.push(r)
    else if ('next' in o.items) listRoots.push(r)
    else if ('left' in o.items || 'right' in o.items) treeRoots.push(r)
  }
  // lists: keep the longest chains; a root already inside a kept chain is shown as a pointer label instead
  const withChain = listRoots.map((r) => ({ ...r, ...chainOf(heap, r.id) })).sort((a, b) => b.chain.length - a.chain.length)
  const keptLists = []
  for (const r of withChain) if (!keptLists.some((k) => k.chain.includes(r.id))) keptLists.push(r)

  const showCalls = calls.some((c) => c.parent !== null)
  const nothing = !arrays.length && !keptLists.length && !treeRoots.length && !showCalls

  return (
    <div className="panel data">
      <div className="panel-heading"><h2><Icon name="layers" /> Data structures</h2></div>
      {arrays.length > 0 && <div className="data-legend">
        <span className="legend-item"><span className="legend-mark compare" aria-hidden="true" />Compared cells</span>
        <span className="legend-item"><span className="legend-mark changed" aria-hidden="true" />Updated cells</span>
      </div>}
      {nothing && <div className="muted small">Step forward to see arrays, linked lists, trees, and recursive calls as they appear.</div>}
      {arrays.map((r) => {
        const { items, label } = heap[r.id]
        const out = Object.entries(ptrs).filter(([i]) => i < 0 || i >= items.length).flatMap(([i, ns]) => ns.map((n) => `${n}=${i}`))
        return <ArrayView key={r.id} id={r.id} names={r.names} items={items} label={label} ptrs={ptrs} outside={out} hl={highlights} changed={changed} stepIdx={idx} />
      })}
      {keptLists.map((r) => <ListView key={r.id} rootId={r.id} names={r.names} heap={heap} refVars={refVars} changed={changed} stepIdx={idx} />)}
      {treeRoots.map((r) => {
        const t = buildDataTree(heap, r.id, refVars, changed, 0, new Set())
        return t ? <div className="viz" key={r.id}><div className="vtitle">{r.names.join(' / ')} <span className="muted small">binary tree</span></div><TreeSvg root={t} stepIdx={idx} /></div> : null
      })}
      {showCalls && <CallTree calls={calls} step={step} idx={idx} />}
    </div>
  )
}
