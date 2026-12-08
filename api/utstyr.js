// Utstyr til lagene – Andebu Fotball.
// Lagres i Upstash Redis (samme database som banekalenderen).
// Innlogging: UTSTYR_PASSORD (utstyrsleder) eller ADMIN_PASSORD (styret) i Vercel.
// E-post: RESEND_API_KEY i Vercel sender varsel til UTSTYR_EPOST (standard utstyr@andebufotball.no).
//
// GET  /api/utstyr               -> utstyr (med antall på lager)
// POST /api/utstyr {handling:...}
//   Alle:      'lan' (bestilling til lag)
//   Innlogget: 'sjekk', 'admin', 'lagre-ting', 'slett-ting', 'lan-status'

const DB_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const DB_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const EPOST_TIL = process.env.UTSTYR_EPOST || 'utstyr@andebufotball.no';
const K = { ting: 'utstyr:ting', lan: 'utstyr:lan', logg: 'utstyr:logg', kontakt: 'utstyr:kontakt' };

async function db(kommando) {
  if (!DB_URL || !DB_TOKEN) throw new Error('Databasen er ikke koblet til ennå (Vercel → Storage).');
  const r = await fetch(DB_URL, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + DB_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(kommando),
  });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}
const hent = async (k, tom = []) => { try { const v = await db(['GET', k]); return v ? JSON.parse(v) : tom; } catch { return tom; } };
const lagre = (k, v) => db(['SET', k, JSON.stringify(v)]);

// Standardutstyr som legges inn første gang (antall settes av utstyrsleder)
const STANDARD_TING = [
  { id: 'baller3', navn: 'Fotballer str. 3', antall: 0, ikon: '⚽', bilde: 'ball', info: 'For de yngste, 5–7 år', valg: '', flervalg: '', guide: '' },
  { id: 'baller4lett', navn: 'Fotballer str. 4 lettball', antall: 0, ikon: '⚽', bilde: 'ball', info: '7–9 år · vekt 290–320 g', valg: '', flervalg: '', guide: '' },
  { id: 'baller4', navn: 'Fotballer str. 4', antall: 0, ikon: '⚽', bilde: 'ball', info: '10–14 år · vekt 350–390 g', valg: '', flervalg: '', guide: '' },
  { id: 'baller5', navn: 'Fotballer str. 5', antall: 0, ikon: '⚽', bilde: 'ball', info: 'Fra 15 år og oppover', valg: '', flervalg: '', guide: '' },
  { id: 'vester', navn: 'Vester (sett à 10)', antall: 0, ikon: '🦺', bilde: 'vester', info: 'Flere farger', valg: '', flervalg: '', guide: '' },
  { id: 'forstehjelp', navn: 'Førstehjelpsutstyr', antall: 0, ikon: '🩹', bilde: 'forstehjelp', info: 'Kryss av for det laget trenger', valg: '', flervalg: 'Førstehjelpsskrin,Plaster,Ispose,Isspray,Bandasje,Teip', guide: '' },
  { id: 'keeperhansker', navn: 'Keeperhansker', antall: 0, ikon: '🧤', bilde: 'hansker', info: 'Velg størrelse når du bestiller', valg: '4,5,6,7,8,9,10,11', flervalg: '', guide: 'Str. 4: ca. 5–7 år\nStr. 5: ca. 7–9 år\nStr. 6: ca. 9–11 år\nStr. 7: ca. 10–13 år\nStr. 8–11: ungdom og voksen' },
  { id: 'kjegler', navn: 'Høye kjegler', antall: 0, ikon: '🔺', bilde: 'kjegle', info: '', valg: '', flervalg: '', guide: '' },
  { id: 'markorer', navn: 'Markører (kinahatter)', antall: 0, ikon: '🔺', bilde: 'markor', info: '', valg: '', flervalg: '', guide: '' },
  { id: 'flatemarkorer', navn: 'Flate markører', antall: 0, ikon: '🔺', bilde: 'flat', info: 'Flate gulvmarkører i flere farger', valg: '', flervalg: '', guide: '' }
];
async function hentTing() {
  const raa = await db(['GET', K.ting]);
  if (raa == null) { await db(['SET', K.ting, JSON.stringify(STANDARD_TING)]); return STANDARD_TING.slice(); }
  let liste; try { liste = JSON.parse(raa); } catch { return []; }
  // Engangsoppdatering: «Førstehjelpsskrin» → «Førstehjelpsutstyr» med skrinet som eget valg (antall beholdes)
  const f = liste.find(x => x.id === 'forstehjelp' && x.navn === 'Førstehjelpsskrin');
  if (f) {
    f.navn = 'Førstehjelpsutstyr';
    const valg = String(f.flervalg || '').split(',').map(v => v.trim()).filter(Boolean);
    if (!valg.includes('Førstehjelpsskrin')) valg.unshift('Førstehjelpsskrin');
    f.flervalg = valg.join(',');
    await db(['SET', K.ting, JSON.stringify(liste)]);
  }
  return liste;
}

const tekst = (v, max) => String(v ?? '').replace(/[<>]/g, '').trim().slice(0, max);
const nyId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const idag = () => new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Oslo' })).toISOString().slice(0, 10);
const dato = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? String(v) : null;
const norskDato = d => d ? d.split('-').reverse().join('.') : '';

// ---------- E-post (Resend) ----------
async function sendEpost(emne, linjer, svarTil) {
  const tekst = linjer.filter(Boolean).join('\n') + '\n\nBehandle saken: logg inn i utstyrsappen (🔒 nederst på siden).';
  // 1) Via hjemmesiden (WordPress-utvidelsen «Andebu Varsel»)
  if (process.env.WP_VARSEL_URL && process.env.WP_VARSEL_NOKKEL) {
    try {
      const r = await fetch(process.env.WP_VARSEL_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Andebu-Nokkel': process.env.WP_VARSEL_NOKKEL },
        body: JSON.stringify({ emne, tekst, svarTil: svarTil || '' }),
      });
      if (r.ok) return true;
    } catch {}
  }
  // 2) Alternativt via Resend
  const nokkel = process.env.RESEND_API_KEY;
  if (!nokkel) return false;
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + nokkel, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: process.env.EPOST_FRA || 'Andebu Fotball Utstyr <onboarding@resend.dev>',
        to: [EPOST_TIL], subject: emne, text: tekst,
        ...(svarTil && /@/.test(svarTil) ? { reply_to: svarTil } : {}),
      }),
    });
    return r.ok;
  } catch { return false; }
}

// ---------- Brems mot misbruk ----------
const teller = new Map();
function forMange(ip, hva, maks, minutter) {
  const n = Date.now(), key = ip + hva;
  const liste = (teller.get(key) || []).filter(t => n - t < minutter * 60000);
  if (liste.length >= maks) return true;
  liste.push(n); teller.set(key, liste);
  return false;
}

function offentligTing(ting, lan) {
  const d = idag();
  return ting.map(t => {
    const mine = lan.filter(l => l.tingId === t.id && l.status === 'godkjent' && (!l.til || l.til >= d));
    const ute = mine.filter(l => l.fra <= d).reduce((s, l) => s + l.antall, 0);
    return { ...t, ledig: Math.max(0, t.antall - ute),
      reservert: mine.map(l => ({ fra: l.fra, til: l.til, antall: l.antall })).sort((a, b) => a.fra.localeCompare(b.fra)) };
  });
}
async function loggfor(liste) {
  const logg = await hent(K.logg);
  liste.forEach(x => logg.unshift({ tid: new Date().toISOString(), ...x }));
  await lagre(K.logg, logg.slice(0, 400));
}
module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method === 'GET') {
      const [ting, lan, kontakt] = await Promise.all([hentTing(), hent(K.lan), hent(K.kontakt, {})]);
      return res.status(200).json({ ok: true, ting: offentligTing(ting, lan), kontakt });
    }
    if (req.method !== 'POST') return res.status(405).json({ ok: false, melding: 'Ikke tillatt.' });

    const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0] || 'ukjent';
    if (b.nettsted) return res.status(200).json({ ok: true }); // felle for spam-roboter

    // ---------- For alle ----------
    if (b.handling === 'lan') {
      if (forMange(ip, 'lan', 8, 60)) throw new Error('For mange bestillinger. Prøv igjen senere.');
      let t;
      if (b.tingId === 'annet') {
        const hva = tekst(b.hva, 80);
        if (!hva) throw new Error('Skriv hva laget trenger.');
        t = { id: 'annet', navn: 'Annet: ' + hva };
      } else t = (await hentTing()).find(x => x.id === b.tingId);
      if (!t) throw new Error('Fant ikke utstyret.');
      const valg = tekst(b.valg, 20);
      if (t.valg && !valg) throw new Error('Velg størrelse.');
      const lovlige = String(t.flervalg || '').split(',').map(x => x.trim()).filter(Boolean);
      const kryss = (Array.isArray(b.kryss) ? b.kryss : []).map(x => tekst(x, 40)).filter(x => lovlige.includes(x));
      const tillegg = (valg ? ` (str. ${valg})` : '') + (kryss.length ? ` – ${kryss.join(', ')}` : '');
      const fra = dato(b.fra), til = b.til ? dato(b.til) : '';
      if (!fra || til === null || (til && til < fra)) throw new Error('Sjekk datoene.');
      if (fra < idag()) throw new Error('Fra-dato kan ikke være tilbake i tid.');
      const navn = tekst(b.navn, 80), tlf = tekst(b.tlf, 20);
      if (!navn || !tlf || !tekst(b.lag, 80)) throw new Error('Skriv lag, navn og telefonnummer.');
      const l = { id: nyId(), tingId: t.id, tingNavn: t.navn + tillegg, navn, tlf, epost: tekst(b.epost, 100), lag: tekst(b.lag, 80), fra, til,
        antall: Math.max(1, Math.min(15, parseInt(b.antall, 10) || 1)), melding: tekst(b.melding, 300), status: 'ny', opprettet: new Date().toISOString() };
      const lan = await hent(K.lan); lan.push(l); await lagre(K.lan, lan.slice(-500));
      await sendEpost(`Utstyrsbestilling: ${l.antall} × ${l.tingNavn} til ${l.lag}`, [
        `${l.navn} bestiller ${l.antall} × ${l.tingNavn} til ${l.lag}.`, '',
        `Trenger det fra: ${norskDato(fra)}`, til ? `Leveres tilbake: ${norskDato(til)}` : 'Leveres tilbake: hele sesongen', l.lag && `Lag: ${l.lag}`, `Telefon: ${tlf}`, l.epost && `E-post: ${l.epost}`,
        l.melding && `\nMelding: ${l.melding}`], l.epost);
      return res.status(200).json({ ok: true });
    }

    // ---------- Innlogget (utstyrsleder eller styret) ----------
    const gyldige = [process.env.UTSTYR_PASSORD, process.env.ADMIN_PASSORD].filter(Boolean);
    if (!gyldige.length) throw new Error('Passord er ikke satt opp i Vercel (UTSTYR_PASSORD eller ADMIN_PASSORD).');
    if (!gyldige.includes(b.passord)) {
      if (forMange(ip, 'pw', 10, 10)) return res.status(429).json({ ok: false, melding: 'For mange forsøk. Vent 10 minutter.' });
      return res.status(401).json({ ok: false, melding: 'Feil passord.' });
    }
    if (b.handling === 'sjekk') return res.status(200).json({ ok: true });

    if (b.handling === 'lagre-ting') {
      const t = b.ting || {};
      const ny = { id: tekst(t.id, 40) || nyId(), navn: tekst(t.navn, 60), antall: Math.max(0, Math.min(9999, parseInt(t.antall, 10) || 0)),
        ikon: tekst(t.ikon, 4) || '⚽', bilde: ['ball', 'vester', 'kjegle', 'markor', 'flat', 'hansker', 'forstehjelp', 'troye'].includes(t.bilde) ? t.bilde : '', info: tekst(t.info, 300),
        valg: tekst(t.valg, 120), flervalg: tekst(t.flervalg, 300), guide: tekst(t.guide, 600) };
      if (!ny.navn) throw new Error('Skriv navn på utstyret.');
      const liste = (await hentTing()).filter(x => x.id !== ny.id); liste.push(ny);
      liste.sort((a, c) => a.navn.localeCompare(c.navn, 'no'));
      await lagre(K.ting, liste);
    } else if (b.handling === 'ting-antall') {
      const liste = await hentTing();
      const t = liste.find(x => x.id === b.id);
      if (!t) throw new Error('Fant ikke utstyret.');
      const ny = Math.max(0, Math.min(9999, parseInt(b.antall, 10) || 0));
      await loggfor([{ hva: `Antall ${t.navn}: ${t.antall} → ${ny}`, hvem: 'Utstyrsleder', lag: '' }]);
      t.antall = ny; await lagre(K.ting, liste);
    } else if (b.handling === 'lagre-kontakt') {
      await lagre(K.kontakt, { navn: tekst(b.kontakt?.navn, 80), tlf: tekst(b.kontakt?.tlf, 20) });
    } else if (b.handling === 'slett-ting') {
      await lagre(K.ting, (await hentTing()).filter(x => x.id !== b.id));
    } else if (b.handling === 'tom-logg') {
      await lagre(K.logg, []);
    } else if (b.handling === 'slett-lan') {
      const ider = new Set((Array.isArray(b.ider) ? b.ider : [b.id]).map(String));
      await lagre(K.lan, (await hent(K.lan)).filter(x => !ider.has(x.id)));
    } else if (b.handling === 'lan-status') {
      const lan = await hent(K.lan);
      const l = lan.find(x => x.id === b.id);
      if (!l) throw new Error('Fant ikke forespørselen.');
      if (!['godkjent', 'avvist', 'levert', 'ny'].includes(b.status)) throw new Error('Ugyldig status.');
      l.status = b.status; l.endret = new Date().toISOString();
      await lagre(K.lan, lan);
      if (b.status === 'godkjent' || b.status === 'levert')
        await loggfor([{ hva: b.status === 'godkjent' ? `Utlevert: ${l.antall} × ${l.tingNavn}` : `Levert tilbake: ${l.antall} × ${l.tingNavn}`, hvem: l.navn, lag: l.lag }]);
    } else if (b.handling !== 'admin') {
      return res.status(400).json({ ok: false, melding: 'Ukjent handling.' });
    }

    const [ting, lan, logg, kontakt] = await Promise.all([hentTing(), hent(K.lan), hent(K.logg), hent(K.kontakt, {})]);
    return res.status(200).json({ ok: true, ting: offentligTing(ting, lan), kontakt, lan: lan.slice().reverse(),
      logg: logg.slice(0, 100), epost: !!(process.env.RESEND_API_KEY || (process.env.WP_VARSEL_URL && process.env.WP_VARSEL_NOKKEL)) });
  } catch (e) {
    return res.status(400).json({ ok: false, melding: String(e.message || e) });
  }
};
