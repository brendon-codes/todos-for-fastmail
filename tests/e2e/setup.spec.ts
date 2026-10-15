import { TEST_PASSWORD, TEST_USERNAME } from "../fixtures/credentials.ts";
import { vtodo } from "../mock-caldav/mock.ts";
import { expect, openPanel, panel, test } from "./fixtures.ts";

test("unconfigured panel shows Set up, which opens the options page", async ({ fastmail, context, extensionId }) => {
  await openPanel(fastmail);
  const p = panel(fastmail);
  await expect(p.state).toContainText("Connect your Fastmail account with an app password");
  const [options] = await Promise.all([
    context.waitForEvent("page"),
    p.state.getByRole("button", { name: "Set up" }).click(),
  ]);
  await options.waitForLoadState();
  expect(options.url()).toBe(`chrome-extension://${extensionId}/options.html`);
});

test("options: test, save, then disconnect", async ({ context, extensionId, fastmail, mock }) => {
  mock.seed([
    {
      id: "todos",
      name: "To Dos",
      todos: [{ name: "a.ics", ics: vtodo({ UID: "a", SUMMARY: "First thing" }) }],
    },
    { id: "cal", name: "Personal", components: ["VEVENT"] },
  ]);
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  await options.getByLabel("Fastmail login email").fill(TEST_USERNAME);
  await options.getByLabel("App password").fill("wrong-password");
  await options.getByRole("button", { name: "Test connection" }).click();
  await expect(options.locator("#result")).toHaveText("Fastmail rejected the app password.");

  await options.getByLabel("App password").fill(TEST_PASSWORD);
  await options.getByRole("button", { name: "Test connection" }).click();
  await expect(options.locator("#result")).toHaveText(
    `Connected as ${TEST_USERNAME}. 1 to-do list, 1 event-only calendar.`,
  );
  await options.getByRole("button", { name: "Save" }).click();
  await expect(options.locator("#result")).toContainText("Saved.");
  await expect(options.getByLabel("App password")).toHaveValue("");

  // After a reload the saved connection shows in green, with Disconnect next to Save.
  await options.reload();
  await expect(options.locator("#result")).toHaveText(`Connected as ${TEST_USERNAME}.`);
  await expect(options.locator("#result")).toHaveClass(/\bok\b/u);
  expect(await options.locator("#result").evaluate((el) => getComputedStyle(el).color)).toBe("rgb(20, 123, 51)");
  const [saveBox, disconnectBox] = await Promise.all([
    options.getByRole("button", { name: "Save" }).boundingBox(),
    options.getByRole("button", { name: "Disconnect" }).boundingBox(),
  ]);
  expect((disconnectBox?.x ?? 0) - ((saveBox?.x ?? 0) + (saveBox?.width ?? 0))).toBeLessThan(16);

  await fastmail.bringToFront();
  await openPanel(fastmail);
  const p = panel(fastmail);
  await expect(p.row("First thing")).toBeVisible();
  await expect(p.root.locator(".footer .user")).toHaveText(TEST_USERNAME);

  await options.bringToFront();
  options.once("dialog", (d) => void d.accept());
  await options.getByRole("button", { name: "Disconnect" }).click();
  await expect(options.locator("#result")).toContainText("Disconnected");

  await expect(p.state).toContainText("Connect your Fastmail account");
});

test("options: labels and password visibility toggle", async ({ context, extensionId }) => {
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  await expect(options.locator(".sub")).toHaveText("Unofficial, not affiliated with Fastmail.");
  await expect(options.locator("h1")).toHaveText("To Dos for Fastmail");
  await expect(options.locator(".byline")).toHaveText("By Aphex Creations");
  const aphex = options.locator(".byline").getByRole("link", { name: "Aphex Creations" });
  await expect(aphex).toHaveAttribute("href", "https://aphex.io/?f=tdff");
  await expect(aphex).toHaveAttribute("target", "_blank");
  await expect(aphex).toHaveCSS("text-decoration-line", "underline");
  // Title, byline, disclaimer, top to bottom.
  const ys = await Promise.all(
    ["h1", ".byline", ".sub"].map(async (s) => (await options.locator(s).boundingBox())?.y ?? 0),
  );
  expect(ys).toEqual([...ys].toSorted((a, b) => a - b));
  const pw = options.getByLabel("App password");
  await pw.fill("secret-value");
  await expect(pw).toHaveAttribute("type", "password");
  const eye = options.getByRole("button", { name: "Show password" });
  // The eye sits inside the input box.
  const [inputBox, eyeBox] = await Promise.all([pw.boundingBox(), eye.boundingBox()]);
  expect(eyeBox?.x ?? 0).toBeGreaterThan(inputBox?.x ?? 0);
  expect((eyeBox?.x ?? 0) + (eyeBox?.width ?? 0)).toBeLessThanOrEqual((inputBox?.x ?? 0) + (inputBox?.width ?? 0) + 1);
  await eye.click();
  await expect(pw).toHaveAttribute("type", "text");
  await expect(options.getByRole("button", { name: "Hide password" })).toHaveAttribute("aria-pressed", "true");
  await options.getByRole("button", { name: "Hide password" }).click();
  await expect(pw).toHaveAttribute("type", "password");
});

test("options page follows dark color scheme", async ({ context, extensionId }) => {
  const options = await context.newPage();
  await options.emulateMedia({ colorScheme: "dark" });
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  await expect(options.locator("html")).toHaveAttribute("data-theme", "dark");
  const bg = await options.locator(".card").evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(bg).toBe("rgb(27, 30, 32)");
});

test("401 from the server shows the AUTH state", async ({ fastmail, seedCreds, mock }) => {
  mock.seed([{ id: "todos", name: "To Dos" }]);
  await seedCreds();
  mock.failNext(401);
  await openPanel(fastmail);
  const p = panel(fastmail);
  await expect(p.state).toContainText("Fastmail rejected the app password.");
  await expect(p.state.getByRole("button", { name: "Update credentials" })).toBeVisible();
});

test("options: refuses passwords with extra access or read-only access", async ({ context, extensionId, mock }) => {
  mock.seed([{ id: "todos", name: "To Dos" }]);
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  await options.getByLabel("Fastmail login email").fill(TEST_USERNAME);
  await options.getByLabel("App password").fill(TEST_PASSWORD);
  const result = options.locator("#result");

  mock.extraAccess.add("contacts");
  mock.extraAccess.add("files");
  await options.getByRole("button", { name: "Save" }).click();
  await expect(result).toHaveText(
    "This app password can also access your contacts and files. Create a new app password with Calendars (CalDAV) access only.",
  );
  await expect(result).toHaveClass(/\berr\b/u);
  await expect(options.getByRole("button", { name: "Disconnect" })).toBeHidden();

  mock.extraAccess.clear();
  mock.configure({ readOnlyPassword: true });
  await options.getByRole("button", { name: "Test connection" }).click();
  await expect(result).toHaveText(
    "This app password is read-only. Create a new app password with full Calendars (CalDAV) access.",
  );

  mock.configure({ readOnlyPassword: false });
  await options.getByRole("button", { name: "Save" }).click();
  await expect(result).toContainText("Saved.");
  // The write check never leaves anything behind.
  expect(mock.collections.get(mock.listHref("todos"))?.resources.size).toBe(0);
});
