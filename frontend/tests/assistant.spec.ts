import { expect, test } from "@playwright/test";

const at = "2026-11-27T03:00:00+00:00";
const later = () => new Date(Date.now() + 120_000).toISOString();
const policy = {
  enabled: false,
  threshold: 30,
  duration_seconds: 5,
  cooldown_seconds: 60,
  decision: "Chế độ thủ công",
  schedule_kind: "daily",
  daily_times: ["06:00", "18:00"],
  interval_minutes: 60,
  schedule_started_at: at,
  last_schedule_at: null,
  last_schedule_reason: "",
  last_schedule_status: "",
};
const dashboard = {
  features: { chat: true, monitoring: false },
  weather_control: {
    mode: "demo",
    demo_rain: false,
    available: true,
    rain_expected: false,
    rain_probability: null,
    reason: "DEMO không mưa",
    forecast_start: null,
    forecast_end: null,
    model_version: null,
  },
  weather_status: { available: false, reason: "fixture" },
  server_time: at,
  mqtt_connected: true,
  stale: true,
  device: { name: "sim", online: true, pump: "off", scenario: "normal" },
  latest: null,
  history: [],
  jobs: [],
  commands: [],
  policy,
};

type Proposal = {
  kind: string;
  summary: string;
  confirm: boolean;
  request: Record<string, unknown>;
  expires_at: string;
};

test("assistant confirms actions by click or by voice phrase and runs safe ones directly", async ({
  page,
}) => {
  const thread = { id: "c1", default_mode: "cloud", title: "Lệnh" };
  const replies: Record<string, Proposal> = {
    "Tưới thử 3 giây": {
      kind: "pump",
      summary: "Bật bơm 3 giây",
      confirm: true,
      request: {
        command_id: "11111111-1111-4111-8111-111111111111",
        action: "pump_on",
        duration_seconds: 3,
      },
      expires_at: later(),
    },
    "Tưới tự động mỗi 1 phút": {
      kind: "schedule",
      summary: "Tưới tự động: kiểm tra mỗi 1 phút",
      confirm: true,
      request: {
        changes: {
          enabled: true,
          schedule_kind: "interval",
          interval_minutes: 1,
        },
      },
      expires_at: later(),
    },
    "Giả lập trời sắp mưa": {
      kind: "weather_mode",
      summary: "Giả lập DEMO có mưa",
      confirm: false,
      request: { mode: "demo", demo_rain: true },
      expires_at: later(),
    },
  };
  const sent: string[] = [];
  const executed: Array<{ path: string; body: unknown }> = [];
  let turn = 0;

  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.split("/api/v1")[1];
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, POST, PUT, OPTIONS",
      "access-control-allow-headers": "authorization, content-type",
    };
    if (request.method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    let body: unknown;
    if (path === "/dashboard") body = dashboard;
    else if (path === "/chat/providers")
      body = {
        default_mode: "cloud",
        auto_preference: "cloud",
        providers: [],
        actions_enabled: true,
      };
    else if (path === "/chat/health")
      body = { providers: { cloud: true, local: false } };
    else if (path === "/chat/conversations")
      body =
        request.method() === "POST" ? thread : { items: [], next_offset: null };
    else if (path === "/chat/conversations/c1/messages") {
      const message = request.postDataJSON().message as string;
      sent.push(message);
      turn += 1;
      const proposal = replies[message];
      body = {
        conversation: thread,
        user_message: {
          id: `u${turn}`,
          role: "user",
          content: message,
          details: {},
        },
        assistant_message: {
          id: `a${turn}`,
          role: "assistant",
          content: proposal
            ? `Đề xuất: ${proposal.summary}`
            : `Trả lời số ${turn}`,
          details: proposal ? { proposed_action: proposal } : {},
        },
      };
    } else if (path === "/irrigation/commands") {
      executed.push({ path, body: request.postDataJSON() });
      body = {
        id: "11111111-1111-4111-8111-111111111111",
        action: "pump_on",
        duration_ms: 3000,
        status: "published",
        reason: "",
        origin: "manual",
        issued_at: at,
        updated_at: at,
        events: [],
      };
    } else if (path === "/irrigation/policy") {
      executed.push({ path, body: request.postDataJSON() });
      body = policy;
    } else if (path === "/weather/mode") {
      executed.push({ path, body: request.postDataJSON() });
      body = { reason: "DEMO có mưa: chặn tưới tự động" };
    } else throw new Error(`Unexpected request: ${path}`);
    return route.fulfill({ headers, json: body });
  });

  await page.goto("/chat");
  await page.getByLabel("Khóa truy cập").fill("browser-fixture-token");
  await page.getByRole("button", { name: "Mở dashboard" }).click();
  const input = page.getByLabel("Câu hỏi của bạn");
  await expect(input).toBeEnabled();

  // 1. Bật bơm cần bấm Xác nhận; trước đó không có lệnh nào được gửi.
  await input.fill("Tưới thử 3 giây");
  await page.getByRole("button", { name: "Gửi câu hỏi" }).click();
  await expect(page.getByText("Đề xuất: Bật bơm 3 giây")).toBeVisible();
  expect(executed).toHaveLength(0);
  await page.getByRole("button", { name: "Xác nhận" }).click();
  await expect(page.getByText(/Đã gửi lệnh bật bơm 3 giây/)).toBeVisible();
  expect(executed[0]).toEqual({
    path: "/irrigation/commands",
    body: replies["Tưới thử 3 giây"].request,
  });

  // 2. Nói/gõ "xác nhận" thực hiện đề xuất đang chờ mà không gửi lên LLM.
  await input.fill("Tưới tự động mỗi 1 phút");
  await input.press("Enter");
  await expect(
    page.getByText("Đề xuất: Tưới tự động: kiểm tra mỗi 1 phút"),
  ).toBeVisible();
  await input.fill("xác nhận");
  await input.press("Enter");
  await expect(page.getByText(/Đã cập nhật lịch tưới/)).toBeVisible();
  expect(sent).toEqual(["Tưới thử 3 giây", "Tưới tự động mỗi 1 phút"]);
  expect(executed[1]).toEqual({
    path: "/irrigation/policy",
    body: {
      enabled: true,
      threshold: 30,
      duration_seconds: 5,
      cooldown_seconds: 60,
      schedule_kind: "interval",
      daily_times: ["06:00", "18:00"],
      interval_minutes: 1,
    },
  });

  // 3. Đổi thời tiết DEMO là thao tác nhẹ nên chạy ngay.
  await input.fill("Giả lập trời sắp mưa");
  await input.press("Enter");
  await expect(page.getByText(/Đã chuyển chế độ thời tiết/)).toBeVisible();
  expect(executed[2]).toEqual({
    path: "/weather/mode",
    body: { mode: "demo", demo_rain: true },
  });

  await page.screenshot({ path: test.info().outputPath("chat-actions.png") });

  // 4. Đã hỏi sang chuyện khác thì "ok" là câu hỏi mới, không chạy lệnh bơm cũ.
  await input.fill("Tưới thử 3 giây");
  await input.press("Enter");
  await expect(page.getByText("Đề xuất: Bật bơm 3 giây")).toHaveCount(2);
  await input.fill("Độ ẩm đất bao nhiêu?");
  await input.press("Enter");
  await expect(page.getByText("Trả lời số 5")).toBeVisible();
  await input.fill("ok");
  await input.press("Enter");
  await expect(page.getByText("Trả lời số 6")).toBeVisible();
  expect(sent.slice(-3)).toEqual([
    "Tưới thử 3 giây",
    "Độ ẩm đất bao nhiêu?",
    "ok",
  ]);
  expect(executed).toHaveLength(3);

  // 5. Widget nổi có mặt ở trang khác và mở được khung trợ lý gọn.
  await page
    .getByRole("link", { name: /Lịch sử tưới/ })
    .first()
    .click();
  const launcher = page.getByRole("button", { name: "Mở trợ lý cây trồng" });
  await expect(launcher).toHaveCSS("position", "fixed");
  await launcher.click();
  const panel = page.getByRole("region", { name: "Trợ lý cây trồng nhanh" });
  await expect(panel.getByLabel("Câu hỏi của bạn")).toBeVisible();
  await expect(
    panel.getByRole("button", { name: "Tưới thử 3 giây" }),
  ).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("widget.png") });
});
