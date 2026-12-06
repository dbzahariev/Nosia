# NOS-30 — задължителни E2E QA-01–QA-07

06.12.2026 · `feature/NOS-30` · v0.15.2.
Задание: актуалната секция „Задължителни E2E сценарии“ в
[NOS-30](https://nosia.atlassian.net/browse/NOS-30).
Изходен функционален commit: `052aef738bf3e66e961e4f69971fcffa4e9b166a`.
Точният SHA на това допълнение се записва в Jira след commit.

## Резултати

| Сценарий | `/Nosia/` | `/` | Действителни DOM проверки |
| --- | --- | --- | --- |
| QA-01 | PASS | PASS | Точната команда „Направи ризата червена и панталона син“; двата оригинални текста са непокътнати до Apply; след него BG/EN съдържат двата HEX, обектите и видимите picker/HEX стойности са червено/синьо |
| QA-02 | PASS | PASS | Успешно Apply, достъпно Undo, точен snapshot на BG/EN, всички индивидуални контроли, общия контрол и очилното състояние; Undo се изразходва; следваща промяна отново работи |
| QA-03 | PASS | PASS | Точната смесена команда „Добави green glasses и направи ризата yellow“ при UI bg и en поотделно; двата текста запазени преди Apply, green #008000, yellow #FFFF00, видима жълта риза и режим наличие на очила; Undo между езиковите варианти |
| QA-04 | PASS | PASS | Точната команда с дракон; видим alert и неподдържан фрагмент, непотвърден checkbox, забранен Apply и непроменени BG/EN; само изрично потвърждение позволява зелена риза; драконът не попада в двата prompt-а |
| QA-05 | PASS | PASS | Точната противоречива команда за очила; видим alert, забранен Apply, няма partial override, непокътнати текстове/цветове/семантично състояние |
| QA-06 | PASS | PASS | Индивидуални риза #123456 и панталон #ABCDEF, picker и HEX надпис, BG/EN след Apply; общият бутон прилага вече текущото #123456 и на панталона без зависимост от native input event; следва общ #654321; старият #ABCDEF отпада |
| QA-07 | PASS | PASS | Четирите комбинации UI bg/en × prompt bg/en; реалният надпис на Apply следва UI езика, preview следва prompt езика; командата, двата текста, ръчната EN добавка и готовото предложение се запазват; Apply запазва ръчния текст |

Пълните машинни резултати: [base /Nosia/](acceptance-nosia.log),
[base /](acceptance-root.log). Всеки сценарий се изпълнява върху нов документ;
грешка се записва като FAIL със stack, останалите сценарии продължават,
а общият процес завършва с ненулев код при поне един FAIL.

## Покритие и регресии преди/след

Предишният QA инструмент покриваше основно QA-01/02/06. Общият инструмент
проверяваше частично останалите поведения, но нямаше седем отделни резултата
и точните QA-03/04/05 примери. Новият постоянен инструмент
`scripts/prompt-editor-acceptance.headless.mjs` попълва тези липси.
Използва съществуващия `headless-session.mjs`, реалния production DOM и
потребителски input/change/click действия. Не използва Angular internals,
заместители на редактора или AI. HTTPS и `/api/` са блокирани.

Новата матрица върху вече изградената версия преди промяна на файловете на
приложението: **7 PASS / 0 FAIL** ([baseline](baseline.log)). След пресните
build-ове: **7 PASS / 0 FAIL за всеки base-href**. Не е установена нова
функционална регресия; няма корекция или промяна на production кода.
Историческите FAIL и поправките на QA-01/06 остават в
[предходния отчет](../qa-10117/README.md); не ги представяме като нови дефекти.

Първият опит в ограничения sandbox приключи при инициализация на CDP
(`Network.enable` timeout), преди UI сценарии. [Диагностичен лог](sandbox-startup.log).
Повторението с разрешения изолиран headless процес премина; това не е
функционален FAIL на QA сценарий. Cleanup е в `finally`, включително startup error.

## Възпроизвеждане и проверки

От корена на проекта, с инсталирани зависимости и наличен Edge:

```powershell
npm.cmd test
node --test scripts/color-experiment/run.test.mjs
npx.cmd tsc --noEmit
npm.cmd run build
node scripts/prompt-editor-acceptance.headless.mjs
node scripts/prompt-editor.headless.mjs
node scripts/prompt-editor-qa.headless.mjs
node scripts/album-preview.headless.mjs
npx.cmd ng build --base-href /
node scripts/prompt-editor-acceptance.headless.mjs
node scripts/prompt-editor.headless.mjs
node scripts/prompt-editor-qa.headless.mjs
node --check scripts/prompt-editor-acceptance.headless.mjs
git diff --check
```

- [Всички тестове](tests.log): **548/548 PASS**, 0 fail/skip/cancel.
- [Цветови инструменти](tools.log): **4/4 PASS**.
- [TypeScript](typecheck.log): exit 0.
- Production [build /Nosia/](build-nosia.log) и [build /](build-root.log): PASS.
- Предходният пълен редактор: [Nosia](editor.log), [root](editor-root.log): PASS.
- Предходните 20 QA проверки: [Nosia](qa.log), [root](qa-root.log): PASS.
- [Албумен headless](album.log): PASS.
- `node --check` и `git diff --check`: PASS. Каталожните връзки са проверени.
- Версия/package-lock: 0.15.2; 18 root build файла, изключеният личен
  оригинал отсъства по име и SHA-256. Privacy scan на новия архив: PASS.
- Финален процесен одит: **0** собствени NOS20/NOS30 headless браузърни процеси.

Само нов скрипт, този архив и каталожни връзки се добавят в Git.
Версията, Worker, генерационната логика и личните оригинали не са променяни.
Няма нови изображения, ключове, чувствителни HTML вложения или AI заявки.
Временните сървъри са на свободен port 0 и се затварят със собствения браузър;
потребителските сървъри/браузъри не се управляват.

Оставяме **Code Review / edi**. QA-08 (дизайн, удобство и интуитивност)
остава за Артър. Без merge, release, deployment, Done или следваща задача.
