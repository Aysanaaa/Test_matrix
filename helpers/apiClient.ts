import { APIRequestContext, expect } from '@playwright/test';

/**
 * MatrixApiClient — thin wrapper around the Matrix Client-Server API.
 *
 * Used in tests that need to:
 *  - Verify server-side state independently of the UI
 *  - Set up / tear down test data via API (e.g., send a seeding message)
 *  - Assert idempotency by inspecting raw API responses
 *
 * All methods use Playwright's `request` context so they share the
 * same test reporting and respect the configured timeout.
 */
export class MatrixApiClient {
  private readonly request: APIRequestContext;
  private readonly homeserver: string;
  private readonly accessToken: string;

  constructor(
    request: APIRequestContext,
    homeserver: string,
    accessToken: string
  ) {
    this.request = request;
    this.homeserver = homeserver.replace(/\/$/, ''); // strip trailing slash
    this.accessToken = accessToken;
  }

  // ─── Endpoints ──────────────────────────────────────────────────────────────

  /**
   * PUT /_matrix/client/v3/rooms/{roomId}/send/{eventType}/{txnId}
   *
   * Sends a Matrix room event. For a plain text message use:
   *   eventType = 'm.room.message'
   *   body      = { msgtype: 'm.text', body: '<text>' }
   *
   * @returns The raw Playwright APIResponse for flexible assertion.
   */
  async sendEvent(
    roomId: string,
    eventType: string,
    txnId: string,
    body: Record<string, unknown>
  ) {
    const url = `${this.homeserver}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/send/${eventType}/${txnId}`;

    return this.request.put(url, {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.accessToken}`,
      },
      data: body,
    });
  }

  /**
   * Convenience wrapper: send a plain text message (m.room.message / m.text).
   *
   * @returns Parsed JSON response body (should contain `event_id` on 200 OK).
   */
  async sendTextMessage(
    roomId: string,
    text: string,
    txnId?: string
  ): Promise<{ event_id: string }> {
    const id = txnId ?? `txn_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const response = await this.sendEvent(roomId, 'm.room.message', id, {
      msgtype: 'm.text',
      body: text,
    });

    expect(response.status()).toBe(200);
    const json = await response.json();
    expect(json).toHaveProperty('event_id');
    return json as { event_id: string };
  }

  /**
   * GET /_matrix/client/v3/rooms/{roomId}/messages
   *
   * Fetches the latest messages from a room (newest-first using dir=b).
   * Used to verify idempotency: count events with a specific body.
   */
  async getRoomMessages(
    roomId: string,
    limit = 20
  ): Promise<MatrixRoomMessagesResponse> {
    const url =
      `${this.homeserver}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/messages` +
      `?dir=b&limit=${limit}`;

    const response = await this.request.get(url, {
      headers: { Authorization: `Bearer ${this.accessToken}` },
    });

    expect(response.status()).toBe(200);
    return response.json() as Promise<MatrixRoomMessagesResponse>;
  }

  /**
   * POST /_matrix/client/v3/login
   *
   * Obtains an access token for a user.
   * Useful for setting up test fixtures without going through the UI.
   */
  static async login(
    request: APIRequestContext,
    homeserver: string,
    username: string,
    password: string
  ): Promise<MatrixApiClient> {
    const url = `${homeserver.replace(/\/$/, '')}/_matrix/client/v3/login`;
    const response = await request.post(url, {
      headers: { 'Content-Type': 'application/json' },
      data: {
        type: 'm.login.password',
        identifier: { type: 'm.id.user', user: username },
        password,
      },
    });

    expect(response.status(), 'Matrix login should return 200').toBe(200);
    const body = await response.json();
    expect(body, 'Login response must contain access_token').toHaveProperty('access_token');

    return new MatrixApiClient(request, homeserver, body.access_token as string);
  }
}

// ─── Types ────────────────────────────────────────────────────────────────────

export interface MatrixEvent {
  event_id: string;
  type: string;
  sender: string;
  origin_server_ts: number;
  content: {
    msgtype?: string;
    body?: string;
    [key: string]: unknown;
  };
}

export interface MatrixRoomMessagesResponse {
  start: string;
  end: string;
  chunk: MatrixEvent[];
}
