import { Component } from 'react'

export default class ErrorBoundary extends Component {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    return this.props.fallback ?? (
      <main className="workspace">
        <section className="panel release-error" role="alert">
          <h1>Code Stepper hit a problem</h1>
          <p>Try reopening the workspace. If the problem persists, reload the page.</p>
          <button className="btn primary" onClick={() => this.setState({ failed: false })}>Try again</button>
          <button className="btn" onClick={() => window.location.reload()}>Reload page</button>
        </section>
      </main>
    )
  }
}
