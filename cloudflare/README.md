# NOSIA – Cloudflare Worker

Тази папка съдържа кода, резервните версии и инструкциите за облачния AI генератор на NOSIA.

## Къде се намира кодът в Cloudflare

1. Отвори [Cloudflare Dashboard](https://dash.cloudflare.com/) и влез в акаунта си.
2. От лявото меню избери **Workers & Pages**.
3. Намери Worker-а за NOSIA AI и го отвори.
4. Отвори **Edit code**, за да видиш JavaScript кода.
5. За настройките отвори **Settings**. Там са Bindings, Variables и Secrets.

Имената на бутоните може да се променят с времето. Публичният адрес на Worker-а се вижда в **Overview → Domains & Routes**.

## Версии в GitHub

- `versions/v0.1.0/worker.js` – първото работещо копие, преди разширенията.
- `versions/v0.2.0/worker.js` – новата версия с резолюция, Seed, до 4 референции, файлови имена и квоти.
- `worker.js` – копие на текущата версия за лесно намиране и бъдеща работа.
- `wrangler.example.toml` – примерна конфигурация за Wrangler и Durable Object.

## Cloudflare Worker v0.2.0

### Функции
- FLUX.2 Klein 4B чрез Workers AI binding `AI`.
- Автоматичен формат: квадрат по подразбиране; при референция избира портрет/пейзаж според първата снимка.
- Изходни размери: 1024×1024, 768×1024 или 1024×768.
- По желание може да се подаде Seed; ако липсва, Worker създава случаен Seed и го връща в `X-Nosia-Seed`.
- До четири референтни изображения.
- Проверка на PNG/JPEG/WebP, размера на файла и размерите на референцията.
- Резултатът се връща като PNG с уникално име и `Content-Disposition`.
- `GET /health` – проверка на услугата.
- `GET /admin/stats` – статистика, защитена с `ADMIN_SECRET`.
- Durable Object брояч: 50 генерации общо и 5 на потребител за UTC ден по подразбиране.
- Неуспешна генерация освобождава предварително резервираното място и се записва като грешка.

### Ограничения на референциите
Cloudflare посочва, че FLUX.2 Klein 4B приема до 4 референтни изображения и всяко трябва да е по-малко от 512×512 пиксела. Worker проверява това преди заявката към модела.

### API за NOSIA backend
Изпращай `multipart/form-data` към Worker-а с:
- `prompt` – задължително.
- `image0` ... `image3` – незадължителни референции. Приема се и старото име `image` за първата референция.
- `aspectRatio` – незадължително: `auto`, `square`, `portrait`, `landscape`.
- `seed` – незадължително цяло число.
- `userId` – идентификатор от удостоверения NOSIA backend. Не го приемай директно от браузъра на крайния потребител.

Изпрати споделената тайна като HTTP header `Authorization: Bearer <TEST_SECRET>`. Не я включвай в клиентския код на NOSIA.

Успешният отговор е PNG. Полезни response headers:
- `X-Nosia-Filename`
- `X-Nosia-Seed`
- `X-Nosia-Width`
- `X-Nosia-Height`
- `X-Nosia-Request-Id`

### Предпазен лимит за дневните Neurons

Worker спира новите генерации при 80% от дневния Neurons бюджет по подразбиране:
- Дневен бюджет: 10 000 Neurons (DAILY_NEURON_LIMIT).
- Праг за спиране: 80% = 8 000 Neurons (NEURON_STOP_PERCENT).
- Остават 2 000 Neurons резерв до обявения дневен бюджет.

Проверката се изпълнява в Worker преди заявката към Workers AI, а не само в браузъра. При достигнат праг Worker връща HTTP 429 с код DAILY_NEURON_SAFETY_LIMIT. Генерирането се възобновява след смяната на UTC деня.

**Важно:** Cloudflare Analytics е отчетен източник със забавяне/семплиране, не синхронен брояч на всяка заявка. Прагът от 80% оставя резерв, но не е математическа гаранция, че реалното потребление никога няма да надхвърли 10 000. При недостъпна или непълна Analytics справка Worker работи fail-closed и не стартира генерация (HTTP 503), за да не харчи без проверка. Няколко паралелни заявки или забавен отчет все пак могат да доведат до надхвърляне на прага.

Стойностите се настройват в wrangler.toml чрез DAILY_NEURON_LIMIT и NEURON_STOP_PERCENT. Отговорът на GET /admin/stats показва stopAtNeurons, remainingBeforeStop и stopReached.

### Лимити и статистика
По подразбиране:
- Общ дневен лимит: 50.
- Лимит на потребител: 5.
- Денят се сменя по UTC.

Стойностите могат да се променят чрез Worker variables:
- `DAILY_GENERATION_LIMIT`
- `USER_DAILY_GENERATION_LIMIT`
- `MAX_IMAGE_BYTES`

Статистика: `GET /admin/stats` с `Authorization: Bearer <ADMIN_SECRET>`. Показват се броят генерации, потребителските броячи, грешките и последните заявки. Workers AI не връща в този отговор точния разход на Neurons за отделната генерация; за реалното потребление използвай Workers AI → Usage в Cloudflare Dashboard. Не приемай броя генерации като точен Neurons отчет.

### Важно за първоначалното внедряване на v0.2.0
Тази версия използва Durable Object `UsageLimiter` за точни, атомарни дневни лимити. Worker кодът е записан в `worker.js` и в архив `versions/v0.2.0/worker.js`. Само качването на JavaScript кода не е достатъчно – трябва да се създаде binding и namespace с миграцията.

1. Запази името на съществуващия Worker от Cloudflare Dashboard.
2. Копирай `wrangler.example.toml` като `wrangler.toml` и замени `REPLACE_WITH_EXISTING_WORKER_NAME` с точното име.
3. Инсталирай Wrangler и влез в Cloudflare от терминала: `npx wrangler login`.
4. От директорията на проекта изпълни `npx wrangler deploy`. Това създава Durable Object namespace и binding според конфигурацията.
5. Задай тайните отделно:
   - `npx wrangler secret put TEST_SECRET`
   - `npx wrangler secret put ADMIN_SECRET`
6. Провери `/health`, после тествай генерация и `/admin/stats`.

Ако предпочиташ Dashboard-only редакция, не публикувай v0.2.0 преди да конфигурираш Durable Object binding и миграцията. v0.1.0 остава резервният работещ вариант.

## Сигурност
- Никога не commit-вай стойностите на `TEST_SECRET`, `ADMIN_SECRET`, API токени или други тайни.
- Не излагай `TEST_SECRET` в браузърния код на NOSIA. Само защитения backend трябва да го изпраща.
- `userId` трябва да идва от удостоверения backend, не от потребителския браузър.
- Лимитите в Worker-ът са базови защити; администраторският интерфейс за промяната им ще се добави по-късно.


## v0.2.1 — Cloudflare Analytics

Existing Worker: `nosia-ai-test-1141`, https://nosia-ai-test-1141.dbzahariev.workers.dev/

Keep the existing local wrangler.toml and SQLite migration v1. From the cloudflare directory:
```powershell
git fetch origin
git switch cloudflare-v0.2.1
npx wrangler secret put CF_ANALYTICS_TOKEN
npx wrangler secret put CF_ACCOUNT_ID
npx wrangler deploy --dry-run
npx wrangler deploy
```
Enter the read-only Account Analytics token and the 32-character account ID interactively. Never commit credentials. Renew the token before its expiration (90 days for the current test token). Existing TEST_SECRET and ADMIN_SECRET remain required.

GET /admin/stats with the existing ADMIN_SECRET bearer authorization returns the original counters plus a cloudflare object. It queries aiInferenceAdaptiveGroups for the current UTC day across models. The 10000 Neuron free daily allowance is assumed; remainingNeurons is derived from reported usage, which can be sampled or delayed. Unavailable analytics returns null usage, not zero. This is informational only and does not enforce a Neuron-based generation cutoff. No additional Durable Object migration is needed. Runtime deployment and verification are still required.


## v0.2.4 - Persistent DEV and PROD limits

The DEV administration panel is available with `npm start` on localhost only.
Production builds disable it through Angular `isDevMode()`. It shows both
`test_user_dev` and `test_user_prod`: applied limits, used and remaining daily
counts, the UTC date, and global usage. Refresh obtains current counters.

Each limit is an integer from 0 to DAILY_GENERATION_LIMIT (currently 50).
Zero pauses that profile. Saving both values is atomic; existing usage is
preserved, and changes apply to the next reservation. A revision prevents stale
tabs from overwriting newer edits. Lowering a limit below usage blocks further
reservations; increasing it permits more, subject to the global and Neuron caps.
Counters reset each UTC day; limits persist across days and restarts.
DEV usage includes the legacy `test-user` daily counter from before the rename.
The two counters are summed when displaying usage and checking the DEV limit;
stored counts and the global total are not copied, reset, or increased.

Limits live under `test-user-limits` in the existing UsageLimiter Durable Object.
Default DEV is 10 and PROD is 5, matching the prior live setup. No new migration
is required. Old local `.nosia-local-admin.json` settings are no longer read.
The old per-request X-Nosia-Local-User-Limit override is no longer honored.

The proxy listens on 127.0.0.1:4201 only and validates Host, Origin (when sent),
and X-Nosia-Local: 1. GET/PUT /api/nosia/admin/limits forwards to the Worker's
protected GET/PUT /admin/limits. The browser never receives an admin credential.
Set NOSIA_ADMIN_SECRET in the ignored local .env, with the same value as the
Worker's new DEV_ADMIN_SECRET secret. Existing ADMIN_SECRET and TEST_SECRET
remain unchanged. Generation credentials cannot read or change limits.

Deploy worker.js v0.2.4, configure DEV_ADMIN_SECRET, and restart `npm run proxy`.
The local proxy identifies generation requests as test_user_dev. Requests
without an explicit identity default to test_user_prod. The public Angular
build still has generation disabled. Neither Origin nor Referer selects the
user identity. Both profiles share the global daily and Neuron budgets.

Worker validation: `node --test cloudflare/worker.test.mjs`.
