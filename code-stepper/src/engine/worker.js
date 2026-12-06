// Runs user code off the main thread. The page never evals user code itself.
import { run } from './interpreter.js'

self.onmessage = (e) => {
  try {
    self.postMessage(run(e.data.code, undefined, e.data.language, e.data.javaInput))
  } catch (err) {
    self.postMessage({ steps: [], calls: [], status: 'error', message: String(err && err.message ? err.message : err), line: null })
  }
}
