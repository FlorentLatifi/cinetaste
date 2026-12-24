import { Component, type ErrorInfo, type ReactNode } from "react";
import { CONTACT_EMAIL, ISSUES_URL } from "../lib/contact";
import { captureFrontendError } from "../observability";
import { FilmFrame } from "./FilmFrame";

type Props = {
  children: ReactNode;
  fallback?: ReactNode;
  onError?: (error: Error, info: ErrorInfo) => void;
};

type State = {
  hasError: boolean;
};

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    captureFrontendError(error, { componentStack: info.componentStack ?? "" });
    this.props.onError?.(error, info);
  }

  handleReset = () => {
    this.setState({ hasError: false });
  };

  render() {
    if (!this.state.hasError) return this.props.children;

    if (this.props.fallback) return this.props.fallback;

    // The error itself goes to the error reports. Shown here it would be a
    // sentence about our code to someone who wanted a film.
    return (
      <div className="boot" role="alert">
        <FilmFrame as="h1">This page stopped working.</FilmFrame>
        <div className="boot-more">
          <p>
            Nothing you saved is lost. If it happens again,{" "}
            <a href={CONTACT_EMAIL ? `mailto:${CONTACT_EMAIL}` : ISSUES_URL}>tell us</a>.
          </p>
          <div className="boot-actions">
            <button type="button" className="btn primary" onClick={this.handleReset}>
              Try again
            </button>
            <a href="/" className="btn">
              Go to the front page
            </a>
          </div>
        </div>
      </div>
    );
  }
}
