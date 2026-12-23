export function logAudit(db, { actorId, action, target = null, details = null, ip = null }) {
  db.prepare('INSERT INTO audit_log (actor_id, action, target, details, ip, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(actorId, action, target, details, ip, Date.now());
}

const PER_PAGE = 50;

// `founder.create` (création du Founder par script) n'est listé que pour le Founder lui-même.
function listAudit(db, { includeFounderCreate, limit, offset }) {
  return db.prepare(`SELECT a.id, a.action, a.target, a.ip, a.created_at,
      u.first_name AS actor_first_name, u.last_name AS actor_last_name
    FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
    WHERE (? = 1 OR a.action <> 'founder.create')
    ORDER BY a.created_at DESC, a.id DESC LIMIT ? OFFSET ?`)
    .all(includeFounderCreate ? 1 : 0, limit, offset);
}

// `?page` : entier ≥ 1 (borné), sinon 1 ; une ligne de plus est lue pour savoir s'il existe une page suivante.
export function auditPage(db, rawPage, { includeFounderCreate }) {
  const page = typeof rawPage === 'string' && /^[1-9][0-9]{0,6}$/.test(rawPage) ? Number(rawPage) : 1;
  const rows = listAudit(db, { includeFounderCreate, limit: PER_PAGE + 1, offset: (page - 1) * PER_PAGE });
  return { items: rows.slice(0, PER_PAGE), page, hasPrev: page > 1, hasNext: rows.length > PER_PAGE };
}

// Les dernières entrées, pour le tableau de bord de l'administration.
export const latestAudit = (db, count, { includeFounderCreate }) => listAudit(db, { includeFounderCreate, limit: count, offset: 0 });

const ACTION_LABELS = {
  'auth.login': 'Connexion',
  'auth.login_failed': 'Échec de connexion',
  'auth.2fa': 'Vérification 2FA',
  'auth.2fa_failed': 'Échec de vérification 2FA',
  'account.password_changed': 'Changement de mot de passe',
  'account.2fa_enabled': 'Activation de la 2FA',
  'account.2fa_disabled': 'Désactivation de la 2FA',
  'account.2fa_skipped': 'Refus de la 2FA proposée',
  'account.reset': 'Réinitialisation de compte',
  'announcement.create': 'Création d\'annonce',
  'announcement.update': 'Modification d\'annonce',
  'announcement.delete': 'Suppression d\'annonce',
  'page.create': 'Création de document',
  'page.update': 'Modification de document',
  'page.delete': 'Suppression de document',
  'user.create': 'Création de compte',
  'user.update': 'Modification de compte',
  'user.rank_change': 'Changement de grade',
  'user.deactivate': 'Désactivation de compte',
  'user.reactivate': 'Réactivation de compte',
  'user.reset_password': 'Réinitialisation du mot de passe',
  'user.reset_2fa': 'Réinitialisation de la 2FA',
  'rank.create': 'Création de grade',
  'rank.update': 'Modification de grade',
  'rank.move': 'Déplacement de grade',
  'rank.delete': 'Suppression de grade',
  'defcon.update': 'Changement du niveau DEFCON',
  'absence.approve': 'Validation d\'absence',
  'absence.refuse': 'Refus d\'absence',
  'absence.update': 'Modification d\'absence',
  'absence.delete': 'Suppression d\'absence',
  'founder.create': 'Création de compte',
};

// Action inconnue : le code brut.
export const actionLabel = (action) => ACTION_LABELS[action] ?? action;
