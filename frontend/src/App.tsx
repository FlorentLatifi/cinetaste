import { lazy, Suspense, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useAuth } from "./features/auth/AuthContext";
import { returnPath, returnState } from "./features/auth/returnTo";
import { AppLoading } from "./components/AppLoading";
import { AppShell } from "./components/AppShell";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { PageChange } from "./components/PageChange";
import { ForgotPasswordPage } from "./pages/ForgotPasswordPage";
import { LandingPage } from "./pages/LandingPage";
import { LoginPage } from "./pages/LoginPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { PrivacyPage } from "./pages/PrivacyPage";
import { TermsPage } from "./pages/TermsPage";
import { RegisterPage } from "./pages/RegisterPage";
import { ResetPasswordPage } from "./pages/ResetPasswordPage";
import { ConfirmRegistrationPage } from "./pages/ConfirmRegistrationPage";
import { VerifyEmailPage } from "./pages/VerifyEmailPage";
import { VerifyPendingPage } from "./pages/VerifyPendingPage";

/** Loaded when opened, so a first visit downloads only the front page. */
const AccountPage = lazy(() =>
  import("./pages/AccountPage").then((m) => ({ default: m.AccountPage })),
);
const HistoryPage = lazy(() =>
  import("./pages/HistoryPage").then((m) => ({ default: m.HistoryPage })),
);
const OnboardingPage = lazy(() =>
  import("./pages/OnboardingPage").then((m) => ({ default: m.OnboardingPage })),
);
const SearchPage = lazy(() =>
  import("./pages/SearchPage").then((m) => ({ default: m.SearchPage })),
);
const TitleDetailPage = lazy(() =>
  import("./pages/TitleDetailPage").then((m) => ({ default: m.TitleDetailPage })),
);
const SharedTitlePage = lazy(() =>
  import("./pages/SharedTitlePage").then((m) => ({ default: m.SharedTitlePage })),
);
const WatchlistPage = lazy(() =>
  import("./pages/WatchlistPage").then((m) => ({ default: m.WatchlistPage })),
);
const PicksPage = lazy(() =>
  import("./pages/PicksPage").then((m) => ({ default: m.PicksPage })),
);
const HomePage = lazy(() =>
  import("./pages/HomePage").then((m) => ({ default: m.HomePage })),
);

/** While a page's code arrives: usually too short to see, never empty. */
function RouteFallback() {
  return <AppLoading />;
}

function Protected({ children }: { children: ReactNode }) {
  const {
    user,
    loading,
    signOutReason,
    emailVerificationRequired,
    bootstrapSlow,
    bootstrapFailed,
    retryBootstrap,
  } = useAuth();
  const { pathname, search, hash } = useLocation();
  if (loading) {
    return (
      <AppLoading slow={bootstrapSlow} failed={bootstrapFailed} onRetry={retryBootstrap} />
    );
  }
  if (!user) {
    // Where to go depends on why there is no session.
    if (signOutReason === "deleted") {
      return <Navigate to="/" replace state={{ accountDeleted: true }} />;
    }
    if (signOutReason === "signed_out") return <Navigate to="/" replace />;
    // Remember where they were going: a shared title link must survive sign-in.
    return <Navigate to="/login" replace state={returnState(pathname, search, hash)} />;
  }
  // The server is enforcing email verification: nothing but "check your
  // inbox" until it's done. /account stays reachable (none of its calls are
  // gated) so a mistyped address can be deleted and registered again.
  if (emailVerificationRequired && pathname !== "/account") {
    return <VerifyPendingPage />;
  }
  return children;
}

function GuestOnly({ children }: { children: ReactNode }) {
  const { user, loading, sessionLikely, bootstrapSlow, bootstrapFailed, retryBootstrap } =
    useAuth();
  const location = useLocation();
  // Someone who was never signed in here doesn't wait for the session check;
  // if it does find a session, the redirect below happens when it lands.
  if (loading && sessionLikely) {
    return (
      <AppLoading slow={bootstrapSlow} failed={bootstrapFailed} onRetry={retryBootstrap} />
    );
  }
  if (user) {
    // A new account has no picks yet, only films to rate. Saying so here keeps
    // sign-up from racing this redirect to a page in between.
    const home = user.onboarding_completed_at ? "/" : "/onboarding";
    return <Navigate to={returnPath(location.state) ?? home} replace />;
  }
  return children;
}

/** The same address for everyone: films to tap, or tonight's picks if signed in. */
function RootRoute() {
  const {
    user,
    loading,
    sessionLikely,
    emailVerificationRequired,
    bootstrapSlow,
    bootstrapFailed,
    retryBootstrap,
  } = useAuth();
  // A first-time visitor gets the films at once instead of waiting
  // for a sleeping API to say they aren't signed in.
  if (loading && sessionLikely) {
    return (
      <AppLoading slow={bootstrapSlow} failed={bootstrapFailed} onRetry={retryBootstrap} />
    );
  }
  if (!user) return <LandingPage />;
  if (emailVerificationRequired) return <VerifyPendingPage />;
  return (
    <AppShell>
      <Suspense fallback={<RouteFallback />}>
        <HomePage />
      </Suspense>
    </AppShell>
  );
}

function LazyProtected({ children }: { children: ReactNode }) {
  return (
    <Protected>
      <AppShell>
        <Suspense fallback={<RouteFallback />}>{children}</Suspense>
      </AppShell>
    </Protected>
  );
}

/** A film's address opens for whoever was sent it; an account adds what it knows. */
function TitleRoute() {
  const { user, loading, sessionLikely, signOutReason, bootstrapFailed, retryBootstrap } =
    useAuth();
  // "Could not tell" is not "no account": as a visitor's, their answer would
  // go to a draft that someone already set up never sees again.
  if (!user && sessionLikely && bootstrapFailed) {
    return <AppLoading failed onRetry={retryBootstrap} />;
  }
  // Someone whose session has just ended goes where every page sends them.
  if (!user && !signOutReason && !(loading && sessionLikely)) {
    return (
      <Suspense fallback={<RouteFallback />}>
        <SharedTitlePage />
      </Suspense>
    );
  }
  return (
    <LazyProtected>
      <TitleDetailPage />
    </LazyProtected>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <PageChange />
      <Routes>
        <Route
          path="/login"
          element={
            <GuestOnly>
              <LoginPage />
            </GuestOnly>
          }
        />
        <Route
          path="/register"
          element={
            <GuestOnly>
              <RegisterPage />
            </GuestOnly>
          }
        />
        {/* Not GuestOnly: a signed-in browser has to reach these too. The reset
            link usually opens where an old session is still alive, and the
            redirect threw the one-time token away, so the person could not
            reset at all. They are also how a signed-in person changes it. */}
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        {/* Picks without an account. Signed-in people already have the real
            thing, so they are sent home. */}
        <Route
          path="/picks"
          element={
            <GuestOnly>
              <Suspense fallback={<RouteFallback />}>
                <PicksPage />
              </Suspense>
            </GuestOnly>
          }
        />
        {/* Where the films to tap used to live; links to it are out there. */}
        <Route path="/try" element={<Navigate to="/" replace />} />
        <Route
          path="/onboarding"
          element={
            <LazyProtected>
              <OnboardingPage />
            </LazyProtected>
          }
        />
        <Route
          path="/watchlist"
          element={
            <LazyProtected>
              <WatchlistPage />
            </LazyProtected>
          }
        />
        <Route
          path="/history"
          element={
            <LazyProtected>
              <HistoryPage />
            </LazyProtected>
          }
        />
        <Route
          path="/search"
          element={
            <LazyProtected>
              <SearchPage />
            </LazyProtected>
          }
        />
        <Route
          path="/account"
          element={
            <LazyProtected>
              <AccountPage />
            </LazyProtected>
          }
        />
        <Route
          path="/titles/:titleId"
          element={<TitleRoute />}
        />
        {/* Not guest-only and not protected: the link arrives by email and
            is often opened on a different device from the one used to sign
            up. The token is the proof. */}
        <Route path="/verify-email" element={<VerifyEmailPage />} />
        {/* Opened from the sign-up email, often on another device: no session
            exists yet, the token plus the chosen password create one. */}
        <Route path="/confirm-registration" element={<ConfirmRegistrationPage />} />
        {/* Reachable signed out: a privacy policy nobody can read before
            registering is not a privacy policy. */}
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route path="/" element={<RootRoute />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </ErrorBoundary>
  );
}
