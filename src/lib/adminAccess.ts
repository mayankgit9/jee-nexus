// JEE NEXUS — single-owner admin access.
//
// The admin panel belongs to exactly one account. This is deliberately
// NOT a list and NOT env-configurable: ADMIN_EMAILS / a stale DB role
// must never be able to add a second admin. Changing the owner means
// changing this constant and redeploying.
//
// Ownership must be proven, not typed: a password signup can enter any
// email unverified, so admin additionally requires a linked Google
// identity (google_sub set only after Google verified the email in
// /api/auth/google/callback). The owner signs in with Google using
// this account; everyone else — including any legacy DB row still
// carrying role='admin' — is a student everywhere.
export const ADMIN_EMAIL = 'mayankaneki@gmail.com'

export function isAdminEmail(email: string | null | undefined): boolean {
  return typeof email === 'string' && email.trim().toLowerCase() === ADMIN_EMAIL
}

/** Effective role for a session user, derived from verified identity —
 *  never from the stored role column alone. */
export function effectiveRole(
  email: string | null | undefined,
  googleSub: string | null | undefined
): 'admin' | 'student' {
  return isAdminEmail(email) && !!googleSub ? 'admin' : 'student'
}

/** Client-side mirror: the server already computes the effective role,
 *  this additionally pins the visible admin UI to the owner account so
 *  stale client state can never surface it for anyone else. */
export function isAdminUser(
  user: { email?: string | null; role?: string | null } | null | undefined
): boolean {
  return !!user && user.role === 'admin' && isAdminEmail(user.email)
}
