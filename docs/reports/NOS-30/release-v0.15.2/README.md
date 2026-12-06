# Официално публикуване v0.15.2 — 06.12.2026

Product Owner изрично разреши main интеграция, публикуване на GitHub Pages
и Cloudflare frontend и приключване на Release v0.15.2 в Jira.

## Източник и публикуване

- Прочетен AGENTS.md; чист локален develop, синхронизиран с origin.
- Одобрен develop: `780604c1c9c882f34a15de4a29963a96a0569151`.
- Release merge commit в main: **`73c5d0251308ed51f822dac5c78cd313f1068340`**.
  Tree е идентичен с одобрения develop; main push е потвърден чрез
  `git ls-remote`. Няма промяна на AI Worker, генерационната логика или версията.
- Финалните интеграционни тестове върху същия tree са
  [548/548 + 4/4 PASS, TypeScript, QA-01–07 14/14 PASS](../integration/README.md).
- Повторни release production build-ове: `/Nosia/` **PASS, 6.275 s**
  ([лог](build-github.log)); `/` **PASS, 14.516 s**
  ([лог](build-cloudflare.log)), в отделен `dist/nosia-cloudflare`.
  Версията е 0.15.2; личният оригинал отсъства от двата output-а по име/SHA-256.
- [GitHub Pages workflow 47695929283](https://github.com/dbzahariev/Nosia/actions/runs/47695929283):
  **completed / success**, за release commit-а. Стартира от main push.
- Cloudflare frontend `nosia`: **PASS**, assets-only конфигурацията
  `.wrangler/release-v0141/wrangler.json`, без AI Worker deployment.
  Version ID: `350d841c-fbd5-45a6-a8a8-1de45311c8ae`.
  [Обезопасен deployment лог](cloudflare-deploy.log).
  Cloudflare frontend се публикува през съществуващия CLI механизъм;
  в repository няма отделен Cloudflare push workflow.

## Публични проверки

| Сайт | Ресурси | Header | Browser title |
| --- | --- | --- | --- |
| [GitHub Pages](https://dbzahariev.github.io/Nosia/) | **17/17 HTTP 200 и SHA-256 PASS** | v0.15.2 · ПРЕГЛЕД | Nosia – v0.15.2 |
| [Cloudflare](https://nosia.dbzahariev.workers.dev/) | **17/17 HTTP 200 и SHA-256 PASS** | v0.15.2 · ПРЕГЛЕД | Nosia – v0.15.2 |

Използван е `scripts/verify-public-release.mjs` с manifests от двата release
build-а: [GitHub](github-assets.json), [Cloudflare](cloudflare-assets.json).
Проверява се целият build output, а не само непосредствено видимите ресурси.
Само точният `templates/.gitkeep` е изключен: Git служебен placeholder,
който приложението не използва; съществуващото документирано изключение
остава непроменено. Други ресурси не са изключвани.

[Машинен публичен отчет](public-sites.json), [лог](public.log).
Използван е изолиран headless профил без UI действия; AI endpoints/model
downloads са блокирани. Verifier-ът вече изчаква `document.fonts.ready`,
декодирането на изображенията и 500 ms за paint преди screenshot. Първият
Cloudflare screenshot беше направен преди зареждането на шрифта; повторното
заснемане след изчакването потвърждава правилното визуализиране. HTTP/hash и
version проверките остават същите, без промяна на production кода.
[GitHub screenshot](github.webp), [Cloudflare screenshot](cloudflare.webp).

## Jira и архив

Jira Release **v0.15.2**, ID **10039**, е **released=true**, дата **2026-12-06**,
след успешните проверки. NOS-30 остава Done. Отчетът се добавя като related
work към Release и като коментар в NOS-30 с точните SHA.

Архивът и каталожните връзки са commit/push само в develop след deployment-а;
това не променя публикувания main tree и не стартира нов deployment.
Локалният проект остава на develop. Логовете са UTF-8/LF, без чувствителни
данни, ключове, лични оригинални портрети или локални account/profile пътища.
Визуалните отчети съдържат само публичния празен UI и наличния шаблон.
Проверени са форматът на изображенията и относителните връзки.

Няма реални AI заявки, промяна на Worker или започване на NOS-31.
Потребителските браузъри и сървъри не са управлявани; собствените headless
процеси са затворени. Не е създаван допълнителен worktree.
