---
description: Деплой STRIKE на VPS (git commit, push, сборка на сервере, перезапуск PM2 и проверка сайта)
---

# Деплой STRIKE на VPS

Выполни шаги по порядку:

1. **Предпроверка (если перед деплоем менялся код):**
   - Проверь состояние репозитория через `git status`.
   - При наличии изменений в TypeScript/React убедись, что `npx tsc --noEmit` завершается без ошибок.

2. **Запуск автодеплоя:**
   - Выполни команду:
     ```bash
     npm run deploy
     ```
     (или с пользовательским сообщением коммита: `npm run deploy -- "feat: описание изменений"`).
   - Скрипт `scripts/deploy-vps.mjs` автоматически:
     - при наличии незакоммиченных изменений выполнит `git add -A` и `git commit`;
     - отправит текущую ветку в `origin` (`git push origin <branch>`, при необходимости переопределяется через `DEPLOY_BRANCH`);
     - подключится по SSH к `root@209.38.208.181` и выполнит:
       `cd /opt/strike && git pull && npm install && NODE_OPTIONS="--max-old-space-size=3072" npm run build && pm2 restart strike-web --update-env && pm2 save && pm2 status`;
     - проверит доступность `https://www.strikeplatform.io` (до 5 попыток с паузой 2 секунды).

3. **Отчёт пользователю:**
   - Сообщи, какая ветка была отправлена в `origin`, статус процесса `strike-web` из вывода `pm2 status` и итоговый HTTP-статус проверки `https://www.strikeplatform.io`.
