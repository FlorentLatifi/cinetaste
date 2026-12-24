import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import * as authApi from "../api/auth";
import { ApiError } from "../api/client";
import { AuthLayout } from "../components/AuthLayout";
import { useAuth } from "../features/auth/AuthContext";
import { broadcastSession } from "../features/auth/sessionChannel";

type State =
  | { status: "working" }
  | { status: "done"; email: string }
  | { status: "failed"; message: string };

/**
 * Landing page for the link in the verification email.
 *
 * Reachable signed in or out on purpose: people open mail on a different
 * device from the one they registered on, and the link itself is the proof.
 */
export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const token = params.get("token")?.trim() ?? "";
  const { user, refreshUser } = useAuth();
  const [state, setState] = useState<State>({ status: "working" });
  // React 18+ runs effects twice in development; one token, one attempt, or the
  // second call reports the first one's success as "already used".
  const attempted = useRef(false);

  useEffect(() => {
    if (attempted.current) return;
    attempted.current = true;

    if (!token) {
      setState({
        status: "failed",
        message: "Part of the link is missing. Open it from the most recent email again.",
      });
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const verified = await authApi.verifyEmail(token);
        if (cancelled) return;
        setState({ status: "done", email: verified.email });
        // Refresh the cached user so the account page stops prompting. Safe to
        // call unconditionally: with no refresh cookie it returns early, and
        // reading `user` here would capture whatever the bootstrap had not
        // finished loading yet.
        await refreshUser().catch(() => undefined);
        // The tab that registered is usually still open on "check your
        // inbox"; tell it, so it moves on without the person reloading.
        broadcastSession("signed-in");
      } catch (err) {
        if (cancelled) return;
        setState({
          status: "failed",
          message:
            err instanceof ApiError
              ? err.message
              : "The address wasn't confirmed. Ask for a new link.",
        });
      }
    })();

    return () => {
      cancelled = true;
    };
    // `attempted` guards against a re-run; the token is the only real input.
  }, [token, refreshUser]);

  if (state.status === "working") {
    return (
      <AuthLayout title="Confirming your email">
        <p role="status" aria-live="polite">
          Checking your link…
        </p>
      </AuthLayout>
    );
  }

  if (state.status === "done") {
    return (
      <AuthLayout
        title="Email confirmed"
        intro={
          <p role="status" aria-live="polite">
            {state.email} is yours.
          </p>
        }
      >
        <Link className="btn primary" to={user ? "/" : "/login"}>
          {user ? "Go to your picks" : "Sign in"}
        </Link>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="That link didn’t work"
      intro={
        <p className="form-error" role="alert">
          {state.message}
        </p>
      }
    >
      <Link className="btn primary" to={user ? "/account" : "/login"}>
        {user ? "Ask for a new link" : "Sign in"}
      </Link>
    </AuthLayout>
  );
}
