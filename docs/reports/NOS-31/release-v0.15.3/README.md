# NOS-31 — интеграция и официално публикуване v0.15.3

06.12.2026 · [Code Review APPROVED 10124](https://nosia.atlassian.net/browse/NOS-31?focusedCommentId=10124)
и [Arthur QA APPROVED / разрешение 10125](https://nosia.atlassian.net/browse/NOS-31?focusedCommentId=10125).

## Git и обхват

- Прочетен AGENTS.md; чиста работна директория и синхронизирани feature,
  develop и main преди работа. Без worktree или неизвестни локални промени.
- Одобреният `5fe84eda3462d3528acd183b4ec8f6838b9b4a27` е интегриран чрез
  fast-forward в develop от `42486554c4e2990be2cb5261068ef022a006d1c0`.
  Няма промяна на одобрения tree; тестовете са изпълнени върху него.
- След успешните проверки develop е push-нат. Main merge/push:
  **`8224adb7db0bf6ffd0144d24c01adb172231fb57`** (`Release v0.15.3`).
  Main tree е идентичен с одобрения SHA; remote main е проверен с ls-remote.
- Версията и package/lock остават **0.15.3**. Няма промени на AI Worker,
  генерационната логика, NOS-32 или следваща версия.

## Повторни финални проверки

| Команда | Резултат | Лог |
| --- | --- | --- |
| `npm.cmd test` | **567/567 PASS**, 0 fail/skip/cancel | [tests](tests.log) |
| `node --test scripts/color-experiment/run.test.mjs` | **4/4 PASS** | [tools](tools.log) |
| `npx.cmd tsc --noEmit` | PASS, exit 0 | [typecheck](typecheck.log) |
| `npm.cmd run build` | production /Nosia/, PASS, **13.746 s** | [build](build-github.log) |
| `npx.cmd ng build --base-href /` | production /, PASS, **11.884 s** | [build](build-cloudflare.log) |
| `node scripts/command-analysis.headless.mjs` след всеки build | V01–V07 **14/14 PASS** | [Nosia](headless-github.log), [root](headless-cloudflare.log) |
| `node scripts/prompt-editor-acceptance.headless.mjs` след всеки build | QA-01–QA-07 **14/14 PASS** | [Nosia](acceptance-github.log), [root](acceptance-cloudflare.log) |
| `node scripts/prompt-editor.headless.mjs` след всеки build | PASS, включително header/title 0.15.3 и предишните UI регресии | [Nosia](editor-github.log), [root](editor-cloudflare.log) |
| `node scripts/album-preview.headless.mjs` | PASS, desktop/mobile/download | [album](album.log) |

Manifests: [GitHub](github-assets.json), [Cloudflare](cloudflare-assets.json),
18 файла на build. Личният оригинален портрет е проверен по име и SHA-256
срещу двата manifest-а и отсъства. Съществуващите отчети/инструменти са запазени.

## Deployment-и

- [GitHub Pages workflow 47701280876](https://github.com/dbzahariev/Nosia/actions/runs/47701280876)
  за release SHA: **completed / success**. Задействан от main push.
- [Cloudflare frontend deployment](cloudflare-deploy.log): **PASS**,
  frontend `nosia`, version ID **`97dbec30-8a1d-410e-96fd-f322b3383ae6`**.
  Използвана е съществуващата assets-only конфигурация
  `.wrangler/release-v0141/wrangler.json`; CLI `--assets` сочи точно към
  проверения абсолютен root output `dist/nosia/browser`.
  Няма отделен repository Cloudflare push workflow и няма AI Worker deployment.

## Публична проверка — PASS

| Сайт | HTTP/SHA-256 | Действителен header | Browser title |
| --- | --- | --- | --- |
| [GitHub Pages](https://dbzahariev.github.io/Nosia/) | **17/17 PASS** | v0.15.3 · ПРЕГЛЕД | Nosia – v0.15.3 |
| [Cloudflare](https://nosia.dbzahariev.workers.dev/) | **17/17 PASS** | v0.15.3 · ПРЕГЛЕД | Nosia – v0.15.3 |

Проверен е целият build manifest, не само видимите ресурси.
Единственото изключение е точният `templates/.gitkeep`: служебен Git placeholder,
неизползван от приложението. Други ресурси не са изключвани.
[Пълен машинен отчет](public-sites.json), [лог](public.log),
[Общ screenshot на двата сайта](github.webp).

Първоначалната HTTP/hash и DOM версия проверка беше успешна
([initial log](initial-public.log)). Preview инструментът първоначално показа
непълно визуализиране, но проверката на файловете установи, че началният и
финалните screenshots на двата сайта са **идентични** по SHA-256:
`a34ab2c17852fa4cd56493b83859e312b31c9a8d9e49645c94323ba95461940c`.
Следователно няма потвърден screenshot или deployment дефект. В Git е запазено
едно канонично копие; двете дублирани локални копия са запазени непокътнати
и изключени по точни пътища в .gitignore. Публичният JSON пази отделните
HTTP/hash и browser резултати за всеки сайт.

За по-строга изолация само `scripts/verify-public-release.mjs` е укрепен след deployment-а:

- точният текущ URL и `document.readyState=complete` са задължителни;
- версията се чете от действителния `header`, не от целия app-root;
- всеки сайт се проверява в отделен чист headless браузър/profile;
- запазено е изчакването на fonts/images преди screenshot и cleanup в finally.

Повторната публична проверка и прегледът на каноничния screenshot са PASS.
Това е подобрение на проверяващия инструмент; няма промяна на публичния
код или повторен deployment. AI endpoints/model downloads са блокирани;
няма реални AI заявки или управление на потребителски браузър/сървър.

## Приключване и архив

Jira Release **v0.15.3**, ID **10040**, е **released=true**, дата **2026-12-06**,
след успешните проверки. NOS-31 се приключва като **Done** по окончателното
одобрение; NOS-32 не е започвана. [Deployment metadata](deployment.json).

Този архив, каталожните връзки и verifier корекцията се commit/push-ват само
в develop. Крайният архивен SHA и връзката се записват в NOS-31 и Jira Release.
Main остава на release SHA; архивът не задейства нов deployment.
Локалният проект остава на develop с чиста работна директория.

Логовете са UTF-8/LF, нормализирани, с обезопасени workspace/profile пътища.
Няма ключове, чувствителни HTML вложения или лични оригинални портрети.
Screenshots показват само публичния празен UI и наличния шаблон.
Проверени са относителните връзки, WebP форматите и чувствителните данни.
Финалният одит: **0** останали собствени headless браузърни процеси;
временните тестови HTTP сървъри са затворени. Няма tag/GitHub Release или
следваща задача в обхвата на това публикуване.
