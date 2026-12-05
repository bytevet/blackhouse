import { test, expect } from "@playwright/test";
import { agentInRoom, createRoom, deleteRoom, fileDispatch, type Room } from "./fixtures";
import { type AgentSummary, composer, deleteAgent, getBaseUrl, signInAsAdmin } from "./helpers";

/**
 * The agent→agent dispatch card: a decision, not a notification.
 *
 * Each test files a REAL request: two never-started agents in a fresh room, and
 * the asker posts through the same `/api/agent-runtime/mention` endpoint its
 * MCP tool uses, authenticated with its own bearer token (read from the row —
 * the API never returns it). The card's pending → approved / denied transitions
 * then run against the server's state machine, not a mock.
 */

const PENDING_EYEBROW = "Approval required · agent dispatch";
const PROMPT = "Review the payments migration plan and list the risky steps.";

let room: Room;
let asker: AgentSummary;
let target: AgentSummary;

test.describe("Dispatch card", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
    room = await createRoom(page);
    asker = await agentInRoom(page, room, "e2e-ask");
    target = await agentInRoom(page, room, "e2e-tgt");
    await fileDispatch(page, asker, target.handle, room, PROMPT);
    await page.goto(`/channels/${room.slug}`, { waitUntil: "domcontentloaded" });
    await expect(composer(page)).toBeVisible();
  });

  test.afterEach(async ({ page }) => {
    await deleteAgent(page, asker.id);
    await deleteAgent(page, target.id);
    await deleteRoom(page, room);
  });

  test("a pending request shows the ask, the countdown and three ways out", async ({ page }) => {
    await expect(page.getByText(PENDING_EYEBROW)).toBeVisible();
    await expect(page.getByText(PROMPT)).toBeVisible();
    // A request that silently rots is worse than one that is refused, so the
    // expiry is a visible countdown rather than a tooltip.
    await expect(page.getByText(/expires in/)).toBeVisible();

    await expect(page.getByRole("button", { name: "Approve", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Edit & approve" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Deny" })).toBeVisible();
    // Where the work will actually run is stated on the card.
    await expect(page.getByText(new RegExp(`runs in @${target.handle}'s sandbox`))).toBeVisible();
  });

  test("approving collapses the card to an auditable one-liner", async ({ page }) => {
    await page.getByRole("button", { name: "Approve", exact: true }).click();

    await expect(page.getByText("Approved · agent dispatch")).toBeVisible();
    await expect(
      page.getByText(new RegExp(`Approved by .+ · dispatched to @${target.handle}`)),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);

    // The decision is history now, but the record has to stay inspectable.
    await page.getByRole("button", { name: "show prompt" }).click();
    await expect(page.getByText(PROMPT)).toBeVisible();
  });

  test("denying records who refused and notifies the asker", async ({ page }) => {
    await page.getByRole("button", { name: "Deny" }).click();

    await expect(page.getByText("Denied · agent dispatch")).toBeVisible();
    await expect(
      page.getByText(new RegExp(`Denied by .+ · @${asker.handle} notified`)),
    ).toBeVisible();
    // Denied never creates a run.
    await expect(page.getByRole("link", { name: /view run/ })).toHaveCount(0);
  });

  test("edit & approve stores the rewrite beside the original", async ({ page }) => {
    await page.getByRole("button", { name: "Edit & approve" }).click();
    await expect(page.getByText("Editing prompt · agent dispatch")).toBeVisible();

    const prompt = page.getByLabel("Dispatch prompt");
    await expect(prompt).toBeVisible();
    await prompt.fill("Only check the webhook handler.");
    await page.getByRole("button", { name: "Approve edited" }).click();

    // "(edited)" is the flag that what ran is not what was asked for.
    await expect(page.getByText(/Approved by .* \(edited\)/)).toBeVisible();
    await page.getByRole("button", { name: "show prompt" }).click();
    await expect(page.getByText("Only check the webhook handler.")).toBeVisible();
  });

  test("cancelling an edit restores the original prompt", async ({ page }) => {
    await page.getByRole("button", { name: "Edit & approve" }).click();
    await page.getByLabel("Dispatch prompt").fill("something else entirely");
    await page.getByRole("button", { name: "Cancel" }).click();

    await expect(page.getByText(PENDING_EYEBROW)).toBeVisible();
    await expect(page.getByText(PROMPT)).toBeVisible();
  });
});

test.describe("Auto-approve", () => {
  test.afterEach(async ({ page }) => {
    await deleteAgent(page, asker.id);
    await deleteAgent(page, target.id);
    await deleteRoom(page, room);
  });

  test("removes the hold but keeps the record", async ({ page }) => {
    await signInAsAdmin(page);
    room = await createRoom(page);
    asker = await agentInRoom(page, room, "e2e-ask");
    target = await agentInRoom(page, room, "e2e-tgt");
    await page.goto(`/channels/${room.slug}`, { waitUntil: "domcontentloaded" });

    await page.getByRole("button", { name: "Channel settings" }).click();
    await page.getByRole("switch", { name: "Auto-approve dispatches" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Turn on auto-approve" }).click();
    await expect(page.getByText("auto-approve on", { exact: true })).toBeVisible();

    await fileDispatch(page, asker, target.handle, room, PROMPT);

    // The card is still written — auto-approve removes the hold, not the
    // record — but it is now an after-the-fact note in the info tone.
    await expect(page.getByText("Auto-approved · agent dispatch")).toBeVisible();
    await expect(
      page.getByText(new RegExp(`Auto-approved · dispatched to @${target.handle} with no hold`)),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
  });
});

/**
 * The server-side state machine, from the outside. Creating a dispatch needs an
 * agent bearer token, so what is reachable here is the listing and the refusal
 * paths — both of which are the ones that protect the human gate.
 */
test.describe("Dispatch API", () => {
  const MISSING = "00000000-0000-4000-8000-000000000000";

  test("listing dispatches is authenticated and filterable", async ({ page }) => {
    await signInAsAdmin(page);

    const all = await page.request.get(`${getBaseUrl()}/api/dispatches`, {
      failOnStatusCode: false,
    });
    expect(all.ok()).toBe(true);
    expect(Array.isArray(await all.json())).toBe(true);

    const pending = await page.request.get(`${getBaseUrl()}/api/dispatches?status=pending`, {
      failOnStatusCode: false,
    });
    expect(pending.ok()).toBe(true);
    for (const row of (await pending.json()) as Array<{ status: string }>) {
      expect(row.status).toBe("pending");
    }
  });

  test("approving or denying an unknown dispatch is a 404, not a 500", async ({ page }) => {
    await signInAsAdmin(page);

    const approve = await page.request.post(`${getBaseUrl()}/api/dispatches/${MISSING}/approve`, {
      data: {},
      failOnStatusCode: false,
    });
    // Not found — the same answer a dispatch in a room you cannot read gets,
    // so the endpoint does not confirm which private dispatches exist.
    expect(approve.status()).toBe(404);
    expect((await approve.json()).error).toMatch(/not found/i);

    const deny = await page.request.post(`${getBaseUrl()}/api/dispatches/${MISSING}/deny`, {
      data: {},
      failOnStatusCode: false,
    });
    expect(deny.status()).toBe(404);
  });
});
