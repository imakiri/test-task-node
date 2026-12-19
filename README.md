# Турнир на ставках

Сервис начисляет игрокам очки по событиям рассчитанных ставок из RabbitMQ и отдаёт лидерборд.
Стек: NestJS 12, TypeORM, PostgreSQL 18, RabbitMQ 4.4.

Два процесса из одного образа: `api` (`src/main-api.ts`, HTTP и база) и `worker` (`src/main-worker.ts`, очередь и база).

## Запуск в Docker

```bash
docker compose up -d --build --wait
npm install && cp .env.example .env && npm run produce   # отправить тестовые ставки
curl -H 'X-Player-Id: player-1' localhost:3100/leaderboard
```

Ответ, очки в сотых (1338 это 13.38 очка):

```json
{ "top_100": [{ "player_id": "player-1", "position": 1, "points": 1338 }], "player_position": 1 }
```

Без заголовка `X-Player-Id` поля `player_position` в ответе нет.

Описание API и отправка запросов из браузера: `localhost:3100/docs`. Спецификация OpenAPI: `localhost:3100/openapi.json`, та же в [docs/openapi.json](docs/openapi.json).

Миграции применяет отдельный сервис `migrate` до старта `api` и `worker`. Адреса: API `localhost:3100`, управление RabbitMQ `localhost:15672` (`tournament` / `tournament`).

## Локальная разработка

Нужен Node.js 24 или новее.

```bash
npm install
cp .env.example .env
docker compose up -d --wait postgres rabbitmq
npm run migration:run
npm run start:dev:api
npm run start:dev:worker   # во втором терминале, когда API уже собрался
```

`start:dev:api` пересобирает `dist` при изменениях, `start:dev:worker` перезапускает воркер из той же сборки. Если запущены контейнеры, сначала `docker compose stop api worker`: порт 3100 общий, а два воркера делили бы одну очередь.

## Команды

| Команда | Что делает |
|---|---|
| `npm run produce` | публикует одну выигравшую ставку и одну отменённую (сначала запустить воркер, он объявляет очереди) |
| `npm run bench -- --seconds 60 --rate 1000` | нагрузка на запущенный сервис: поток событий в трёх валютах (USD, EUR, KGS) и один запрос лидерборда на 100 событий, в конце сверка итогов с отправленным и `check:totals`. Записи остаются в базе, игроки `bench-*` |
| `npm run check:totals` | пересчитывает итоги всех игроков по `bets` и сравнивает с `player_stats`, только читает, код выхода 1 при расхождении |
| `npm run start:api`, `npm run start:worker` | запустить процесс из готовой сборки `dist` |
| `npm run replay -- <error_type>` | вернуть в обработку недоставленные сообщения с этой меткой, без аргумента покажет список меток |
| `npm test` | юнит-тесты |
| `npm run test:e2e` | интеграционные тесты, нужны PostgreSQL и RabbitMQ из compose; работают в своей базе и virtual host `tournament_test` |
| `npm run lint` | линтер |
| `npm run migration:run`, `npm run migration:revert` | применить миграции, откатить последнюю |

## Метрики

```bash
docker compose --profile monitoring up -d --build --wait   # сервис, Prometheus (localhost:9091) и cAdvisor
sudo monitoring/install-grafana.sh                         # источник и дашборд в установленную на машине Grafana
```

Дашборд: `localhost:3000/d/tournament`. Без профиля `monitoring` сервис работает так же, только метрики никто не собирает. Скрипт перезапускает Grafana, убрать добавленное: `--uninstall`.

## Конфиг

Переменные окружения перечислены в `.env.example`. Курсы валют к USD лежат в `config/currency-rates.json`: `usd_rate` десятичной строкой, не больше 8 знаков после точки (снимок на 2026-12-19: евро и фунт по курсу ЕЦБ за 18.12, сом и тенге по курсу Нацбанка КР за 19.12), `minor_unit_digits` это число знаков после точки у валюты. Ключи это цифровые коды ISO 4217: 840 USD, 978 EUR, 826 GBP, 398 KZT, 417 KGS.

Схемы интеграций и процессов: [docs/architecture.md](docs/architecture.md). Вопросы к заказчику и технические решения: [DECISIONS.md](DECISIONS.md).
