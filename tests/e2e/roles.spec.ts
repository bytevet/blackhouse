import { test, expect, type Browser, type Page } from "@playwright/test";
import {
  E2E_PREFIX,
  composer,
  createAgent,
  createChannel,
  deleteAgent,
  deleteChannel,
  getBaseUrl,
  signInAsAdmin,
  signInAsUser,
  type AgentSummary,
} from "./helpers";
import { STORAGE_STATE_PATH } from "./global-setup";

/**
 * Phase 1 roles in the UI: what a member does not see, how a new person gets
 * in, and the channel controls an owner or admin has.
 *
 * The server is the authority for every one of these (403s are covered in the
 * unit suite); this pins that the client renders from the same rules rather
 * than offering buttons that would fail.
 */

const NO_SESSION = { cookies: [], origins: [] };

function stamp(): string {
  return `${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

/** Remove an account an invite test created. Best-effort. */
async function deleteUserByUsername(page: Page, username: string): Promise<void> {
  const res = await page.request.get(`${getBaseUrl()}/api/settings/users`, {
    failOnStatusCode: false,
  });
  if (!res.ok()) return;
  const body = (await res.json()) as { data: Array<{ id: string; email: string }> };
  const row = body.data.find((u) => u.email.startsWith(`${username}@`));
  if (row) {
    await page.request
      .delete(`${getBaseUrl()}/api/settings/users/${row.id}`, { failOnStatusCode: false })
      .catch(() => {});
  }
}

/** An admin-authenticated page alongside the test's own, for setup and teardown. */
async function adminPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ storageState: STORAGE_STATE_PATH });
  return context.newPage();
}

test.describe("A non-admin member", () => {
  test.use({ storageState: NO_SESSION });

  let admin: Page;
  let agent: AgentSummary;

  test.beforeEach(async ({ browser }) => {
    admin = await adminPage(browser);
    // Created by an admin and in no channel, so the member shares nothing with it.
    agent = await createAgent(admin, { displayName: "Role Probe" });
  });

  test.afterEach(async () => {
    if (agent) await deleteAgent(admin, agent.id);
    await admin.context().close();
  });

  test("sees no agent-lifecycle controls anywhere", async ({ page }) => {
    await signInAsUser(page);

    // Rail: no way to create an agent.
    await expect(page.locator("aside")).toBeVisible();
    await expect(page.getByRole("link", { name: "Create agent" })).toHaveCount(0);

    // The agent pane: identity yes, Start/Stop/Restart/the menu no.
    await page.goto(`/agents/${agent.id}`, { waitUntil: "domcontentloaded" });
    await expect(page.getByText("Role Probe")).toBeVisible({ timeout: 15000 });
    const pane = page.locator("main");
    for (const name of ["Start", "Stop", "Restart", "More agent actions"]) {
      await expect(pane.getByRole("button", { name })).toHaveCount(0);
    }

    // It shares no channel with the agent, so the terminal explains instead of connecting.
    await expect(page.getByTestId("agent-no-access")).toContainText(
      `You don't share a channel with @${agent.handle}`,
    );

    // The settings tab offers no destroy.
    await page.getByRole("tab", { name: "Settings" }).click();
    await expect(pane.getByRole("button", { name: /Destroy/ })).toHaveCount(0);
  });

  test("is redirected away from admin routes", async ({ page }) => {
    await signInAsUser(page);

    await page.goto("/agents/new", { waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(/\/channels\/general$/);
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await page.goto("/settings", { waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(/\/settings\/profile$/);
    const rail = page.getByRole("navigation", { name: "workspace settings" });
    await expect(rail.getByRole("link", { name: "Profile", exact: true })).toBeVisible();
    for (const label of ["Blueprints", "Egress allowlist", "Members", "Invites", "Credentials"]) {
      await expect(rail.getByRole("link", { name: label, exact: true })).toHaveCount(0);
    }

    await page.goto("/settings/credentials", { waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(/\/settings\/profile$/);
  });
});

test.describe("Invites", () => {
  test("an admin creates a link and a new person lands in the app", async ({ page, browser }) => {
    await signInAsAdmin(page);
    await page.goto("/settings/invites", { waitUntil: "domcontentloaded" });

    const note = `${E2E_PREFIX} invite ${stamp()}`;
    await page.getByRole("button", { name: "Create invite" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Note").fill(note);
    await dialog.getByRole("button", { name: "Create link" }).click();

    // Shown once, with the warning that says so.
    const urlField = dialog.getByLabel("Invite link");
    await expect(urlField).toHaveValue(/\/invite\/[A-Za-z0-9_-]+$/);
    await expect(dialog).toContainText("will not be shown again");
    const url = new URL(await urlField.inputValue());
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(page.getByText(note)).toBeVisible();

    let createdUsername: string | null = null;
    // A brand-new browser with no session follows the link.
    const guest = await browser.newContext({ storageState: NO_SESSION });
    const guestPage = await guest.newPage();
    try {
      await guestPage.goto(url.pathname, { waitUntil: "domcontentloaded" });
      await expect(guestPage.getByRole("heading", { name: "Join Blackhouse" })).toBeVisible();

      // No hyphen: Better Auth's username plugin refuses one. That also keeps the
      // derived email off the teardown's `e2e-` sweep, so the test deletes it.
      const username = `e2einv${stamp()}`.slice(0, 32);
      createdUsername = username;
      await guestPage.getByLabel("Your name").fill("Invited Person");
      await guestPage.getByLabel("Username").fill(username);
      await guestPage.getByLabel("Password", { exact: true }).fill("invited-pass-1234");
      await guestPage.getByRole("button", { name: "Create account" }).click();

      await expect(composer(guestPage)).toBeVisible({ timeout: 15000 });

      // The same link is spent now.
      await guestPage.goto(url.pathname, { waitUntil: "domcontentloaded" });
      await expect(guestPage.getByTestId("invite-state")).toContainText("already been used");
    } finally {
      await guest.close();
      if (createdUsername) await deleteUserByUsername(page, createdUsername);
    }

    await page.reload({ waitUntil: "domcontentloaded" });
    const row = page.locator('[data-testid^="invite-row-"]').filter({ hasText: note });
    await expect(row).toContainText("used");
  });

  test("an unknown token says so instead of showing a form", async ({ browser }) => {
    const guest = await browser.newContext({ storageState: NO_SESSION });
    const page = await guest.newPage();
    try {
      await page.goto("/invite/not-a-real-token", { waitUntil: "domcontentloaded" });
      await expect(page.getByTestId("invite-state")).toContainText("isn't valid");
      await expect(page.getByRole("button", { name: "Create account" })).toHaveCount(0);
    } finally {
      await guest.close();
    }
  });
});

test.describe("Channel management", () => {
  test("rename, archive, unarchive and delete from the header menu", async ({ page }) => {
    await signInAsAdmin(page);
    const original = `${E2E_PREFIX}-mg-${stamp()}`;
    const renamed = `${E2E_PREFIX}-rn-${stamp()}`;
    const created = await createChannel(page, original);

    try {
      await page.goto(`/channels/${original}`, { waitUntil: "domcontentloaded" });
      await expect(composer(page)).toBeVisible();

      // Rename + topic.
      await page.getByRole("button", { name: "Channel settings" }).click();
      await page.getByRole("button", { name: "Rename & edit topic" }).click();
      const edit = page.getByRole("dialog");
      await edit.getByLabel("Name").fill(renamed);
      await edit.getByLabel("Topic").fill("Renamed by the e2e suite");
      await edit.getByRole("button", { name: "Save" }).click();

      await expect(page).toHaveURL(new RegExp(`/channels/${renamed}$`));
      await expect(page.getByRole("heading", { name: renamed, level: 1 })).toBeVisible();
      await expect(page.locator("main").getByText("Renamed by the e2e suite")).toBeVisible();

      // Archive: confirmed, then banner + read-only composer.
      await page.getByRole("button", { name: "Channel settings" }).click();
      await page.getByRole("button", { name: "Archive channel" }).click();
      const confirm = page.getByRole("alertdialog");
      await expect(confirm).toContainText(`Archive #${renamed}?`);
      await confirm.getByRole("button", { name: "Archive channel" }).click();

      await expect(page.getByText("This channel is archived")).toBeVisible();
      await expect(composer(page)).toBeDisabled();
      // Archived rooms leave the rail.
      await expect(page.locator("aside").getByRole("link", { name: renamed })).toHaveCount(0);

      // Unarchive from the banner.
      await page.getByRole("button", { name: "Unarchive" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Unarchive" }).click();
      await expect(page.getByText("This channel is archived")).toHaveCount(0);
      await expect(composer(page)).toBeEnabled();

      // Delete: destructive confirmation, then back to #general.
      await page.getByRole("button", { name: "Channel settings" }).click();
      await page.getByRole("button", { name: "Delete channel" }).click();
      const del = page.getByRole("alertdialog");
      await expect(del).toContainText("cannot be undone");
      await del.getByRole("button", { name: "Delete channel" }).click();
      await expect(page).toHaveURL(/\/channels\/general$/);
      await expect(page.locator("aside").getByRole("link", { name: renamed })).toHaveCount(0);
    } finally {
      await deleteChannel(page, created.id);
    }
  });

  test("#general offers no archive or delete", async ({ page }) => {
    await signInAsAdmin(page);
    await page.goto("/channels/general", { waitUntil: "domcontentloaded" });
    await expect(composer(page)).toBeVisible();
    await page.getByRole("button", { name: "Channel settings" }).click();
    await expect(page.getByRole("button", { name: "Rename & edit topic" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Archive channel" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Delete channel" })).toHaveCount(0);
  });
});
