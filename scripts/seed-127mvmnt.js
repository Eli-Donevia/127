#!/usr/bin/env node
// Sets up 127mvmnt, Eli's 90-day challenge, on the coach platform (lib/coach): a coach page at /c/127mvmnt and the
// phased challenge from content/127mvmnt/challenge.json. Running it again updates both in place (same slugs, same
// rule ids by position), so entries people already have keep counting.
//
//   MVMNT_COACH_EMAIL=you@example.com node scripts/seed-127mvmnt.js        attach to an existing account
//   node scripts/seed-127mvmnt.js --demo                                    local preview: a made-up coach account
//                                                                            plus 9 made-up people on the board
//
// --demo only writes docs marked mvmntDemo and refuses when DATABASE_URL is set. Nothing here sends email or
// touches Stripe. The pages show only while COACH_PLATFORM is on (or "admins" for admins).

require('../lib/env').load();
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../lib/db');
const coach = require('../lib/coach');
const chl = require('../lib/coach/challenge');
const spec = require('../content/127mvmnt/challenge.json');

const DEMO = process.argv.includes('--demo');
const SLUG = '127mvmnt-90';

async function wipeDemo() {
  for (const c of ['users', 'coaches', 'coachChallenges', 'coachChallengeEntries']) {
    for (const d of db.filter(c, (x) => x.mvmntDemo)) await db.remove(c, d.id);
  }
}

async function demoUser(email, name, extra = {}) {
  return db.save('users', {
    email, name, passwordHash: await bcrypt.hash(crypto.randomBytes(9).toString('base64url'), 10), tier: 'free', xp: 0, completed: {}, badges: [],
    marketingOptIn: false, emailVerified: true, signupSource: 'mvmnt-demo', mvmntDemo: true, demoAccount: true, ...extra,
  });
}

async function main() {
  await db.init();
  let user;
  if (DEMO) {
    if (process.env.DATABASE_URL) throw new Error('--demo is for local data only. Unset DATABASE_URL.');
    await wipeDemo();
    user = await demoUser('coach@mvmnt.127.test', 'Eli Christiansen', { role: 'coach' });
  } else {
    const email = String(process.env.MVMNT_COACH_EMAIL || '').toLowerCase();
    user = email && db.find('users', (u) => String(u.email).toLowerCase() === email);
    if (!user) throw new Error('Set MVMNT_COACH_EMAIL to the email of an existing account.');
  }

  const { coach: c, error } = await coach.saveCoach(user, spec.coach);
  if (error) throw new Error(error);
  if (DEMO) { c.mvmntDemo = true; await db.save('coaches', c); }

  const s = spec.challenge;
  const existing = chl.forSlug(c, SLUG);
  // Keep rule ids stable by position so a re-run doesn't orphan anyone's ticks.
  const rules = s.rules.map((r, i) => ({ ...r, id: existing && existing.rules[i] ? existing.rules[i].id : undefined }));
  const out = await chl.save(c, existing ? existing.id : null, {
    name: s.name, tagline: s.tagline, days: String(s.days), mode: s.mode, price: String(s.price),
    pointsPerRule: String(s.pointsPerRule), fullDayBonus: String(s.fullDayBonus), phases: s.phases, rules,
    cohortOn: s.cohort.on ? 'on' : '', cohortName: s.cohort.name, cohortStart: s.cohort.startDate, capacity: String(s.cohort.capacity),
    cohortPrice: String(s.cohort.price), questions: s.cohort.questions.join('\n'), perks: s.cohort.perks.join('\n'),
  });
  if (out.error) throw new Error(out.error);
  const ch = out.challenge;
  ch.slug = SLUG;
  if (DEMO) ch.mvmntDemo = true;
  await db.save('coachChallenges', ch);

  if (DEMO) await demoBoard(c, ch);
  console.log(`127mvmnt ready: /c/${c.slug} and /c/${c.slug}/challenge/${ch.slug}${DEMO ? ' (demo data)' : ''}`);
}

// Made-up people, started at different points so the board and the phases show. Preview only.
async function demoBoard(c, ch) {
  const today = coach.dateKey();
  const people = [['Maya Rodriguez', 64, 0.97], ['Jordan Kim', 64, 0.92], ['Priya Shah', 64, 0.88], ['Marcus Bell', 64, 0.8], ['Elena Petrova', 64, 0.76], ['Sam Okafor', 64, 0.7], ['Tyler Brooks', 64, 0.55], ['Chloe Martin', 64, 0.5], ['Dev Patel', 64, 0.42]];
  let seed = 127;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (const [name, back, p] of people) {
    const u = await demoUser(`${name.split(' ')[0].toLowerCase()}@mvmnt.127.test`, name, { role: 'client', coachId: c.id });
    const start = coach.addDays(today, -back);
    const days = {};
    for (let k = start; k < today; k = coach.addDays(k, 1)) {
      const n = coach.daysBetween(start, k) + 1;
      const done = {};
      const proof = {};
      for (const r of chl.rulesOn(ch, n)) {
        if (rnd() < p + 0.06) done[r.id] = true;
        if (r.proof === 'photo' && done[r.id]) proof[r.id] = { note: null, photo: 'demo' };
        if (r.proof === 'note' && done[r.id]) proof[r.id] = { note: 'Done.', photo: null };
      }
      days[k] = { done, proof };
    }
    await db.save(chl.ENTRIES, { challengeId: ch.id, coachId: c.id, userId: u.id, name, track: 'cohort', status: 'active', startedOn: start, days, mvmntDemo: true });
  }
}

main().then(() => setTimeout(() => process.exit(0), 400)).catch((e) => { console.error(e.message || e); process.exit(1); });
