// Zoekt bij een aanvraag de juiste productpagina en variant op q-line.com.
// De productnaam op het aanvraagformulier is "<paginatitel> - <variant>", in
// de taal van de klant. De index met titels en varianten wordt een week
// bewaard in Firebase (/productIndex); de gegevens zelf worden vers gelezen.

const SITE = 'https://www.q-line.com';
const SITEMAPS = [
  `${SITE}/sitemaps-2-product-product-2-sitemap.xml`,
  `${SITE}/de/sitemaps-2-product-product-3-sitemap.xml`,
  `${SITE}/en/sitemaps-2-product-product-4-sitemap.xml`,
];
const WEEK = 7 * 24 * 3600 * 1000;

function decodeer(s) {
  const naam = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', euro: '€', uuml: 'ü', ouml: 'ö', auml: 'ä', Uuml: 'Ü', Ouml: 'Ö', Auml: 'Ä', szlig: 'ß', eacute: 'é', euml: 'ë' };
  return String(s || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&(\w+);/g, (m, n) => naam[n] || m);
}
const plat = (html) => decodeer(String(html || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const norm = (s) => decodeer(s).toLowerCase().replace(/([+/])/g, ' $1 ').replace(/[^a-z0-9äöüßéë+/]+/g, ' ').trim();

async function haal(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'Q-Line offerte-tracker' }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`${res.status} bij ${url}`);
  return res.text();
}

function leesPagina(html) {
  const titel = plat((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1]);
  const sel = (html.match(/<select[^>]*name="purchasableId"[^>]*>([\s\S]*?)<\/select>/i) || [])[1] || '';
  const varianten = [...sel.matchAll(/<option[^>]*value="(\d+)"[^>]*>([\s\S]*?)<\/option>/gi)].map((m) => ({ id: m[1], naam: plat(m[2]) }));
  return { titel, varianten };
}

async function maakIndex() {
  const urls = [];
  for (const s of SITEMAPS) {
    const xml = await haal(s);
    urls.push(...[...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => decodeer(m[1])).filter((u) => u.startsWith(SITE)));
  }
  const items = [];
  const rij = [...new Set(urls)];
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (rij.length) {
      const url = rij.shift();
      try {
        const p = leesPagina(await haal(url));
        if (p.titel) items.push({ url, ...p });
      } catch (e) {
        console.error(`Productpagina overgeslagen: ${e.message}`);
      }
    }
  }));
  if (items.length < 100) throw new Error(`Productindex onvolledig (${items.length})`);
  return { ts: new Date().toISOString(), items };
}

function productnaam(lead) {
  const m = String(lead.notitie || '').match(/^[ \t]*Produ[ck]t[ \t:]+(.{4,160})$/im);
  return decodeer(m ? m[1] : lead.onderwerp || '').trim();
}

// Bij omheiningen noemt het formulier de maat van de molen of overkapping, niet
// de naam van de omheining. Dan telt alleen de maat. Bij de Basic hoort een
// ring die iets groter is dan de molen.
const maatVan = (s) => { const m = String(s).match(/(\d+(?:[.,]\d+)?)\s*(?:meter|mtr|m\b)/i); return m ? Number(m[1].replace(',', '.')) : null; };
const BASIC_RING = { 15.2: 15.8, 18: 18.6 };
function variantOpMaat(item, rest) {
  if (!/omheining|zaun|umz(ä|ae)unung|fenc/i.test(item.titel)) return null;
  let maat = maatVan(rest);
  if (!maat) return null;
  if (/basic/i.test(item.titel)) maat = BASIC_RING[maat] || maat;
  const v = (item.varianten || []).filter((x) => maatVan(x.naam) === maat);
  const ring = v.filter((x) => !/planken|bretter|planks|boards|band|tape/i.test(x.naam));
  return ring.length === 1 ? ring[0] : null;
}

function zoekInIndex(items, naam) {
  const n = norm(naam);
  if (!n) return null;
  let beste = null;
  for (const it of items) {
    const t = norm(it.titel);
    if (!t || !(n === t || n.startsWith(`${t} `))) continue;
    const rest = n.slice(t.length).trim();
    const v = (it.varianten || []).find((x) => norm(x.naam) === rest) || variantOpMaat(it, naam.slice(naam.lastIndexOf(' - ') + 3));
    const score = t.length + (v ? 1000 : 0);
    if (!beste || score > beste.score) beste = { score, item: it, variant: v || null };
  }
  return beste;
}

// Tekst van de pagina zonder prijzen; de prijs gaat apart mee, alleen voor Frank.
function leesFeiten(html) {
  const vanaf = html.search(/<h1[\s>]/i);
  const schoon = html.slice(Math.max(0, vanaf))
    .replace(/<(script|style|svg|nav|footer|select)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|li|tr|h\d|dt|dd|td|th)>|<br\s*\/?>/gi, ' \n');
  const tekst = decodeer(schoon.replace(/<[^>]+>/g, ' ')).replace(/[ \t\u00a0]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
  const prijs = (tekst.slice(0, 2500).match(/(?:(?:vanaf|ab|from)\s*)?€\s*[\d.,]+(?:\s*(?:excl|zzgl|exkl)\S*\s*\S+)?/i) || [''])[0].replace(/\s+/g, ' ').trim();
  return { tekst: tekst.replace(/(?:(?:vanaf|ab|from)\s*)?€\s*[\d.,]+[^\n]*/gi, '').slice(0, 9000), prijs };
}

async function zoekProduct(lead, index) {
  const naam = productnaam(lead);
  const r = zoekInIndex(index.items || [], naam);
  if (!r) return null;
  const url = r.item.url + (r.variant ? `?variant=${r.variant.id}` : '');
  const f = leesFeiten(await haal(url));
  return { titel: r.item.titel, variant: r.variant ? r.variant.naam : '', url, prijs: r.variant ? f.prijs : '', tekst: f.tekst };
}

module.exports = { WEEK, maakIndex, zoekProduct, zoekInIndex, leesPagina, leesFeiten, productnaam };
