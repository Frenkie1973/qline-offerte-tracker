// Vervolgantwoorden: één concept per ontvangen klantbericht.
//
// Per lead staat alles in het veld `vervolgen`: { <sleutel van het bericht>: {
//   type        'reactie' (klant schreef) of 'opvolging' (Frank volgt zelf op)
//   status      concept | geopend | akkoord | controleren | verstuurd |
//               beantwoord (buiten de tracker) | vervallen (nieuwer bericht)
//   bronId      internetMessageId van het klantbericht
//   ontvangen, afzender, afzenderNaam, bericht
//   adressen    mogelijke ontvangers; `aan` is leeg als Frank moet kiezen
//   onderwerp, tekst, versies, gecontroleerd, fout, ts
//   akkoordAan, akkoordVan, verstuurdOp, bevestigd, archief
// } }
// Zo blokkeert een verzonden antwoord alleen DAT bericht, niet de hele klant.
const crypto = require('crypto');

const OPEN = ['concept', 'geopend', 'akkoord', 'controleren'];

// Firebase-sleutels mogen geen . # $ / [ ] bevatten.
function sleutel(bronId) {
  return 'm' + crypto.createHash('sha1').update(String(bronId)).digest('hex').slice(0, 20);
}

// Welke versie van hetzelfde concept telt? Verstuurd gaat nooit terug naar
// concept, anders de nieuwste. Zelfde regel als vvKies() in index.html.
function kies(a, b) {
  if (!a || !b) return a || b;
  if ((a.status === 'verstuurd') !== (b.status === 'verstuurd')) return a.status === 'verstuurd' ? a : b;
  return String(b.ts || '') > String(a.ts || '') ? b : a;
}

function antwoordOnderwerp(onderwerp, product, webformulier) {
  if (webformulier) return `Q-Line: ${product || 'uw aanvraag'}`;
  const kaal = String(onderwerp || product || 'uw bericht').replace(/^\s*(?:(?:re|aw|antw|sv|vs|fw|fwd|wg|doorst)\s*:\s*)+/i, '').trim();
  return `Re: ${kaal || product || 'uw bericht'}`;
}

// Alleen wat de klant nu schreef, zonder de geciteerde oude mail eronder.
function nieuweTekst(tekst) {
  const regels = String(tekst || '').split('\n');
  const i = regels.findIndex((r, n) => n > 0 && (
    /^\s*(?:van|von|from|de|da|od|fra)\s*:\s*\S/i.test(r)
    || /@q-line\.com/i.test(r)
    || /^\s*(?:-{3,}|_{5,})/.test(r)
    || /^\s*>/.test(r)));
  const kort = (i > 0 ? regels.slice(0, i) : regels).join('\n').trim();
  return (kort || String(tekst || '').trim()).slice(0, 3000);
}

module.exports = { OPEN, sleutel, kies, antwoordOnderwerp, nieuweTekst };
