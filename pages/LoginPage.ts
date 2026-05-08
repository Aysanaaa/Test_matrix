import { Page, Locator, expect } from '@playwright/test';

/**
 * LoginPage — Page Object for the Element Web authentication flow.
 *
 * Element Web presents a welcome screen first ("Sign in" / "Create account"),
 * then a login form with username and password fields.
 *
 * Selector strategy:
 *  - Prefer ARIA roles and labels — they survive CSS refactors.
 *  - data-testid attributes used where available (Element exposes a few).
 *  - CSS class fallbacks are commented out for reference but NOT used.
 */
export class LoginPage {
  readonly page: Page;

  // Welcome screen
  readonly signInLink: Locator;

  // Login form
  readonly usernameField: Locator;
  readonly passwordField: Locator;
  readonly continueButton: Locator;
  readonly submitButton: Locator;

  // Post-login indicator
  readonly roomListPanel: Locator;

  constructor(page: Page) {
    this.page = page;

    this.signInLink = page.getByRole('link', { name: /sign in/i });

    // Element renders a two-step form on some versions:
    //   Step 1 — username + "Continue" → Step 2 — password + "Sign In"
    // On other versions both fields are visible at once.
    this.usernameField = page
      .getByRole('textbox', { name: /username|user name/i })
      .or(page.locator('[data-testid="username-field"]'))
      .first();

    this.passwordField = page
      .getByLabel(/password/i)
      .or(page.locator('[data-testid="password"]'))
      .first();

    this.continueButton = page.getByRole('button', { name: /continue/i });
    this.submitButton = page.getByRole('button', { name: /^sign in$/i });

    // After a successful login the left-hand room list becomes visible
    this.roomListPanel = page.locator('[data-testid="room-list"]').or(
      page.locator('.mx_LeftPanel')
    );
  }

  /** Navigate to the web client root. */
  async goto(): Promise<void> {
    await this.page.goto('/');
  }

  /**
   * Perform a full login flow.
   *
   * Handles both single-step and two-step (username → continue → password) forms
   * that Element Web uses across different versions/configurations.
   */
  async login(username: string, password: string): Promise<void> {
    await this.goto();

    // Some builds show a welcome splash with a "Sign in" link
    if (await this.signInLink.isVisible({ timeout: 5_000 }).catch(() => false)) {
      await this.signInLink.click();
    }

    // Fill in username
    await this.usernameField.waitFor({ state: 'visible', timeout: 15_000 });
    await this.usernameField.fill(username);

    // Two-step form: click Continue before the password field appears
    if (await this.continueButton.isVisible({ timeout: 3_000 }).catch(() => false)) {
      await this.continueButton.click();
    }

    // Fill in password
    await this.passwordField.waitFor({ state: 'visible', timeout: 10_000 });
    await this.passwordField.fill(password);

    // Submit
    await this.submitButton.click();
  }

  /** Assert that login succeeded — room list is visible. */
  async assertLoggedIn(): Promise<void> {
    await expect(this.roomListPanel).toBeVisible({ timeout: 30_000 });
  }
}
