import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ApiError } from "../api/client";
import * as authApi from "../api/auth";
import { AuthLayout } from "../components/AuthLayout";
import { useAuth } from "../features/auth/AuthContext";

export function ForgotPasswordPage() {
  const { user } = useAuth();
  const [email, setEmail] = useState(user?.email ?? "");
  // Signed in (the account page links here to change the password): fill in
  // the address once the session check knows it, unless they started typing.
  useEffect(() => {
    if (user?.email) setEmail((current) => current || user.email);
  }, [user?.email]);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [devToken, setDevToken] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await authApi.forgotPassword(email);
      setDone(true);
      if (res.dev_reset_token) setDevToken(res.dev_reset_token);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "That didn't go through. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  const back = user ? (
    <Link to="/account">Back to your account</Link>
  ) : (
    <Link to="/login">Back to sign in</Link>
  );

  if (done) {
    return (
      <AuthLayout
        title="Check your inbox"
        intro={
          <p>
            If <strong>{email}</strong> has an account, a link to choose a new password is on its
            way. It works once, for an hour.
          </p>
        }
      >
        {devToken && (
          <p className="note">
            Dev only:{" "}
            <Link to={`/reset-password?token=${encodeURIComponent(devToken)}`}>
              Open reset link
            </Link>
          </p>
        )}
        <p>{back}</p>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title={user ? "Change your password" : "Forgot your password?"}
      intro={<p>We&rsquo;ll email you a link to choose a new one.</p>}
    >
      <form className="form" onSubmit={onSubmit}>
        <label>
          Email
          <input
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button className="btn primary" type="submit" disabled={submitting}>
          {submitting ? "Sending…" : "Send the link"}
        </button>
      </form>
      <p>{back}</p>
    </AuthLayout>
  );
}
