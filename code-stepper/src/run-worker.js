export const RUN_TIMEOUT = 5000

export function startWorker(input, { onTrace, onFailure }) {
  const worker = new Worker(new URL('./engine/worker.js', import.meta.url), { type: 'module' })
  let active = true
  const timeout = setTimeout(() => fail('This run took longer than five seconds and was stopped.'), RUN_TIMEOUT)

  function stop() {
    if (!active) return false
    active = false
    clearTimeout(timeout)
    worker.terminate()
    return true
  }

  function fail(message) {
    if (stop()) onFailure(message)
  }

  worker.onmessage = ({ data }) => {
    if (!data || !Array.isArray(data.steps) || !Array.isArray(data.calls)
      || !['done', 'error', 'limit', 'syntax'].includes(data.status)) {
      fail('The execution engine returned an unreadable trace. Try running it again.')
      return
    }
    if (stop()) onTrace(data)
  }
  worker.onerror = (event) => {
    event.preventDefault()
    fail('The execution engine could not start or stopped unexpectedly. Try running it again.')
  }
  worker.onmessageerror = () => fail('The execution trace could not be read. Try a shorter snippet.')
  try {
    worker.postMessage(input)
  } catch (error) {
    stop()
    throw error
  }
  return stop
}
