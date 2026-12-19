# Правила для агентов

Сервис «Турнир на ставках»: NestJS 12, TypeORM, PostgreSQL, RabbitMQ. Исходное задание дословно лежит в `TASK.md`, запуск и команды описаны в `README.md`, вопросы к заказчику и технические решения в `DECISIONS.md`, недействующие решения в `docs/deprecated/decisions.md`, замеры в `docs/measurements.md`.

## Где что лежит
- `src/main-api.ts` и `src/api.module.ts`: процесс API. `src/main-worker.ts` и `src/worker.module.ts`: процесс воркера.
- `src/bets/bet-event.entity.ts` (`bets`), `src/players/player.entity.ts`, `src/players/player-stats.entity.ts`: таблицы. `src/database/migrations/`: миграции, SQL пишется руками.
- `src/bets/bet-events.consumer.ts`: подписка, повторы, недоставленные. `src/bets/bet-events.processor.ts`: шаги обработки. `src/bets/bet-event-store.ts`: транзакция, которая сохраняет пачку в `bets` и обновляет итоги. `src/players/player-stats.updater.ts`: блокировка игроков и обновление их итогов.
- `src/messaging/topology.ts`: exchange, очереди, ключи маршрутизации. `src/messaging/bet-events.ts`: JSON событий. `src/messaging/bet-event-errors.ts`: метки `error_type`. `src/messaging/batch-collector.ts`: сборка пачек. `src/messaging/retry-pause.ts`: пауза перед повтором.
- `src/config/`: переменные окружения и курсы валют. `src/scripts/`: продюсер для проверки, перепрогон недоставленных, `bench.ts` (нагрузочный прогон), `check-totals.ts` (запуск проверки итогов).
- `src/leaderboard/`: эндпоинт лидерборда. `src/openapi.ts`: спецификация и страница `/docs`, описание полей в `*.dto.ts`. После изменения API обновить `docs/openapi.json`: `npm run test:e2e -- -u`.
- `src/metrics/`: реестр метрик и порт `/metrics`; сами метрики рядом с кодом: `*.metrics.ts`. `monitoring/`: конфиг Prometheus и дашборд. Grafana своя в контейнере (профиль `monitoring-with-grafana`) или уже установленная (`monitoring/add-dashboard-to-grafana.sh`).
- `src/players/check-totals.ts`: инварианты `bets` и `player_stats`, при изменении подсчёта очков или итогов исправить и их.
- `test/`: интеграционные тесты, `test/global-setup.ts` создаёт для них отдельную базу и virtual host `tournament_test`.
- `docs/architecture.md`: схемы интеграций, мониторинга, приёма события и запроса лидерборда (Mermaid). `docs/architecture.html`: снимок этого файла с готовыми картинками, сам не обновляется.

## Правила
- API не подключать к RabbitMQ, в воркер не добавлять HTTP, кроме `/metrics`. Общее у процессов: `src/database/`, `src/metrics/`, entity, `src/config/env.ts`.
- Метрики (решение 22): имя начинается с `tournament_`, значения меток только из закрытого списка (не `player_id`, не URL). При переименовании метрики исправить `monitoring/grafana/dashboard.json`.
- Имена во входящих событиях: из задания, `camelCase` (`betId`). В базе, ответе API и заголовках сообщений: `lower_case` (`bet_id`). В коде TypeScript: `camelCase`, имя колонки указывать в entity явно.
- Валюта: цифровой код ISO 4217 целым числом (840 USD, 417 KGS), в базе `smallint`, в конфиге ключ без ведущих нулей.
- Суммы ставок: целое в минимальных единицах валюты по ISO 4217 (12.50 EUR = 1250), в JSON целое число, в базе `bigint`. Очки: целое в сотых, 1 USD = 1 очко = 100, в базе `points_hundredths bigint`, в ответе API `points`. Курсы: в конфиге десятичные строки, в базе целое `usd_rate_e8 bigint`, курс × 10^8 (1.08 = 108000000).
- Вычислений с деньгами, курсами и очками во `float` не делать. `bigint` драйвер `pg` отдаёт строкой, для вычислений брать `BigInt`, а не `number`. Исключение: `points` в ответе API это число JSON, точное до 2^53.
- Строка `bets` это событие, а не ставка. Очки даёт только строка `settled`, у которой нет строки `rollback` с тем же `bet_id`.
- `bets` только дописывать: ни `UPDATE`, ни `DELETE`.
- События сохраняются пачками через `BatchCollector` (`src/messaging/batch-collector.ts`, решение 23), но ack, повтор и недоставленные у каждого сообщения свои: ошибка одного не должна задевать соседей.
- Ставка и итоги сохраняются в одной транзакции (решение 2), событие есть в `bets` только вместе с учётом в `player_stats`. Итоги меняет только `PlayerStatsUpdater`: сначала `lockPlayers` (строки `players` по порядку `player_id`), потом вставка в `bets`, потом `addToTotals`. Блокировки описаны в комментариях к таблицам (`comment` в entity и `COMMENT ON TABLE` в миграции): при изменении исправить оба места. База эту блокировку не навязывает: менять `player_stats` в обход `PlayerStatsUpdater` не допускается. Лидерборд читает `player_stats`.
- Воркеров может быть несколько (решение 26), но скорость они почти не поднимают (решение 29). При изменении записи в `bets` или итогов проверить гонки: `test/two-workers.e2e-spec.ts`.
- В `INSERT` через TypeORM с `orIgnore()` и `returning()` указывать `updateEntity(false)`: иначе объекты получат чужие ключи.
- На порядок событий не полагаться: `bet.rollback` может прийти раньше `bet.settled`. Любое событие может прийти повторно.
- Подтверждать сообщение (ack) только после фиксации транзакции, а при переносе в недоставленные после подтверждения брокера. Временные ошибки повторять без ограничения через `nack` с возвратом и случайной растущей паузой, остальные по таблице в решении 6. В недоставленные публиковать из воркера с заголовком `error_type` (решение 20), новую метку добавить в таблицу там же.
- `synchronize` не включать. Новую entity и новую миграцию добавить в `src/database/database-options.ts`.
- Проект на ESM: относительные импорты заканчиваются на `.js`. Тесты на Vitest (`vi.fn()`, а не `jest.fn()`).
- Неясное место задания записать в `DECISIONS.md`: домен и контракт API в «Вопросы к заказчику» с предварительным вариантом, остальное решить и записать в «Технические решения». Писать для читателя без контекста: сначала что решили, затем цена и коротко, почему не иначе. Подробные замеры выносить в `docs/measurements.md`, отменённое решение переносить в `docs/deprecated/decisions.md`.
- При изменении топологии, обработки событий или лидерборда, а также при изменении решения или вопроса в `DECISIONS.md` обновить схемы в `docs/architecture.md`.

## Проверка перед сдачей
`npm run build && npm run lint && npm test && npm run test:e2e`

После изменения entity или миграции схемы должны совпадать, команда ниже не должна предлагать запросов:
`node node_modules/typeorm/cli.js schema:log -d dist/database/data-source.js`
