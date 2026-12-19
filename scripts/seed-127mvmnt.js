#!/usr/bin/env node
// Sets up 127mvmnt, Eli's 90-day challenge, on the coach platform (lib/coach): a coach page at /c/127mvmnt and the
// phased challenge from content/127mvmnt/challenge.json. Running it again updates both in place (same slugs, same
// rule ids by position), so entries people already have keep counting.
//
//   MVMNT_COACH_EMAIL=you@example.com node scripts/seed-127mvmnt.js        attach to an existing account
//   node scripts/seed-127mvmnt.js --demo                                    local preview: a made-up coach account
//   node scripts/seed-127mvmnt.js --demo --midway                           ...plus 9 made-up people 64 days in, with
//                                                                            placeholder proof photos (plain gradients)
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
const MIDWAY = DEMO && process.argv.includes('--midway');
const zlib = require('zlib');
const SLUG = '127mvmnt-90';

async function wipeDemo() {
  for (const c of ['users', 'coaches', 'coachChallenges', 'coachChallengeEntries']) {
    for (const d of db.filter(c, (x) => x.mvmntDemo)) {
      if (c === 'users' && d.coachPhotos) for (const p of Object.keys(d.coachPhotos)) await db.removeBlob(p);
      await db.remove(c, d.id);
    }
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
    name: s.name, tagline: s.tagline, days: String(s.days), mode: s.mode, price: String(s.price), startDate: MIDWAY ? '' : s.startDate || '',
    pointsPerRule: String(s.pointsPerRule), fullDayBonus: String(s.fullDayBonus), phases: s.phases, rules,
    cohortOn: s.cohort.on ? 'on' : '', cohortName: s.cohort.name, cohortStart: s.cohort.startDate, capacity: String(s.cohort.capacity),
    cohortPrice: String(s.cohort.price), questions: s.cohort.questions.join('\n'), perks: s.cohort.perks.join('\n'),
  });
  if (out.error) throw new Error(out.error);
  const ch = out.challenge;
  ch.slug = SLUG;
  if (DEMO) ch.mvmntDemo = true;
  await db.save('coachChallenges', ch);

  if (MIDWAY) await demoBoard(c, ch);
  console.log(`127mvmnt ready: /c/${c.slug} and /c/${c.slug}/challenge/${ch.slug}${DEMO ? ' (demo data)' : ''}`);
}

const NOTES = ['Atomic Habits, chapter 4', 'Helped my brother with his resume', 'Can\'t Hurt Me, 10 pages before bed', 'Drove a friend to the gym with me', 'Psalm 127, then 10 pages of Ego Is the Enemy'];

// A plain vertical gradient PNG: a placeholder proof photo (no people, nothing made to look real).
function gradientPng(w, h, [r1, g1, b1], [r2, g2, b2]) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const t = y / (h - 1);
    for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = r1 + (r2 - r1) * t; raw[o + 1] = g1 + (g2 - g1) * t; raw[o + 2] = b1 + (b2 - b1) * t; }
  }
  const tbl = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = tbl[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
async function demoPhoto(u, rnd) {
  const top = [20 + rnd() * 40, 30 + rnd() * 40, 80 + rnd() * 120].map(Math.round);
  const out = await coach.savePhoto(u, 'image/png', gradientPng(160, 200, top, [8, 8, 12]));
  return out.id;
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
        if (r.proof === 'photo' && done[r.id]) proof[r.id] = { note: null, photo: coach.daysBetween(k, today) < 3 ? await demoPhoto(u, rnd) : 'demo' };
        if (r.proof === 'note' && done[r.id]) proof[r.id] = { note: NOTES[Math.floor(rnd() * NOTES.length)], photo: null };
      }
      days[k] = { done, proof };
    }
    await db.save(chl.ENTRIES, { challengeId: ch.id, coachId: c.id, userId: u.id, name, track: 'open', status: 'active', startedOn: start, days, mvmntDemo: true });
  }
}

main().then(() => setTimeout(() => process.exit(0), 400)).catch((e) => { console.error(e.message || e); process.exit(1); });
