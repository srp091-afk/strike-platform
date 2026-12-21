# STRIKE i18n (`ru` / `en` / `sk`)

Локализация интерфейса платформы работает без смены URL-роутов и без тяжёлых внешних фреймворков.

## Архитектура
- `src/lib/i18n/types.ts` — список локалей (`ru`, `en`, `sk`), метаданные и имя cookie `strike_locale`.
- `src/lib/i18n/dictionaries/{ru,en,sk}.ts` — типизированные словари (эталон: `ru.ts`, остальные используют `satisfies AppDictionary`).
- `src/lib/i18n/index.ts` — клиент- и сервер-безопасные хелперы (`getDictionary`, `translate`, `interpolate`, `formatRelativeDate`, `formatChatTimestamp`, `localizeDefaultCrmLabel`). **Запрещено** импортировать сюда `next/headers`.
- `src/lib/i18n/server.ts` — `server-only` хелпер `getServerLocale()` (читает cookie `strike_locale` → `profiles.locale` строго по `auth.uid()` → `"ru"`).
- `src/lib/i18n/locale-provider.tsx` — клиентский контекст `LocaleProvider` и хук `useI18n()`.
- `src/lib/i18n/locale-shell.tsx` — серверная обёртка над `AppShell` (вызывается внутри `<Suspense>` в `src/app/layout.tsx`, т.к. включён `cacheComponents: true`).

## Критическое правило делегирования
Язык интерфейса **всегда** привязан к текущему авторизованному пользователю (`auth.uid()`), а не к `effectiveUserId` делегированного кабинета.

## Как добавить новый текст / перевести новый модуль
1. Добавьте ключ одновременно во все три словаря: `ru.ts`, `en.ts`, `sk.ts`.
2. Сохраняйте одинаковые плейсхолдеры `{name}`, `{count}` и т.д. во всех локалях.
3. Используйте `useI18n()` в client-компонентах и `getServerLocale()` + `getDictionary()` в Server Components.
4. Для стандартных системных имён воронок/этапов/причин отказа из БД используйте `localizeDefaultCrmLabel(name, locale)` — пользовательские названия останутся нетронутыми.
5. Запустите тест паритета словарей:
   ```bash
   node --experimental-transform-types --import <alias-hook> src/lib/i18n/__tests__/dictionaries.test.ts
   ```
