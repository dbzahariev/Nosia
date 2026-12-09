# НосиЯ — общ Cloudflare Worker (NOS-37)

## Динамичен речник D1 — NOS-34 / цел v0.15.6

Динамичният речник се управлява в localhost → „Административен панел · DEV“ →
„Речник“. GitHub пази кода, схемата и началния seed, а D1 е източникът на текущите
записи. Вграденият JSON остава само fallback и начална база за празни D1 бази.
Не обновявай миграцията за ежедневни речникови редакции.

### Еднократна настройка от Артър (от C:\projects\Nosia)

Следните команди са инструкции и **не са изпълнявани** при разработката.
Използвай същия Cloudflare account като Worker `nosia`. При вече съществуващи бази
първо провери имената, ID и таблиците; не изтривай и не презаписвай данни.

1. В Cloudflare Dashboard → Storage & databases → D1 провери наличните бази и
   потреблението/лимитите на плана. Създай **две отделни** бази, с Wrangler:

   ```powershell
   npx wrangler d1 create nosia-dictionary-dev
   npx wrangler d1 create nosia-dictionary-prod
   ```

2. Запиши върнатите UUID в съответните `database_id` полета на
   `cloudflare/wrangler.toml`: `DICTIONARY_DEV` → `nosia-dictionary-dev`,
   `DICTIONARY_PROD` → `nosia-dictionary-prod`. Наличните `00000000-...0001/0002`
   са **заместители, не реални ID**. Двете стойности задължително са различни.
   Не сменяй AI/DO bindings и миграцията за NOS-37. Ако използваш примерната
   конфигурация, попълни и нея със същото съответствие.

3. Приложи началната миграция **отделно** върху всяка нова празна база:

   ```powershell
   npx wrangler d1 migrations list nosia-dictionary-dev --remote --config cloudflare/wrangler.toml
   npx wrangler d1 migrations apply nosia-dictionary-dev --remote --config cloudflare/wrangler.toml
   npx wrangler d1 migrations list nosia-dictionary-prod --remote --config cloudflare/wrangler.toml
   npx wrangler d1 migrations apply nosia-dictionary-prod --remote --config cloudflare/wrangler.toml
   ```

   `cloudflare/migrations/0001_dictionary.sql` създава `dictionary_state` с един
   запис (`id=1`, `revision=0`, JSON `payload`) и еднакъв начален одобрен речник
   в двете бази. Wrangler пази приложените миграции в `d1_migrations`.
   При конфликт със съществуваща таблица спри и съгласувай миграцията;
   не изпълнявай DROP/DELETE или повторно ръчно зареждане на seed-а.

4. Създай нов отделен случаен секретен ключ за речника. Той трябва да се
   различава от всички generation/admin ключове. Въведи го интерактивно:

   ```powershell
   npx wrangler secret put DICTIONARY_ADMIN_SECRET --config cloudflare/wrangler.toml
   ```

   В игнорирания локален `.env` добави
   `NOSIA_DICTIONARY_ADMIN_SECRET=<същата стойност>`. Не поставяй истинската
   стойност в командни аргументи, Jira, frontend, repository или логове.
   Артър рестартира локалното proxy след промяната на `.env`.
   Съществуващите ключове и лимити остават със същите стойности.

5. При следващата разрешена публикация провери в Worker `nosia` → Settings →
   Bindings: двата D1 binding-а сочат различните бази; съществуват `AI`,
   `REQUEST_GATE`, `USAGE_LIMITER`, `EDGE_RATE_LIMITER`, `ASSETS` и всички
   досегашни secrets. Общият entrypoint остава `cloudflare/main.js`.
   Еднократното внедряване на кода се изпълнява от Артър; последващите
   речникови редакции/публикувания не изискват build или deployment.

6. Провери началното състояние без извеждане на secrets:

   ```powershell
   npx wrangler d1 execute nosia-dictionary-dev --remote --config cloudflare/wrangler.toml --command "SELECT id, revision, json_array_length(payload) AS records FROM dictionary_state;"
   npx wrangler d1 execute nosia-dictionary-prod --remote --config cloudflare/wrangler.toml --command "SELECT id, revision, json_array_length(payload) AS records FROM dictionary_state;"
   ```

### Работа и QA

- Добави „дракон“ / `dragon`, идентификатор `dragon`, категория „Аксесоар / обект“,
  синоними BG `дракон`, `дракона` и EN `dragon`. Запази първо като чернова в DEV.
  Обновяването на страницата трябва да зареди същия D1 запис. Пробвай редакция,
  деактивация и възстановяване. Деактивацията отваря диалог за потвърден запис.
- Редакцията автоматично сваля одобрението. За публикуване отбележи
  „Одобрен за публикуване в PROD“, запази, натисни „Публикувай в PROD“,
  прегледай пълните стойности преди/след и потвърди. Пренасят се само одобрени
  записи и одобрени деактивации. Неодобреният DEV запис не заменя PROD запис.
- При конфликт на DEV/PROD ревизия няма презаписване. Затвори диалога,
  обнови и прегледай новото състояние. Публикуването проверява и двете ревизии;
  атомарният условен UPDATE в PROD пази паралелните публикации.
  Публикува се точно избраният DEV snapshot; по-късни DEV редакции остават за
  следваща публикация. Няма разпределена транзакция между двете бази.
- В D1 Console или чрез `d1 execute` провери конкретния запис:

  ```sql
  SELECT revision,
         json_extract(value, '$.lexeme.bg') AS bg,
         json_extract(value, '$.lexeme.en') AS en,
         json_extract(value, '$.active') AS active,
         json_extract(value, '$.approved') AS approved
  FROM dictionary_state, json_each(dictionary_state.payload)
  WHERE json_extract(value, '$.lexeme.id') = 'dragon';
  ```

- Провери два едновременни прозореца, дублиран ID/нормализиран синоним,
  невалиден HEX, родителска връзка и непълно одобряване на свързани записи.
  Невалидните данни не променят ревизията. Нов модификатор извън
  `bright/shorter/longer/flagBearer` не е граматическо разширение и се отхвърля.
- Публичните сайтове четат само PROD през `GET /api/nosia/dictionary`.
  Само този GET има CORS `*`, без cookies/credentials; административните
  маршрути нямат cross-origin достъп. DEV се чете през локалното защитено
  proxy → `/api/nosia/admin/dictionary/read`. Администрацията използва
  `/api/nosia/admin/dictionary`, `/preview`, `/publish`, отделен Bearer ключ
  и съществуващия request gate; секретът никога не се връща в браузъра.
- Всеки старт зарежда речника; бутон „Обнови речника“ го презарежда без deployment.
  HTTP кешът на PROD GET е до 60 секунди. Няма polling или заявки към AI/Neurons.
  Валидираният localStorage кеш е отделен за DEV/PROD и за новия D1 източник;
  старият GitHub кеш не се използва. При недостъпен Worker/D1 остава последният
  валиден локален snapshot или вграденият fallback с българско съобщение.
  Затова офлайн клиент може временно да използва по-стар речник.
- Провери „Добави дракон“ / `Add dragon` в редактора, прегледа и прилагането,
  както и BG/EN, възстановяване от албума и изпращането на EN към AI.
  Смяната на речника отхвърля неприетото предложение, без да променя prompt-а.

### Ограничения и бъдещи таблици

За тази задача речникът е един валидиран JSON snapshot, максимум 1000 записа
и 256 KiB за запис/административна заявка, с първичен ключ и една ревизия за
целия речник. Това позволява атомарна проверка на всички синоними/родители и
конфликти без междинно невалидно състояние. Предложенията на NOS-36 ще са в
отделни таблици; не са добавени събиране, статистика или нови облачни бази за тях.
Типичен DEV GET чете един ред; записът чете един ред и прави един условен UPDATE;
preview чете по един ред от двете бази, publish добавя един PROD UPDATE.
Public GET е защитен с edge limiter и има кратък браузърен HTTP кеш.
Следи D1 rows read/written, размерите и Worker requests/CPU в Dashboard;
реалното потребление и квотите на акаунта не са проверявани.

Тестовете за D1 използват SQLite в паметта (`node:sqlite`, Node 24 като CI) и
реалната миграция, с адаптер за D1 интерфейса. Те не доказват реалните Cloudflare
bindings, права или мрежова свързаност. Тестове, build и QA не са изпълнявани
при разработката. Артър изпълнява необходимите проверки.

Референции: [D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/),
[Wrangler D1 команди](https://developers.cloudflare.com/d1/cli-commands/),
[D1Result и meta.changes](https://developers.cloudflare.com/d1/worker-api/return-object/).

Основен Worker: `nosia`, https://nosia.dbzahariev.workers.dev/.
`main.js` обслужва Angular чрез ASSETS и делегира защитения API на `worker.js`.
Версиите остават непроменени. Старият `nosia-ai-test-1141` се запазва за rollback.

## Маршрути и зависимости

- `GET/HEAD /`, файлове и SPA маршрути → ASSETS, независимо от AI квотите.
- `POST /api/nosia/generate` → съществуващата DEV/PROD генерация.
- `GET /api/nosia/health` → AI health v0.2.5.
- `GET/PUT /api/nosia/admin/limits` → DEV_ADMIN_SECRET.
- `GET /api/nosia/admin/stats` → ADMIN_SECRET.
- `GET/DELETE /api/nosia/admin/slots` → DEV_ADMIN_SECRET и защитения recovery протокол.
- `GET /ai-test` → тестова форма с ръчно въведен credential.
- Запазени aliases: `POST /`, `/health`, `/admin/*` на новия домейн.

API има приоритет пред assets; непознат API път не връща SPA HTML.
Локалният Angular използва относителни `/api/nosia/*`; local-proxy вече изпраща
към `nosia`. В GitHub Pages публичното генериране и локалната администрация
остават изключени; няма вграден адрес или ключ за стария Worker.
Cloudflare сайтът използва същия Angular код. Външни операторски клиенти за
stats/slots трябва ръчно да сменят домейна; извън repository не са установявани.
CORS за AI/администрацията е непроменен: те не разрешават cross-origin достъп.
Само публичният PROD речников GET разрешава CORS, както е описано по-горе. Localhost запазва
same-origin проксито и проверките Host/Origin/X-Nosia-Local. Не поставяй ключове в Angular.

## Ръчни настройки за Артър

1. Преди deploy провери в Dashboard: двата Worker-а са в същия account; запиши
   deployment IDs, routes/custom domains, bindings, migration tags и реални variables.
   Намерената локална историческа конфигурация на `nosia` е assets-only; текущият
   Dashboard/външен CI не е проверяван. Ако `nosia` вече има DO класове или migration
   история, съгласувай конфигурацията преди deploy, без създаване на празни класове.
2. На **nosia** задай същите съществуващи стойности, без ротация:
   `DEV_GENERATION_SECRET`, `PROD_GENERATION_SECRET`, `DEV_ADMIN_SECRET`,
   `ADMIN_SECRET`, `CF_ANALYTICS_TOKEN`, `CF_ACCOUNT_ID`.
   Ролевите ключове трябва да са различни; Analytics достъпът е за същия account.
   Локално `.env`: `NOSIA_DEV_GENERATION_SECRET` = DEV_GENERATION_SECRET,
   `NOSIA_ADMIN_SECRET` = DEV_ADMIN_SECRET. PROD ключ не е нужен локално.
3. Запази `AI` binding; `EDGE_RATE_LIMITER` namespace `120125`, limit 5 / period 60;
   пренеси реалните variables от стария Worker. Wrangler съдържа repository defaults:
   `DAILY_GENERATION_LIMIT`, `USER_DAILY_GENERATION_LIMIT`, `MAX_IMAGE_BYTES`,
   `DAILY_NEURON_LIMIT`, `NEURON_STOP_PERCENT`, `MAX_REQUEST_BYTES`, `UPLOAD_TIMEOUT_MS`,
   `RATE_WINDOW_SECONDS`, `RATE_GLOBAL_PER_WINDOW`, `RATE_GENERATION_PER_WINDOW`,
   `RATE_ADMIN_PER_WINDOW`, `MAX_CONCURRENT_GENERATIONS`, `MAX_CONCURRENT_PER_PROFILE`,
   `MAX_CONCURRENT_ADMIN`. Не заменяй различни live стойности с defaults.
4. За краткия преход спри подаването на нови заявки към стария API; изчакай
   активните операции. Запази локално limits/stats/slots за сравнение. Не нулирай
   броячи и не освобождавай работещи слотове. За доказано спрели операции използвай
   [защитения recovery протокол](SECURITY-v0.2.5.md#manual-slot-recovery).
5. В Workers Builds за `nosia`: root = repository, production branch = `main`;
   build: `npx ng build --base-href / --output-path dist/nosia-cloudflare`;
   deploy: `npx wrangler deploy --config cloudflare/wrangler.toml`.
   Командите са за бъдещо изпълнение от Артър. Deployment token трябва да позволява
   Workers/AI/DO операции. Замени стария assets-only deploy, включително генерираните
   `.wrangler` конфигурации, за да не премахне общия entrypoint. Запази одобрените
   custom routes, ако съществуват. `workers_dev = true` запазва workers.dev адреса.
   GitHub Pages CI остава непроменен: `/Nosia/`, artifact `dist/nosia/browser`;
   `.github/workflows/pages.yml` не публикува Cloudflare Worker.

## Състояние и rollback

Миграцията `nos37-transfer-v1` прехвърля съществуващите namespace-и на UsageLimiter
и RequestGate от стария Worker към `nosia`. Няма create/delete миграции или копиране
на отделни записи. Запазват се `getByName('global')`, историята, UTC броячите,
legacy DEV usage, ревизията на лимитите, rate buckets и leases. След transfer новият
Worker няма runtime binding към стария. Не сменяй tag-а и не изпълнявай старите
`v1`/`v2` create migrations върху `nosia`.

[Cloudflare Transfer migration](https://developers.cloudflare.com/durable-objects/reference/durable-object-class-migrations-legacy/#transfer-migration)
запазва данните и пренасочва старите bindings към прехвърлените класове. Старият
deployment остава за API rollback към стария адрес и същото състояние. Не публикувай
повторно стария create-migration config. При бъдещ redeploy на стария Worker
неговите DO bindings трябва да сочат `script_name = "nosia"` за двата класа.
Rollback на assets-only версия на `nosia` не връща собствеността на DO и може да
прекъсне API; при frontend rollback запази общия entrypoint и DO exports.
Обратен transfer изисква отделен план. Изтриването на стария Worker изисква
успешен QA и отделно разрешение.

## Събиране на непознати думи — NOS-36

Преди активиране Артър прилага само новата `migrations/0002_dictionary_suggestions.sql`
към двете съществуващи бази от директория `cloudflare`:
`npx wrangler d1 migrations apply nosia-dictionary-dev --remote` и
`npx wrangler d1 migrations apply nosia-dictionary-prod --remote`.
Първо провери списъка с чакащи миграции; не преинициализирай `dictionary_state`.
Миграции и други облачни промени не са изпълнявани в разработката.
Не са нужни нови бази, bindings или secrets. Локалният `.env` използва съществуващия
`NOSIA_DICTIONARY_ADMIN_SECRET`, равен на `DICTIONARY_ADMIN_SECRET` в Worker-а.

PROD: `POST /api/nosia/dictionary/suggestions`, DEV: `POST /api/nosia/admin/dictionary/suggestions`
през localhost proxy. JSON е точно `{terms: string[]}`, до 4096 bytes и 10 думи.
Публичният маршрут разрешава Origin само `https://dbzahariev.github.io` и
`https://nosia.dbzahariev.workers.dev` с OPTIONS preflight. CORS не е удостоверяване.
Съществуващият edge limiter използва отделен ключ `suggestions:prod:<IP>` и
конфигурираните 5/60 s; това е приблизителен, а не глобално точен IP лимит.
DEV използва съществуващата dictionary admin защита. AI лимитите не се променят.
Предложенията остават в съответната база; публикацията на речника не ги копира DEV→PROD.

Клиентът изчаква 3 секунди от редакцията, изпраща веднъж за дума в едно отваряне,
без повторение при загубен отговор. Запазва се само checkbox изборът
`nosia-dictionary-suggestions-enabled`, не думите. При невъзможен прочит събирането
остава изключено до изричен избор. Чувствителните фрагменти се пропускат
консервативно; филтърът не гарантира пълно разпознаване на лични данни.
Не включвай request bodies, credentials или сурови IP в операторски логове.

QA за Артър: 2999/3000 ms, отмяна при редакция/затваряне/Apply/смяна на речника,
opt-out и недостъпен localStorage, правописни предложения и чувствителни фрагменти,
известни BG/EN/синоними/съставни думи, NFC, повторно отваряне и паралелен UPSERT,
pending/approved/rejected, DEV/PROD изолация, CORS/preflight/auth/429/413/503,
работещ редактор и Apply/Undo при отказ на API. Съответният unit/integration код
е в съществуващите тестове, включени в `npm test`; не е изпълняван.

## Проверки за Артър

Обновени са worker/security/proxy тестовете за общия вход, assets/SPA, API приоритет,
credentials и DEV/PROD идентичности. Тестове, build, deployment и публични проверки
не са изпълнявани. Артър изпълнява npm test, двата build-а/CI, localhost и двата
сайта, реална DEV/PROD генерация, health/admin/recovery, CORS и сравнение на
броячи/лимити преди и след миграцията. Unit тестовете не доказват реален DO transfer.
Непроменените защити са описани в [SECURITY-v0.2.5.md](SECURITY-v0.2.5.md).
