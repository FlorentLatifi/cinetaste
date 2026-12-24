import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import * as authApi from "../api/auth";
import { ApiError } from "../api/client";
import { AuthLayout } from "../components/AuthLayout";
import { useAuth } from "../features/auth/AuthContext";
import { CarriedOver } from "../features/guest/CarriedOver";
import { loadGuestDraft } from "../features/guest/guestDraft";

/**
 * Shown instead of the product while the server requires a confirmed address
 * and this one isn't. The account exists, but nothing else happens until the
 * link in the email is opened — so an address someone does not own cannot be
 * used for more than an unconfirmed placeholder.
 */
export function VerifyPendingPage() {
  const { user, accessToken, refreshUser, logout } = useAuth();
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [draft] = useState(() => loadGuestDraft());

  // The link usually opens in another tab or on the phone. Coming back to
  // this tab is the moment to look again, so nobody has to reload by hand.
  useEffect(() => {
    function onFocus() {
      void refreshUser().catch(() => undefined);
    }
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refreshUser]);

  async function resend() {
    if (!accessToken) return;
    setBusy(true);
    setStatus(null);
    try {
      const res = await authApi.resendVerification(accessToken);
      setStatus(
        res.dev_verification_token
          ? `Dev link: /verify-email?token=${res.dev_verification_token}`
          : res.message,
      );
    } catch (err) {
      setStatus(err instanceof ApiError ? err.message : "The link wasn't sent. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function check() {
    setChecking(true);
    setStatus(null);
    try {
      await refreshUser();
      // Still here after the refresh means it is still unconfirmed.
      setStatus("Not confirmed yet. Open the link in the email, then try again.");
    } catch {
      setStatus("The check didn't go through. Try again in a moment.");
    } finally {
      setChecking(false);
    }
  }

  return (
    <AuthLayout
      title="Check your inbox"
      headerEnd={
        <button type="button" className="topbar-link" onClick={() => void logout()}>
          Sign out
        </button>
      }
      intro={
        <>
          <p>
            We sent a link to <strong>{user?.email}</strong>. Open it and this page moves on by
            itself.
          </p>
          <CarriedOver draft={draft} />
        </>
      }
    >
      <div className="auth-actions">
        <button
          className="btn primary"
          type="button"
          onClick={() => void check()}
          disabled={checking}
        >
          {checking ? "Checking…" : "I’ve opened it"}
        </button>
        <button className="btn" type="button" onClick={() => void resend()} disabled={busy}>
          {busy ? "Sending…" : "Send a new link"}
        </button>
      </div>
      {status && (
        <p className="note" role="status" aria-live="polite">
          {status}
        </p>
      )}
      <p className="note">
        If nothing arrives, look in your spam folder. A new link replaces the earlier one.
      </p>
      <p>
        Wrong address? <Link to="/account">Delete this account</Link> and sign up again.
      </p>
    </AuthLayout>
  );
}
