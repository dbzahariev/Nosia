# Официално публикуване v0.15.0 — 06.12.2026

Product Owner изрично разреши интеграция на develop в main, tag, GitHub
Release и публикуване на GitHub Pages и Cloudflare frontend. Окончателното
приключване на задачите и Jira Release остава за Еди след deployment review.

## Предпубликационни проверки

- Прочетен е актуалният AGENTS.md. Работната директория е чиста преди работа.
  Fetch потвърди синхронизация на локалните develop/main с origin.
  Изходен develop: `6e9939a4e8c1e6892de3f4a4a5292e03c11c7447`.
- NOS-25 (`e28885b`), NOS-23 (`75391a4`), NOS-22 (`9e35858`, `3d3eec5`)
  и NOS-26 (`c04cea9`) са предшественици на develop. Всички последващи
  одобрени архиви, инструменти, инструкции и версията са включени.
- `git diff main develop -- cloudflare` е празен: AI Worker-ът е непроменен.
- Версия `0.15.0` е синхронизирана в package.json и root lock стойностите.
- [Основни тестове](tests.log): exit 0, 381/381 PASS,
  fail/skipped/cancelled 0, 1610.5463 ms.
- [Тестове на инструментите](tool-tests.log): exit 0, 4/4 PASS,
  fail/skipped/cancelled 0, 713.9556 ms, mock среда без реални AI заявки.
- [Headless тест](headless.log): PASS, включително истински header/title
  за текущата версия и album/layout/download проверки на desktop/mobile.
- [Production /Nosia/](build-nosia.log): exit 0, 12.073 s.
- [Production /](build-cloudflare.log): exit 0, 4.838 s,
  отделен output `dist/nosia-cloudflare/`.
- И двата build-а: main.js 405.78 kB, styles.css 17.70 kB,
  общо 423.48 kB; 18 файла на сайт. Правилен base href; личният оригинален
  портрет отсъства по име и SHA-256 и остава непокътнат локално.
  [Машинен preflight](preflight.json).
- Запазени са [GitHub asset manifest](github-assets.json) и
  [Cloudflare asset manifest](cloudflare-assets.json) с SHA-256.

Логовете са UTF-8/LF, нормализирани workspace пътища, без личния browser
profile път. Не се публикуват ключове, лични оригинални портрети или raw
credentials. GitHub API използва наличната Git автентикация само в паметта.
Cloudflare CLI използва съществуващата локална OAuth сесия.

## Публикуване и спиране при неуспешна проверка

- Успешен merge/push в main: `cb923268709d46609f911a51b33e3e42a9322fc2`.
  Merge tree е идентичен с проверения develop; preflight архивът е в `b453b6c`.
- Annotated tag `v0.15.0` е публикуван за този release commit.
- [GitHub Release v0.15.0](https://github.com/dbzahariev/Nosia/releases/tag/v0.15.0)
  е публикуван, ID `471215293`, без draft/prerelease.
  [Release metadata](github-release.json), [release notes](release-notes.md).
- [GitHub Pages workflow](https://github.com/dbzahariev/Nosia/actions/runs/47655895364)
  за release SHA е `completed / success`.
- [Cloudflare frontend deployment](cloudflare-deploy.log) е успешен,
  frontend `nosia`, version ID `39dcc352-a970-4fc5-ac97-adbdf8179bc5`.
  Използвана е съществуващата assets-only конфигурация; AI Worker-ът
  не е публикуван или променян.
- Read-only проверката чрез `scripts/verify-public-release.mjs` прекрати
  с exit 1: GitHub Pages върна **HTTP 404** за `templates/.gitkeep`,
  докато локалният build manifest включва този файл и проверката очаква 200.
  [Точен резултат](public-check-failure.json).
- След този неуспех работата по публикуване/проверки е спряна съгласно
  изричното условие на Product Owner. Няма повторен deployment, промяна
  на кода или заобикаляне на проверката. Причината за HTTP 404 не е
  доизследвана в този ход; това е placeholder файл, но проверката е неуспешна.
- Header/title на двата публични сайта **не са потвърдени**: скриптът
  прекрати преди стартиране на headless браузър. Пълната проверка на
  ресурсите също не е завършена. Не се твърди пълен deployment PASS.

Публични адреси: https://dbzahariev.github.io/Nosia/ и
https://nosia.dbzahariev.workers.dev/.

Проверяващият инструмент се запазва в `scripts/` за възпроизводимост.
Той изпълнява само GET и headless DOM проверки, без потребителски кликове
или AI заявки; при тази грешка браузър не е стартиран.
Окончателното приключване на задачите и маркирането на Jira Release
остава за Еди. Няма реални AI генерации или започване на
NOS-27/NOS-28/v0.15.1. Следва само архивиране и докладване на този неуспех.
