import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ApiError } from "../api/client";
import { AuthLayout } from "../components/AuthLayout";
import { PasswordField } from "../components/PasswordField";
import { useAuth } from "../features/auth/AuthContext";
import { CarriedOver } from "../features/guest/CarriedOver";
import { hasGuestDraft, loadGuestDraft } from "../features/guest/guestDraft";

export function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [draft] = useState(() => loadGuestDraft());
  // Set when the server wants the address proven before any account exists.
  const [sent, setSent] = useState<{ email: string; devToken: string | null } | null>(null);
  const [resent, setResent] = useState(false);

  async function submit() {
    setError(null);
    setSubmitting(true);
    try {
      const result = await register(email, password, displayName || undefined);
      if (result.status === "confirmation_sent") {
        setSent({ email: result.email, devToken: result.devToken });
        return;
      }
      // Straight to the films: there are no picks until it's done.
      navigate("/onboarding", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "That didn't go through. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await submit();
  }

  if (sent) {
    return (
      <AuthLayout
        title="Check your inbox"
        intro={
          <>
            <p>
              We sent a link to <strong>{sent.email}</strong>. Open it and enter the password you
              just chose. That is when your account is created, not before.
            </p>
            {/* Same screen either way, so the form can't be used to find out who
                has an account; the email itself says which case it is. */}
            <p>
              If you already have an account with this address, the message tells you how to sign
              in instead.
            </p>
          </>
        }
      >
        {hasGuestDraft(draft) && (
          <p className="note">What you chose so far stays in this browser until then.</p>
        )}
        {sent.devToken && (
          <p className="note">
            Dev link:{" "}
            <Link to={`/confirm-registration?token=${encodeURIComponent(sent.devToken)}`}>
              confirm sign-up
            </Link>
          </p>
        )}
        <div className="auth-actions">
          <button
            className="btn"
            type="button"
            disabled={submitting}
            onClick={async () => {
              await submit();
              setResent(true);
            }}
          >
            {submitting ? "Sending…" : "Send a new link"}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setSent(null);
              setResent(false);
            }}
          >
            Use a different email
          </button>
        </div>
        {resent && !error && !submitting && (
          <p className="good" role="status">
            Sent. The earlier link no longer works.
          </p>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <p className="note">Links work for 48 hours. If nothing arrives, look in your spam folder.</p>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Create an account"
      intro={
        <>
          <p>It keeps your watchlist and remembers your taste on every device. Free.</p>
          <CarriedOver draft={draft} />
        </>
      }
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
        <PasswordField
          label="Password"
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          required
          minLength={8}
          showStrength
        />
        <label>
          Name <span className="optional">(optional)</span>
          <input
            type="text"
            // "nickname" is a valid token in the HTML standard; the rule doesn't know it.
            // oxlint-disable-next-line jsx-a11y/autocomplete-valid
            autoComplete="nickname"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
          />
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button className="btn primary" type="submit" disabled={submitting}>
          {submitting ? "Creating your account…" : "Create account"}
        </button>
        <p className="note">
          By creating an account you agree to the <Link to="/terms">terms</Link> and the{" "}
          <Link to="/privacy">privacy policy</Link>.
        </p>
      </form>
      <p>
        Already have an account? <Link to="/login">Sign in</Link>
      </p>
    </AuthLayout>
  );
}
