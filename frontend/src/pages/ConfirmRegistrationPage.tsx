import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ApiError } from "../api/client";
import { AuthLayout } from "../components/AuthLayout";
import { PasswordField } from "../components/PasswordField";
import { useAuth } from "../features/auth/AuthContext";

/**
 * Where the sign-up email lands. The account is created here, and only with
 * the password chosen at sign-up: someone who signed up as another person
 * sends this link to that person, who must not be able to finish an account
 * whose password the impostor picked.
 */
export function ConfirmRegistrationPage() {
  const [params] = useSearchParams();
  const token = params.get("token")?.trim() ?? "";
  const { confirmRegistration } = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<{ message: string; expired: boolean } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await confirmRegistration(token, password);
      setDone(true);
    } catch (err) {
      setError({
        message: err instanceof ApiError ? err.message : "That didn't go through. Try again.",
        expired: err instanceof ApiError && err.code === "invalid_confirmation_token",
      });
    } finally {
      setSubmitting(false);
    }
  }

  if (done) {
    // Signed in already; this screen only says so before moving on.
    return (
      <AuthLayout
        title="Your account is ready"
        intro={
          <p role="status">
            You&rsquo;re signed in. Next: six films you&rsquo;ve seen, so your picks have something
            to go on.
          </p>
        }
      >
        <button
          className="btn primary"
          type="button"
          onClick={() => navigate("/onboarding", { replace: true })}
        >
          Choose films
        </button>
      </AuthLayout>
    );
  }

  if (!token) {
    return (
      <AuthLayout title="This link is incomplete">
        <p className="form-error" role="alert">
          Part of it is missing. Open it from the most recent email again.
        </p>
        <p>
          <Link to="/register">Sign up again</Link>
        </p>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Finish creating your account"
      intro={<p>Your email is confirmed. Enter the password you chose when you signed up.</p>}
    >
      <form className="form" onSubmit={onSubmit}>
        <PasswordField
          label="Password you chose"
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
          required
        />
        {error && (
          <p className="form-error" role="alert">
            {error.message}
          </p>
        )}
        {error?.expired && (
          <p>
            <Link to="/register">Sign up again</Link> to get a new link.
          </p>
        )}
        <button className="btn primary" type="submit" disabled={submitting}>
          {submitting ? "Creating your account…" : "Create my account"}
        </button>
      </form>
      <p>
        Already done this? <Link to="/login">Sign in</Link>
      </p>
    </AuthLayout>
  );
}
