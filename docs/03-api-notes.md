# API: отправка текстового сообщения (Matrix Client-Server API)

---

## 1. Структура запроса

### Метод и URL

```
PUT /_matrix/client/v3/rooms/{roomId}/send/{eventType}/{txnId}
```

### URL-параметры

| Параметр | Формат | Пример | Обязателен |
|---|---|---|---|
| `roomId` | `!localpart:server` | `!abc123:matrix.org` | да |
| `eventType` | строка | `m.room.message` | да |
| `txnId` | любая строка | `txn_1716800000000_a3f7` | да |

**`txnId`** — генерируется клиентом, уникален в рамках одного устройства и пользователя. Рекомендуемый формат: `m{timestamp}{random}` или UUID v4. Значение сохраняется сервером для обеспечения идемпотентности.

### Заголовки

```http
Content-Type: application/json
Authorization: Bearer <access_token>
```

`access_token` — строка, полученная при входе через `POST /_matrix/client/v3/login`. Передаётся только в заголовке (не в query string — устаревший подход, исключён в Matrix v1.1).

### Тело запроса

Минимальное тело для обычного текстового сообщения:

```json
{
  "msgtype": "m.text",
  "body": "Hello, World!"
}
```

| Поле | Тип | Обязателен | Описание |
|---|---|---|---|
| `msgtype` | string | **да** | Подтип сообщения. `m.text` — обычный текст |
| `body` | string | **да** | Текст сообщения в plain-text формате |
| `format` | string | нет | Указывает формат `formatted_body`, например `org.matrix.custom.html` |
| `formatted_body` | string | нет | HTML-версия текста (только если `format` задан) |

Пример с HTML-форматированием:

```json
{
  "msgtype": "m.text",
  "body": "Hello, **World**!",
  "format": "org.matrix.custom.html",
  "formatted_body": "Hello, <strong>World</strong>!"
}
```

---

## 2. Ожидаемые ответы сервера

### ✅ Успешная отправка — `200 OK`

```json
{
  "event_id": "$HEr8p3Kj5_abc123:matrix.org"
}
```

Ключевое поле — **`event_id`**. Это глобально уникальный идентификатор события на сервере.

**Что клиент должен делать с `event_id`:**
- Считать сообщение «принятым» сервером
- Связать локальное (optimistic) состояние с серверным (убрать индикатор «pending»)
- Использовать при retry для сравнения с новым ответом (idempotency check)
- Отобразить статус «доставлено» (галочка / «sent»)

### ❌ Несуществующая или недоступная комната

**`403 Forbidden`** — комната существует, но пользователь не является её членом или не имеет прав:

```json
{
  "errcode": "M_FORBIDDEN",
  "error": "You are not a member of this room"
}
```

**`404 Not Found`** — `roomId` не известен серверу:

```json
{
  "errcode": "M_NOT_FOUND",
  "error": "Unknown room"
}
```

### ❌ Отсутствующий или невалидный токен

**`401 Unauthorized`**:

```json
{
  "errcode": "M_UNKNOWN_TOKEN",
  "error": "Invalid access token passed.",
  "soft_logout": false
}
```

Поле `soft_logout`:
- `false` — жёсткий разлогин: клиент должен полностью очистить сессию
- `true` — мягкий разлогин: предложить повторный вход без полного сброса (используется при принудительном сбросе токена администратором)

**`400 Bad Request`** — запрос без заголовка `Authorization`:

```json
{
  "errcode": "M_MISSING_TOKEN",
  "error": "Missing access token"
}
```

### ❌ Невалидное тело запроса

**`400 Bad Request`** — отсутствуют обязательные поля (`msgtype`, `body`):

```json
{
  "errcode": "M_BAD_JSON",
  "error": "Must include a 'body' field"
}
```

---

## 3. Проверка идемпотентности

### Подход к проверке

**Шаг 1 — Первый запрос:**
```http
PUT /_matrix/.../send/m.room.message/txn-idem-001
Authorization: Bearer <token>
Content-Type: application/json

{"msgtype": "m.text", "body": "Idempotency test message"}
```
→ Получить `event_id_1`

**Шаг 2 — Повторный запрос с тем же `txnId`:**
```http
PUT /_matrix/.../send/m.room.message/txn-idem-001   ← тот же txnId
Authorization: Bearer <token>
Content-Type: application/json

{"msgtype": "m.text", "body": "Idempotency test message"}
```
→ Получить `event_id_2`

**Шаг 3 — Основная проверка:**
```
assert event_id_1 === event_id_2
```

**Шаг 4 — Проверка истории комнаты:**
```http
GET /_matrix/client/v3/rooms/{roomId}/messages?dir=b&limit=50
Authorization: Bearer <token>
```
→ Найти все события с `content.body == "Idempotency test message"` → должно быть **ровно одно**.

### Граничный случай: изменённое тело при том же `txnId`

```http
PUT /_matrix/.../send/m.room.message/txn-idem-001   ← тот же txnId
{"msgtype": "m.text", "body": "DIFFERENT TEXT"}     ← другое содержимое
```

По спецификации Matrix: сервер **обязан** вернуть оригинальный `event_id` и **не создавать** новое событие. Это критично для клиентов с retry-логикой: идемпотентность привязана к `txnId`, а не к содержимому тела.

### Почему это важно в продакшене

- Пользователь нажал «Отправить», ответ не пришёл из-за обрыва сети
- Клиент делает retry с тем же `txnId`
- Без идемпотентности пользователь увидит два одинаковых сообщения
- С идемпотентностью — одно, `event_id` совпадает, клиент корректно обновляет состояние

### Дополнительные проверки при тестировании идемпотентности

| Кейс | txnId | Тело | Ожидаемый результат |
|---|---|---|---|
| Первый запрос | `txn-001` | `{body: "X"}` | 200, `event_id = $A` |
| Повтор — то же тело | `txn-001` | `{body: "X"}` | 200, `event_id = $A` (тот же) |
| Повтор — другое тело | `txn-001` | `{body: "Y"}` | 200, `event_id = $A` (тот же, тело игнорируется) |
| Новый `txnId` | `txn-002` | `{body: "X"}` | 200, `event_id = $B` (новое событие) |
