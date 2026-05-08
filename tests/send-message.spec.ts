/**
 * Test suite: Sending a text message in the Matrix web client (Element Web)
 *
 * Covers:
 *  TC-001  — Successful send: message appears in the timeline        [E2E / UI]
 *  TC-002  — Send to non-existent room                               [API]
 *  TC-003  — Send with invalid / expired token                       [API]
 *  TC-004  — Idempotency: same txnId must not create duplicate       [API]
 *
 * TC-001 is a full E2E test driven through the browser.
 * TC-002 / TC-003 / TC-004 are API-level tests using Playwright's request
 * context — they do not require a visible browser and are much faster and
 * more stable than UI tests for negative / contract scenarios.
 */

import { test, expect } from '@playwright/test';
import { LoginPage } from '../pages/LoginPage';
import { RoomPage } from '../pages/RoomPage';
import { MatrixApiClient } from '../helpers/apiClient';

// ─── Configuration (from .env) ────────────────────────────────────────────────

const USERNAME    = process.env.MATRIX_USERNAME    ?? '';
const PASSWORD    = process.env.MATRIX_PASSWORD    ?? '';
const HOMESERVER  = process.env.MATRIX_HOMESERVER  ?? 'https://matrix.org';
const ROOM_ID     = process.env.MATRIX_ROOM_ID     ?? '';
const ROOM_NAME   = process.env.MATRIX_ROOM_NAME   ?? '';

// Guard: fail fast with a clear error if required config is missing
test.beforeAll(() => {
  if (!USERNAME || !PASSWORD || !ROOM_ID || !ROOM_NAME) {
    throw new Error(
      'Required environment variables are not set.\n' +
      'Copy .env.example → .env and fill in MATRIX_USERNAME, MATRIX_PASSWORD, ' +
      'MATRIX_ROOM_ID, MATRIX_ROOM_NAME.'
    );
  }
});

// ─── TC-001: E2E — successful send ───────────────────────────────────────────

test.describe('TC-001 | E2E: Successful message send', () => {
  // Each test gets a fresh browser context → no shared session state
  test.use({ storageState: undefined });

  test('User logs in, opens a room, sends a message, and sees it in the feed', async ({
    page,
  }) => {
    const testMessage = `Automated test — ${new Date().toISOString()}`;

    const loginPage = new LoginPage(page);
    const roomPage  = new RoomPage(page);

    // ── Step 1: Login ──────────────────────────────────────────────────────
    await loginPage.login(USERNAME, PASSWORD);
    await loginPage.assertLoggedIn();

    // ── Step 2: Open the room ──────────────────────────────────────────────
    await roomPage.openRoom(ROOM_NAME);

    // Sanity: composer must be ready before we try to type
    await expect(roomPage.composer).toBeVisible({ timeout: 15_000 });

    // ── Step 3: Send the message ───────────────────────────────────────────
    await roomPage.sendMessage(testMessage);

    // After sending, the composer should clear itself
    await expect(roomPage.composer).toHaveText('', { timeout: 5_000 });

    // ── Step 4: Assert the message appears in the timeline ─────────────────
    // The UI updates asynchronously via the /sync long-poll;
    // expect(...).toBeVisible() will retry until the timeout.
    await roomPage.assertMessageVisible(testMessage, 20_000);
  });
});

// ─── TC-002 / TC-003 / TC-004: API-level tests ───────────────────────────────

/**
 * These tests call the Matrix API directly via Playwright's APIRequestContext.
 * They share a single authenticated client (set up once in beforeAll) for speed.
 */
test.describe('TC-002–004 | API contract tests', () => {
  let apiClient: MatrixApiClient;

  test.beforeAll(async ({ request }) => {
    // Obtain a real access token by logging in via the API
    apiClient = await MatrixApiClient.login(request, HOMESERVER, USERNAME, PASSWORD);
  });

  // ── TC-002: Non-existent room ────────────────────────────────────────────
  test('TC-002 | Send to non-existent room returns 403 or 404', async ({
    request,
  }) => {
    const fakeRoomId = '!nonexistent_room_does_not_exist:matrix.org';
    const txnId = `txn_tc002_${Date.now()}`;

    const response = await apiClient.sendEvent(fakeRoomId, 'm.room.message', txnId, {
      msgtype: 'm.text',
      body: 'This should not be delivered',
    });

    // Matrix spec: 403 if user is not a member, 404 if room is unknown to the server
    expect(
      [403, 404],
      `Expected 403 or 404 for unknown room, got ${response.status()}`
    ).toContain(response.status());

    const body = await response.json();
    expect(body).toHaveProperty('errcode');
    // errcode must be one of the Matrix-defined error codes
    expect(['M_FORBIDDEN', 'M_NOT_FOUND', 'M_UNKNOWN']).toContain(body.errcode);
    expect(body).toHaveProperty('error');

    // Human-readable assertion message for the test report
    console.info(
      `TC-002 response: ${response.status()} — errcode: ${body.errcode}, error: "${body.error}"`
    );
  });

  // ── TC-003: Invalid token ────────────────────────────────────────────────
  test('TC-003 | Send with invalid token returns 401 M_UNKNOWN_TOKEN', async ({
    request,
  }) => {
    const invalidClient = new MatrixApiClient(
      request,
      HOMESERVER,
      'invalid_token_abc123xyz'
    );
    const txnId = `txn_tc003_${Date.now()}`;

    const response = await invalidClient.sendEvent(
      ROOM_ID,
      'm.room.message',
      txnId,
      { msgtype: 'm.text', body: 'Unauthorized send attempt' }
    );

    expect(response.status()).toBe(401);

    const body = await response.json();
    expect(body).toHaveProperty('errcode', 'M_UNKNOWN_TOKEN');
    expect(body).toHaveProperty('error');
    // soft_logout indicates whether the client should silently re-auth or fully log out
    expect(body).toHaveProperty('soft_logout');
    expect(typeof body.soft_logout).toBe('boolean');

    console.info(
      `TC-003 response: 401 — errcode: ${body.errcode}, soft_logout: ${body.soft_logout}`
    );
  });

  // ── TC-004: Idempotency ──────────────────────────────────────────────────
  test('TC-004 | Repeat request with same txnId returns same event_id and no duplicate', async ({
    request,
  }) => {
    // Use a fixed, predictable txnId for this test run
    const txnId = `txn_idem_${Date.now()}`;
    const messageText = `Idempotency check — ${txnId}`;
    const body = { msgtype: 'm.text', body: messageText };

    // ── First send ────────────────────────────────────────────────────────
    const response1 = await apiClient.sendEvent(
      ROOM_ID,
      'm.room.message',
      txnId,
      body
    );
    expect(response1.status()).toBe(200);
    const json1 = await response1.json();
    expect(json1).toHaveProperty('event_id');
    const eventId1: string = json1.event_id;

    // ── Second send — same txnId ──────────────────────────────────────────
    const response2 = await apiClient.sendEvent(
      ROOM_ID,
      'm.room.message',
      txnId,
      body
    );
    expect(response2.status()).toBe(200);
    const json2 = await response2.json();
    expect(json2).toHaveProperty('event_id');
    const eventId2: string = json2.event_id;

    // ── Core assertion: same event_id ─────────────────────────────────────
    expect(
      eventId2,
      'Repeat request with same txnId must return the SAME event_id (no duplicate created)'
    ).toBe(eventId1);

    // ── Verify no duplicate in room history ───────────────────────────────
    const messages = await apiClient.getRoomMessages(ROOM_ID, 50);
    const matchingEvents = messages.chunk.filter(
      (event) =>
        event.type === 'm.room.message' &&
        event.content?.body === messageText
    );

    expect(
      matchingEvents.length,
      `Expected exactly 1 message with body "${messageText}", found ${matchingEvents.length}`
    ).toBe(1);

    // Also confirm the stored event_id matches
    expect(matchingEvents[0].event_id).toBe(eventId1);

    console.info(
      `TC-004 passed: event_id=${eventId1}, found ${matchingEvents.length} occurrence(s) in history`
    );
  });
});
