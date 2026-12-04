/**
 * Web camera session registry.
 *
 * Each call into the web camera preview owns one {@link WebCameraSession}.
 * The session keeps the acquired `MediaStream` and the withdrawn/closed flag
 * in the same object so that a stream whose acquisition resolves after the
 * user withdrew can be reconciled deterministically: the late stream checks
 * the flag and releases itself instead of being orphaned.
 */

export type WithdrawSignalLike = {
  readonly aborted?: boolean;
  addEventListener?: (
    type: 'abort',
    listener: () => void,
    options?: boolean | {once?: boolean},
  ) => void;
  removeEventListener?: (
    type: 'abort',
    listener: () => void,
    options?: boolean | {once?: boolean},
  ) => void;
};

export type WithdrawSignal = AbortSignal | WithdrawSignalLike;

/**
 * The export layer may forward either a raw withdraw signal
 * (`AbortSignal` / signal-like object) or an options bag carrying one.
 */
export type WithdrawSignalInput = WithdrawSignal | {signal?: WithdrawSignal};

let sessionSequence = 0;

export function stopMediaStream(stream: MediaStream | null | undefined): void {
  if (!stream) {
    return;
  }

  stream.getTracks().forEach((track) => {
    try {
      track.stop();
    } catch {
      // A track may already be stopped/ended; stopping it again is safe.
    }
  });
}

export class WebCameraSession {
  readonly id: string;
  private currentStream: MediaStream | null = null;
  private withdrawnFlag = false;

  constructor(id?: string) {
    sessionSequence += 1;
    this.id = id ?? `web-camera-session-${Date.now()}-${sessionSequence}`;
  }

  get stream(): MediaStream | null {
    return this.currentStream;
  }

  get withdrawn(): boolean {
    return this.withdrawnFlag;
  }

  /** Alias of {@link WebCameraSession.withdrawn}: the close/withdraw flag. */
  get closed(): boolean {
    return this.withdrawnFlag;
  }

  get isWithdrawn(): boolean {
    return this.withdrawnFlag;
  }

  attachStream(stream: MediaStream): void {
    this.currentStream = stream;
  }

  /**
   * Hand a freshly resolved stream to the session. When the session was
   * already withdrawn the late stream has no owner: stop its tracks on the
   * spot and report `true` so the caller skips attaching/callbacks.
   */
  acceptLateStream(stream: MediaStream): boolean {
    if (this.withdrawnFlag) {
      stopMediaStream(stream);
      return true;
    }

    this.attachStream(stream);
    return false;
  }

  markWithdrawn(): void {
    this.withdrawnFlag = true;
  }

  releaseStream(): void {
    stopMediaStream(this.currentStream);
    this.currentStream = null;
  }

  /** Mark the session withdrawn and release the stream currently registered. */
  withdraw(): void {
    this.markWithdrawn();
    this.releaseStream();
  }

  /** Withdraw, release the stream and remove the session from the registry. */
  close(): void {
    this.withdraw();
    cameraSessionRegistry.unregister(this);
  }
}

/**
 * Registry of every live web camera session. The backing `Set` is exported
 * directly as `activeCameraSessions` for inspection/tests.
 */
export const activeCameraSessions = new Set<WebCameraSession>();

export const cameraSessionRegistry: {
  register: (session: WebCameraSession) => WebCameraSession;
  unregister: (session: WebCameraSession) => void;
  list: () => WebCameraSession[];
  isRegistered: (session: WebCameraSession) => boolean;
  stopAll: () => void;
  clear: () => void;
} = {
  register(session) {
    activeCameraSessions.add(session);
    return session;
  },
  unregister(session) {
    activeCameraSessions.delete(session);
  },
  list() {
    return Array.from(activeCameraSessions);
  },
  isRegistered(session) {
    return activeCameraSessions.has(session);
  },
  stopAll() {
    cameraSessionRegistry.list().forEach((session) => session.withdraw());
  },
  clear() {
    activeCameraSessions.clear();
  },
};

export function registerCameraSession(
  session: WebCameraSession,
): WebCameraSession {
  return cameraSessionRegistry.register(session);
}

/** Create a session and register it with the global registry. */
export function createCameraSession(id?: string): WebCameraSession {
  return cameraSessionRegistry.register(new WebCameraSession(id));
}

/** Convenience helper that marks a session withdrawn and releases its stream. */
export function withdrawCameraSession(session: WebCameraSession): void {
  session.withdraw();
}

export function unregisterCameraSession(session: WebCameraSession): void {
  cameraSessionRegistry.unregister(session);
}

export function getActiveCameraSessions(): WebCameraSession[] {
  return cameraSessionRegistry.list();
}

/** Alias for {@link getActiveCameraSessions}. */
export function getCameraSessions(): WebCameraSession[] {
  return getActiveCameraSessions();
}

export function getActiveCameraSessionCount(): number {
  return activeCameraSessions.size;
}

/**
 * The registered sessions as a plain `Set`. Exposed under both names so
 * callers/tests can inspect the registry directly.
 */
export const cameraSessions: Set<WebCameraSession> = activeCameraSessions;

/** Release every registered session (e.g. on page hide / route teardown). */
export function stopAllCameraSessions(): void {
  cameraSessionRegistry.stopAll();
}

/**
 * Normalize the signal forwarded by the export layer. Accepts a standard
 * `AbortSignal`, a minimal signal-like object, or `{signal}` bag.
 */
export function normalizeWithdrawSignal(
  input?: WithdrawSignalInput,
): WithdrawSignalLike | undefined {
  if (!input) {
    return undefined;
  }

  const candidate = input as WithdrawSignalLike;
  if (
    typeof candidate.aborted === 'boolean' ||
    typeof candidate.addEventListener === 'function'
  ) {
    return candidate;
  }

  return (input as {signal?: WithdrawSignal}).signal as
    | WithdrawSignalLike
    | undefined;
}

/**
 * Subscribe to a withdraw signal. If the signal is already aborted the
 * handler runs immediately. Returns an unsubscribe function.
 */
export function subscribeWithdrawSignal(
  signal: WithdrawSignalLike | undefined,
  onWithdraw: () => void,
): () => void {
  if (!signal) {
    return () => {};
  }

  if (signal.aborted) {
    onWithdraw();
    return () => {};
  }

  if (typeof signal.addEventListener !== 'function') {
    return () => {};
  }

  const listener = () => {
    onWithdraw();
  };

  signal.addEventListener('abort', listener);

  return () => {
    if (typeof signal.removeEventListener === 'function') {
      signal.removeEventListener('abort', listener);
    }
  };
}

// Best-effort global safety net: if the page is unloaded or put into the
// back/forward cache while a camera session is still live, release the
// device streams so the capture indicator does not stay on.
if (
  typeof window !== 'undefined' &&
  typeof window.addEventListener === 'function'
) {
  window.addEventListener('pagehide', stopAllCameraSessions);
  window.addEventListener('beforeunload', stopAllCameraSessions);
}
