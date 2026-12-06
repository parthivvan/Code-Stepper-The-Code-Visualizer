const paths = {
  braces: <><path d="M9 3H7a2 2 0 0 0-2 2v4a3 3 0 0 1-3 3 3 3 0 0 1 3 3v4a2 2 0 0 0 2 2h2"/><path d="M15 3h2a2 2 0 0 1 2 2v4a3 3 0 0 0 3 3 3 3 0 0 0-3 3v4a2 2 0 0 1-2 2h-2"/></>,
  play: <path d="m8 5 12 7-12 7z" fill="currentColor" strokeLinejoin="round"/>,
  pause: <path d="M9 5v14M15 5v14" strokeWidth="3"/>,
  left: <path d="m14 6-6 6 6 6"/>,
  right: <path d="m10 6 6 6-6 6"/>,
  arrow: <path d="M4 12h15m-6-6 6 6-6 6"/>,
  reset: <><path d="M3 12a9 9 0 1 1 3 6.7M3 5v7h7"/></>,
  edit: <><path d="m5 15 10-10a2.1 2.1 0 0 1 3 3L8 18l-4 1zM13 7l3 3"/></>,
  keyboard: <><rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M6 9h1m3 0h1m3 0h1m3 0h.1M6 13h1m3 0h1m3 0h1m3 0h.1M8 16h8"/></>,
  terminal: <><path d="m5 7 5 5-5 5m7 0h6"/></>,
  code: <><path d="m8 6-6 6 6 6m8-12 6 6-6 6m-3-14-2 16"/></>,
  layers: <><path d="m12 3 9 5-9 5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5"/></>,
  activity: <path d="M2 12h5l3-7 4 14 3-7h5"/>,
  frame: <><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 9h8m-8 6h5"/></>,
  check: <path d="m5 12 4 4 10-10"/>,
  branch: <><circle cx="6" cy="6" r="2"/><circle cx="18" cy="6" r="2"/><circle cx="6" cy="18" r="2"/><path d="M6 8v8M18 8c0 6-5 7-12 7"/></>,
  down: <path d="m6 9 6 6 6-6"/>,
  up: <path d="m6 15 6-6 6 6"/>,
  alert: <><circle cx="12" cy="12" r="9"/><path d="M12 7v6m0 3h.01"/></>,
}

export default function Icon({ name, size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  )
}
