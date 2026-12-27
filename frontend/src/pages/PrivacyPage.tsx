import { ContactLink, LegalLayout } from "../components/LegalLayout";

/**
 * Written from what the code actually stores, not from a template. Every list
 * below maps to a real table or a real request:
 * `users`, `interaction_events`, `user_title_state`, `taste_profiles`,
 * `recommendation_impressions`, and the three hashed token tables.
 *
 * If the data model changes, this page changes with it.
 */
export function PrivacyPage() {
  return (
    <LegalLayout title="Privacy" updated="27 December 2026">
      <p className="lead">
        CineTaste needs to know which films you like, and an email address if you want an account.
        It keeps that and little else, and none of it is sold or used for advertising.
      </p>

      <h2>Without an account</h2>
      <p>
        The films you tap stay in this browser, for up to seven days, so they can move into an
        account if you create one. To choose your picks they are sent to our server, which ranks
        films against them and doesn&rsquo;t store who asked. The picks themselves are kept for
        five minutes so that a reload is quick. Clearing this site&rsquo;s data in your browser
        removes everything. If you search for a film, what you type is sent to our server to find
        it and isn&rsquo;t kept.
      </p>

      <h2>With an account</h2>
      <dl>
        <dt>Who you are</dt>
        <dd>
          Your email address, whether you confirmed it, the name you gave if you gave one, and a
          bcrypt hash of your password. Never the password itself.
        </dd>

        <dt>What you told us about films</dt>
        <dd>
          Every rating, every film you saved or turned down, and every time you took one back, with
          the time. Taking something back adds a line rather than erasing one, because your taste
          is worked out from the whole list.
        </dd>

        <dt>Ratings you bring from Letterboxd</dt>
        <dd>
          The file you choose is read in your browser and isn&rsquo;t uploaded. Only each
          film&rsquo;s name, year and your stars are sent, in the order you rated them; the dates
          stay on your device. They are stored like any rating, marked as imported; films we
          don&rsquo;t have are listed back to you and not kept. Undoing the import erases those
          ratings, though a weekly backup made before keeps them for up to 90 days.
        </dd>

        <dt>Your taste</dt>
        <dd>
          Worked out from that list: the genres, people, themes and years you keep liking, and a
          set of numbers that stands for them.
        </dd>

        <dt>What you were shown</dt>
        <dd>
          Which films were in your picks, in which order and with which kind of reason. We use it
          to measure whether the picks are any good.
        </dd>

        <dt>Links and sessions</dt>
        <dd>
          Sign-in sessions and the links we email you are stored as hashes, so a copy of the
          database can&rsquo;t be turned back into a working link.
        </dd>

        <dt>Sign-ups you didn&rsquo;t finish</dt>
        <dd>
          Your address, name and password hash wait up to 48 hours for you to open the link in the
          email. There is no account until you do.
        </dd>
      </dl>

      <h2>In your browser</h2>
      <p>
        One cookie, <code>ct_refresh</code>, keeps you signed in. Scripts can&rsquo;t read it and
        it is only sent when a session is checked. There are no advertising or tracking cookies.
      </p>
      <p>
        Your colours, contrast and country are remembered in this browser too. The country is
        guessed on your device from its time zone and languages, not from your location, and is
        sent along when a page asks where a film can be watched. It isn&rsquo;t stored with your
        account.
      </p>

      <h2>Others who see something</h2>
      <dl>
        <dt>TMDB</dt>
        <dd>
          Pictures load straight from TMDB, so they see your IP address and which pictures you
          asked for. When we look up where a film can be watched, they see the film and the
          country, not you. Your ratings and account never go to them.
        </dd>

        <dt>Where this runs</dt>
        <dd>
          Vercel serves the pages, Render runs the server and Neon the database, the last two in
          Frankfurt. They see ordinary connection data such as IP addresses.
        </dd>

        <dt>Visitor counts</dt>
        <dd>
          Vercel counts page views: the page, the site you came from, a rough location, and the
          kind of device and browser. It sets no cookie and recognises a visit only by a hash that
          is thrown away after 24 hours. Everything after a <code>?</code> or <code>#</code> is
          removed first, so the link in a password email never leaves the page. With Do Not Track
          or Global Privacy Control on, you aren&rsquo;t counted.
        </dd>

        <dt>Email</dt>
        <dd>
          Password and confirmation emails go through a mail service, which sees the address they
          are sent to.
        </dd>

        <dt>Error reports</dt>
        <dd>
          When something breaks, a report may go to Sentry: where in the code it happened, not your
          email or your ratings.
        </dd>
      </dl>

      <h2>How long</h2>
      <p>
        Until you delete your account, which removes everything above at once. The database is also
        copied every week into an encrypted backup, and a deleted account disappears from the last
        of those after 90 days.
      </p>

      <h2>What you can do</h2>
      <p>
        On your account page you can download your taste as a file, see and remove every answer you
        gave, change your password, and delete your account. For anything else, including a copy of
        everything we hold about you, write to us.
      </p>

      <h2>Who runs this</h2>
      <p>
        One person, not a company. The code is public, so you can check what this page says. To ask
        something or report a problem: <ContactLink />.
      </p>
    </LegalLayout>
  );
}
