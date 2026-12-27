import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import { Link, useLocation } from "react-router-dom";
import { ApiError } from "../api/client";
import * as authApi from "../api/auth";
import type { TasteSummary } from "../api/auth";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { FilmStrip } from "../components/FilmStrip";
import { Headline } from "../components/Headline";
import { PageTitle } from "../components/PageTitle";
import { PasswordField } from "../components/PasswordField";
import { useAuth } from "../features/auth/AuthContext";
import { useLovedFilms } from "../features/for-you/useLovedFilms";
import { LetterboxdImport } from "../features/letterboxd/LetterboxdImport";
import { describeTaste, tasteAsText, type TasteRow } from "../features/taste/describeTaste";
import { parseTasteSnapshot, type TasteSnapshotV1 } from "../features/taste/snapshot";
import { TasteChart } from "../features/taste/TasteChart";
import { useColorScheme, type ColorSchemePreference } from "../features/theme/colorScheme";
import { useContrast } from "../features/theme/contrast";
import { filmList } from "../lib/describe";

/** The films at the top of the page, on the widest screen. */
const SHOWN_FILMS = 12;

/** Everything about one person's account, on one page in the order they'd want it. */
export function AccountPage() {
  const { user, logout } = useAuth();
  // Counts up when the ratings change from this page, so what they feed reloads.
  const [changes, setChanges] = useState(0);
  const { films, loading } = useLovedFilms(changes);
  return (
    <div className="you wrap">
      <PageTitle>You</PageTitle>
      <header className="you-head">
        <div className="you-name">
          <h1>
            <Headline>{user?.display_name || "You"}</Headline>
          </h1>
          <p>{user?.email}</p>
        </div>
        <div className="you-actions">
          <Link className="btn" to="/history">
            Everything you&rsquo;ve rated
          </Link>
          <button type="button" className="btn" onClick={() => void logout()}>
            Sign out
          </button>
        </div>
      </header>
      <FilmStrip films={films.slice(0, SHOWN_FILMS)} loading={loading} />
      <TasteSection changes={changes} />
      <LetterboxdSection onChange={() => setChanges((n) => n + 1)} />
      <DisplaySection />
      <SignInSection />
      <DeleteSection />
    </div>
  );
}

function Section({
  id,
  title,
  wide = false,
  children,
}: {
  id: string;
  title: string;
  /** For what is looked at rather than filled in. */
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      className={wide ? "you-section is-wide" : "you-section"}
      id={id}
      aria-labelledby={`${id}-heading`}
    >
      <h2 id={`${id}-heading`}>{title}</h2>
      <div className="you-content">{children}</div>
    </section>
  );
}

function TasteTable({ rows }: { rows: TasteRow[] }) {
  return (
    <dl className="rows">
      {rows.map((row) => (
        <div key={row.label}>
          <dt>{row.label}</dt>
          <dd>{filmList(row.values, 6)}</dd>
        </div>
      ))}
    </dl>
  );
}

function LetterboxdSection({ onChange }: { onChange: () => void }) {
  const { hash } = useLocation();
  const loaded = hash === "#letterboxd";
  // Onboarding links here; the router does not scroll to a fragment by itself.
  useEffect(() => {
    if (loaded) document.getElementById("letterboxd")?.scrollIntoView();
  }, [loaded]);
  return (
    <Section id="letterboxd" title="From Letterboxd">
      <LetterboxdImport onChange={onChange} />
    </Section>
  );
}

function TasteSection({ changes }: { changes: number }) {
  const { accessToken } = useAuth();
  const [taste, setTaste] = useState<TasteSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!accessToken) return;
    let cancelled = false;
    (async () => {
      try {
        const data = await authApi.getTasteSummary(accessToken);
        if (!cancelled) {
          setTaste(data);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : "Your taste didn't load. Try again later.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [accessToken, changes]);

  const likes = taste?.likes ?? [];
  const dislikes = taste?.dislikes ?? [];
  // Signals can be too new to have words for them.
  const inWords = describeTaste([...likes, ...dislikes]).length > 0;

  return (
    <Section id="taste" title="Your taste" wide>
      {loading && (
        <div className="taste-wait" role="status">
          <p className="sr-only">Loading your taste…</p>
          <span className="skeleton-line" />
          <span className="skeleton-line" />
          <span className="skeleton-line" />
        </div>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {taste && !taste.ready && (
        <p>
          Nothing to show yet. <Link to="/onboarding">Rate six films you&rsquo;ve seen</Link> and
          this fills in by itself.
        </p>
      )}
      {taste?.ready && (
        <>
          {inWords ? (
            <>
              <p className="note">
                Worked out from what you rated. The longer the line, the more it counts.
              </p>
              <TasteChart likes={likes} dislikes={dislikes} />
            </>
          ) : (
            <p>Your picks work, but it&rsquo;s too early to put your taste into words. Rate a few more films.</p>
          )}
        </>
      )}
      <TasteFile taste={taste} onChange={setTaste} />
    </Section>
  );
}

/** Taking the taste out as a file, and bringing one in. */
function TasteFile({
  taste,
  onChange,
}: {
  taste: TasteSummary | null;
  onChange: (taste: TasteSummary) => void;
}) {
  const { accessToken } = useAuth();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<TasteSnapshotV1 | null>(null);
  const [asking, setAsking] = useState<"add" | "remove" | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  async function run(task: () => Promise<void>, failed: string) {
    setBusy(true);
    setStatus(null);
    setError(null);
    try {
      await task();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : failed);
    } finally {
      setBusy(false);
      setAsking(null);
    }
  }

  function download() {
    if (!accessToken) return;
    void run(async () => {
      const data = await authApi.exportTaste(accessToken);
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = `cinetaste-taste-${data.exported_at.slice(0, 10)}.json`;
      link.click();
      URL.revokeObjectURL(url);
      setStatus("Downloaded.");
    }, "The file didn't download. Try again.");
  }

  function copy() {
    if (!accessToken || !taste) return;
    void run(async () => {
      const { anchors: films } = await authApi.exportTaste(accessToken);
      const [likes, dislikes] = [describeTaste(taste.likes), describeTaste(taste.dislikes)];
      await navigator.clipboard.writeText(tasteAsText({ likes, dislikes, films }));
      setStatus("Copied.");
    }, "That didn't copy. Try the download instead.");
  }

  async function open(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null);
    setStatus(null);
    setPreview(null);
    try {
      const parsed = parseTasteSnapshot(await file.text());
      if (parsed.ok) setPreview(parsed.data);
      else setError(parsed.error);
    } catch {
      setError("That file couldn't be read.");
    }
  }

  function add() {
    if (!accessToken || !preview) return;
    void run(async () => {
      const result = await authApi.importTaste(accessToken, {
        schema: preview.schema,
        likes: preview.likes,
        dislikes: preview.dislikes,
      });
      onChange(result.summary);
      setPreview(null);
      setStatus("Added to your taste.");
    }, "That didn't save. Try again.");
  }

  function remove() {
    if (!accessToken) return;
    void run(async () => {
      onChange(await authApi.clearTasteImport(accessToken));
      setStatus("Removed. Your taste comes from your own ratings again.");
    }, "That didn't save. Try again.");
  }

  const rows = preview ? describeTaste(preview.likes) : [];

  return (
    <div className="you-file">
      <div className="you-actions" role="group" aria-label="Your taste as a file">
        <button type="button" className="btn" disabled={busy || !taste?.ready} onClick={download}>
          Download
        </button>
        <button type="button" className="btn" disabled={busy || !taste?.ready} onClick={copy}>
          Copy as text
        </button>
        <button type="button" className="btn" onClick={() => fileInput.current?.click()}>
          Open a downloaded file
        </button>
        {taste?.has_import_overlay && (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => setAsking("remove")}
          >
            Remove what came from a file
          </button>
        )}
        <input
          ref={fileInput}
          type="file"
          accept="application/json,.json"
          className="sr-only"
          tabIndex={-1}
          aria-label="Taste file"
          onChange={(e) => void open(e)}
        />
      </div>
      {status && (
        <p className="note" role="status">
          {status}
        </p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {preview && (
        <div className="you-preview" aria-label="What is in the file" role="group">
          <h3>From the file of {preview.exported_at.slice(0, 10)}</h3>
          <TasteTable rows={rows} />
          <p className="note">
            Adding it nudges your picks towards this. Your own ratings still count for more, and
            you can take it out again.
          </p>
          <div className="you-actions">
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={() => setAsking("add")}
            >
              Add to my taste
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => setPreview(null)}>
              Don&rsquo;t add it
            </button>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={asking === "add"}
        title="Add this to your taste?"
        description="Your next picks take it into account. Your own ratings still count for more, and you can remove it later."
        confirmLabel="Add"
        busy={busy}
        onConfirm={add}
        onCancel={() => setAsking(null)}
      />
      <ConfirmDialog
        open={asking === "remove"}
        title="Remove what came from the file?"
        description="Your ratings and history stay. Your next picks go by them alone."
        confirmLabel="Remove"
        busy={busy}
        onConfirm={remove}
        onCancel={() => setAsking(null)}
      />
    </div>
  );
}

function DisplaySection() {
  const { isHigh, setContrast } = useContrast();
  const { preference, setPreference } = useColorScheme();
  return (
    <Section id="display" title="Display">
      <p className="note">Saved in this browser.</p>
      <div className="fields">
        <label>
          Colours
          <select
            value={preference}
            onChange={(e) => setPreference(e.target.value as ColorSchemePreference)}
          >
            <option value="system">Same as this device</option>
            <option value="dark">Dark</option>
            <option value="light">Light</option>
          </select>
        </label>
        <label>
          Contrast
          <select
            value={isHigh ? "high" : "normal"}
            onChange={(e) => setContrast(e.target.value === "high" ? "high" : "normal")}
          >
            <option value="normal">Standard</option>
            <option value="high">High</option>
          </select>
        </label>
      </div>
    </Section>
  );
}

function SignInSection() {
  const { user, accessToken } = useAuth();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  async function resend() {
    if (!accessToken) return;
    setBusy(true);
    setStatus(null);
    try {
      const res = await authApi.resendVerification(accessToken);
      setStatus(
        res.dev_verification_token
          ? // No mail server in local dev, so show the link instead of
            // pretending one was sent.
            `Dev link: /verify-email?token=${res.dev_verification_token}`
          : res.message,
      );
    } catch (err) {
      setStatus(err instanceof ApiError ? err.message : "The link wasn't sent. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section id="sign-in" title="Email and password">
      <p>
        {user?.email}
        {user?.email_verified_at ? " (confirmed)" : " (not confirmed yet)"}
      </p>
      {user && !user.email_verified_at && (
        <>
          <p className="note">
            Confirm it so you can get back in if you ever lose your password.
          </p>
          <div className="you-actions">
            <button type="button" className="btn" onClick={() => void resend()} disabled={busy}>
              {busy ? "Sending…" : "Send a confirmation link"}
            </button>
          </div>
        </>
      )}
      {status && (
        <p className="note" role="status">
          {status}
        </p>
      )}
      <p>
        <Link to="/forgot-password">Change password</Link>. We email you a link that works once.
      </p>
    </Section>
  );
}

function DeleteSection() {
  const { accessToken, endSession } = useAuth();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onDelete(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (confirm.trim().toUpperCase() !== "DELETE") {
      setError("Type DELETE in the second field.");
      return;
    }
    if (!accessToken) {
      setError("You're signed out. Sign in and try again.");
      return;
    }
    setSubmitting(true);
    try {
      await authApi.deleteAccount(accessToken, password);
      // The server ended the session and cleared the cookie with the account,
      // so there is nothing to call. The signed-in guard sees why the session
      // ended and takes them to a page that says it worked.
      endSession("deleted");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "The account wasn't deleted. Try again.");
      setSubmitting(false);
    }
  }

  return (
    <Section id="delete" title="Delete account">
      <p>
        Your ratings, your watchlist, your taste and your email address are erased. There is no
        way to get them back.
      </p>
      {!open ? (
        <div className="you-actions">
          <button type="button" className="btn" onClick={() => setOpen(true)}>
            Delete my account
          </button>
        </div>
      ) : (
        <form className="form" onSubmit={onDelete} aria-labelledby="delete-heading">
          <PasswordField
            label="Password"
            value={password}
            onChange={setPassword}
            autoComplete="current-password"
            required
          />
          <label>
            Type DELETE to confirm
            <input
              type="text"
              autoComplete="off"
              autoCapitalize="characters"
              required
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          </label>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <div className="you-actions">
            <button className="btn danger" type="submit" disabled={submitting}>
              {submitting ? "Deleting…" : "Delete everything"}
            </button>
            <button type="button" className="btn" onClick={() => setOpen(false)}>
              Keep my account
            </button>
          </div>
        </form>
      )}
    </Section>
  );
}
