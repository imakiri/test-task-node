# Схемы сервиса

Номера «вопрос N» и «решение N» ведут к пунктам `DECISIONS.md`. Оранжевый пунктир: предварительное поведение, вопрос к заказчику.

## Интеграции

Сервис состоит из двух процессов из одного образа, общая у них только база (решение 16):
1. Воркер (`src/main-worker.ts`) сохраняет события из очереди в базу, а затем через вторую очередь обновляет итоги игроков. Воркеров может быть несколько (решение 26).
2. API (`src/main-api.ts`) обрабатывает HTTP-запросы и только читает базу, с RabbitMQ не связан. Его спецификация лежит в `docs/openapi.json`, страница для чтения и отправки запросов открывается на `/docs`.

```mermaid
flowchart TB
  source["Источник ставок<br/>внешняя система"]
  produce["npm run produce<br/>продюсер для проверки"]
  client["Клиент"]

  subgraph rabbitmq["RabbitMQ"]
    exchange{{"bet_events<br/>topic exchange"}}
    queue[["tournament_bet_events<br/>quorum"]]
    dlx{{"bet_events_dead_letter<br/>fanout exchange"}}
    dlq[["tournament_bet_events_dead_letter<br/>quorum"]]
    replay{{"tournament_bet_events_replay<br/>direct exchange"}}
    stats_queue[["tournament_player_stats<br/>quorum"]]
  end

  subgraph worker_process["Процесс worker"]
    worker["Поток 1: обработчик событий"]
    stats_worker["Поток 2: обновление итогов"]
  end

  subgraph api_process["Процесс api"]
    controller["Поток 3: контроллер<br/>GET /leaderboard"]
  end

  rates["config/currency-rates.json<br/>курсы к USD, читаются при старте<br/>формат: вопрос 4"]
  migrate["migrate<br/>миграции до старта worker и api"]

  subgraph postgres["PostgreSQL"]
    db[("players, player_stats,<br/>bets, bets_counted")]
  end

  source -->|"bet.settled, bet.rollback"| exchange
  produce -->|"bet.settled, bet.rollback"| exchange
  exchange --> queue
  queue -->|"доставка"| worker
  worker -.->|"ack после сохранения"| queue
  queue -->|"больше 5 обрывов соединения"| dlx
  worker -->|"ошибка с заголовком error_type"| dlx
  dlq -.->|"npm run replay<br/>по error_type"| replay
  replay -.-> queue
  dlx --> dlq
  rates --> worker
  worker -->|"запись в bets"| db
  worker -->|"ключ сохранённого события"| stats_queue
  stats_queue -->|"доставка"| stats_worker
  stats_worker -.->|"ack после COMMIT"| stats_queue
  stats_worker -->|"player_stats, bets_counted"| db
  client -->|"HTTP, X-Player-Id"| controller
  controller -->|"чтение"| db
  migrate -->|"схема"| db

  classDef open fill:#fff3e0,stroke:#e65100,color:#3e2723,stroke-dasharray:5 4
  class rates open
```

### Мониторинг

Запускается отдельно, одним из двух профилей compose (решение 22): `monitoring-with-grafana` поднимает всё, `monitoring` то же без Grafana, для тех, у кого она уже есть. Без них сервис работает так же.

```mermaid
flowchart LR
  subgraph service["Сервис"]
    api_metrics["api<br/>:9464/metrics"]
    worker_metrics["worker<br/>:9465/metrics"]
    rabbitmq_metrics["RabbitMQ<br/>:15692/metrics/detailed"]
  end
  cadvisor["cAdvisor<br/>CPU и память контейнеров"]
  prometheus[("Prometheus<br/>опрос раз в секунду")]
  grafana["Grafana: контейнер<br/>или уже установленная<br/>дашборд tournament"]
  api_metrics --> prometheus
  worker_metrics --> prometheus
  rabbitmq_metrics --> prometheus
  cadvisor --> prometheus
  prometheus --> grafana
```

Стрелки показывают, куда идут данные: запросы отправляют Prometheus и Grafana.

## Поток 1: приём события

```mermaid
flowchart TD
  start(["Сообщение из tournament_bet_events"]) --> valid{"Тело соответствует<br/>схеме события?<br/>формат сумм и валюты:<br/>вопросы 18 и 19"}
  valid -->|"нет"| dead_letter
  valid -->|"да"| type{"Ключ маршрутизации"}

  type -->|"bet.settled"| currency{"Валюта есть<br/>в конфиге?"}
  currency -->|"нет"| dead_letter
  currency -->|"да"| points["points_hundredths = win_amount<br/>в центах USD по usd_rate_e8<br/>курс из текущего конфига: вопрос 4<br/>доли цента отбрасываются: вопрос 8<br/>только win_amount: вопрос 10<br/>отдельно чистый выигрыш в центах USD"]
  points --> saved
  type -->|"bet.rollback<br/>betId и playerId: вопрос 9"| saved

  saved{"Ставка уже есть<br/>в bets?"}
  saved -->|"нет такого события"| insert["Вставить в bets одним INSERT<br/>с событиями пачки: до 200 штук<br/>или 50 мс с первого, решение 23"] --> publish
  saved -->|"да, данные те же"| publish
  saved -->|"да, данные или игрок другие<br/>вопросы 9 и 15"| dead_letter
  publish["Опубликовать bet_id и bet_action<br/>в tournament_player_stats: решение 2"] --> ack(["после подтверждения ack"])

  dead_letter["Опубликовать в bet_events_dead_letter<br/>с заголовком error_type,<br/>после подтверждения ack: решение 20"] --> dead

  insert -.->|"база не приняла одну запись"| split["Делить пачку пополам,<br/>пока эта запись не останется одна<br/>остальные сохранить: решение 23"] -.-> error

  error(["Другая ошибка на любом шаге"]) --> kind{"Ошибка временная?<br/>база недоступна, deadlock"}
  kind -->|"да"| nack["Случайная пауза от 0 до<br/>min(60 с, 1 с × 2^попытка)<br/>nack с возвратом в очередь<br/>без ограничения попыток: решение 6"] --> retry(["Повторная доставка"])
  kind -->|"нет, неожиданная"| limit{"Повторов<br/>уже было 5?"}
  limit -->|"нет"| reject["Такая же пауза<br/>reject с возвратом в очередь"] --> retry
  limit -->|"да"| dead_letter
  dead(["tournament_bet_events_dead_letter"])

  classDef open fill:#fff3e0,stroke:#e65100,color:#3e2723,stroke-dasharray:5 4
  class valid,points open
```

Проверка на повтор, вставка и ошибки базы относятся к пачке, остальное к каждому событию отдельно, включая ack и недоставленные. Повтор события тоже публикует сообщение: воркер мог упасть между вставкой и публикацией. Лишнее сообщение отсекает `bets_counted` (решение 2).

## Поток 2: обновление итогов игрока

```mermaid
flowchart TD
  start(["Пачка из tournament_player_stats:<br/>до 200 штук или 50 мс с первого"]) --> lock
  subgraph stats["Одна транзакция на пачку: решение 2"]
    lock["Взять advisory lock итогов:<br/>пачки идут по одной, чтение<br/>и автоочистка не блокируются<br/>решение 27"] --> count["Вставить ключи bet_id, bet_action<br/>в bets_counted"] --> any{"Есть новые<br/>ключи?"}
    any -->|"да"| sum["Сложить по игрокам новые события:<br/>settled: принятые + 1, очки, чистый выигрыш<br/>rollback: отменённые + 1"]
    sum --> subtract["Вычесть очки и чистый выигрыш ставок,<br/>у которых теперь учтены оба события"]
    subtract --> update["UPDATE player_stats<br/>одна строка на игрока"]
  end
  any -->|"нет, всё повторы"| ack
  update --> ack(["COMMIT, ack всей пачки"])
  error(["Любая ошибка"]) --> nack["ROLLBACK, случайная растущая пауза,<br/>nack каждого сообщения с возвратом,<br/>без ограничения попыток"] --> retry(["Повторная доставка"])
```

При любом порядке `bet.settled` и `bet.rollback` итог в `player_stats` одинаковый: оба счётчика + 1, очки и чистый выигрыш без изменений. Совпадение итогов с `bets` проверяет `npm run check:totals`.

## Поток 3: обработка HTTP-запроса

```mermaid
flowchart TD
  request(["GET /leaderboard"]) --> stats["Прочитать player_stats<br/>итоги за всё время: вопрос 13<br/>возможно отставание: вопрос 21"]
  stats --> rank["Упорядочить по points_hundredths<br/>при равной сумме место одинаковое:<br/>вопрос 11"]
  rank --> top["Взять первые 100"]
  top --> header{"Есть заголовок<br/>X-Player-Id?"}
  header -->|"нет"| anonymous(["200: только top_100<br/>вопрос 12"])
  header -->|"да"| position["player_position = 1 + число игроков,<br/>у которых очков больше<br/>нет очков = 0 очков: вопрос 12"]
  position --> response(["200: top_100 и player_position"])

  classDef open fill:#fff3e0,stroke:#e65100,color:#3e2723,stroke-dasharray:5 4
  class stats,rank,anonymous,position open
```
