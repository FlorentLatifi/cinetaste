import { Link } from "react-router-dom";
import { ContactLink, LegalLayout } from "../components/LegalLayout";

/**
 * Plain-language terms for a small, free service. Written to match what the
 * product actually does (see the privacy page for what is stored); have it
 * reviewed before relying on it commercially.
 */
export function TermsPage() {
  return (
    <LegalLayout title="Terms" updated="23 December 2026">
      <p className="lead">
        CineTaste suggests films and series from what you tell it you like. Using it means agreeing
        to what follows.
      </p>

      <h2>What it is</h2>
      <p>
        It is free. It suggests films and says why. It doesn&rsquo;t stream or sell anything, and
        it can&rsquo;t promise that you&rsquo;ll like a pick. Film information comes from TMDB, and
        where to watch from JustWatch by way of TMDB. Neither endorses CineTaste, and what they
        list can be incomplete or out of date.
      </p>

      <h2>Your account</h2>
      <ul>
        <li>
          You need to be at least 16, or older where the law says so for giving consent online.
        </li>
        <li>Use an email address that is yours.</li>
        <li>
          Keep your password to yourself and don&rsquo;t use it anywhere else. What happens under
          your account is your responsibility.
        </li>
        <li>You can delete your account whenever you like, on your account page.</li>
      </ul>

      <h2>Please don&rsquo;t</h2>
      <ul>
        <li>copy the catalog or the picks in bulk, or call the server automatically;</li>
        <li>try to get around the limits that keep it available for everyone;</li>
        <li>sign up with other people&rsquo;s addresses, or use it to bother anyone.</li>
      </ul>
      <p>An account that does can be closed, normally after a warning.</p>

      <h2>What you can count on</h2>
      <p>
        CineTaste is offered as it is, without a warranty. It can be slow, be down, or change. If
        it ever closes, the site will say so first, and you can download your taste before that.
      </p>
      <p>
        As far as the law allows, whoever runs CineTaste isn&rsquo;t liable for indirect losses
        from using it. Nothing here takes away rights you have where you live.
      </p>

      <h2>Changes</h2>
      <p>
        If these terms change in a way that matters, the site shows it before the change applies.
        If you don&rsquo;t agree with it, you can delete your account.
      </p>

      <h2>Questions</h2>
      <p>
        About these terms, or to report something: <ContactLink />. How your data is handled is on
        the <Link to="/privacy">privacy page</Link>.
      </p>
    </LegalLayout>
  );
}
