# Utstyr og kamptrøyer – Andebu Fotball

To faner: «Utstyr til lagene» og «Kamptrøyer».
- Alle kan bestille utstyr og sende inn kamptrøye-saker.
- Utstyrsleder/styret logger inn (🔒 nederst) og godkjenner, justerer lager og endrer utstyr.

## Filer
- index.html – selve appen
- api/utstyr.js – utstyr til lagene (bestillinger, utstyrsliste)
- api/troyer.js – kamptrøyer (saker, trøyer ute, draktlager)

## Innstillinger i Vercel (Settings → Environments → Production)
- ADMIN_PASSORD – samme passord som banekalenderen (påkrevd)
- UTSTYR_PASSORD – eget passord for utstyrsansvarlig (valgfritt)
- RESEND_API_KEY – for e-post til utstyr@andebufotball.no (valgfritt)
- Database: koble til Upstash-databasen «banekalender» med prefiks KV

## På hjemmesiden (HTML-modul i Beaver Builder)
<iframe src="https://DIN-ADRESSE.vercel.app/" style="width:100%;height:1500px;border:0" loading="lazy" title="Utstyr og kamptrøyer – Andebu Fotball"></iframe>
Åpne rett på kamptrøyer: legg til ?fane=troyer bak adressen.
