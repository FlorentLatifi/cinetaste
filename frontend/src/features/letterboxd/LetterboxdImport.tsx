import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { Link } from "react-router-dom";
import { ApiError } from "../../api/client";
import * as ratingsApi from "../../api/ratings";
import type { RatingsImportResult } from "../../api/ratings";
import { sessionGeneration } from "../../api/tokenStore";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { typeset } from "../../lib/typeset";
import { useAuth } from "../auth/AuthContext";
import { inRequests, MAX_FILE_BYTES, parseRatings, type RatingsFile } from "./ratingsFile";

/** How long a request may take before we say why it might be slow. */
const SLOW_AFTER_MS = 5_000;

function ratings(count: number): string {
  return count === 1 ? "1 rating" : `${count.toLocaleString("en")} ratings`;
}

/** Bringing ratings over from Letterboxd, and taking them back. */
export function LetterboxdImport({ onChange }: { onChange: () => void }) {
  const { accessToken, user, refreshUser, emailVerificationRequired } = useAuth();
  const [file, setFile] = useState<RatingsFile | null>(null);
  const [result, setResult] = useState<RatingsImportResult | null>(null);
  /** Imported ratings on the account; null until the server has said. */
  const [imported, setImported] = useState<number | null>(null);
  const [checkFailed, setCheckFailed] = useState(false);
  const [busy, setBusy] = useState<"add" | "undo" | null>(null);
  const [slow, setSlow] = useState(false);
  const [asking, setAsking] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const preview = useRef<HTMLDivElement>(null);

  // What the file holds appears below the button that was pressed: go to it.
  useEffect(() => {
    if (file) preview.current?.focus();
  }, [file]);

  const check = useCallback(async () => {
    if (!accessToken) return;
    try {
      const { count } = await ratingsApi.getRatingsImport(accessToken);
      setImported(count);
      setCheckFailed(false);
    } catch {
      setCheckFailed(true);
    }
  }, [accessToken]);

  useEffect(() => {
    void check();
  }, [check]);

  useEffect(() => {
    if (!busy) return;
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [busy]);

  async function open(e: ChangeEvent<HTMLInputElement>) {
    const chosen = e.target.files?.[0];
    e.target.value = "";
    if (!chosen) return;
    setFile(null);
    setResult(null);
    setStatus(null);
    setError(null);
    if (chosen.size > MAX_FILE_BYTES) {
      setError("That file is too big to be a ratings file.");
      return;
    }
    try {
      const parsed = parseRatings(await chosen.text());
      if (parsed.ok) setFile(parsed.data);
      else setError(parsed.error);
    } catch {
      setError("That file couldn’t be read.");
    }
  }

  /** What the rest of the page shows has changed. */
  async function changed() {
    onChange();
    // An import can finish the first six ratings, and an undo take that back.
    await refreshUser().catch(() => undefined);
    await check();
  }

  async function add() {
    if (!accessToken || !file) return;
    setBusy("add");
    setError(null);
    const session = sessionGeneration();
    const total: RatingsImportResult = { added: 0, already_rated: 0, not_found: [] };
    try {
      for (const request of inRequests(file.rows)) {
        // Signed out since the start: the next request could go out as whoever
        // signs in after, and put these ratings on their account.
        if (sessionGeneration() !== session) return;
        const part = await ratingsApi.importRatings(accessToken, request);
        total.added += part.added;
        total.already_rated += part.already_rated;
        total.not_found.push(...part.not_found);
      }
    } catch (err) {
      const why = err instanceof ApiError ? err.message : "That didn’t save.";
      // The file stays chosen: sending it again adds only what is missing.
      setError(total.added > 0 ? `${why} ${ratings(total.added)} got in before that.` : why);
      setBusy(null);
      await changed();
      return;
    }
    // Before the answer: what it says next depends on the account as it is now.
    await changed();
    setFile(null);
    setResult(total);
    setBusy(null);
  }

  async function undo() {
    if (!accessToken) return;
    setBusy("undo");
    setError(null);
    setStatus(null);
    try {
      const { removed } = await ratingsApi.undoRatingsImport(accessToken);
      setResult(null);
      setStatus(`Removed ${ratings(removed)}. What you rated here is as it was.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "That didn’t save. Try again.");
    }
    setBusy(null);
    setAsking(false);
    // After a failure too: it may have gone through and only the answer got lost.
    await changed();
  }

  return (
    <>
      {emailVerificationRequired ? (
        <p>Confirm your email address first, and then bring your ratings over.</p>
      ) : (
        <>
          <p>
            Rated films on Letterboxd already? Bring them over, and your picks know them at once.
          </p>
          <p className="note">
            On Letterboxd, open Settings, then Data, and export your data. Unzip it and choose{" "}
            <strong>ratings.csv</strong>. The file is read here, in your browser: only each
            film&rsquo;s name, year and your stars are sent.
          </p>
          <div className="you-actions">
            <button
              type="button"
              className="btn"
              disabled={busy !== null}
              onClick={() => input.current?.click()}
            >
              Choose ratings.csv
            </button>
            <input
              ref={input}
              type="file"
              accept=".csv,text/csv"
              className="sr-only"
              tabIndex={-1}
              aria-label="Letterboxd ratings file"
              onChange={(e) => void open(e)}
            />
          </div>
        </>
      )}

      {file && (
        <div
          ref={preview}
          className="you-preview"
          role="group"
          aria-label="What is in the file"
          tabIndex={-1}
        >
          <h3>
            {ratings(file.rows.length)}, {file.loved.toLocaleString("en")} of them loved
          </h3>
          <p className="note">
            Films you&rsquo;ve already rated here stay as they are. You can undo this.
          </p>
          <div className="you-actions">
            <button
              type="button"
              className="btn primary"
              disabled={busy !== null}
              onClick={() => void add()}
            >
              {busy === "add" ? "Adding…" : "Add them"}
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy !== null}
              onClick={() => setFile(null)}
            >
              Don&rsquo;t add them
            </button>
          </div>
        </div>
      )}

      {busy === "add" && slow && file && (
        <p className="note" role="status">
          Still going. A big library, or a server that was asleep, can take half a minute.
        </p>
      )}

      {result && <Result result={result} onboarded={Boolean(user?.onboarding_completed_at)} />}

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

      {checkFailed && (
        <p className="note">
          We couldn&rsquo;t check for an earlier import.{" "}
          <button type="button" className="text-button" onClick={() => void check()}>
            Try again
          </button>
        </p>
      )}
      {imported !== null && imported > 0 && (
        <div className="you-imported">
          <p>{ratings(imported)} here came from Letterboxd.</p>
          <button
            type="button"
            className="btn"
            disabled={busy !== null}
            onClick={() => setAsking(true)}
          >
            Undo the import
          </button>
        </div>
      )}

      <ConfirmDialog
        open={asking}
        title={`Remove ${ratings(imported ?? 0)} from Letterboxd?`}
        description="What you rated here stays. You can bring the file in again whenever you like."
        confirmLabel="Remove"
        busy={busy === "undo"}
        onConfirm={() => void undo()}
        onCancel={() => setAsking(false)}
      />
    </>
  );
}

function Result({ result, onboarded }: { result: RatingsImportResult; onboarded: boolean }) {
  const { added, already_rated: already, not_found: missing } = result;
  const box = useRef<HTMLDivElement>(null);
  // The button that asked for this is gone: the focus goes to the answer.
  useEffect(() => box.current?.focus(), []);
  return (
    <div className="you-result" ref={box} tabIndex={-1}>
      <div role="status">
        <p>
          {added > 0 ? `Added ${ratings(added)}.` : "Nothing new to add."}
          {already > 0 &&
            ` ${already.toLocaleString("en")} ${already === 1 ? "was" : "were"} here already.`}
        </p>
      </div>
      {missing.length > 0 && (
        <details className="you-missing">
          <summary>
            {missing.length.toLocaleString("en")} {missing.length === 1 ? "isn’t" : "aren’t"} in
            CineTaste yet
          </summary>
          <ul>
            {missing.map((film, i) => (
              // A list that never changes, and two rows may say the same.
              <li key={i}>
                {typeset(film.name)}
                {film.year !== null && `, ${film.year}`}
              </li>
            ))}
          </ul>
        </details>
      )}
      {onboarded ? (
        <Link className="btn primary" to="/">
          See tonight&rsquo;s pick
        </Link>
      ) : (
        <>
          <p>A few more ratings and your picks start.</p>
          <Link className="btn primary" to="/onboarding">
            Rate films here
          </Link>
        </>
      )}
    </div>
  );
}
