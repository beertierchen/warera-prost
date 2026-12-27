// Run: node tests/bounty-quick-open.test.js  (exit 0 = pass)
// Bounty Quick-Open (#11): the bounty toast carries 1-click links to the battle
// and to the bounty country's profile. The functions under test are pulled
// straight out of the userscript (IIFE → can't require), same approach as
// test-company-eco.js, and run against a minimal DOM stub.
const fs = require('fs');
const path = require('path');
const assert = require('assert');

console.log('--- Testing bounty quick-open (#11) ---');

const code = fs.readFileSync(path.join(__dirname, '../warera-prost.user.js'), 'utf8');

const grab = (re, what) => {
  const m = code.match(re);
  assert.ok(m, `source block not found: ${what}`);
  return m[0];
};
const escSrc   = grab(/function bountyEsc\(s\) \{[\s\S]*?\n  \}/, 'bountyEsc');
const linksSrc = grab(/function bountyQuickLinks\(bounty, allyCountry\) \{[\s\S]*?\n  \}/, 'bountyQuickLinks');
const popupSrc = grab(/async function showBountyPopup\(bounty\) \{[\s\S]*?\n  \}/, 'showBountyPopup');

// i18n: pull the real strings for the new keys so the test fails if a locale drops one.
const I18N_KEYS = ['bountyLinkBattle', 'bountyLinkProfile', 'bountyLinkBattleTitle', 'bountyLinkProfileTitle'];
const i18n = { en: {}, de: {} };
for (const key of I18N_KEYS) {
  const hits = [...code.matchAll(new RegExp(`${key}: '([^']*)'`, 'g'))].map((m) => m[1]);
  assert.strictEqual(hits.length, 2, `${key} must exist in EN and DE`);
  i18n.en[key] = hits[0];
  i18n.de[key] = hits[1];
}
assert.ok(i18n.en.bountyLinkProfileTitle.includes('{country}'), 'EN profile title is parameterised by country');
assert.ok(i18n.de.bountyLinkProfileTitle.includes('{country}'), 'DE profile title is parameterised by country');
console.log('quick-open: i18n keys present in EN + DE OK');

// Mirror of t(): locale dict → {param} substitution.
const makeT = (locale) => (key, params) => {
  let tpl = i18n[locale][key] || key;
  if (params) for (const k of Object.keys(params)) tpl = tpl.replace(new RegExp(`\\{${k}\\}`, 'g'), params[k]);
  return tpl;
};

// Minimal DOM stub: innerHTML is stored as text; querySelectorAll('.cls') yields one
// stub element per `class="cls"` occurrence so click wiring can be exercised.
function makeEl(tag) {
  return {
    tagName: String(tag).toUpperCase(), id: '', className: '', innerHTML: '', tabIndex: 0,
    attrs: {}, listeners: {}, children: [], parentNode: null, _qsa: {},
    setAttribute(k, v) { this.attrs[k] = v; },
    addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
    removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; },
    querySelectorAll(sel) {
      const m = sel.match(/^\.([\w-]+)$/);
      if (!m) throw new Error(`unsupported selector in stub: ${sel}`);
      if (!this._qsa[sel]) {
        const n = (this.innerHTML.match(new RegExp(`class="${m[1]}"`, 'g')) || []).length;
        this._qsa[sel] = Array.from({ length: n }, () => makeEl('a'));
      }
      return this._qsa[sel];
    },
  };
}

function makeEnv({ locale = 'en', innerWidth = 1280, names = {} } = {}) {
  const pageWindow = { innerWidth, location: {}, open: (url) => opened.push(url) };
  const opened = [];
  const body = makeEl('body');
  const timers = [];
  const deps = {
    t: makeT(locale),
    fmt: (n) => String(n),
    dbg: () => {},
    ensureBountyPopupStyle: () => {},
    resolveCountryName: async (id) => names[id] || id,
    logNotification: (src, msg, url) => history.push({ src, msg, url }),
    POPUP_CONTAINER_ID: 'wia-bounty-popup-container',
    BOUNTY_POPUP_COMPACT_PX: 430,
    BOUNTY_POPUP_MS: 8000,
    CONFIG: { bountyScope: 'cascade' },
    PAGE_WINDOW: pageWindow,
    document: {
      getElementById: (id) => body.children.find((c) => c.id === id) || null,
      createElement: makeEl,
      body,
    },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
  };
  const history = [];
  const factory = new Function(
    ...Object.keys(deps),
    `${escSrc}\n${linksSrc}\n${popupSrc}\nreturn { bountyEsc, bountyQuickLinks, showBountyPopup };`
  );
  const fns = factory(...Object.values(deps));
  return { ...fns, body, pageWindow, opened, timers, history };
}

(async () => {
  // ── bountyQuickLinks: pure link builder ──
  {
    const { bountyQuickLinks } = makeEnv();
    const full = bountyQuickLinks({ battleId: 'B1', country: 'C1' }, 'Beerland');
    assert.strictEqual(full.length, 2, 'battle + profile link');
    assert.deepStrictEqual(full.map((l) => l.kind), ['battle', 'profile'], 'battle first, profile second');
    assert.strictEqual(full[0].href, 'https://app.warera.io/battle/B1');
    assert.strictEqual(full[0].label, 'Battle');
    assert.strictEqual(full[0].title, 'Open battle');
    assert.strictEqual(full[1].href, 'https://app.warera.io/country/C1');
    assert.strictEqual(full[1].label, 'Profile');
    assert.strictEqual(full[1].title, 'Open profile of Beerland', 'title names the resolved country');

    const noName = bountyQuickLinks({ battleId: 'B1', country: 'C1' }, '');
    assert.strictEqual(noName[1].title, 'Open profile of C1', 'unresolved name falls back to the id');

    const noCountry = bountyQuickLinks({ battleId: 'B1' });
    assert.strictEqual(noCountry.length, 1, 'no country → no profile link');
    assert.strictEqual(noCountry[0].kind, 'battle');

    const noBattle = bountyQuickLinks({ country: 'C1' }, 'Beerland');
    assert.strictEqual(noBattle.length, 1, 'no battleId → no battle link');
    assert.strictEqual(noBattle[0].kind, 'profile');

    assert.deepStrictEqual(bountyQuickLinks({}), [], 'no ids → no links');
    assert.deepStrictEqual(bountyQuickLinks(null), [], 'null bounty → []');

    const odd = bountyQuickLinks({ battleId: 'a b/c?d', country: 'x&y' });
    assert.strictEqual(odd[0].href, `https://app.warera.io/battle/${encodeURIComponent('a b/c?d')}`, 'battle id is URL-encoded');
    assert.strictEqual(odd[1].href, `https://app.warera.io/country/${encodeURIComponent('x&y')}`, 'country id is URL-encoded');
    console.log('quick-open: bountyQuickLinks builder OK');
  }

  // ── German labels ──
  {
    const { bountyQuickLinks } = makeEnv({ locale: 'de' });
    const [battle, profile] = bountyQuickLinks({ battleId: 'B1', country: 'C1' }, 'Bierland');
    assert.strictEqual(battle.label, 'Schlacht');
    assert.strictEqual(battle.title, 'Schlacht öffnen');
    assert.strictEqual(profile.label, 'Profil');
    assert.strictEqual(profile.title, 'Profil von Bierland öffnen');
    console.log('quick-open: German labels OK');
  }

  // ── showBountyPopup: full layout renders one links row with both targets ──
  {
    const env = makeEnv({ names: { C1: 'Beerland', X1: 'Poland', Y1: 'Beerland' } });
    await env.showBountyPopup({
      battleId: 'B1', side: 'attacker', country: 'C1', attackerCountry: 'C1', defenderCountry: 'X1',
      effectiveAt: '2026-12-26T10:00:00.000Z', moneyPool: 62.15, ratePer1k: 0.05,
    });
    const box = env.body.children[0];
    assert.strictEqual(box.id, 'wia-bounty-popup-container');
    const toast = box.children[0];
    assert.ok(!/\bcompact\b/.test(toast.className), 'wide viewport → full layout');
    const html = toast.innerHTML;
    assert.strictEqual((html.match(/class="wia-bt-links"/g) || []).length, 1, 'exactly one links row');
    assert.strictEqual((html.match(/class="wia-bt-link"/g) || []).length, 2, 'exactly two links');
    assert.ok(html.includes('href="https://app.warera.io/battle/B1"'), 'battle link');
    assert.ok(html.includes('href="https://app.warera.io/country/C1"'), 'profile link → bounty country');
    assert.ok(html.includes('aria-label="Open profile of Beerland"'), 'profile aria-label names the country');
    assert.ok(html.indexOf('wia-bt-stats') < html.indexOf('wia-bt-links'), 'links row sits below the stats');
    assert.ok(html.indexOf('wia-bt-links') > html.indexOf('wia-bt-ctx'), 'links row sits below the context line');
    assert.ok(html.includes('⚔'), 'battle link icon');
    assert.deepStrictEqual(env.history.map((h) => h.url), ['/battle/B1'], 'history entry unchanged');
    console.log('quick-open: full layout renders links OK');
  }

  // ── showBountyPopup: compact layout keeps the links row inside the text column ──
  {
    const env = makeEnv({ innerWidth: 400, names: { C1: 'Beerland', X1: 'Poland', Y1: 'Beerland' } });
    await env.showBountyPopup({
      battleId: 'B1', side: 'defender', country: 'C1', attackerCountry: 'X1', defenderCountry: 'C1',
      effectiveAt: '2026-12-26T10:00:00.000Z', moneyPool: 5, ratePer1k: 0.1,
    });
    const toast = env.body.children[0].children[0];
    assert.ok(toast.className.includes('compact'), 'narrow viewport → compact layout');
    const html = toast.innerHTML;
    assert.strictEqual((html.match(/class="wia-bt-links"/g) || []).length, 1, 'exactly one links row (compact)');
    assert.ok(html.indexOf('wia-bt-col') < html.indexOf('wia-bt-links'), 'links live inside the text column');
    assert.ok(html.indexOf('wia-bt-links') < html.indexOf('wia-bt-amt'), 'links come before the amount');
    console.log('quick-open: compact layout renders links OK');
  }

  // ── link clicks stop propagation; the toast itself still opens the battle ──
  {
    const env = makeEnv({ names: { C1: 'Beerland', X1: 'Poland', Y1: 'Beerland' } });
    await env.showBountyPopup({
      battleId: 'B1', side: 'attacker', country: 'C1', attackerCountry: 'C1', defenderCountry: 'X1',
      effectiveAt: '2026-12-26T10:00:00.000Z', moneyPool: 1, ratePer1k: 0.1,
    });
    const box = env.body.children[0];
    const toast = box.children[0];
    const links = toast.querySelectorAll('.wia-bt-link');
    assert.strictEqual(links.length, 2);
    for (const link of links) {
      assert.strictEqual((link.listeners.click || []).length, 1, 'every link has a click handler');
      let stopped = 0;
      link.listeners.click[0]({ stopPropagation: () => { stopped++; } });
      assert.strictEqual(stopped, 1, 'link click stops propagation so the toast redirect does not fire');
    }

    // Toast body click (not a link, not the close button) → battle, same tab.
    toast.listeners.click[0]({ target: { classList: { contains: () => false } }, ctrlKey: false, metaKey: false, button: 0 });
    assert.strictEqual(env.pageWindow.location.href, 'https://app.warera.io/battle/B1', 'toast click still opens the battle');
    assert.strictEqual(box.children.length, 0, 'toast dismissed after navigating');

    // Ctrl/⌘ click → new tab.
    await env.showBountyPopup({ battleId: 'B1', side: 'attacker', country: 'C1', attackerCountry: 'C1', defenderCountry: 'X1', effectiveAt: '2026-12-26T10:00:00.000Z' });
    env.body.children[0].children[0].listeners.click[0]({ target: { classList: { contains: () => false } }, ctrlKey: true, metaKey: false, button: 0 });
    assert.deepStrictEqual(env.opened, ['https://app.warera.io/battle/B1'], 'ctrl-click opens the battle in a new tab');

    // Auto-dismiss timer is still armed for BOUNTY_POPUP_MS.
    assert.strictEqual(env.timers.length, 2, 'one auto-dismiss timer per toast');
    assert.strictEqual(env.timers[0].ms, 8000);
    console.log('quick-open: click routing OK');
  }

  // ── partial bounties never render a dead link ──
  {
    const env = makeEnv({ names: { C1: 'Beerland', X1: 'Poland', Y1: 'Beerland' } });
    await env.showBountyPopup({ side: 'attacker', country: 'C1', attackerCountry: 'C1', defenderCountry: 'X1', effectiveAt: '2026-12-26T10:00:00.000Z' });
    let toast = env.body.children[0].children[0];
    assert.ok(toast.innerHTML.includes('/country/'), 'country without battleId → profile link rendered');
    assert.ok(!toast.innerHTML.includes('/battle/'), 'no battleId → no battle link');

    await env.showBountyPopup({ battleId: 'B2', side: 'attacker', attackerCountry: 'X1', defenderCountry: 'X1', effectiveAt: '2026-12-26T10:00:00.000Z' });
    toast = env.body.children[0].children[1];
    assert.ok(toast.innerHTML.includes('href="https://app.warera.io/battle/B2"'), 'battle link rendered');
    assert.strictEqual((toast.innerHTML.match(/class="wia-bt-link"/g) || []).length, 1, 'no country → battle link only');

    await env.showBountyPopup({ side: 'attacker', attackerCountry: 'X1', defenderCountry: 'X1', effectiveAt: '2026-12-26T10:00:00.000Z' });
    toast = env.body.children[0].children[2];
    assert.ok(!toast.innerHTML.includes('wia-bt-links'), 'no ids → no links row');
    assert.deepStrictEqual(toast.querySelectorAll('.wia-bt-link'), [], 'no link elements to wire');
    console.log('quick-open: partial bounty edge cases OK');
  }

  // ── country-only toast: no dead navigation from the toast body ──
  {
    const env = makeEnv({ names: { C1: 'Beerland' } });
    await env.showBountyPopup({ side: 'attacker', country: 'C1', attackerCountry: 'X1', defenderCountry: 'C1', effectiveAt: '2026-12-26T10:00:00.000Z' });
    const toast = env.body.children[0].children[0];
    assert.ok(!toast.innerHTML.includes('/battle/'), 'country-only toast renders no battle link');
    const notif = env.history.find((h) => h.src === 'Bounty');
    assert.ok(notif, 'notification logged');
    assert.strictEqual(notif.url, null, 'no battle url recorded for country-only bounty');

    // Body click must not navigate to /battle/undefined.
    toast.listeners.click[0]({ target: { classList: { contains: () => false } }, ctrlKey: false, metaKey: false, button: 0 });
    assert.strictEqual(env.pageWindow.location.href, undefined, 'body click on country-only toast does not navigate');

    // The profile link is still wired and stops propagation on its own.
    const links = toast.querySelectorAll('.wia-bt-link');
    assert.strictEqual(links.length, 1, 'profile link present');
    let stopped = 0;
    links[0].listeners.click[0]({ stopPropagation: () => { stopped++; } });
    assert.strictEqual(stopped, 1, 'profile link click stops propagation');
    console.log('quick-open: country-only toast has no dead navigation OK');
  }

  // ── styles shipped with the links ──
  assert.ok(code.includes('.wia-bt-link {'), '.wia-bt-link base rule');
  assert.ok(code.includes('.wia-bt-link:focus-visible'), 'keyboard focus ring for links');
  assert.ok(code.includes('.wia-bounty-toast.compact .wia-bt-link'), 'compact link sizing');
  console.log('quick-open: styles OK');

  console.log('All bounty quick-open tests passed successfully!');
})().catch((e) => { console.error(e); process.exit(1); });
