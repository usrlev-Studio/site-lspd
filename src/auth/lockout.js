const THRESHOLD = 5;
const BASE_LOCK_MS = 60_000;
const MAX_LOCK_MS = 3_600_000;

export const isLocked = (user, now) => user.locked_until != null && user.locked_until > now;

// Après 5 échecs : blocage 1 min, doublé à chaque échec suivant, plafonné à 1 h.
export function registerFailure(db, user) {
  db.transaction(() => {
    const { failed_logins: n } = db.prepare('UPDATE users SET failed_logins = failed_logins + 1 WHERE id = ? RETURNING failed_logins')
      .get(user.id);
    if (n < THRESHOLD) return;
    const lockMs = Math.min(BASE_LOCK_MS * 2 ** Math.min(n - THRESHOLD, 20), MAX_LOCK_MS);
    db.prepare('UPDATE users SET locked_until = ? WHERE id = ?').run(Date.now() + lockMs, user.id);
  })();
}

export function registerSuccess(db, user) {
  db.prepare('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ?').run(user.id);
}
