# NOS-22 — тестове и build отчети

Копията са UTF-8/LF; локалните оригинали в `.nos22-reports/` са запазени.

| Етап | Отчети | Резултат |
| --- | --- | --- |
| Диагностика | [initial-test.log](logs/initial-test.log) | 356 теста: 332 PASS, 24 FAIL от остарялото BG очакване за прерисуване на целия човек |
| Първа завършена промяна | [final-test.log](logs/final-test.log), [build /Nosia/](logs/build-nosia.log), [build /](logs/build-root.log) | 356/356 и двата build-а успешни |
| Реалистичен режим | [preserve-baseline.log](logs/preserve-baseline.log) | 72 сравнения с одобрената основа |
| Поправка след QA | [qa-fix-test.log](logs/qa-fix-test.log), [build /Nosia/](logs/qa-fix-build-nosia.log), [build /](logs/qa-fix-build-root.log) | 367/367 и двата build-а успешни |
| Запазени инструкции | [qa-fix-baseline.log](logs/qa-fix-baseline.log) | 144 случая; промяна само в реда за ризата |

PowerShell е форматирал информационното съобщение за повторен `base-href`
като `NativeCommandError` в root build логовете; действителният процес е
завършил с exit 0. Използвана е последната стойност `/`.

Тестовете доказват текста и адаптацията, а не визуалната надеждност на AI.
Ръчното QA е отделно и е отразено в Jira.
