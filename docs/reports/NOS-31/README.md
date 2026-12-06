# NOS-31 — визуален анализ и интерактивни уточнения

Окончателно одобрение и [публикуване v0.15.3](release-v0.15.3/README.md):
интеграция в develop/main, повторни тестове и публични проверки.

06.12.2026 · v0.15.3 · `feature/NOS-31` ·
[техническо задание](https://nosia.atlassian.net/browse/NOS-31).
Точният SHA се записва в Jira след commit/push. Предаване: **Code Review / edi**,
след това Артър оценява визуалното качество и удобството.

## Основа и версия

Преди начало: чист и синхронизиран develop `d5a664c6926ce5e47a8dbfbf34f3c9e85944b679`,
интегриран и окончателно приет NOS-30, Jira Release v0.15.2 ID 10039 е released.
Публичният main е `73c5d0251308ed51f822dac5c78cd313f1068340`.
Съгласно постоянното правило на AGENTS.md планираната v0.15.3 е зададена
незабавно в develop с `4248655` (само package.json/package-lock.json),
след което е създаден feature branch. Функционалните промени и отчетът са
само във feature/NOS-31. Няма допълнителен worktree.

## Реализация и архитектура

- `src/prompt-editor/analysis-view.ts`: чист адаптер от съществуващия анализ
  към оцветени диапазони, причини и конкретни надеждни речникови корекции.
  Използва оригиналните UTF-16 start/end, не нормализирани реконструкции.
  Пази интервали, пунктуация, табове, нови редове и повторени фрази. Несъвпадащ
  резултат или невалидни диапазони не се оцветяват като актуални.
- Native textarea остава единственият редактор. `aria-hidden`, non-interactive
  слой зад него показва green/red/yellow фонове за recognized/unsupported/ambiguous.
  Същите font/line-height/padding/wrapping и scroll gutter; скролът се синхронизира.
  Няма contenteditable, innerHTML, интерцепция на paste или писането, нито
  задаване на курсор/селекция при публикуване на анализа. Native scrollbar и
  вертикално resize са налични. Максимумът остава 20000 UTF-16 знака.
- Легенда, текстови статуси, live summary и native buttons позволяват работа
  без цветово възприятие и с клавиатура. Изборът е чрез caret в полето или
  button за точния фрагмент; показва причина и конкретни корекции, ако има.
  UI bg/en остава отделен от prompt bg/en; останалият интерфейс е български.
- Корекциите идват единствено от съществуващите spelling candidates.
  Повторен локален анализ трябва да потвърди, че засегнатата команда става
  recognized и няма конфликт. Неподдържани обекти като dragon не се предлагат
  като валидни. При конфликт, липсващ обект/стойност или няколко неизяснени
  думи без надежден единичен вариант се показва причина и искане за ръчно уточнение.
- Explicit correction проверява актуалния изходен текст, точния диапазон и
  членството сред отново валидираните варианти. Заменя само избраната дума;
  изчиства стария анализ/панел и задейства същия 500 ms debounce. Връща caret
  след корекцията и запазва scroll. Не прилага prompt, не генерира и не променя Undo.
- Analyzer parser/dictionary/service, generation, album, Apply/Undo логиката
  и Worker не са променяни. `package.json` включва новия pure test файл в npm test.

## PASS/FAIL по приемателни критерии

| Критерий | Резултат | Доказателство |
| --- | --- | --- |
| Точни BG/EN/mixed/повторени диапазони, пунктуация и редакция | PASS | Unit оригинални slices/съединяване и E2E V01/V04/V05 |
| Зелено/червено/жълто след 500 ms; незабавно инвалидиране | PASS | Component fake-clock 499/500 ms, E2E V01/V04, computed RGB backgrounds |
| Причини, надеждни поддържани варианти, липса на надежден вариант | PASS | Pure reasons/candidates и E2E V02/V03/V07 при BG/EN; dragon/conflict/reference/double typo |
| Изричен избор и локална замяна без Apply/AI | PASS | Unit второ повторение, component snapshot, E2E Enter на correction button; оригинален prompt и Apply Undo state непроменени |
| Остаряла корекция блокирана | PASS | Unit forged/stale range/text, component source/document/busy, E2E detached old button след edit |
| Курсор, селекция, bulk paste, keyboard Undo и скрол | PASS | E2E V05/V06; selection след 500 ms, native insertion/selection/Undo, scroll matrix и еднакви gutter widths |
| Клавиатурна достъпност, 360/1280 layout | PASS | E2E Enter на fragment/correction, native buttons и aria-expanded/region/legend, без хоризонтален overflow |
| Независими UI/prompt езици и текущо Apply/Undo/partial/conflict | PASS | E2E V07, NOS-30 QA-01–07 и пълните предишни editor/headless регресии |
| Без опасен HTML | PASS | Angular interpolation, unit/E2E с HTML-подобен текст; няма създадени img/script nodes |
| Всички тестове, tsc, двата production build-а | PASS | Пълни логове по-долу |

## Команди и пълни резултати

```powershell
npm.cmd test
node --test scripts/color-experiment/run.test.mjs
npx.cmd tsc --noEmit
npm.cmd run build
node scripts/command-analysis.headless.mjs docs/reports/NOS-31
node scripts/prompt-editor-acceptance.headless.mjs
node scripts/prompt-editor.headless.mjs
node scripts/prompt-editor-qa.headless.mjs
node scripts/album-preview.headless.mjs
npx.cmd ng build --base-href /
node scripts/command-analysis.headless.mjs
node scripts/prompt-editor-acceptance.headless.mjs
node scripts/prompt-editor.headless.mjs
node scripts/prompt-editor-qa.headless.mjs
git diff --check
```

- [Всички тестове](tests.log): **567/567 PASS**, 0 fail/skip/cancel;
  19 нови проверки над одобрените 548. [Първи целеви 30/30](targeted.log).
- [Цветови инструменти](tools.log): **4/4 PASS**; [TypeScript](typecheck.log): exit 0.
- [Production /Nosia/](build-nosia.log): PASS, **12.488 s**;
  [production /](build-root.log): PASS, **11.962 s**.
- NOS-31 E2E V01–V07: [Nosia](headless-nosia.log), [root](headless-root.log): **7/7 PASS за всеки**.
- NOS-30 QA-01–QA-07: [Nosia](acceptance-nosia.log), [root](acceptance-root.log): **7/7 PASS за всеки**.
- Пълна редакторна регресия и header/title **v0.15.3**: [Nosia](editor-nosia.log), [root](editor-root.log): PASS.
- Предходните 20 QA проверки: [Nosia](qa-nosia.log), [root](qa-root.log): PASS.
- [Албумен headless](album.log): PASS. Всички са изолирани local production DOM проверки, външни/AI заявки блокирани.
- [Машинни проверки на обхват, версия, output и поверителност](validation.json).
- `node --check` на четирите засегнати headless инструмента и
  `git diff --check`: PASS. Финален процесен одит: **0** собствени headless процеси.

## Диагностика на тестовия инструмент

Първоначалният NOS-31 E2E опит е **7 FAIL**, всички timeout преди проверките:
старата евристика за debounce търсеше „500 ms“ в целия компонент, което вече
се среща и в постоянната помощ. [Първи лог](initial-headless.log).
Тестовете вече изчакват действителния analysis-waiting индикатор и summary
за точно актуалния source, а не произволен UI текст или стар DOM.
Същата по-точна проверка се използва от запазените NOS-30 скриптове.

Следващите диагностични изпълнения: [второ](second-headless.log) и
[трето](third-headless.log). Отстранени са test harness причини:
селектор, който пропускаше неоцветените разделители; четене преди Angular
render; CDP key events без native default editing actions. Няма отслабени
проверки за очакваните текстове, състояние, курсор или цветове.
В [keyboard diagnostic](keyboard-diagnostic.log) е записано получаването
на key event без промяна на selection; [потвърденото решение](keyboard-diagnostic2.log)
използва Enter character и native Blink editing command за selection.
Финалният инструмент използва CDP native Enter/selection/Undo и frame readiness;
не заменя keyboard activation с `.click()` в клавиатурните проверки.
[Първа пълна успешна матрица](fourth-headless.log), после повторение след
двата окончателни build-а. Няма установена регресия в NOS-30.

Допълнителната [ARIA проверка първоначално даде 1 FAIL / 6 PASS](aria-harness.log)
заради случаен невалиден символ в новата E2E JavaScript expression. Символът
е отстранен; самата проверка за focusable buttons и съществуващи ARIA targets
е запазена и включена в окончателното повторение.

## Локално QA и ограничения

Потребителят стартира основния проект; агентът не стартира/спира неговия сървър.
В разширения режим намери „Локално редактиране на промпта“:

1. Въведи `Make shirt blue. Add dragon. Make shirt red and blue.`.
   След паузата провери трите цвята и текстовите статуси. Избери red/yellow
   фрагмент с caret или от списъка — причина и честно ръчно уточнение.
2. Въведи `Make shrit blue.  Make shrit blue!` и избери втория фрагмент.
   Избери `shrit → shirt` с мишка или Enter; само второто повторение се променя.
   Текущият prompt остава непокътнат до Apply.
3. Провери native typing/selection, много редове, resize и scroll на тесен/широк
   екран, смяна на UI/prompt езиците и визуалната яснота на легендата/панела.

Автоматичното E2E bulk insertion използва browser editing path с
`Input.insertText`; OS clipboard на потребителя не се чете или променя.
Не е извършено OS-level clipboard QA или QA с реален screen reader.
Native textarea/paste поведението не е заменяно от custom handlers.
При липса на надеждна единична речникова поправка няма автоматичен избор
или измислени предложения. NOS-35 redesign остава извън тази задача.

[1280 screenshot](analysis-1280.webp), [360 screenshot](analysis-360.webp)
показват само синтетични команди, без личен портрет/генерирано изображение.
Логовете са UTF-8/LF, нормализирани и проверени за ключове/чувствителни данни;
предишните отчети и цветови инструменти са запазени. Временните headless
сървъри са port 0 и се затварят в finally заедно със собствените браузъри.
Без main merge, функционален merge в develop, release, deployment, реални AI
заявки, нови позиции, албумни/админ промени или започване на друга задача.
