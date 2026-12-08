/**
 * Create the parish's forms, once.
 *
 * ---------------------------------------------------------------------------
 * Does not overwrite. Same rule as `seed-programs.mjs`, for the same reason.
 *
 * A form is edited by staff in the drawer on /forms — questions reordered,
 * options renamed, a notification address added, a registration closed. None of
 * that comes back here, so clobbering on a re-run would quietly undo somebody's
 * afternoon. Missing forms are created; existing ones are reported and left
 * exactly as they are.
 * ---------------------------------------------------------------------------
 *
 * Five forms, in two groups.
 *
 *   contact               — the two the church always has. They come from
 *   vehicle-registration    `@spsm/shared`, because the site falls back to the
 *                           same definitions when Firestore has no document for
 *                           them: `/forms/vehicle-registration` is on an NFC tag
 *                           in the car park and `/forms/contact` is behind every
 *                           "ask the church office" link on the site, and
 *                           neither address can be corrected by editing a file.
 *                           Both are published here; neither can be deleted
 *                           afterwards, by this script or by anybody — see the
 *                           `forms` block in firestore.rules.
 *   van-request           — the three Breeze forms, rebuilt natively with their
 *   new-service-request      conditional fields intact. Created **unpublished**:
 *   events-request          each is still live in Breeze, and publishing one
 *                           here means the office has two places to look until
 *                           somebody decides to take the Breeze one down. That
 *                           is a decision for the parish, made per form, not
 *                           something a seed script should make for them.
 *
 * The definitions themselves are in `lib/form-definitions.mjs`, shared with the
 * emulator seeder so the local /forms and the real one cannot disagree about
 * which questions a form asks.
 *
 * Usage:
 *   node scripts/seed-forms.mjs              # dry run
 *   node scripts/seed-forms.mjs -- --write   # apply
 *   node scripts/seed-forms.mjs -- --only suggestions --write
 *                                            # one form, leaving the rest alone —
 *                                            # for a form added after the others
 *                                            # were seeded (or deliberately deleted)
 */
import { accessToken, documentUrl, toFieldMap } from './lib/firestore-rest.mjs';
import { seedForms } from './lib/form-definitions.mjs';

process.loadEnvFile('.env');

const write = process.argv.includes('--write');
const project = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;

if (!project) {
  console.error('NEXT_PUBLIC_FIREBASE_PROJECT_ID is not set. Is .env present?');
  process.exit(1);
}

const authHeader = { Authorization: `Bearer ${accessToken()}` };

/* ------------------------------------------------------------------------ */

const onlyAt = process.argv.indexOf('--only');
const only = onlyAt === -1 ? null : process.argv[onlyAt + 1];
const FORMS = seedForms().filter((form) => !only || form.slug === only);

if (only && FORMS.length === 0) {
  console.error(`No form with the slug "${only}".`);
  process.exit(1);
}

/* ------------------------------------------------------------------------ */

let existing = 0;
let created = 0;
let exitCode = 0;

console.log(write ? 'Writing forms…' : 'Dry run — nothing will be written.');
console.log('');

for (const form of FORMS) {
  const url = documentUrl(project, `forms/${form.slug}`);
  const res = await fetch(url, { headers: authHeader });

  if (res.ok) {
    existing += 1;
    console.log(`  = forms/${form.slug}  — already there, left alone`);
    continue;
  }

  if (res.status !== 404) {
    console.error(`  ! forms/${form.slug}: read failed, HTTP ${res.status}`);
    exitCode = 1;
    continue;
  }

  const document = {
    ...form,
    createdAt: new Date(),
    updatedAt: new Date(),
    updatedBy: null,
  };

  created += 1;
  const state = document.published ? 'published' : 'unpublished';
  console.log(
    `  + forms/${form.slug}  — "${form.title}" (${state}, ${form.fields.length} questions)`,
  );

  if (!write) continue;

  const put = await fetch(url, {
    method: 'PATCH',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: toFieldMap(document) }),
  });

  if (!put.ok) {
    console.error(`      write failed: HTTP ${put.status} ${(await put.text()).slice(0, 300)}`);
    exitCode = 1;
  }
}

console.log('');
console.log(`${existing} already there, ${created} to create.`);

if (created > 0 && !write) {
  console.log('Dry run. Re-run with --write to apply.');
} else if (created > 0) {
  console.log('');
  console.log('Next: `npm run office:email -- --write` points the contact form at');
  console.log('config/parish.email, because a form with no notification address tells');
  console.log('nobody — the submission is stored and that is all.');
  console.log('');
  console.log('Then on /forms while signed in as staff — "Forms & submissions":');
  console.log('  1. Add a notification address to the other forms, which the script leaves');
  console.log('     alone: who answers a van request is not the office address.');
  console.log('  2. Publish the three rebuilt Breeze forms once you are ready to take');
  console.log('     the Breeze originals down. Until then they are drafts, and the');
  console.log('     Breeze versions keep working.');
}

process.exitCode = exitCode;
