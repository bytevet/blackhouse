import { test, expect, type Page } from "@playwright/test";
import { addAgentToRoom, agentInRoom, createRoom, deleteRoom, type Room } from "./fixtures";
import {
  type AgentSummary,
  channelBySlug,
  composer,
  createAgent,
  deleteAgent,
  listChannelMessages,
  openStream,
  postChannelMessage,
  signInAsAdmin,
} from "./helpers";

/**
 * The channel view — the primary screen.
 *
 * The page reads the API, so every UI test builds its own room and agent
 * through it (`./fixtures`) and tears them down after — no shared fixture, and
 * no state leaking between runs.
 *
 * The API half at the bottom talks to the real server and still needs no
 * Docker: a mention of an agent that is not running parks a queued run rather
 * than injecting.
 */

/** The channel column — header, transcript and composer. Excludes the rail. */
function channelMain(page: Page) {
  return page.locator("main");
}

/**
 * Channel rows in the rail carry an unread badge or a mention dot, so their
 * accessible name is `"<slug>"`, `"<slug> 3"` or `"<slug> ●"`. Anchor on the
 * start of the name — a bare substring would also hit the `@backend` agent row.
 */
function channelLink(page: Page, slug: string) {
  return page.getByRole("link", { name: new RegExp(`^${slug}\\b`) });
}

async function openChannel(page: Page, slug: string) {
  await signInAsAdmin(page);
  await page.goto(`/channels/${slug}`, { waitUntil: "domcontentloaded" });
  await expect(composer(page)).toBeVisible();
}

test.describe("Channel view", () => {
  let room: Room;
  let other: Room;
  let agent: AgentSummary;

  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
    room = await createRoom(page);
    other = await createRoom(page);
    // Never started, so a mention parks a queued run — no Docker needed.
    agent = await agentInRoom(page, room, "e2e-rev");
  });

  test.afterEach(async ({ page }) => {
    await deleteAgent(page, agent.id);
    await deleteRoom(page, room);
    await deleteRoom(page, other);
  });

  test("the rail lists channels and the agent roster side by side", async ({ page }) => {
    await openChannel(page, room.slug);

    for (const slug of ["general", room.slug, other.slug]) {
      await expect(channelLink(page, slug)).toBeVisible();
    }
    // Agents live in the same rail as the channels because they are teammates.
    await expect(page.getByRole("link", { name: new RegExp(`@${agent.handle}`) })).toBeVisible();
  });

  test("switching channels moves the header, topic and composer together", async ({ page }) => {
    await openChannel(page, room.slug);

    await channelLink(page, other.slug).click();
    await expect(page).toHaveURL(new RegExp(`/channels/${other.slug}`));
    await expect(page.getByRole("heading", { name: other.slug, level: 1 })).toBeVisible();
    await expect(page.getByText(other.topic)).toBeVisible();
    await expect(page.getByRole("combobox", { name: `Message #${other.slug}` })).toBeVisible();
  });

  test("posting appends the message to the transcript", async ({ page }) => {
    await openChannel(page, room.slug);

    const body = `e2e plain post ${Date.now()}`;
    await composer(page).fill(body);
    await composer(page).press("Enter");

    await expect(channelMain(page).getByText(body)).toBeVisible();
    await expect(composer(page)).toHaveValue("");
  });

  test("the delivery-mode toggle states its consequence, not just its name", async ({ page }) => {
    await openChannel(page, room.slug);

    const mode = page.getByRole("radiogroup", { name: "Delivery mode" });
    await expect(mode.getByRole("radio", { name: "Queue" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await expect(page.getByText("Delivers when the agent is idle")).toBeVisible();

    // Interrupt sends ESC to a live TUI mid-task, so the hint restates the
    // consequence in the danger tone rather than leaving it to the label.
    await mode.getByRole("radio", { name: "Interrupt" }).click();
    await expect(mode.getByRole("radio", { name: "Interrupt" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await expect(page.getByText("Stops the agent mid-task and runs this now")).toBeVisible();
  });

  test("mentioning an agent that cannot take it queues the run in place, and says why", async ({
    page,
  }) => {
    await openChannel(page, room.slug);

    await composer(page).fill(`@${agent.handle} once tests are green, open a PR`);
    await composer(page).press("Enter");

    // The reason is the server's, verbatim — "not running" and "busy" are
    // different problems for the person reading the chip.
    const chip = channelMain(page).getByText(new RegExp(`@${agent.handle} · Agent is not running`));
    await expect(chip).toBeVisible();
    await expect(chip).toContainText("Queued");
  });

  test("interrupt mode says so on the queued chip", async ({ page }) => {
    await openChannel(page, room.slug);

    await page
      .getByRole("radiogroup", { name: "Delivery mode" })
      .getByRole("radio", { name: "Interrupt" })
      .click();
    await composer(page).fill(`@${agent.handle} stop and look at this`);
    await composer(page).press("Enter");

    await expect(
      channelMain(page).getByText(new RegExp(`Interrupting · @${agent.handle}`)),
    ).toBeVisible();
  });

  test("mention autocomplete is a listbox the textarea points at", async ({ page }) => {
    await openChannel(page, room.slug);

    await composer(page).fill("@e2e-rev");

    // Deliberately not a Select: the caret stays in the textarea and the
    // listbox is referenced through aria-controls / aria-activedescendant.
    await expect(composer(page)).toHaveAttribute("aria-expanded", "true");
    const listbox = page.getByRole("listbox", { name: "Agents" });
    await expect(listbox).toBeVisible();
    const option = listbox.getByRole("option", { name: new RegExp(`@${agent.handle}`) });
    await expect(option).toBeVisible();

    await composer(page).fill(`@${agent.handle.slice(0, -1)}`);
    await composer(page).press("Enter");
    await expect(composer(page)).toHaveValue(`@${agent.handle} `);
    await expect(listbox).toHaveCount(0);
  });

  test("Escape dismisses the listbox without clearing the half-typed handle", async ({ page }) => {
    await openChannel(page, room.slug);

    await composer(page).fill("@e2e-re");
    await expect(page.getByRole("listbox", { name: "Agents" })).toBeVisible();
    await composer(page).press("Escape");
    await expect(page.getByRole("listbox", { name: "Agents" })).toHaveCount(0);
    await expect(composer(page)).toHaveValue("@e2e-re");
  });

  test("turning auto-approve on is confirmed, badged and recorded", async ({ page }) => {
    await openChannel(page, room.slug);

    await page.getByRole("button", { name: "Channel settings" }).click();
    const toggle = page.getByRole("switch", { name: "Auto-approve dispatches" });
    await expect(toggle).toHaveAttribute("aria-checked", "false");

    // Removing the only human gate on agent→agent dispatch asks first.
    await toggle.click();
    const confirm = page.getByRole("dialog");
    await expect(confirm).toContainText("Turn on auto-approve?");
    await confirm.getByRole("button", { name: "Turn on auto-approve" }).click();

    // Permanently visible from the top of the screen, not buried in a menu.
    await expect(page.getByText("auto-approve on", { exact: true })).toBeVisible();
    // …and written into the transcript: a silent removal of the gate is
    // exactly what must not be possible.
    await expect(channelMain(page).getByText(/turned auto-approve on/i)).toBeVisible();
  });

  test("the create-channel dialog adds a room to the rail", async ({ page }) => {
    await openChannel(page, room.slug);

    const slug = `e2e-dialog-${Date.now().toString(36)}`;
    await page.getByRole("button", { name: "Create channel" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Create a channel");

    await dialog.getByLabel("Name", { exact: true }).fill(slug);
    await dialog.getByRole("button", { name: "Create channel" }).click();

    await expect(channelLink(page, slug)).toBeVisible();
    await deleteRoom(page, { id: "", slug, topic: "" });
  });
});

/**
 * The channel API, exercised directly. Still no Docker: `routeMention` parks a
 * run as `queued` whenever the target agent is not running, which is every
 * agent that has never been started.
 */
test.describe("Channel API", () => {
  test("a posted message comes back in the keyset transcript", async ({ page }) => {
    await signInAsAdmin(page);

    const body = `e2e api post ${Date.now()}`;
    const posted = await postChannelMessage(page, "general", body);
    expect(posted.message.body).toBe(body);
    expect(posted.dispatched).toEqual([]);

    const transcript = await listChannelMessages(page, "general", 10);
    expect(transcript.messages.some((m) => m.id === posted.message.id)).toBe(true);
  });

  test("mentioning a stopped agent parks a queued run and says why", async ({ page }) => {
    await signInAsAdmin(page);
    const agent = await createAgent(page);
    const room = await createRoom(page);
    // Membership decides who can be mentioned: a mention of a non-member
    // posts but dispatches nothing (see members.spec.ts).
    await addAgentToRoom(page, room, agent.id);

    try {
      const posted = await postChannelMessage(page, room.slug, `@${agent.handle} take a look`);
      expect(posted.message.mentions).toContain(agent.id);
      expect(posted.dispatched).toHaveLength(1);

      const [run] = posted.dispatched;
      expect(run.agentId).toBe(agent.id);
      // Queued rather than dropped, and the reason travels with it instead of
      // being re-derived from the status field.
      expect(run.queued).toBe(true);
      expect(run.reason).toMatch(/not running/i);
    } finally {
      await deleteAgent(page, agent.id);
      await deleteRoom(page, room);
    }
  });

  test("an unresolvable handle dispatches nothing", async ({ page }) => {
    await signInAsAdmin(page);
    const posted = await postChannelMessage(page, "general", "@nobody-here are you there");
    expect(posted.dispatched).toEqual([]);
  });

  test("the multiplexed SSE stream carries the channel topic", async ({ page }) => {
    await signInAsAdmin(page);
    const channel = await channelBySlug(page, "general");

    // One connection per tab, multiplexed by topic — per-room streams would hit
    // the browser's ~6-connections-per-origin cap once a few rooms are open.
    const stream = await openStream(page, [`channel:${channel.id}`]);
    try {
      const body = `e2e sse ${Date.now()}`;
      const posted = await postChannelMessage(page, "general", body);

      const frame = await stream.nextOfType("message.created", 10000);
      expect(frame).not.toBeNull();
      expect(frame!.topic).toBe(`channel:${channel.id}`);
      expect(frame!.messageId).toBe(posted.message.id);
    } finally {
      stream.close();
    }
  });
});
