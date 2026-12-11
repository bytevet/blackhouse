import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import {
  E2E_PREFIX,
  createAgent,
  createChannel,
  deleteAgent,
  deleteChannel,
  getBaseUrl,
  postChannelMessage,
  signInAsUser,
  uniqueHandle,
  type AgentSummary,
} from "./helpers";
import { STORAGE_STATE_PATH } from "./global-setup";

/**
 * Phase 3, in two browsers at once: DMs, unread and mention badges, desktop
 * notifications, edit/delete, ⌘K search, and the agent DM notice.
 *
 * The admin context reuses the suite's cached session; the member signs in
 * fresh. Both stub `window.Notification` before any page script runs, so the
 * test can see what the app would have shown without a real permission prompt.
 */

test.describe.configure({ mode: "serial" });

const NOTIFY_STUB = () => {
  const notes: Array<{ title: string; body?: string; tag?: string }> = [];
  (window as unknown as { __notes: typeof notes }).__notes = notes;
  class FakeNotification {
    static permission = "granted";
    static requestPermission = async () => "granted";
    onclick: (() => void) | null = null;
    constructor(title: string, options: { body?: string; tag?: string } = {}) {
      notes.push({ title, body: options.body, tag: options.tag });
    }
    close() {}
  }
  Object.defineProperty(window, "Notification", { value: FakeNotification, configurable: true });
  try {
    localStorage.setItem("blackhouse-lang", "en");
    localStorage.setItem("blackhouse-desktop-notifications", "1");
  } catch {
    /* about:blank */
  }
};

function stamp(): string {
  return `${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

async function api<T>(page: Page, method: "get" | "post", path: string, data?: unknown) {
  const res = await page.request[method](`${getBaseUrl()}${path}`, {
    ...(data === undefined ? {} : { data }),
    failOnStatusCode: false,
  });
  if (!res.ok()) throw new Error(`${method} ${path} -> ${res.status()}: ${await res.text()}`);
  return (await res.json()) as T;
}

interface Me {
  user: { id: string; name: string; username: string };
}

let adminCtx: BrowserContext;
let userCtx: BrowserContext;
let admin: Page;
let member: Page;
let adminMe: Me["user"];
let memberMe: Me["user"];

async function openContexts(browser: Browser) {
  adminCtx = await browser.newContext({ storageState: STORAGE_STATE_PATH });
  userCtx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  await adminCtx.addInitScript(NOTIFY_STUB);
  await userCtx.addInitScript(NOTIFY_STUB);
  admin = await adminCtx.newPage();
  member = await userCtx.newPage();
  await admin.goto("/channels/general", { waitUntil: "domcontentloaded" });
  await signInAsUser(member);
  adminMe = (await api<Me>(admin, "get", "/api/auth/get-session")).user;
  memberMe = (await api<Me>(member, "get", "/api/auth/get-session")).user;
}

/** A transcript row containing `text` — never the composer holding a draft of it. */
function message(page: Page, text: string) {
  return page.locator("[data-message-id]").filter({ hasText: text });
}

function railRoom(page: Page, name: string | RegExp) {
  return page.locator("aside").getByRole("link", { name });
}

test.beforeAll(async ({ browser }) => {
  await openContexts(browser);
});

test.afterAll(async () => {
  await adminCtx?.close();
  await userCtx?.close();
});

test("a DM shows an unread badge on the other side, clears on open, and notifies", async () => {
  // The member sits in #general; the DM arrives from elsewhere.
  await member.goto("/channels/general", { waitUntil: "domcontentloaded" });
  await expect(member.getByRole("heading", { name: "general", level: 1 })).toBeVisible();
  await member.evaluate(() => {
    (window as unknown as { __notes: unknown[] }).__notes.length = 0;
  });

  // Admin opens the DM from the picker and writes.
  await admin.goto("/channels/general", { waitUntil: "domcontentloaded" });
  await admin.getByRole("button", { name: "New direct message" }).click();
  const picker = admin.getByRole("dialog");
  await picker.getByPlaceholder(/Find a person/).fill(memberMe.username);
  await picker.getByRole("option", { name: new RegExp(memberMe.name) }).click();
  const box = admin.getByRole("combobox", { name: `Message ${memberMe.name}` });
  await expect(box).toBeVisible();
  const body = `hello from e2e ${stamp()}`;
  await box.fill(body);
  await box.press("Enter");
  await expect(message(admin, body)).toBeVisible();

  // The member's rail: the DM is listed with a badge.
  const dm = railRoom(member, new RegExp(adminMe.name));
  await expect(dm).toBeVisible();
  await expect(dm.getByTestId("mention-badge")).toBeVisible();
  await expect(member).toHaveTitle(/^\(\d+\) Blackhouse/);

  // …and a desktop notification was constructed, because the DM is not open.
  await expect
    .poll(() =>
      member.evaluate(() =>
        (window as unknown as { __notes: Array<{ body?: string }> }).__notes.map((n) => n.body),
      ),
    )
    .toContain(body);

  // Opening it clears the badge.
  await dm.click();
  await expect(message(member, body)).toBeVisible();
  await expect(dm.getByTestId("mention-badge")).toHaveCount(0);
});

test("an @mention of a person shows a mention badge on their rail", async () => {
  // The member is in the DM from the previous test, not #general.
  await expect(member.getByRole("heading", { name: adminMe.name, level: 1 })).toBeVisible();
  await postChannelMessage(admin, "general", `@${memberMe.username} ping ${stamp()}`);
  const general = railRoom(member, "general");
  await expect(general.getByTestId("mention-badge")).toBeVisible();
  await general.click();
  await expect(general.getByTestId("mention-badge")).toHaveCount(0);
});

test("editing and deleting your own message; the other side sees the tombstone", async () => {
  const original = `edit me ${stamp()}`;
  await admin.goto("/channels/general", { waitUntil: "domcontentloaded" });
  await member.goto("/channels/general", { waitUntil: "domcontentloaded" });
  const box = admin.getByRole("combobox", { name: "Message #general" });
  await box.fill(original);
  await box.press("Enter");

  const draft = message(admin, original).last();
  await expect(draft).toBeVisible();
  // Wait for the server's id to replace the optimistic one, then pin the row
  // by id: once deleted, its text is gone.
  await expect(draft).not.toHaveAttribute("data-message-id", /^pending:/);
  const id = await draft.getAttribute("data-message-id");
  const row = admin.locator(`[data-message-id="${id}"]`);
  await row.hover();
  await row.getByRole("button", { name: "Message actions" }).click();
  await admin.getByRole("menuitem", { name: "Edit message" }).click();
  const editor = row.getByRole("textbox", { name: "Edit message" });
  const edited = `${original} (fixed)`;
  await editor.fill(edited);
  await editor.press("Control+Enter");
  await expect(row.getByText(edited)).toBeVisible();
  await expect(row.getByText("(edited)")).toBeVisible();

  const theirs = message(member, edited);
  await expect(theirs).toBeVisible();

  await row.hover();
  await row.getByRole("button", { name: "Message actions" }).click();
  await admin.getByRole("menuitem", { name: "Delete message" }).click();
  const confirm = admin.getByRole("alertdialog");
  await confirm.getByRole("button", { name: "Delete message" }).click();
  await expect(row.getByText("This message was deleted.")).toBeVisible();

  await expect(
    member.locator(`[data-message-id="${id}"]`).getByText("This message was deleted."),
  ).toBeVisible();
});

test("⌘K search finds a message and opens its room", async () => {
  const word = `zebra${stamp()}`;
  const slug = `${E2E_PREFIX}-search-${stamp()}`;
  await createChannel(admin, slug);
  try {
    await postChannelMessage(admin, slug, `needle ${word} in a haystack`);
    await admin.goto("/channels/general", { waitUntil: "domcontentloaded" });
    await expect(admin.getByRole("heading", { name: "general", level: 1 })).toBeVisible();
    await admin.keyboard.press("Control+k");
    const palette = admin.getByRole("dialog");
    await palette.getByPlaceholder(/search messages/).fill(word);
    const hit = palette.getByTestId("search-message-result").first();
    await expect(hit).toContainText(word);
    await expect(hit.locator("mark")).toHaveText(word);
    await hit.click();
    await expect(admin).toHaveURL(new RegExp(`/channels/${slug}$`));
    await expect(admin.locator("[data-flash]")).toContainText(word);
  } finally {
    await deleteChannel(admin, slug);
  }
});

test.describe("agents", () => {
  let agent: AgentSummary;

  test.beforeAll(async () => {
    agent = await createAgent(admin, { handle: uniqueHandle() });
  });
  test.afterAll(async () => {
    if (agent) await deleteAgent(admin, agent.id);
  });

  test("a DM with an agent says the agent is shared", async () => {
    await admin.goto(`/agents/${agent.id}`, { waitUntil: "domcontentloaded" });
    await admin.locator("main").getByRole("button", { name: "Message", exact: true }).click();
    await expect(admin.getByRole("heading", { name: `@${agent.handle}`, level: 1 })).toBeVisible();
    await expect(
      admin.getByText(`@${agent.handle} is shared — everyone who can reach it`),
    ).toBeVisible();
    await expect(admin.getByRole("combobox", { name: `Message @${agent.handle}` })).toHaveAttribute(
      "placeholder",
      /no @ needed/,
    );
  });

  test("a queued run can be cancelled from its chip", async () => {
    const slug = `${E2E_PREFIX}-cancel-${stamp()}`;
    await createChannel(admin, slug);
    try {
      await api(admin, "post", `/api/channels/${slug}/members`, { agentId: agent.id });
      await admin.goto(`/channels/${slug}`, { waitUntil: "domcontentloaded" });
      const box = admin.getByRole("combobox", { name: `Message #${slug}` });
      await box.fill(`@${agent.handle} please wait in line`);
      await box.press("Escape");
      await box.press("Enter");
      const cancel = admin.locator("main").getByRole("button", { name: /^cancel$/i });
      await expect(cancel).toBeVisible();
      await cancel.click();
      await expect(cancel).toHaveCount(0);
    } finally {
      await deleteChannel(admin, slug);
    }
  });
});
