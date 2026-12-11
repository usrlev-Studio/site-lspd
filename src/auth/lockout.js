const THRESHOLD = 5;
const BASE_LOCK_MS = 60_000;
const MAX_LOCK_MS = 3_600_000;

// Réserve une tentative AVANT la vérification Argon2 (atomique : better-sqlite3 est synchrone).
// Compte déjà bloqué -> null. Sinon renvoie le compteur réservé ; dès 5 tentatives le blocage est posé
// immédiatement (1 min, doublé à chaque tentative suivante, plafond 1 h), donc les requêtes parallèles le voient.
export function reserveAttempt(db, user) {
  return db.transaction(() => {
    const row = db.prepare(`UPDATE users SET failed_logins = failed_logins + 1
      WHERE id = ? AND (locked_until IS NULL OR locked_until <= ?) RETURNING failed_logins`).get(user.id, Date.now());
    if (!row) return null;
    if (row.failed_logins >= THRESHOLD) {
      const lockMs = Math.min(BASE_LOCK_MS * 2 ** Math.min(row.failed_logins - THRESHOLD, 20), MAX_LOCK_MS);
      db.prepare('UPDATE users SET locked_until = ? WHERE id = ?').run(Date.now() + lockMs, user.id);
    }
    return row.failed_logins;
  })();
}

// Valide la réussite seulement si aucune autre tentative n'a eu lieu entre-temps (compteur inchangé).
export function confirmSuccess(db, user, reserved) {
  return db.prepare('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ? AND failed_logins = ?')
    .run(user.id, reserved).changes === 1;
}
