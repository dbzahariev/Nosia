# НосиЯ — общ Cloudflare Worker (NOS-37)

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
CORS е непроменен: API не разрешава cross-origin достъп. Localhost запазва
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

## Проверки за Артър

Обновени са worker/security/proxy тестовете за общия вход, assets/SPA, API приоритет,
credentials и DEV/PROD идентичности. Тестове, build, deployment и публични проверки
не са изпълнявани. Артър изпълнява npm test, двата build-а/CI, localhost и двата
сайта, реална DEV/PROD генерация, health/admin/recovery, CORS и сравнение на
броячи/лимити преди и след миграцията. Unit тестовете не доказват реален DO transfer.
Непроменените защити са описани в [SECURITY-v0.2.5.md](SECURITY-v0.2.5.md).
