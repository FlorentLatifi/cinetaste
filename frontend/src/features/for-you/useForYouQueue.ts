import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ApiError } from "../../api/client";
import { getForYou, interact } from "../../api/titles";
import type { RecommendationItem } from "../../api/titles";
import {
  ACTION_TOAST_MS,
  toastMessage,
  type FeedbackAction,
} from "../../components/ActionToast";
import { useAuth } from "../auth/AuthContext";

export type ForYouWelcome = {
  fromOnboarding?: boolean;
  ratingsCount?: number;
} | null;

export type ForYouUndoToast = {
  item: RecommendationItem;
  action: FeedbackAction;
  message: string;
  index: number;
};

/** How long a card takes to fade out before the row closes the gap. */
const LEAVE_MS = 180;

/**
 * The signed-in picks: load, act on any of them optimistically, undo.
 * Keeps HomePage presentational.
 */
export function useForYouQueue() {
  const { accessToken, user, refreshUser } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [items, setItems] = useState<RecommendationItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [welcome, setWelcome] = useState<ForYouWelcome>(null);
  const [toast, setToast] = useState<ForYouUndoToast | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  const [reloadToken, setReloadToken] = useState(0);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Synchronous guard: two clicks in one frame both see stale React state.
  const inFlight = useRef<Set<string>>(new Set());
  // The interaction request still out for each title, resolving to whether it
  // was recorded. Undo waits on it: a `clear` that overtakes the action it
  // undoes is applied first, and the action then sticks.
  const pending = useRef<Map<string, Promise<boolean>>>(new Map());

  const needsOnboarding = !user?.onboarding_completed_at;

  // Rating enough titles from search or a title page finishes onboarding on
  // the server, but the user object here was loaded at sign-in. Look once
  // before asking for films again from someone who already did.
  const recheckedOnboarding = useRef(false);
  useEffect(() => {
    if (!needsOnboarding || !accessToken || recheckedOnboarding.current) return;
    recheckedOnboarding.current = true;
    void refreshUser().catch(() => undefined);
  }, [needsOnboarding, accessToken, refreshUser]);

  useEffect(() => {
    const state = (location.state as ForYouWelcome) || null;
    if (state?.fromOnboarding) {
      setWelcome(state);
      navigate(location.pathname, { replace: true, state: null });
    }
  }, [location.state, location.pathname, navigate]);

  useEffect(() => {
    if (!accessToken || needsOnboarding) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const data = await getForYou(accessToken);
        if (!cancelled) setItems(data.items);
      } catch (err) {
        if (!cancelled) {
          setItems([]);
          setError(
            err instanceof ApiError
              ? err.message
              : "The picks didn't arrive. Try again.",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [accessToken, needsOnboarding, reloadToken]);

  useEffect(() => {
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, []);

  const dismissToast = useCallback(() => {
    if (toastTimer.current) {
      clearTimeout(toastTimer.current);
      toastTimer.current = null;
    }
    setToast(null);
  }, []);

  const showUndoToast = useCallback((next: ForYouUndoToast) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(next);
    toastTimer.current = setTimeout(() => {
      setToast(null);
      toastTimer.current = null;
    }, ACTION_TOAST_MS);
  }, []);

  const restore = useCallback((item: RecommendationItem, index: number) => {
    setItems((prev) => {
      if (prev.some((i) => i.title.id === item.title.id)) return prev;
      const next = [...prev];
      next.splice(Math.min(Math.max(index, 0), next.length), 0, item);
      return next;
    });
  }, []);

  const act = useCallback(
    async (item: RecommendationItem, event: FeedbackAction) => {
      const titleId = item.title.id;
      if (!accessToken || inFlight.current.has(titleId)) return;
      inFlight.current.add(titleId);
      const index = items.findIndex((i) => i.title.id === titleId);
      setError(null);

      // Optimistic: fade the card, close the gap, reconcile with the API after.
      setLeaving((prev) => new Set(prev).add(titleId));
      await new Promise((r) => setTimeout(r, LEAVE_MS));
      setItems((prev) => prev.filter((i) => i.title.id !== titleId));
      setLeaving((prev) => {
        const next = new Set(prev);
        next.delete(titleId);
        return next;
      });
      // Start the request before the toast exists, so Undo always finds it.
      const request = interact(accessToken, titleId, event).then(
        () => true,
        (err: unknown) => {
          restore(item, index);
          dismissToast();
          setError(err instanceof ApiError ? err.message : "That didn't save. Try again.");
          return false;
        },
      );
      pending.current.set(titleId, request);
      showUndoToast({
        item,
        action: event,
        message: toastMessage(event, item.title.name),
        index,
      });

      try {
        await request;
      } finally {
        inFlight.current.delete(titleId);
        if (pending.current.get(titleId) === request) pending.current.delete(titleId);
      }
    },
    [accessToken, items, showUndoToast, dismissToast, restore],
  );

  const undoLast = useCallback(async () => {
    if (!accessToken || !toast || undoBusy) return;
    const { item, index } = toast;
    const titleId = item.title.id;
    setUndoBusy(true);
    setError(null);
    try {
      // Undo must land after the action it undoes.
      const recorded = await (pending.current.get(titleId) ?? Promise.resolve(true));
      // The action failed: act() already put the card back and said so.
      if (!recorded) return;
      await interact(accessToken, titleId, "clear");
      restore(item, index);
      dismissToast();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Undo didn't work. Try again.");
    } finally {
      setUndoBusy(false);
    }
  }, [accessToken, toast, undoBusy, dismissToast, restore]);

  const reload = useCallback(() => {
    setReloadToken((n) => n + 1);
  }, []);

  return {
    needsOnboarding,
    items,
    error,
    loading,
    welcome,
    toast,
    undoBusy,
    leaving,
    act,
    undoLast,
    dismissToast,
    reload,
    round: reloadToken,
  };
}
