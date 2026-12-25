# 📊 Topflix Monitoring & Maintenance Guide

Tento dokument popisuje jak zajistit pravidelnou aktualizaci dat a monitorování systému.

## 🔄 Automatické aktualizace dat

### Cron worker `topflix-cron` (primární metoda)

**Konfigurace**: `wrangler-cron.toml`, kód `workers/cron.js`

**Čas spuštění**: úterý a pátek v 07:00 UTC (08:00 SEČ, 09:00 SELČ)

**Co dělá**:
1. Obnoví `/api/top10` a `/api/netflix-new`
2. Synchronizuje katalog Netflixu v ČR a doplní podrobnosti k přírůstkům
3. Dohledá Netflix ID pro přímé odkazy
4. Doplní české popisy titulů bez popisu na TMDB (strojový překlad, strop 2 USD za 30 dní)
5. Doplní historii Top 10

Kroky 2 až 5 potřebují secret `ADMIN_API_KEY` se **stejnou hodnotou jako Pages projekt**. Když kterákoli část selže, ostatní doběhnou a celý běh skončí jako neúspěšný (Cloudflare → Workers & Pages → `topflix-cron` → Settings → Trigger Events, podrobnosti v Logs). Cloudflare na to sám e-mailem neupozorní. Monitory níže zachytí zastaralou Top 10, novinky, katalog a newsletter. Selhání kroků 3 až 5 a doplnění podrobností je vidět **jen** v Cloudflare, proto běhy jednou týdně zkontrolujte.

Worker se nenasazuje mergem do `main`. Po změně `workers/cron.js`: `npm run deploy:cron`.

### Newsletter `topflix-newsletter-cron`

Úterý 15:00 UTC, konfigurace `workers/wrangler.toml`. Používá stejný `ADMIN_API_KEY`.

### Výměna `ADMIN_API_KEY`

Klíč musí být stejný na třech místech: Pages `topflix`, `topflix-cron` a `topflix-newsletter-cron`. Změna v Pages začne platit až po novém nasazení. Po výměně ověřte, že po nejbližším běhu má katalog v health checku nové datum.

### GitHub Actions (záloha, vypnutá)

`.github/workflows/daily-data-refresh.yml` obnovuje jen Top 10 a novinky, katalog ne. GitHub workflow vypnul kvůli neaktivitě repozitáře.

---

## 🚨 Monitoring & Alerting

### 1. UptimeRobot Setup

Doporučené monitory:

#### Monitor #1: Hlavní stránka
```
Name: Topflix - Web
URL: https://www.topflix.cz/
Type: HTTP(s)
Interval: 5 minutes
Alert: When down
```

#### Monitor #2: Health Check (Data)
```
Name: Topflix - Data Health
URL: https://www.topflix.cz/api/health?check=data
Type: HTTP(s) with Keyword
Keyword: "status": "healthy"
Interval: 10 minutes
Alert: When keyword missing (= degraded or unhealthy)
```

#### Monitor #3: Health Check (Newsletter)
```
Name: Topflix - Newsletter Health
URL: https://www.topflix.cz/api/health?check=newsletter
Type: HTTP(s) with Keyword
Keyword: "status": "healthy"
Interval: 30 minutes
Alert: When keyword missing
```

Pozor na dvě věci:
- V klíčovém slově je **mezera za dvojtečkou**, přesně jako v odpovědi. Bez ní monitor hlásí výpadek pořád.
- Nesledujte takto `/api/health` bez `?check=`. Odpověď obsahuje stav každé kontroly zvlášť, takže by `"status": "healthy"` našel i při výpadku jedné z nich. Stav `degraded` má navíc HTTP kód 200, kontrola samotného kódu ho nezachytí.

**Jak nastavit**:
1. Jdi na https://uptimerobot.com
2. Zaregistruj se (zdarma)
3. Add New Monitor
4. Vyplň data výše
5. Přidej svůj email do Alert Contacts

**Co monitoruje**:
- ✅ Web je dostupný
- ✅ Top 10 není starší než 16 dní, novinky a katalog (filmy i seriály zvlášť) než 5 dní
- ✅ Newsletter Topflixu odešel v posledních 8 dnech (jiné projekty na stejném účtu Resend se nepočítají)
- ✅ Databáze má min. 50 záznamů
- ✅ API endpoints fungují

---

### 2. Health Check Endpoint

**URL**: `https://www.topflix.cz/api/health`

**Query parametry**:
- `?check=system` - pouze systém (DB, KV, API)
- `?check=data` - pouze data collection
- `?check=newsletter` - pouze newsletter

**Status kódy**:
- `200` - healthy nebo degraded (varování)
- `503` - unhealthy (kritický problém)

**Example response**:
```json
{
  "status": "healthy",
  "checks": {
    "data_collection": {
      "status": "healthy",
      "total_records": 2413,
      "top10_week": "2026-12-20",
      "last_new_on_netflix": "2026-12-25",
      "last_catalog_sync": {
        "movie": "2026-12-25T11:43:17.701Z",
        "series": "2026-12-25T11:43:22.655Z"
      },
      "issues": []
    }
  }
}
```

**Kritéria degraded**:
- Top 10 starší než 16 dní, novinky nebo katalog starší než 5 dní
- Méně než 50 záznamů v databázi
- Newsletter Topflixu neodeslán >8 dní

---

## 🛠️ Manuální aktualizace

Pokud potřebuješ aktualizovat data ručně:

### Způsob 1: Přes browser/curl

```bash
# TOP10 data
curl "https://www.topflix.cz/api/top10" -H "Cache-Control: no-cache"

# Netflix New data
curl "https://www.topflix.cz/api/netflix-new" -H "Cache-Control: no-cache"
```

### Způsob 2: Katalog Netflixu

Potřebuje `ADMIN_API_KEY` v prostředí. Volejte opakovaně, dokud nevrátí `"done": true`, zvlášť pro `movie` a `series`. Druhý běh ve stejný den se přeskočí, vynutí ho `&restart=1` u prvního volání.

```bash
curl -X POST -H "Authorization: Bearer $ADMIN_API_KEY" \
  "https://www.topflix.cz/api/netflix-catalog-sync?type=movie&pages=40"

# Podrobnosti k přírůstkům, dokud "remaining" není 0
curl -X POST -H "Authorization: Bearer $ADMIN_API_KEY" \
  "https://www.topflix.cz/api/netflix-catalog-sync?action=enrich&limit=20"
```

### Způsob 3: Smazat cache a reload

```bash
# Smazat TOP10 cache
npx wrangler kv key delete "netflix_top10_movies_v5" \
  --namespace-id 1844bf2efc7d41b89ddb224d7eab20d4 --remote

npx wrangler kv key delete "netflix_top10_series_v5" \
  --namespace-id 1844bf2efc7d41b89ddb224d7eab20d4 --remote

# Potom načti nová data
curl "https://www.topflix.cz/api/top10"
```

---

### České popisy

```bash
# Ukázka 10 překladů bez uložení (platí se také a počítá do stropu)
curl -X POST -H "Authorization: Bearer $ADMIN_API_KEY" \
  "https://www.topflix.cz/api/descriptions-sync?limit=10&dry=1"

# Ostrá dávka, opakovat, dokud "remaining" není 0
curl -X POST -H "Authorization: Bearer $ADMIN_API_KEY" \
  "https://www.topflix.cz/api/descriptions-sync?limit=10"
```

---

## 📅 Maintenance Checklist

### Automaticky
- ✅ `topflix-cron` obnoví data v úterý a v pátek v 07:00 UTC
- ✅ UptimeRobot kontroluje health každých 10 minut

### Týdně (manuálně)
- [ ] Zkontroluj poslední běhy `topflix-cron` v Cloudflare (že neskončily chybou)
- [ ] Zkontroluj UptimeRobot dashboard (že není down)
- [ ] Zkontroluj health check: https://www.topflix.cz/api/health

### Měsíčně
- [ ] Zkontroluj růst databáze (`/api/stats`)
- [ ] Zkontroluj cache hit rate (Cloudflare Analytics)
- [ ] Review newsletter subscribers count

---

## 🐛 Troubleshooting

### Problém: Health check hlásí stará data

**Řešení**:
1. Přečti `issues` v https://www.topflix.cz/api/health, pojmenují konkrétní zdroj
2. Zkontroluj poslední běh `topflix-cron` v Cloudflare a jeho chybu
3. Chyba `401 Unauthorized` znamená, že má worker jiný `ADMIN_API_KEY` než Pages (viz Výměna klíče)
4. Po opravě doplň data ručně (viz Manuální aktualizace)

---

### Problém: UptimeRobot posílá false alerts

**Řešení**:
1. Zkontroluj že keyword match je správný, včetně mezery: `"status": "healthy"`
2. Zkontroluj že URL je správná
3. Změn interval na 15 minut místo 5 (méně false positives)

---

## 📞 Emergency Contacts

**Když všechno selže**:
1. Smaž kompletní KV cache:
   ```bash
   npx wrangler kv key list --namespace-id 1844bf2efc7d41b89ddb224d7eab20d4 --remote | \
     jq -r '.[].name' | xargs -I {} npx wrangler kv key delete {} \
     --namespace-id 1844bf2efc7d41b89ddb224d7eab20d4 --remote
   ```

2. Restart Cloudflare Pages deployment:
   - Jdi do Cloudflare Dashboard
   - Pages → topflix → Deployments
   - Retry latest deployment

3. Re-deploy from scratch:
   ```bash
   git push --force origin main
   ```

---

## 📈 Metrics to Watch

| Metrika | Threshold | Action |
|---------|-----------|--------|
| Data age | podle health checku | Alert + manual refresh |
| Database size | <50 records | Alert + investigate |
| API response time | >5s | Check Cloudflare logs |
| Cache hit rate | <80% | Review cache strategy |
| Health check uptime | <99% | Investigate issues |

---

## 🎯 Success Criteria

✅ **Data jsou čerstvá** (health check bez `issues`)
✅ **Žádné downtime** (99.9% uptime)
✅ **Automatické recovery** (cron worker + UptimeRobot)
✅ **Fast response** (<2s average)
✅ **Proactive alerts** (před critical failures)
