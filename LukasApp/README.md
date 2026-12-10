# Samvo

Det digitala huvudkontoret för UF-företag. Det är en webbapp som samlar företagets ekonomi, lager, team, kalender och uppgifter på ett ställe. Varje medlem har ett eget konto och egna behörigheter.

## Starta

Kräver Node.js 22.13 eller nyare (datorn har Node 24). Inga paket behöver installeras.

```
cd C:\Users\lukas\LukasApp
npm start
```

Öppna sedan http://localhost:3000 i webbläsaren.

- `npm run dev` startar om servern automatiskt när du ändrar en fil.
- Databasen sparas i `data/postly.db`. Ta bort mappen `data` om du vill börja om från noll.
- Du kan byta port med miljövariabeln `PORT`.

## Det här finns i version 0.1 (etapp 1–3)

| Del | Innehåll |
| --- | --- |
| Konton | Skapa företag (du blir VD), gå med med inbjudningskod, VD godkänner, inloggning med e-post och lösenord |
| Roller | Sju standardroller som går att ändra. Man kan skapa egna roller och ge en person flera roller |
| Behörigheter | 14 behörigheter. VD kan tillåta eller neka varje behörighet per person, och det går före rollerna |
| Översikt | Kassa, lagersaldo, medlemmar, uppgifter kvar, kommande möten och senaste aktivitet. Allt visas efter behörighet |
| Ekonomi | Kassa, inkomster, utgifter, vinst/förlust, kategorier, transaktionsregister med vem/när, avstämning av kassan |
| Produkter | Produktsidor, lager, inleverans/justering, försäljning som minskar lagret och kan bokas som inkomst, bästsäljare, varning vid lågt lager |
| Kalender | Månadsvy, möten med plats, tid, agenda, deltagare och anteckningar, uppgifter kopplade till möten |
| Uppgifter | Ansvarig, avdelning, deadline, prioritet, status (Ej påbörjad, Pågående, Klar), filter |
| Logg och notiser | Aktivitetslogg med tidigare värden, notiser för nya uppgifter, möten, medlemmar, utgifter, lågt lager och deadlines |
| Säkerhet | Lösenord hashas med scrypt, sessionscookie som är HttpOnly och SameSite=Strict, alla behörigheter kontrolleras på servern, begränsning av inloggningsförsök |

## Regler som systemet följer

- Varje företag är helt separat. All data hämtas alltid med företagets id från sessionen, aldrig från det som webbläsaren skickar.
- Inbjudningskoden ensam ger ingen åtkomst. VD (eller den som har behörigheten `members.manage`) måste godkänna.
- Den som inte är VD kan bara dela ut roller och behörigheter som hen själv har. Hen kan inte heller ändra sina egna.
- VD kan inte tas bort. VD-rollen överlåts under Inställningar med lösenordet som bekräftelse.
- Glömt lösenord: VD skapar en engångskod under Team (gäller i 24 h). Medlemmen använder den på inloggningssidan.

## Filer

```
server.js              Webbservern (statiska filer + /api)
src/db.js              Databasschema (SQLite, inbyggd i Node)
src/auth.js            Lösenord och sessioner
src/permissions.js     Behörigheter, standardroller, kategorier
src/api.js             Alla API-anrop med behörighetskontroll
public/index.html      Startsidan
public/konto.html      Logga in, skapa företag, gå med, återställ lösenord
public/app.html        Arbetsytan
public/js/app.js       Arbetsytans sidor
public/js/konto.js     Kontosidans logik
public/css/styles.css  All design
```

## Nästa steg (etapp 4–5)

- Gruppchatt och privata meddelanden.
- Dokumentbank med mappar och behörigheter per mapp.
- Återställning av lösenord via e-post. Det kräver en e-posttjänst när sidan ligger på nätet.
- Publicering på nätet. Då ska `COOKIE_SECURE=1` sättas och sidan köras bakom HTTPS.
- Testning med riktiga UF-företag.

Fältet `kind` på företag är redan förberett, så att vanliga småföretag kan läggas till senare.

## Nytt i etapp 4 (2026-12-10)

- **Meddelanden:** gruppchatt och privata meddelanden, med bilder och filer.
- **Dokument:** mappar med behörighet per mapp. Filer sparas i `data/uploads`.
- **Kvitton:** fota eller bifoga kvitton till inkomster och utgifter.
- **Budget mot utfall**, export till Excel (CSV) och en ekonomirapport som sparas som PDF (`/ekonomirapport.html`).
- **Mobilapp (PWA):** `manifest.webmanifest` och `sw.js`. Installera via Inställningar eller webbläsarens meny. Det kräver HTTPS när sidan ligger på nätet.
- **Mörkt läge, ljud och notiser på enheten** under Inställningar.
- **Villkor och integritetspolicy:** `/villkor.html` (texten finns i `public/legal/avtal.html`). VD måste skrolla igenom texten och godkänna den när ett företag skapas.
- **GDPR:** ladda ner sina uppgifter och radera sitt konto under Inställningar. Raderade konton anonymiseras.
- **Aktiva inloggningar** och "Logga ut på alla andra enheter".
- **Admin:** `/admin.html`. Gör ett konto till admin med `node scripts/skapa-admin.js <e-post> <lösenord>`.
- **Behörigheter:** alla medlemmar ser ekonomin och produkterna och kan registrera försäljning. Vice VD har samma behörigheter som VD, utom att överlåta VD-rollen.
