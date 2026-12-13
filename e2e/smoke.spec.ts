import { expect, test } from "@playwright/test";

test("health reports service configuration", async ({ request }) => {
  const response = await request.get("/api/health");
  const body = await response.json();

  expect(body).toMatchObject({ service: "panaderia-sissa" });
  expect(typeof body.ok).toBe("boolean");
  expect(body.checks.configuration).toBe("ok");
});

test("login page renders", async ({ page }) => {
  await page.goto("/login");
  await expect(page).toHaveTitle("Panel");
  await expect(page.getByRole("button", { name: /ingresar/i })).toBeVisible();
});

test("protected API rejects anonymous access", async ({ request }) => {
  const response = await request.get("/api/produccion");
  expect([401, 403]).toContain(response.status());
});
