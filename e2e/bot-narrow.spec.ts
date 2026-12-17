import { expect, settled, test } from "./fixtures.ts";

const shots = process.env.QJ_SHOTS;

test("a narrow window: the right panel steps aside, opens over the chat, and comes back when wide", async ({ app }) => {
  await app.setViewportSize({ width: 1360, height: 800 });
  await app.locator('[data-bot-nav="chat"]').click();
  await settled(app);
  const stage = app.getByTestId("bot-stage");
  const panel = app.locator("#bot-right-wrap");
  await expect(stage).toHaveAttribute("data-right-closed", "false");

  await app.setViewportSize({ width: 860, height: 760 });
  await expect(stage).toHaveAttribute("data-narrow", "true");
  await expect(stage).toHaveAttribute("data-right-closed", "true");
  if (shots) await app.screenshot({ path: `${shots}/narrow-closed.png`, animations: "disabled" });

  // Opened by hand, it lays over the chat
  await app.getByRole("button", { name: "展开陪伴面板" }).click();
  await expect(panel).toHaveClass(/overlay/);
  await expect(stage).toHaveAttribute("data-right-closed", "false");
  if (shots) await app.screenshot({ path: `${shots}/narrow-overlay.png`, animations: "disabled" });
  await app.getByRole("button", { name: "收起陪伴面板" }).click();
  await expect(stage).toHaveAttribute("data-right-closed", "true");
  // Going back to the chat closes it too
  await app.getByRole("button", { name: "展开陪伴面板" }).click();
  await app.locator("#bot-center-wrap").click({ position: { x: 60, y: 300 } });
  await expect(stage).toHaveAttribute("data-right-closed", "true");

  // Closed by hand, it stays closed when the window widens
  await app.setViewportSize({ width: 1360, height: 800 });
  await expect(stage).not.toHaveAttribute("data-narrow", "true");
  await expect(stage).toHaveAttribute("data-right-closed", "true");

  // Put away by the narrow window, it comes back
  await app.getByRole("button", { name: "展开陪伴面板" }).click();
  await app.setViewportSize({ width: 860, height: 760 });
  await expect(stage).toHaveAttribute("data-right-closed", "true");
  await app.setViewportSize({ width: 1360, height: 800 });
  await expect(stage).toHaveAttribute("data-right-closed", "false");
  await expect(panel).not.toHaveClass(/overlay/);
});
