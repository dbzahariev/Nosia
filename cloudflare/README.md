# NOSIA AI — Cloudflare Worker v0.2.5

Текущият код е **Worker v0.2.5**, съвместно с **Angular v0.12.1** в бранч `feature/v.0.12.1`. Това е подготвена промяна за независим review, без deployment.

Подробните настройки, тестове и безопасният ръчен преход са в **[Identity & Rate Limiting v0.2.5](SECURITY-v0.2.5.md)**.

## Архитектура

- Моделът остава `@cf/black-forest-labs/flux-2-klein-4b`.
- Съществуващ Worker: `nosia-ai-test-1141`.
- Адрес: https://nosia-ai-test-1141.dbzahariev.workers.dev/
- `AI` — съществуващ Workers AI binding.
- `USAGE_LIMITER` / `UsageLimiter` — съществуващите дневни броячи и запазени DEV/PROD лимити. Namespace-ът и миграцията `v1` се запазват.
- `REQUEST_GATE` / `RequestGate` — нов, отделен Durable Object за строги краткосрочни ограничения и активни заявки; additive миграция `v2`.
- `EDGE_RATE_LIMITER` — предварителна, приблизителна Cloudflare защита. Строгите ограничения се изпълняват независимо в RequestGate.

## Удостоверяване

| Secret | Разрешение |
| --- | --- |
| `DEV_GENERATION_SECRET` | Генериране само като `test_user_dev` |
| `PROD_GENERATION_SECRET` | Генериране само като `test_user_prod` |
| `DEV_ADMIN_SECRET` | Съществуващото управление на лимити |
| `ADMIN_SECRET` | Съществуващата подробна статистика |

Защитените операции изискват `Authorization: Bearer <credential>` преди четене на тялото. Ключовете трябва да са различни. Клиентски `userId`, `X-Nosia-User-Id` и поле `secret` не променят профила и не дават удостоверяване. Старият `TEST_SECRET` не се приема от v0.2.5.

Локалното прокси използва `NOSIA_DEV_GENERATION_SECRET` и съществуващия `NOSIA_ADMIN_SECRET` от игнорирания `.env`. Не е нужен PROD ключ на локалната машина. Пример: `../local-proxy.env.example`.

Публичното генериране в Angular остава изключено. Тестовата Worker форма продължава да поддържа удостоверено генериране чрез header и изтегляне на PNG.

## API

| Метод и път | Предназначение |
| --- | --- |
| `GET /health` | Версия `0.2.5` и `managedTestLimits` |
| `GET /` | Тестова форма |
| `POST /` | Генериране с DEV или PROD credential |
| `GET/PUT /admin/limits` | Лимити и дневни броячи; изисква DEV_ADMIN_SECRET |
| `GET/DELETE /admin/slots` | ???????/????? ????????????? ?? ????????? ????????? ????????? ????; DEV_ADMIN_SECRET, ??? Angular ????????? |
| `GET /admin/stats` | Подробни броячи и Analytics; изисква ADMIN_SECRET |

Генерирането приема `multipart/form-data`: prompt до 5000 символа, до четири референции `image0` … `image3`, aspectRatio и незадължителен seed. Запазени са PNG/JPEG/WebP проверките, ограничението под 512 px на страна, изходните размери и PNG metadata headers.

Прилага се действителен лимит 24 MiB на тялото, включително без Content-Length, и абсолютен срок 20 секунди за качване. Административното тяло е до 1024 байта. Rate/concurrency ограниченията връщат 429 с Retry-After; голямо тяло — 413, бавно качване — 408.

## Дневни лимити и Neurons

Запазени са съществуващите данни и логика: начални лимити DEV 10, PROD 5, общ дневен лимит 50, атомарно запазване на настройките и броячите по UTC. Реалните запазени стойности имат предимство пред началните.

Старият брояч `test-user` продължава да участва в използваните DEV генерации, без копиране или двойно увеличаване на общия брояч. Не променяй namespace-а на UsageLimiter.

Neurons логиката е непроменена: Analytics проверка, праг 80% от 10 000 и отказ при недостъпна справка. Тя все още не е строг бюджет при забавени Analytics данни. Настоящият етап не отстранява този отделен риск.

## Проверки и бъдещо активиране

От корена: `npm.cmd test` и `npm.cmd run build`.

Локално bundling без публикуване, от cloudflare:

```powershell
npx.cmd wrangler deploy --dry-run --outdir .wrangler/security-review-bundle
```

**Не изпълнявай deployment или запис на Cloudflare secrets преди отделно одобрение.** Следвай [ръчния migration план](SECURITY-v0.2.5.md#safe-credential-transition-manual-after-approval), за да смениш координирано Worker credentials и локалното прокси, без нулиране на броячи или лимити.

## Файлове

- `worker.js` — генератор, административни API и съществуващ UsageLimiter.
- `security.mjs` — удостоверяване, ограничен входен поток и RequestGate.
- `worker.test.mjs`, `security.test.mjs` — автоматизирани тестове с фиктивен AI.
- `wrangler.toml`, `wrangler.example.toml` — текущи и примерни bindings/variables/migrations.
- `versions/` — исторически Worker копия; не описват текущото поведение.

?? IP ????????????? ?? Cloudflare, ????????????? ?? ???????? ? ??????????? ?????????????? ??? [????????????? ??????????](SECURITY-v0.2.5.md#manual-slot-recovery).
