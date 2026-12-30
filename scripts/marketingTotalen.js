// Stuurt de voortgang uit de offerte-tracker naar Q-Line Marketing Control op
// Robuust. ALLEEN totalen: geen namen, adressen, nummers of notities.
// Leest de leads, wijzigt niets in de tracker.
//
// Per dag staat er één rapport in Marketing (rid "tracker:JJJJ-MM-DD"). Elke
// ronde werkt het rapport van vandaag bij; eerdere dagen blijven staan.
//
// Benodigde secrets: FIREBASE_DB_SECRET en ROBUUST_MARKETING_TOKEN (API-token
// van de app qline-marketing, met alleen lezen en schrijven op mktp-rapporten).
// Zonder ROBUUST_MARKETING_TOKEN slaat deze stap zichzelf over.
//
// De logs van GitHub Actions kunnen openbaar zijn: log hier nooit bedragen,
// aantallen of foutteksten met adressen (de Firebase-URL bevat het secret).

const FB_BASE = 'https://q-line-tracker-default-rtdb.europe-west1.firebasedatabase.app';
const RECORDS = 'https://q-line.robuust.ai/api/v1/apps/qline-marketing/datasets/mktp-rapporten/records';

// Zelfde rekenregels als het dashboard (urg en rDash in index.html). Wijzig je
// ze daar, wijzig ze dan ook hier.
const DICHT = ['gewonnen', 'verloren', 'deadend'];
const DAG = 86400000;
const MAANDEN = { jan: 0, feb: 1, mrt: 2, apr: 3, mei: 4, jun: 5, jul: 6, aug: 7, sep: 8, okt: 9, nov: 10, dec: 11 };

function contactDatum(s, nu) {
  if (!s) return new Date(0);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return new Date(s);
  const m = s.match(/^(\d+)\s+(\w+)/);
  if (m) return new Date(nu.getFullYear(), MAANDEN[m[2].toLowerCase()] ?? 0, parseInt(m[1], 10));
  return new Date(s);
}

// 'urg' = te laat of recente klantreactie, 'soon' = binnen twee dagen.
function urgentie(lead, nu) {
  if ([...DICHT, 'nieuw', 'contact', 'dealer'].includes(lead.status)) return '';
  const laatste = (lead.contacts || []).slice(-1)[0];
  if (laatste && laatste.type === 'reactie' && contactDatum(laatste.datum, nu) > new Date(nu - 2 * DAG)) return 'urg';
  if (!lead.nextContact) return '';
  const dagen = Math.floor((new Date(lead.nextContact) - nu) / DAG);
  return dagen < 0 ? 'urg' : dagen <= 2 ? 'soon' : '';
}

const lokaleDag = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function telTotalen(leads, nu = new Date()) {
  // Oude statussen, die het dashboard bij het laden ook omzet.
  const alle = leads.filter(Boolean).map((d) => (['fu1', 'fu2'].includes(d.status) ? { ...d, status: 'offerte' } : d));
  const open = alle.filter((d) => !DICHT.includes(d.status));
  const bedrag = (d) => Number(d.bedrag) || 0;
  const status = (s) => alle.filter((d) => d.status === s).length;

  // Nieuwe aanvragen in de laatste zes weken, elke week vanaf maandag.
  const weken = [];
  for (let i = 5; i >= 0; i--) {
    const maandag = new Date(nu.getFullYear(), nu.getMonth(), nu.getDate() - ((nu.getDay() + 6) % 7) - 7 * i);
    const volgende = new Date(maandag.getFullYear(), maandag.getMonth(), maandag.getDate() + 7);
    const van = lokaleDag(maandag);
    const tot = lokaleDag(volgende);
    weken.push([van, alle.filter((d) => d.datum >= van && d.datum < tot).length]);
  }

  return {
    rid: `tracker:${lokaleDag(nu)}`,
    soort: 'tracker',
    op: nu.toISOString(),
    actie: alle.filter((d) => urgentie(d, nu)).length,
    reactie: open.filter((d) => {
      const laatste = (d.contacts || []).slice(-1)[0];
      return laatste && laatste.type === 'reactie' && contactDatum(laatste.datum, nu) > new Date(nu - 7 * DAG);
    }).length,
    klaar: open.filter((d) => d.eersteAntwoord && d.eersteAntwoord.status === 'concept').length,
    open: open.length,
    openWaarde: Math.round(open.reduce((s, d) => s + bedrag(d), 0)),
    metBedrag: open.filter((d) => bedrag(d) > 0).length,
    gewonnen: status('gewonnen'),
    nieuw: status('nieuw'),
    contact: status('contact'),
    offerte: status('offerte'),
    dealer: status('dealer'),
    weken,
  };
}

async function haal(wat, url, opties = {}) {
  let res;
  try {
    res = await fetch(url, { ...opties, signal: AbortSignal.timeout(30000) });
  } catch (e) {
    throw new Error(`${wat}: geen verbinding`);
  }
  if (!res.ok) throw new Error(`${wat}: fout ${res.status}`);
  try {
    return await res.json();
  } catch (e) {
    throw new Error(`${wat}: onleesbaar antwoord`);
  }
}

async function main() {
  const token = process.env.ROBUUST_MARKETING_TOKEN;
  if (!token) {
    console.log('Geen ROBUUST_MARKETING_TOKEN ingesteld. Marketing wordt niet bijgewerkt.');
    return;
  }
  if (!process.env.FIREBASE_DB_SECRET) throw new Error('Ontbrekend secret FIREBASE_DB_SECRET');

  const fb = (pad) => `${FB_BASE}/${pad}.json?auth=${process.env.FIREBASE_DB_SECRET}`;
  const leads = await haal('Leads lezen', fb('leads'));
  if (!Array.isArray(leads) || !leads.length) throw new Error('Geen leads gevonden. Marketing houdt de vorige cijfers.');
  // Verwijderde leads kunnen nog in de lijst staan; het dashboard laat ze ook weg.
  const weg = (await haal('Verwijderde leads lezen', fb('leadsVerwijderd'))) || {};
  const data = telTotalen(leads.filter((d) => d && !weg[String(d.id)]));

  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json' };
  const { records } = await haal('Marketing lezen', `${RECORDS}?field=rid&value=${encodeURIComponent(data.rid)}`, { headers });
  const vandaag = records.find((r) => r.data && r.data.rid === data.rid);
  await haal('Marketing bijwerken', vandaag ? `${RECORDS}/${vandaag.id}` : RECORDS, {
    method: vandaag ? 'PUT' : 'POST',
    headers,
    body: JSON.stringify({ data }),
  });
  console.log(`Totalen in Marketing ${vandaag ? 'bijgewerkt' : 'toegevoegd'}.`);
}

module.exports = { telTotalen, main };

if (require.main === module) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
