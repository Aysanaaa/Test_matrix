import { Page, Locator, expect } from '@playwright/test';

/**
 * RoomPage — Page Object for interacting with a Matrix room in Element Web.
 *
 * Covers:
 *  - Opening a room from the room list
 *  - Composing and sending a text message
 *  - Verifying the message appears in the timeline
 *
 * Selector notes:
 *  - Room list items: matched by their accessible name (room name / alias).
 *  - Composer: Element exposes data-testid="wysiwyg-composer-editor" on the
 *    rich-text editor and a plain <div contenteditable> inside
 *    .mx_SendMessageComposer for the plain-text composer. We try both.
 *  - Send button: data-testid="sendmessagebtn" (stable across recent versions).
 *  - Timeline messages: each event tile wraps body text in a <span> inside
 *    [data-testid^="eventTile"] or .mx_EventTile. We locate by text content.
 */
export class RoomPage {
  readonly page: Page;

  // Composer — supports both plain-text and WYSIWYG modes
  readonly composer: Locator;
  readonly sendButton: Locator;

  // Timeline container
  readonly timeline: Locator;

  constructor(page: Page) {
    this.page = page;

    this.composer = page
      .locator('[data-testid="wysiwyg-composer-editor"]')
      .or(page.locator('.mx_SendMessageComposer [contenteditable="true"]'))
      .first();

    this.sendButton = page
      .locator('[data-testid="sendmessagebtn"]')
      .or(page.getByRole('button', { name: /send message/i }))
      .first();

    this.timeline = page
      .locator('[data-testid="room-view-body"]')
      .or(page.locator('.mx_RoomView_body'))
      .first();
  }

  /**
   * Open a room by its display name or alias.
   *
   * Strategy: click the matching item in the left-panel room list.
   * Fallback: use the search/spotlight dialog if the room is not in the list.
   */
  async openRoom(roomNameOrAlias: string): Promise<void> {
    // First attempt: room list (already joined rooms)
    const roomListItem = this.page
      .getByRole('treeitem', { name: new RegExp(roomNameOrAlias, 'i') })
      .or(
        this.page.locator('[data-testid="room-tile"]', {
          hasText: roomNameOrAlias,
        })
      )
      .first();

    if (await roomListItem.isVisible({ timeout: 5_000 }).catch(() => false)) {
      await roomListItem.click();
    } else {
      // Fallback: open Spotlight search (Ctrl+K)
      await this.page.keyboard.press('Control+k');
      const spotlightInput = this.page.getByPlaceholder(/find a room/i).or(
        this.page.locator('[data-testid="spotlight-dialog-filter"]')
      );
      await spotlightInput.waitFor({ state: 'visible', timeout: 8_000 });
      await spotlightInput.fill(roomNameOrAlias);

      const spotlightResult = this.page
        .locator('[data-testid="spotlight-result"]', { hasText: roomNameOrAlias })
        .first();
      await spotlightResult.waitFor({ state: 'visible', timeout: 8_000 });
      await spotlightResult.click();
    }

    // Wait until the composer is ready — confirms the room view loaded
    await expect(this.composer).toBeVisible({ timeout: 15_000 });
  }

  /**
   * Type a message into the composer and send it.
   *
   * Uses keyboard Enter to submit — mirrors real user behaviour and avoids
   * relying solely on the send button locator.
   */
  async sendMessage(text: string): Promise<void> {
    await this.composer.click();
    await this.composer.fill(text);

    // Prefer button click; fall back to keyboard Enter
    if (await this.sendButton.isVisible({ timeout: 2_000 }).catch(() => false)) {
      await this.sendButton.click();
    } else {
      await this.composer.press('Enter');
    }
  }

  /**
   * Returns a locator for a specific message text in the timeline.
   *
   * Element renders each message body inside .mx_EventTile_body (or equivalent).
   * We locate by the containing role="listitem" that includes the text — this is
   * more robust than targeting the inner span directly.
   */
  getMessageLocator(text: string): Locator {
    // Prefer a scoped search within the timeline
    return this.timeline
      .getByText(text, { exact: false })
      .first();
  }

  /**
   * Assert that a message with the given text is visible in the timeline.
   * Polls until the element appears (handles async delivery / /sync latency).
   */
  async assertMessageVisible(text: string, timeoutMs = 15_000): Promise<void> {
    await expect(this.getMessageLocator(text)).toBeVisible({ timeout: timeoutMs });
  }

  /**
   * Assert that a message does NOT appear in the timeline.
   * Useful for verifying idempotency (no duplicate) or failed sends.
   */
  async assertMessageNotVisible(text: string): Promise<void> {
    await expect(this.getMessageLocator(text)).not.toBeVisible();
  }

  /**
   * Count how many instances of a message appear in the timeline.
   * Used in idempotency checks — should be exactly 1 after two sends with same txnId.
   */
  async countMessages(text: string): Promise<number> {
    return await this.timeline
      .getByText(text, { exact: true })
      .count();
  }
}
