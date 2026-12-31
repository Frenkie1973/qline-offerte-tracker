// Test met nagebootste Outlook, Firebase en AI. Raakt niets echts aan.
// Draaien: node --test
const test = require('node:test');
const assert = require('node:assert');
Object.assign(process.env, { MS_TENANT_ID: 't', MS_CLIENT_ID: 'c', MS_CLIENT_SECRET: 's', FIREBASE_DB_SECRET: 'f', ARCHIEF_MAP: 'Archief' });
const bot = require('../scripts/mailbot.js');
const ea = require('../scripts/eersteAntwoord.js');
const { sleutel, antwoordOnderwerp, nieuweTekst } = require('../scripts/vervolg.js');

const echteTimeout = global.setTimeout;
const uur = (n) => new Date(Date.now() - n * 3600e3).toISOString();
let w;
function wereld(extra = {}) {
  w = { db: { leads: [], mailbotIgnore: null, mailbotState: {}, eersteAntwoordLog: {}, mailbotOphalen: null }, inbox: [], sent: [], archief: [], verstuurd: [], logs: [], sendStatus: 202, leadsFout: false, ...extra };
}
const json = (d, status = 200) => ({ ok: status < 300, status, json: async () => structuredClone(d), text: async () => JSON.stringify(d) });
const pad = (p) => p.split('/').map(decodeURIComponent);
global.fetch = async (url, o = {}) => {
  const u = new URL(url); const m = o.method || 'GET';
  if (u.host.startsWith('login.')) return json({ access_token: 'x' });
  if (u.host.includes('ai-proxy')) return json({ content: [{ type: 'text', text: JSON.parse(o.body).messages[0].content.includes('Antwoord ALLEEN met JSON') ? '{"klasse":"B","reden":"r","vervolg":"v"}' : 'Beste klant,\n\nDank voor je bericht.\n\nMet vriendelijke groet,\nFrank' }] });
  if (u.host.includes('firebasedatabase')) {
    const p = pad(u.pathname.slice(1).replace(/\.json$/, ''));
    if (p[0] === 'leads' && w.leadsFout) return json(null, 500);
    if (m === 'GET') return json(p.reduce((a, k) => (a == null ? null : a[k] ?? null), w.db));
    const ouder = p.slice(0, -1).reduce((a, k) => (a[k] = a[k] || {}), w.db); const k = p.at(-1);
    if (m === 'DELETE') { delete ouder[k]; return json(null); }
    if (o.headers['if-match'] && ouder[k]) return json(null, 412);
    ouder[k] = JSON.parse(o.body); return json({});
  }
  if (u.host === 'graph.microsoft.com') {
    const q = decodeURIComponent(u.search);
    if (u.pathname.endsWith('/sendMail')) {
      if (w.sendStatus === 0) throw new Error('verbinding weg');
      if (w.sendStatus < 300) {
        const { message } = JSON.parse(o.body); w.verstuurd.push(message);
        w.sent.push({ id: 's' + w.sent.length, internetMessageId: `<s${w.sent.length}@q>`, subject: message.subject, toRecipients: message.toRecipients, sentDateTime: new Date().toISOString(), body: { contentType: 'text', content: message.body.content } });
      }
      return json({}, w.sendStatus);
    }
    if (u.pathname.endsWith('/move')) { const id = u.pathname.split('/').at(-2); const i = w.inbox.findIndex((x) => x.id === id); w.archief.push(...w.inbox.splice(i, 1)); return json({}); }
    if (u.pathname.includes('childFolders')) return json({ value: [{ id: 'ARCH' }] });
    if (u.pathname.includes('sentitems')) {
      const sinds = (q.match(/ge (\S+?)(?:&|$)/) || [])[1];
      return json({ value: u.pathname.includes('store@') ? w.sent.filter((x) => !sinds || x.sentDateTime >= sinds) : [] });
    }
    const bak = u.pathname.includes('/ARCH/') ? w.archief : w.inbox; const id = (q.match(/internetMessageId eq '([^']+)'/) || [])[1];
    return json({ value: id ? bak.filter((x) => x.internetMessageId === id) : [...bak].sort((a, b) => a.receivedDateTime.localeCompare(b.receivedDateTime)) });
  }
  throw new Error('onverwachte fetch ' + u.host + u.pathname);
};
for (const f of ['log', 'error']) console[f] = (...a) => w && w.logs.push(a.join(' '));
const verstuur = async () => { global.setTimeout = (fn) => echteTimeout(fn, 0); try { await ea.verstuurGoedgekeurde(); } finally { global.setTimeout = echteTimeout; } };
const mail = (id, van, naam, op, tekst, onderwerp = 'Re: Proefproduct – Ref. 99001') => ({ id, internetMessageId: `<${id}@klant>`, subject: onderwerp, from: { emailAddress: { address: van, name: naam } }, receivedDateTime: op, lastModifiedDateTime: op, body: { contentType: 'text', content: tekst } });
const leadA = () => ({ id: 'A', klant: 'Proefklant', email: 'klant@voorbeeld.com', aanvraagnr: '99001', onderwerp: 'Proefproduct', status: 'contact', datum: '2026-12-20', notitie: 'x', mailIds: ['<a0@klant>'], contacts: [{ type: 'mail', datum: '20 dec', tijd: '10:00', tekst: 'eerste antwoord' }], eersteAntwoord: { status: 'verstuurd', bevestigd: 'x', archief: 'ok', ts: '1', versies: [{ ts: '1', tekst: 'x' }] } });
const lead = (id = 'A') => w.db.leads.find((l) => l.id === id);
const akkoord = (k, extra = {}) => Object.assign(lead().vervolgen[k], { status: 'akkoord', akkoordAan: 'klant@voorbeeld.com', akkoordOp: new Date().toISOString(), akkoordVan: ea.kenmerk(lead().vervolgen[k].onderwerp, lead().vervolgen[k].tekst) }, extra);
const M1 = () => mail('m1', 'klant@voorbeeld.com', 'Piet Proef', uur(2), 'We wachten nog.\n\nOp 31 dec schreef Store <store@q-line.com>:\noude tekst');

test('reactie na verstuurd eerste antwoord: concept, versturen, bevestigen, archiveren, geen dubbele', async () => {
  wereld(); w.db.leads = [leadA()]; w.inbox = [M1()];
  await bot.main();
  const k = sleutel('<m1@klant>'); let v = lead().vervolgen[k];
  assert.equal(v.status, 'concept'); assert.equal(v.aan, 'klant@voorbeeld.com');
  assert.equal(v.bericht, 'We wachten nog.'); assert.equal(v.tekst, 'Beste klant,\n\nDank voor je bericht.');
  await verstuur(); assert.equal(w.verstuurd.length, 0, 'zonder akkoord gaat er niets weg');
  akkoord(k); await verstuur();
  assert.equal(w.verstuurd.length, 1); assert.equal(w.verstuurd[0].subject, 'Re: Proefproduct – Ref. 99001');
  assert.equal(w.verstuurd[0].singleValueExtendedProperties[0].value, '<m1@klant>');
  assert.equal(lead().vervolgen[k].status, 'verstuurd');
  await ea.archiveer(); assert.equal(w.archief.length, 0, 'niet archiveren voor bevestiging');
  await bot.main(); assert.ok(lead().vervolgen[k].bevestigd);
  await ea.archiveer(); assert.equal(w.archief.length, 1); assert.equal(lead().vervolgen[k].archief, 'ok');
  // Zelfde bericht opnieuw goedgekeurd (oud dashboard): vastlegging houdt het tegen.
  akkoord(k, { ondanksMail: true }); await verstuur();
  assert.equal(w.verstuurd.length, 1); assert.equal(lead().vervolgen[k].status, 'controleren');
});

test('tweede klantbericht krijgt een nieuw antwoord en juiste bevestiging', async () => {
  wereld(); w.db.leads = [leadA()]; w.inbox = [M1()];
  await bot.main(); const k1 = sleutel('<m1@klant>'); akkoord(k1); await verstuur(); await bot.main();
  const eerste = lead().vervolgen[k1].bevestigd;
  await new Promise((r) => echteTimeout(r, 15));
  w.inbox.push(mail('m2', 'klant@voorbeeld.com', 'Piet Proef', new Date().toISOString(), 'Akkoord, stuur maar.'));
  await new Promise((r) => echteTimeout(r, 15));
  await bot.main(); const k2 = sleutel('<m2@klant>'); assert.equal(lead().vervolgen[k2].status, 'concept');
  akkoord(k2); await verstuur(); await bot.main();
  assert.equal(w.verstuurd.length, 2); assert.ok(lead().vervolgen[k2].bevestigd); assert.notEqual(lead().vervolgen[k2].bevestigd, eerste);
  assert.equal(lead().vervolgen[k1].bevestigd, eerste);
});

test('herhaalde ronde maakt niets dubbel', async () => {
  wereld(); w.db.leads = [leadA()]; w.inbox = [M1(), mail('n1', 'nieuw@x.cz', 'Anna Tester', uur(5), 'Hi,\nquotation please\n\nKind regards\nBc. Anna Tester', 'Inquiry dome')];
  await bot.main(); const voor = JSON.stringify(w.db.leads); await bot.main(); await bot.main();
  assert.equal(JSON.stringify(w.db.leads), voor); assert.equal(w.db.leads.length, 2);
  assert.equal(w.db.leads[1].klant, 'Anna Tester');
  const o = w.db.mailbotState.overzicht; assert.equal(o.inbox, 2); assert.equal(o.gekoppeld, 2);
});

test('alles uit Postvak IN komt in de tracker, ook oud; bounce en verwijderd alleen op verzoek', async () => {
  wereld(); w.db.leads = [leadA(), { ...leadA(), id: 'V', email: 'v@x.nl', aanvraagnr: '', mailIds: ['<v@klant>'] }]; w.db.leadsVerwijderd = { V: true };
  w.inbox = [mail('oud', 'oud@x.nl', 'Oude Klant', uur(24 * 40), 'Hallo', 'Vraag'), mail('v', 'v@x.nl', 'Onzichtbaar', uur(24 * 30), 'Hallo', 'Vraag 2'), mail('d', 'MAILER-DAEMON@x.com', '', uur(3), 'bounce', 'Undeliverable'), { ...M1(), internetMessageId: '<a0@klant>' }, mail('spam', 's@s.nl', 'Spam', uur(9), 'x', 'SEO')];
  w.db.mailbotIgnore = { [encodeURIComponent('<spam@klant>').replace(/\./g, '%2E')]: true };
  await bot.main(); let o = w.db.mailbotState.overzicht;
  assert.deepEqual([o.inbox, o.gekoppeld, o.nieuw, o.geenVerkoop.length, o.verwijderd, o.mails.length], [5, 1, 2, 1, 1, 5]);
  const n = w.db.leads.length; await bot.main(); assert.equal(w.db.leads.length, n, 'geen dubbele'); assert.equal(w.db.mailbotState.overzicht.gekoppeld, 3);
  w.db.mailbotOphalen = { [sleutel('<spam@klant>')]: true }; await bot.main(); assert.equal(w.db.leads.length, n + 1);
});

test('oude onbeantwoorde reactie krijgt een concept; beantwoorde niet', async () => {
  wereld(); const oud = { ...M1(), receivedDateTime: uur(24 * 35), lastModifiedDateTime: uur(24 * 35) };
  const l = (c) => ({ ...leadA(), mailIds: ['<a0@klant>', '<m1@klant>'], contacts: [{ type: 'mail', datum: '1 nov' }, { type: 'reactie', datum: '26 nov' }, ...c] });
  w.db.leads = [l([])]; w.inbox = [oud]; await bot.main(); assert.equal(lead().vervolgen[sleutel('<m1@klant>')].status, 'concept');
  wereld(); w.db.leads = [l([{ type: 'mail', datum: '27 nov' }])]; w.inbox = [oud]; await bot.main(); assert.equal(lead().vervolgen, undefined);
});

test('leads niet leesbaar: ronde stopt en schrijft niets', async () => {
  wereld({ leadsFout: true }); w.db.leads = [leadA()]; w.inbox = [M1()]; const voor = JSON.stringify(w.db);
  await assert.rejects(bot.main()); assert.equal(JSON.stringify(w.db), voor);
});

test('ander afzenderadres: Frank moet de ontvanger kiezen', async () => {
  wereld(); w.db.leads = [leadA()]; w.inbox = [mail('c', 'collega@dealer.nl', 'Dealer', uur(1), 'Pak jij deze op?', 'FW: Ref. 99001')];
  await bot.main(); const v = lead().vervolgen[sleutel('<c@klant>')];
  assert.equal(v.aan, ''); assert.equal(v.adressen.length, 2);
});

test('al gemaild, gewijzigde tekst, weigering en onzekere verzending', async () => {
  const klaar = async () => { wereld(); w.db.leads = [leadA()]; w.inbox = [M1()]; await bot.main(); return sleutel('<m1@klant>'); };
  let k = await klaar(); akkoord(k); w.sent.push({ id: 'z', subject: 'anders', toRecipients: [{ emailAddress: { address: 'klant@voorbeeld.com' } }], sentDateTime: uur(1), body: { content: 'x' } });
  await verstuur(); assert.equal(w.verstuurd.length, 0); assert.equal(lead().vervolgen[k].alGemaild, true); assert.equal(lead().vervolgen[k].status, 'concept');
  await bot.main(); assert.equal(lead().vervolgen[k].status, 'beantwoord');
  k = await klaar(); akkoord(k, { tekst: 'stiekem anders' }); await verstuur(); assert.equal(w.verstuurd.length, 0); assert.equal(lead().vervolgen[k].status, 'concept');
  k = await klaar(); akkoord(k); w.sendStatus = 400; await verstuur(); assert.equal(lead().vervolgen[k].status, 'concept'); w.sendStatus = 202; akkoord(k); await verstuur(); assert.equal(w.verstuurd.length, 1);
  k = await klaar(); akkoord(k); w.sendStatus = 0; await verstuur(); assert.equal(lead().vervolgen[k].status, 'controleren'); w.sendStatus = 202; akkoord(k); await verstuur(); assert.equal(w.verstuurd.length, 0, 'onzeker = nooit opnieuw');
});

test('Franks wijziging tijdens de ronde blijft staan; oud voorstel wordt letterlijk overgenomen', async () => {
  wereld(); const m = M1(); w.db.leads = [{ ...leadA(), mailIds: ['<a0@klant>', '<m1@klant>'], contacts: [...leadA().contacts, { type: 'reactie', datum: '31 dec', tijd: '17:48', tekst: 'x' }], aiVoorstel: 'Franks eigen tekst', aiVoorstelDatum: m.receivedDateTime }]; w.inbox = [m];
  await bot.main(); const v = lead().vervolgen[sleutel('<m1@klant>')]; assert.equal(v.tekst, 'Franks eigen tekst'); assert.equal(lead().aiVoorstel, undefined);
});

test('meer dossiers: referentienummer beslist, anders waarschuwing', () => {
  const l = [{ id: 1, email: 'a@b.nl', aanvraagnr: '11111', status: 'contact', datum: '2026-12-01' }, { id: 2, email: 'a@b.nl', aanvraagnr: '22222', status: 'contact', datum: '2026-12-02' }];
  assert.equal(bot.zoekBestaande(l, { aanvraagnr: '11111', emailKey: 'a@b.nl' }).lead.id, 1);
  assert.deepEqual([bot.zoekBestaande(l, { emailKey: 'a@b.nl' }).lead.id, bot.zoekBestaande(l, { emailKey: 'a@b.nl' }).twijfel], [2, true]);
});

test('geen klantgegevens in de logs; hulpfuncties', async () => {
  wereld(); w.db.leads = [leadA()]; w.inbox = [M1(), mail('n1', 'nieuw@x.cz', 'Anna Tester', uur(5), 'Hi', 'Inquiry dome')];
  await bot.main(); akkoord(sleutel('<m1@klant>')); await verstuur(); await bot.main(); await ea.archiveer();
  assert.doesNotMatch(w.logs.join('\n'), /Proefklant|Piet|Anna|voorbeeld\.com|Inquiry|Proefproduct|wachten/);
  assert.equal(antwoordOnderwerp('AW: RE: Hallo'), 'Re: Hallo'); assert.equal(nieuweTekst('Ja graag\n\nVan: Store'), 'Ja graag');
});
