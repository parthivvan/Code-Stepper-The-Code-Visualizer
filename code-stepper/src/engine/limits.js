export const SOURCE_LIMIT = 128 * 1024
export const LINE_LIMIT = 4000
export const ARRAY_LIMIT = 10000
export const TEXT_LIMIT = 128 * 1024
export const OUTPUT_LIMIT = 256 * 1024
export const TRACE_LIMIT = 16 * 1024 * 1024

export function sourceProblem(source) {
  if (typeof source !== 'string') return 'Enter code before starting a trace.'
  if (source.length > SOURCE_LIMIT) return 'The editor accepts up to 131,072 characters per snippet.'
  let lines = 1
  for (const match of source.matchAll(/\r\n|[\r\n]/g)) {
    if (++lines > LINE_LIMIT) return 'The editor accepts up to 4,000 lines per snippet.'
  }
  return null
}
