// Single-owner admin gate tests. Run: npx tsx scripts/test_admin_access.ts
import { ADMIN_EMAIL, effectiveRole, isAdminEmail, isAdminUser } from '../src/lib/adminAccess'

let pass = 0
let fail = 0
function check(name: string, cond: boolean) {
  if (cond) { pass++; console.log(`ok - ${name}`) }
  else { fail++; console.error(`FAIL - ${name}`) }
}

check('owner email is the requested account', ADMIN_EMAIL === 'mayankaneki@gmail.com')
check('owner email matches case-insensitively', isAdminEmail('Mayankaneki@Gmail.com'))
check('previous admin email no longer matches', !isAdminEmail('mayankgit9@gmail.com'))
check('null/empty email never matches', !isAdminEmail(null) && !isAdminEmail(''))
check('lookalike emails never match',
  !isAdminEmail('mayankaneki@gmail.com.evil.com') && !isAdminEmail('xmayankaneki@gmail.com'))

// Effective role requires Google-verified ownership (google_sub).
check('owner + Google identity = admin', effectiveRole(ADMIN_EMAIL, 'google-sub-123') === 'admin')
check('owner email typed at password signup (no Google) = student',
  effectiveRole(ADMIN_EMAIL, null) === 'student')
check('any other account + Google = student',
  effectiveRole('mayankgit9@gmail.com', 'google-sub-123') === 'student')
check('no email = student', effectiveRole(null, 'google-sub-123') === 'student')

// Client mirror pins visible admin UI to the owner account.
check('admin UI visible for owner admin session',
  isAdminUser({ email: ADMIN_EMAIL, role: 'admin' }))
check('admin UI hidden for legacy admin role on another email',
  !isAdminUser({ email: 'mayankgit9@gmail.com', role: 'admin' }))
check('admin UI hidden for owner as student / guest',
  !isAdminUser({ email: ADMIN_EMAIL, role: 'student' }) && !isAdminUser(null))

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
