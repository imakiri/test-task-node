# Схемы сервиса

Номера «вопрос N» и «решение N» ведут к пунктам `DECISIONS.md`. Оранжевый пунктир: предварительное поведение, вопрос к заказчику.

## Интеграции

Сервис состоит из двух процессов из одного образа, общая у них только база (решение 16):
1. Воркер (`src/main-worker.ts`) сохраняет события из очереди в базу и в той же транзакции обновляет итоги игроков. Воркеров может быть несколько (решение 26).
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
  end

  subgraph worker_process["Процесс worker"]
    worker["Поток 1: обработчик событий"]
  end

  subgraph api_process["Процесс api"]
    controller["Поток 2: контроллер<br/>GET /leaderboard"]
  end

  rates["config/currency-rates.json<br/>курсы к USD, читаются при старте<br/>формат: вопрос 4"]
  migrate["migrate<br/>миграции до старта worker и api"]

  subgraph postgres["PostgreSQL"]
    db[("players, bets,<br/>player_stats")]
  end

  source -->|"bet.settled, bet.rollback"| exchange
  produce -->|"bet.settled, bet.rollback"| exchange
  exchange --> queue
  queue -->|"доставка"| worker
  worker -.->|"ack после COMMIT"| queue
  queue -->|"превышен лимит обрывов соединения"| dlx
  worker -->|"ошибка с заголовком error_type"| dlx
  dlq -.->|"npm run replay<br/>по error_type"| replay
  replay -.-> queue
  dlx --> dlq
  rates --> worker
  worker -->|"bets и player_stats<br/>одной транзакцией"| db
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
  prometheus[("Prometheus")]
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
  saved -->|"да, данные те же"| ack(["ack"])
  saved -->|"да, данные или игрок другие<br/>вопросы 9 и 15"| dead_letter
  saved -->|"нет такого события"| lock
  subgraph transaction["Одна транзакция на пачку: решения 2 и 23"]
    lock["Заблокировать строки игроков<br/>в players по порядку player_id"] --> insert["Вставить новые события<br/>пачки в bets"]
    insert --> sum["Сложить их по игрокам:<br/>settled: принятые + 1, очки, чистый выигрыш<br/>rollback: отменённые + 1"]
    sum --> subtract["Вычесть очки и чистый выигрыш ставок,<br/>у которых теперь есть оба события"]
    subtract --> update["UPDATE player_stats<br/>одна строка на игрока"]
  end
  update -->|"COMMIT"| ack

  dead_letter["Опубликовать в bet_events_dead_letter<br/>с заголовком error_type,<br/>после подтверждения ack: решение 20"] --> dead

  transaction -.->|"база не приняла одну запись"| split["Делить пачку пополам,<br/>пока эта запись не останется одна<br/>остальные сохранить: решение 23"] -.-> error

  error(["Другая ошибка на любом шаге"]) --> kind{"Ошибка временная?<br/>база недоступна, deadlock"}
  kind -->|"да"| nack["Случайная растущая пауза<br/>nack с возвратом в очередь<br/>без ограничения попыток: решение 6"] --> retry(["Повторная доставка"])
  kind -->|"нет, неожиданная"| limit{"Лимит повторов<br/>исчерпан?"}
  limit -->|"нет"| reject["Такая же пауза<br/>reject с возвратом в очередь"] --> retry
  limit -->|"да"| dead_letter
  dead(["tournament_bet_events_dead_letter"])

  classDef open fill:#fff3e0,stroke:#e65100,color:#3e2723,stroke-dasharray:5 4
  class valid,points open
```

Проверка на повтор, транзакция и ошибки базы относятся к пачке, остальное к каждому событию отдельно, включая ack и недоставленные. Пачки с общими игроками ждут друг друга на блокировке. Если событие успела сохранить другая пачка, вставка его пропускает, в итоги оно не прибавляется, а проверка на повтор выполняется заново.

При любом порядке `bet.settled` и `bet.rollback` итог в `player_stats` одинаковый: оба счётчика + 1, очки и чистый выигрыш без изменений. Совпадение итогов с `bets` проверяет `npm run check:totals`.

## Поток 2: обработка HTTP-запроса

```mermaid
flowchart TD
  request(["GET /leaderboard"]) --> stats["Прочитать player_stats<br/>итоги за всё время: вопрос 13<br/>свежесть: вопрос 21"]
  stats --> rank["Упорядочить по points_hundredths<br/>при равной сумме место одинаковое:<br/>вопрос 11"]
  rank --> top["Взять первые 100"]
  top --> header{"Есть заголовок<br/>X-Player-Id?"}
  header -->|"нет"| anonymous(["200: только top_100<br/>вопрос 12"])
  header -->|"да"| position["player_position = 1 + число игроков,<br/>у которых очков больше<br/>нет очков = 0 очков: вопрос 12"]
  position --> response(["200: top_100 и player_position"])

  classDef open fill:#fff3e0,stroke:#e65100,color:#3e2723,stroke-dasharray:5 4
  class stats,rank,anonymous,position open
```
